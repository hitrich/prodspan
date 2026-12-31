import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { coreApi } from "../apps/api/src/app";
import { seal, ticket, unseal } from "../packages/agent-bridge/src/index";
import { openLocalSocket } from "../packages/agent-bridge/test/socket";
import {
  authenticateBridgePrincipal,
  authenticateRunPrincipal,
  registerAi,
} from "../packages/ai-expert/src/api";
import { runDueBriefings } from "../packages/ai-expert/src/briefing";
import { skills } from "../packages/ai-expert/src/index";
import { marginInputs } from "../packages/ai-expert/src/tools";
import { DEMO_ISSUE_ID, DEMO_WORKSPACE_ID, withWorkspace } from "../packages/db/src/index";
import { decrypt, encrypt } from "../packages/security/src/index";

describe.skipIf(process.env.PRODSPAN_AI_INTEGRATION !== "true")(
  "AI integration on a disposable Acme database",
  () => {
    let app: Awaited<ReturnType<typeof coreApi>>;
    const issue = DEMO_ISSUE_ID;
    let origin: string;
    const timings: { profile: "interactive" | "deep"; ttft: number; tool: number; total: number }[] = [];
    function measure(body: string, lens: string) {
      const data = (event: string) =>
        JSON.parse(body.split("event: " + event + "\ndata: ")[1]?.split("\n")[0] ?? "{}");
      const start = Date.parse(data("meta").startedAt);
      const done = data("done");
      timings.push({
        profile: ["spec_eval_architect", "competitive_strategist", "cpo_skeptic"].includes(lens)
          ? "deep"
          : "interactive",
        ttft: done.ttftMs,
        tool: data("tool_start").startedAtMs - start,
        total: done.totalDurationMs,
      });
    }
    beforeAll(async () => {
      if (process.env.PRODSPAN_DEMO !== "true") throw new Error("Use a disposable Acme demo only.");
      process.env.PRODSPAN_VAULT_KEY ??= randomBytes(32).toString("base64");
      const { coreApi } = await import("../apps/api/src/app");
      const { auth } = await import("../apps/api/src/auth");
      const { audit } = await import("../apps/api/src/http");
      const { proposeMutation } = await import("../apps/api/src/ledger");
      app = await coreApi();
      await registerAi(app, { auth, audit, encrypt, decrypt, propose: proposeMutation });
      origin = await app.listen({ host: "127.0.0.1", port: 0 });
    }, 30000);
    afterAll(async () => {
      await app?.close();
    });
    async function request(
      url: string,
      body?: object,
      method: "GET" | "POST" | "DELETE" | "PUT" = body ? "POST" : "GET",
    ) {
      const res = await app.inject({
        method,
        url: "/v1/" + url,
        payload: body,
        headers: method === "GET" ? {} : { "idempotency-key": randomUUID() },
      });
      expect(res.statusCode, res.body.slice(-800)).toBeLessThan(300);
      return res;
    }
    it("adds campaign performance only to weekly reports", async () => {
      // Exercise the same read path as the weekly tab. The schedule test below
      // checks the persisted report, so this preview needs no duplicate write.
      const week = (await request("briefings/latest?cadence=weekly")).json();
      expect(week.sections).toHaveLength(5);
      const launch = week.sections[4];
      expect(launch.title).toBe("Launch & distribution");
      expect(launch.metadata.launches).toBeInstanceOf(Array);
      for (const entry of launch.items) {
        expect(week.citations[entry.evidence_id].sourceUri).toBe(entry.href);
        expect(entry.href).toMatch(/^\/launch\?blueprintId=/);
      }
    });
    it("generates a four-section briefing", async () => {
      const historyBefore = (await request("briefings?cadence=daily")).json();
      const preview = (await request("briefings/latest?cadence=daily")).json();
      const reread = (await request("briefings/latest?cadence=daily")).json();
      expect(reread.sections[0].items).toEqual(preview.sections[0].items);
      expect((await request("briefings?cadence=daily")).json()).toEqual(historyBefore);
      const b = await request("briefings/generate", { cadence: "daily" });
      expect(b.json().sections).toHaveLength(4);
      expect(b.json().sections[0].items[0].href).toMatch(/^\/strategy\?metric=/);
      expect((await request("briefings/latest")).json().id).toBe(b.json().id);
      expect(b.json().sections[0].metadata.active_alerts).toBeInstanceOf(Array);
      expect(b.json().sections[3].metadata.forecast_calibration).toHaveProperty("d30_met_pct");
      const prefs = (await request("briefings/schedule")).json();
      const changed = { ...prefs, hour: (prefs.hour + 1) % 24 };
      try {
        await request("briefings/schedule", changed, "PUT");
        expect((await request("briefings/schedule")).json()).toEqual(changed);
        const surface = randomUUID();
        const filtered = (
          await request("briefings/generate", { surface_ids: [surface], cadence: "daily" })
        ).json();
        const day = new Date(filtered.created_at).toISOString().slice(0, 10);
        const history = await request("briefings?period=" + day + "&surface_ids=" + surface);
        expect(history.json().map((i: { id: string }) => i.id)).toEqual([filtered.id]);
        expect((await request("briefings/latest?cadence=daily")).json().id).toEqual(b.json().id);
        const direct = await request("briefings?thread_id=" + b.json().id);
        expect(direct.json()).toHaveLength(1);
        expect(direct.json()[0]?.id).toBe(b.json().id);
        const page = await request("briefings?cadence=daily&limit=1&q=Trajectory");
        expect(page.headers["x-next-cursor"]).toBe(filtered.id);
        const next = await request("briefings?cadence=daily&limit=1&cursor=" + filtered.id);
        expect(next.json()[0]?.id).toBe(b.json().id);
      } finally {
        await request("briefings/schedule", prefs, "PUT");
      }
    });
    it("queues each scheduled weekly report once and retries a missed enqueue", async () => {
      const ws = DEMO_WORKSPACE_ID,
        channel = randomUUID();
      const prefs = (await request("briefings/schedule")).json();
      const clock = await withWorkspace(ws, async (db) => {
        await db.query(
          `INSERT INTO alert_channels(id,workspace_id,name,provider,config_encrypted,credentials_key_id) VALUES($1,$2,'Local delivery proof','webhook',$3,'v1')`,
          [channel, ws, encrypt("{}", ws)],
        );
        return (
          await db.query(
            `SELECT extract(hour FROM t.localtime)::int AS "hour",extract(isodow FROM t.localtime)::int AS weekday FROM
          (SELECT now() AT TIME ZONE coalesce((SELECT name FROM pg_timezone_names WHERE name=settings->>'timezone'),'UTC') AS localtime FROM workspaces WHERE id=$1) t`,
            [ws],
          )
        ).rows[0];
      });
      try {
        await request(
          "briefings/schedule",
          { ...clock, daily: false, weekly: true, channel_id: channel },
          "PUT",
        );
        const queued: string[] = [];
        const notify = async (workspace: string, destination: string, thread: string) => {
          expect(workspace).toBe(ws);
          expect(destination).toBe(channel);
          queued.push(thread);
          if (queued.length === 1) throw new Error("temporary queue failure");
        };
        await expect(runDueBriefings(ws, notify)).rejects.toThrow("temporary queue failure");
        await runDueBriefings(ws, notify);
        await runDueBriefings(ws, notify);
        expect(queued).toHaveLength(2);
        expect(queued[0]).toBe(queued[1]);
        const [week] = (await request("briefings?thread_id=" + queued[0])).json();
        expect(week.sections).toHaveLength(5);
        expect(week.sections[4].title).toBe("Launch & distribution");
        expect(week.sections[4].metadata.launches).toBeInstanceOf(Array);
      } finally {
        await request("briefings/schedule", prefs, "PUT");
        await withWorkspace(ws, async (db) => {
          await db.query(
            "UPDATE expert_threads SET deleted_at=now() WHERE is_briefing AND context_snapshot->>'channel_id'=$1",
            [channel],
          );
          await db.query("UPDATE alert_channels SET deleted_at=now(),enabled=false WHERE id=$1", [channel]);
        });
      }
    }, 15000);
    it("serves cached read-only expert demos per lens without creating a thread", async () => {
      const before = (await request("expert/threads")).json();
      vi.stubEnv("PRODSPAN_READ_ONLY", "true");
      try {
        const preview = (await request("expert/demo?lens=cpo_skeptic")).json();
        expect(preview.model_id).toBe("deterministic");
        expect(preview.structured_cards).toHaveLength(1);
        expect((await request("expert/demo?lens=cpo_skeptic")).json().id).toEqual(preview.id);
        expect((await request("expert/demo?lens=spec_eval_architect")).json().id).not.toEqual(preview.id);
        expect((await request("expert/threads")).json()).toEqual(before);
      } finally {
        vi.unstubAllEnvs();
      }
    });
    it("resumes an idempotent turn without duplicating messages or rerunning tools", async () => {
      const thread = (await request("expert/threads", { lens: "cpo_skeptic" })).json();
      const url = "/v1/expert/threads/" + thread.id + "/messages";
      const headers = { "idempotency-key": randomUUID() };
      const payload = {
        content: "Review product signals",
        screen_context: { issue_id: issue, pql_query: "type:friction" },
      };
      expect((await app.inject({ url, method: "POST", payload })).statusCode).toBe(400);
      const original = await app.inject({ url, method: "POST", headers, payload });
      expect(original.body).toContain("event: done");
      const replay = await app.inject({
        url,
        method: "POST",
        headers: { ...headers, "last-event-id": "2" },
        payload,
      });
      expect(replay.body).toEqual(original.body.slice(original.body.indexOf("id: 3\n")));
      expect(
        (await app.inject({ url, method: "POST", headers, payload: { content: "Changed text" } })).statusCode,
      ).toBe(422);
      expect((await request("expert/threads/" + thread.id)).json().messages).toHaveLength(2);
      const archive = await request("expert/threads?lens=cpo_skeptic&q=review%20product%20signals");
      expect(archive.json().some((entry: { id: string }) => entry.id === thread.id)).toBe(true);
      const other = await request("expert/threads?lens=discovery_coach&q=review%20product%20signals");
      expect(other.json().some((entry: { id: string }) => entry.id === thread.id)).toBe(false);
      await request("expert/threads/" + thread.id, undefined, "DELETE");
    }, 15000);
    it("uses only configured local providers, falls back after invalid JSON, and accounts for cache reads", async () => {
      const calls: string[] = [];
      const mock = createServer(async (req, res) => {
        res.setHeader("Content-Type", "application/json");
        if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fallback" }] }));
        let body = "";
        for await (const chunk of req) body += chunk;
        const { model, messages } = JSON.parse(body);
        calls.push(model);
        const source = String(messages[1].content).match(/\[\[ev_sig_\w+\]\]/)?.[0];
        const content =
          model === "fallback"
            ? JSON.stringify({ answer: "Review the monitored cohort " + source })
            : model === "wrong-shape"
              ? JSON.stringify({ answer: 42 })
              : "malformed";
        res.end(
          JSON.stringify({
            choices: [{ message: { content } }],
            usage: {
              prompt_tokens: 200,
              prompt_tokens_details: { cached_tokens: 100 },
              completion_tokens: 20,
            },
          }),
        );
      });
      mock.listen(0, "127.0.0.1");
      await once(mock, "listening");
      const address = mock.address();
      if (!address || typeof address === "string") throw new Error("No test endpoint");
      const host = "127.0.0.1:" + address.port;
      vi.stubEnv("AI_LOCAL_ENDPOINT_ALLOWLIST", host);
      vi.stubEnv("PRODSPAN_MODEL_PRICES", '{"fallback":[2,1,4]}');
      const saved = (await request("ai/routing")).json();
      const connections: string[] = [];
      try {
        for (const model of ["bad", "wrong-shape", "fallback"]) {
          const c = (
            await request("ai/connections", {
              name: "Loopback " + randomUUID(),
              connection_kind: "local_openai_compat",
              provider_or_agent: "ollama",
              endpoint_url: "http://" + host + "/v1",
              default_model_id: model,
            })
          ).json();
          connections.push(c.id);
          expect((await request("ai/connections/" + c.id + "/test", {})).json()).toMatchObject({
            models: ["fallback"],
            reachable: true,
            model_priced: true,
          });
        }
        await request(
          "ai/routing",
          {
            capability_routes: {
              deep_product_strategy: {
                primary_connection_id: connections[0],
                fallback_connection_ids: [connections[1], connections[2]],
              },
            },
          },
          "PUT",
        );
        const thread = (await request("expert/threads", { lens: "cpo_skeptic" })).json();
        const result = await request("expert/threads/" + thread.id + "/messages", {
          content: "Review the evidence",
        });
        expect(calls).toEqual(["bad", "wrong-shape", "fallback"]);
        expect(result.body).toContain("Review the monitored cohort");
        expect(result.body).toContain('"cacheHitRate":0.5');
        expect(result.body).toContain('"costMicrosUsd":380');
        await request("expert/threads/" + thread.id, undefined, "DELETE");
      } finally {
        mock.close();
        vi.unstubAllEnvs();
        await request("ai/routing", saved, "PUT");
        for (const id of connections) await request("ai/connections/" + id, undefined, "DELETE");
      }
    }, 20000);
    it.each([
      [
        "cpo_skeptic",
        "The CEO insists on Custom Slack Emoji Reactions.",
        '"actionType":"DRAFT_DECISION_LOG"',
      ],
      ["cpo_skeptic", "Generate a playbook for Custom Slack Emoji Reactions.", '"verdict":"kill"'],
      ["competitive_strategist", "Score VectraOps themes using DHM.", '"disposition":"ignore_feature_envy"'],
      [
        "discovery_coach",
        "Are customer quotes representative of demand?",
        "Check whether feedback is concentrated",
      ],
      ["cpo_skeptic", "Compare friction against the previous period.", "Compare signal share"],
      [
        "gtm_launch_director",
        "Model a consumer video editor launch at $19/mo and 68% margin with a $3,000/mo budget.",
        '"cardType":"gtm_launch_blueprint_card"',
      ],
      [
        "gtm_launch_director",
        "Which idea has independent evidence of buyer pain?",
        '"toolName":"mine_unicorn_opportunities"',
      ],
      ["gtm_launch_director", "Should we pivot? Compare tests.", '"toolName":"diagnose_traction_and_pivot"'],
    ])(
      "grounds %s on the seeded product dilemma %s",
      async (lens, content, expected) => {
        const thread = (await request("expert/threads", { lens })).json();
        const { body } = await request("expert/threads/" + thread.id + "/messages", { content });
        expect(body, body.slice(-800)).toContain("event: done");
        expect(body).toContain(expected);
        measure(body, String(lens));
        await request("expert/threads/" + thread.id, undefined, "DELETE");
      },
      15000,
    );
    it.each([
      ...skills.map((s) => [s.lens, "Review the product evidence."]),
      ["cpo_skeptic", "Generate a decision playbook."],
      ["cpo_skeptic", "How long will delivery take?"],
      ["discovery_coach", "Propose one reversible change to this opportunity tree."],
    ])(
      "runs %s, %s",
      async (lens, content) => {
        const thread = (
          await request("expert/threads", { lens, screen_context: { route: "/overview" } })
        ).json();
        const answer = await request("expert/threads/" + thread.id + "/messages", { content, lens });
        expect(answer.body, answer.body.slice(-1000)).not.toContain("event: error");
        for (const event of [
          "meta",
          "tool_start",
          "tool_result",
          "text_delta",
          "ui_card_reserve",
          "ui_card",
          "citation_audit",
          "done",
        ])
          expect(answer.body).toContain("event: " + event + "\n");
        measure(answer.body, String(lens));
        if (lens === "spec_eval_architect" || content?.startsWith("Propose"))
          expect(answer.body).toContain("event: proposed_action");
        if (content?.includes("playbook")) expect(answer.body).toContain('"cardType":"decision_playbook"');
        const saved = await request("expert/threads/" + thread.id);
        expect(saved.json().messages).toHaveLength(2);
        await request("expert/threads/" + thread.id, undefined, "DELETE");
      },
      20000,
    );
    it("meets the offline first text, first tool and end-to-end budgets in completed lens cases", () => {
      if (!timings.length) return;
      for (const profile of ["interactive", "deep"] as const) {
        const values = timings.filter((t) => t.profile === profile);
        if (!values.length) continue;
        function percentile(metric: "ttft" | "tool" | "total", p: number) {
          return (
            values.map((v) => v[metric]).sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] ?? Infinity
          );
        }
        const observed = [
          percentile("ttft", 0.5),
          percentile("ttft", 0.95),
          percentile("tool", 0.95),
          percentile("total", 0.5),
          percentile("total", 0.95),
        ];
        console.info("Expert offline timings in ms", profile, values.length, JSON.stringify(observed));
        const limits =
          profile === "interactive" ? [900, 2200, 1800, 7500, 16000] : [1100, 2500, 2200, 18000, 42000];
        observed.forEach((v, i) => expect(v).toBeLessThanOrEqual(limits[i]!));
      }
    });
    it("rejects a code from a different agent before creating a connection", async () => {
      const before = (await request("ai/connections")).json().length;
      const d = (await request("ai/bridge/device", { agent: "claude_code" })).json();
      const denied = await app.inject({
        method: "POST",
        url: "/v1/ai/bridge/confirm",
        headers: { "idempotency-key": randomUUID() },
        payload: { user_code: d.user_code, expected_agent: "codex_cli" },
      });
      expect(denied.statusCode).toBe(422);
      expect(denied.json().code).toBe("AGENT_MISMATCH");
      expect((await request("ai/connections")).json()).toHaveLength(before);
      const token = await app.inject({
        method: "POST",
        url: "/v1/ai/bridge/token",
        payload: { device_code: d.device_code },
      });
      expect(token.statusCode).toBe(401);
    });
    it("accepts signed bridge polling and rejects a replayed nonce", async () => {
      const d = (await request("ai/bridge/device", { agent: "custom_mcp" })).json();
      const c = (await request("ai/bridge/confirm", { user_code: d.user_code })).json();
      const auth = ticket.parse((await request("ai/bridge/token", { device_code: d.device_code })).json());
      const headers = { authorization: "Bearer " + auth.token, "x-prodspan-workspace": auth.workspace_id };
      const payload = seal(auth.token, "client", { kind: "heartbeat", agent: "custom_mcp" });
      const poll = () => app.inject({ method: "POST", url: "/v1/ai/bridge/session", headers, payload });
      try {
        const ack = await poll();
        expect(ack.statusCode).toBe(200);
        const event = await unseal(auth.token, "server", JSON.parse(ack.body.slice(6)), async () => true);
        expect(event.kind).toBe("heartbeat");
        expect((await poll()).statusCode).toBe(401);
        const sent = (await request("ai/handoff", { connection_id: c.id, issue_id: issue })).json();
        expect(sent.status).toBe("queued");
        const follow = await app.inject({
          method: "POST",
          url: "/v1/ai/bridge/session",
          headers,
          payload: seal(auth.token, "client", { kind: "heartbeat", agent: "custom_mcp" }),
        });
        const task = await unseal(auth.token, "server", JSON.parse(follow.body.slice(6)), async () => true);
        expect(task).toMatchObject({ kind: "handoff", runId: sent.handoff_id });
        expect((await request("ai/handoff/" + sent.handoff_id)).json().status).toBe("dispatched");
        await app.inject({
          method: "POST",
          url: "/v1/ai/bridge/session",
          headers,
          payload: seal(auth.token, "client", {
            kind: "result",
            runId: sent.handoff_id,
            status: "completed",
            text: "Review confirmed.",
          }),
        });
        expect((await request("ai/handoff/" + sent.handoff_id)).json().status).toBe("completed");
      } finally {
        await request("ai/connections/" + c.id, undefined, "DELETE");
      }
    }, 10000);
    it("creates a scoped connection, pairs a one-time code, dispatches a verified handoff and revokes the live socket", async () => {
      const c = (
        await request("ai/connections", {
          name: "Integration " + randomUUID(),
          connection_kind: "cli_agent_bridge",
          provider_or_agent: "codex_cli",
          allowed_entity_scopes: ["clustered_issue"],
        })
      ).json();
      const d = (await request("ai/bridge/device", { agent: "codex_cli" })).json();
      const confirmed = await request("ai/bridge/confirm", {
        connection_id: c.id,
        user_code: d.user_code,
        expected_agent: "codex_cli",
      });
      expect(confirmed.body).not.toContain("ps_brg_");
      const auth = ticket.parse((await request("ai/bridge/token", { device_code: d.device_code })).json());
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/v1/ai/bridge/token",
            payload: { device_code: d.device_code },
          })
        ).statusCode,
      ).toBe(401);
      expect(await authenticateBridgePrincipal(auth.workspace_id, auth.token)).toMatchObject({
        agent_id: c.id,
        user_id: auth.user_id,
        scopes: ["mutations:propose"],
      });
      await expect(authenticateBridgePrincipal(randomUUID(), auth.token)).rejects.toMatchObject({
        statusCode: 401,
      });
      const headers = { authorization: "Bearer " + auth.token, "x-prodspan-workspace-id": auth.workspace_id };
      const payload = {
        entity_type: "clustered_issue",
        entity_id: issue,
        patch_ops: [{ op: "replace", path: "/title", value: "Review SSO failure" }],
        rationale: "Match the incident evidence",
        tainted_context_warning: false,
      };
      const proposal = await app.inject({ method: "POST", url: "/v1/ai/mutations", headers, payload });
      expect(proposal.statusCode, proposal.body).toBe(202);
      expect(proposal.json()).toMatchObject({
        connection_id: c.id,
        tainted_context_warning: true,
        status: "proposed",
      });
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/v1/ai/mutations",
            headers,
            payload: { ...payload, entity_type: "strategic_bet", operation: "create", entity_id: null },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/v1/ai/mutations/" + proposal.json().id + "/approve",
            headers,
            payload: {},
          })
        ).statusCode,
      ).toBeGreaterThanOrEqual(400);
      const socket = await openLocalSocket(origin, auth);
      try {
        const message = () =>
          once(socket, "message").then(([x]) =>
            unseal(auth.token, "server", JSON.parse(x.toString()), async () => true),
          );
        const ack = message();
        socket.send(JSON.stringify(seal(auth.token, "client", { kind: "heartbeat", agent: "codex_cli" })));
        expect((await ack).kind).toBe("heartbeat");
        const routes = (await request("ai/routing")).json();
        try {
          await request(
            "ai/routing",
            { capability_routes: { deep_product_strategy: { primary_connection_id: c.id } } },
            "PUT",
          );
          const thread = (await request("expert/threads", { lens: "cpo_skeptic" })).json();
          const receiving = message();
          const turn = request("expert/threads/" + thread.id + "/messages", {
            content: "Review these product signals.",
          });
          const incoming = await receiving;
          if (incoming.kind !== "invoke" || !incoming.scopedMcpJwt)
            throw new Error("Missing scoped bridge invocation");
          const jwt = incoming.scopedMcpJwt;
          expect(incoming.prompt).not.toContain(jwt);
          expect(incoming.mcpReadOnlyEndpoint).toMatch(/\/v1\/mcp$/);
          expect(await authenticateRunPrincipal(jwt)).toMatchObject({
            workspace_id: auth.workspace_id,
            agent_id: c.id,
            scopes: ["mcp:read"],
          });
          await expect(authenticateRunPrincipal(jwt + "a")).rejects.toMatchObject({ statusCode: 401 });
          const token = incoming.prompt.match(/\[\[ev_sig_\w+\]\]/)?.[0];
          const done = message();
          socket.send(
            JSON.stringify(
              seal(auth.token, "client", {
                kind: "result",
                runId: incoming.runId,
                status: "completed",
                text: JSON.stringify({ answer: "Review the monitored cohort " + token }),
              }),
            ),
          );
          await done;
          const result = await turn;
          expect(result.body).toContain("Review the monitored cohort");
          expect(result.body).not.toContain(jwt);
          await expect(authenticateRunPrincipal(jwt)).rejects.toMatchObject({ statusCode: 401 });
          await request("expert/threads/" + thread.id, undefined, "DELETE");
        } finally {
          await request("ai/routing", routes, "PUT");
        }
        const book = (
          await request("ai/playbooks", { target_entity_type: "clustered_issue", target_entity_id: issue })
        ).json();
        const incoming = message();
        const dispatch = (await request("ai/handoff", { connection_id: c.id, playbook_id: book.id })).json();
        const task = await incoming;
        expect(task.kind).toBe("handoff");
        if (task.kind !== "handoff") throw new Error("Unexpected frame");
        expect(task.executionMode).toBe("plan_first_human_confirmed");
        expect(task.prompt).toContain("acceptance_evals");
        const accepted = message();
        socket.send(
          JSON.stringify(
            seal(auth.token, "client", {
              kind: "result",
              runId: task.runId,
              status: "completed",
              text: "Proposed review plan.",
            }),
          ),
        );
        await accepted;
        await expect
          .poll(async () => (await request("ai/handoff/" + dispatch.handoff_id)).json().status)
          .toBe("completed");
        const closing = once(socket, "close");
        await request("ai/connections/" + c.id, undefined, "DELETE");
        expect((await closing)[0]).toBe(4401);
        await expect(authenticateBridgePrincipal(auth.workspace_id, auth.token)).rejects.toMatchObject({
          statusCode: 401,
        });
      } finally {
        socket.terminate();
      }
    }, 20000);
    it("pairs the actual CLI in memory and declines non-interactive work", async () => {
      const cli = spawn(
        process.execPath,
        [
          "--import",
          "tsx",
          "packages/agent-bridge/src/cli.ts",
          "connect",
          "--server",
          origin,
          "--agent",
          "custom_mcp",
          "--ephemeral",
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let output = "";
      cli.stdout.on("data", (chunk) => {
        output += chunk;
      });
      cli.stderr.on("data", (chunk) => {
        output += chunk;
      });
      let connection: string | undefined;
      try {
        await expect.poll(() => output, { timeout: 5000 }).toMatch(/code [0-9A-F]{4}-[0-9A-F]{4}/);
        const user_code = output.match(/code ([0-9A-F]{4}-[0-9A-F]{4})/)?.[1];
        const paired = (await request("ai/bridge/confirm", { user_code })).json();
        connection = paired.id;
        await expect
          .poll(
            async () =>
              (await request("ai/connections")).json().find((x: { id: string }) => x.id === connection)
                ?.status,
            { timeout: 8000, interval: 300 },
          )
          .toBe("connected");
        const sent = (await request("ai/handoff", { connection_id: connection, issue_id: issue })).json();
        await expect
          .poll(async () => (await request("ai/handoff/" + sent.handoff_id)).json().status)
          .toBe("cancelled");
        expect(output).not.toContain("ps_brg_");
      } finally {
        if (connection) await request("ai/connections/" + connection, undefined, "DELETE");
        cli.kill();
      }
    }, 20000);
    it("calculates, masks credentials, and validates routes", async () => {
      const forecast = await request("ai/forecast", { base_scope_story_points_or_eng_days: 10 });
      expect(forecast.json().duration_p90_days).toBeGreaterThanOrEqual(forecast.json().duration_p50_days);
      const margin = await marginInputs(DEMO_WORKSPACE_ID);
      expect(margin?.surfaceId).toBeTruthy();
      const hydrated = await request("ai/margin", { hydrate_from_surface_id: margin?.surfaceId });
      expect(hydrated.json().baseline.gross_margin_pct).toBeCloseTo(margin?.baseline.gross_margin_pct ?? 0);
      const secret = randomUUID();
      const c = await request("ai/connections", {
        name: "Provider " + randomUUID(),
        connection_kind: "byok_api",
        provider_or_agent: "openai",
        credentials: { api_key: secret },
      });
      expect(c.body).not.toContain(secret);
      expect(c.json().model_priced).toBe(false);
      const list = await request("ai/connections");
      expect(list.body).not.toContain(secret);
      expect(list.json()).toContainEqual(expect.objectContaining({ id: c.json().id, model_priced: false }));
      const routing = (await request("ai/routing")).json();
      expect(Object.keys(routing.capability_routes)).toHaveLength(10);
      await request("ai/routing", routing, "PUT");
      await request("ai/connections/" + c.json().id, undefined, "DELETE");
    });
  },
);
