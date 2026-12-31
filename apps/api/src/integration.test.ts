import { execFileSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApi } from "./app";
import { redis, reserve } from "./http";
import { closeDb, DEMO_WORKSPACE_ID, DEMO_ISSUE_ID, chInsert, chQuery, withWorkspace } from "@prodspan/db";

// Run against a disposable migrated Compose test database. All writes use a new tenant.
describe.runIf(process.env.PRODSPAN_TEST_INTEGRATION === "true")(
  "Fastify with PostgreSQL, Valkey, and ClickHouse",
  () => {
    let app: FastifyInstance;
    const email = "test-" + randomUUID() + "@example.org",
      password = randomBytes(32).toString("base64url");
    const origin = "https://prodspan.example";
    let workspace = "",
      headers: Record<string, string> = {};
    const request = (
      url: string,
      payload?: object,
      method: "GET" | "POST" | "DELETE" | "PATCH" = payload ? "POST" : "GET",
      extra: Record<string, string> = {},
    ) => app.inject({ url, method, payload, headers: { ...headers, ...extra } });
    const result = async (p: ReturnType<typeof request>, status = 200) => {
      const res = await p;
      expect(res.statusCode, res.statusCode === status ? "" : res.body.slice(0, 300)).toBe(status);
      return res.body ? res.json() : null;
    };
    it("refills session budgets up to a hard burst ceiling and keeps strict reservations separate", async () => {
      const key = "prodspan:rl:test:" + randomUUID();
      const bucket = key + ":bucket";
      try {
        expect(await reserve(key, 60000, 2, 3)).toBe(1);
        expect(await reserve(key, 60000, 2, 3)).toBe(0);
        expect(await reserve(key, 60000, 2, 3)).toBe(-1);
        await redis!.hincrby(bucket, "at", -31000);
        expect(await reserve(key, 60000, 2, 3)).toBe(0);
        await redis!.hincrby(bucket, "at", -31000);
        expect(await reserve(key, 60000, 2, 3)).toBe(-1);
        expect(await reserve(key + ":strict", 300000, 1)).toBe(0);
        expect(await reserve(key + ":strict", 300000, 1)).toBe(-1);
        expect(await redis!.exists(key + ":strict:bucket")).toBe(0);
      } finally {
        await redis!.del(key, bucket, key + ":strict");
      }
    });
    beforeAll(async () => {
      Object.assign(process.env, {
        PRODSPAN_ORIGIN: origin,
        PRODSPAN_ALLOW_SIGNUP: "true",
        PRODSPAN_DEMO: "false",
        PRODSPAN_SESSION_SECRET: randomBytes(32).toString("hex"),
      });
      app = await buildApi();
      await app.ready();
      const response = await request("/v1/auth/register", {
        email,
        password,
        name: "API verifier",
        workspace_name: "Integration checks",
      });
      expect(response.statusCode, response.body.slice(0, 160)).toBe(201);
      workspace = response.json().workspace_id;
      const csrf = response.cookies.find((c) => c.name === "prodspan_csrf")?.value;
      headers = {
        origin,
        cookie: response.cookies.map((c) => c.name + "=" + c.value).join("; "),
        "x-prodspan-csrf": csrf ?? "",
        "sec-fetch-site": "same-origin",
      };
    }, 20000);
    afterAll(async () => {
      await app?.close();
      await redis?.srem("prodspan:workspaces", workspace);
      redis?.disconnect();
      await closeDb();
    });

    it("binds the session to memberships and validates CSRF", async () => {
      for (let i = 0; i < 21; i++) {
        const profile = await request("/v1/auth/me");
        expect(profile.statusCode).toBe(200);
        expect(profile.headers["ratelimit-limit"]).toBe("300");
      }
      expect((await result(request("/v1/auth/me"))).user.email).toBe(email);
      expect(await result(request("/v1/onboarding"))).toEqual({
        surfaces: [],
        sources: [],
        idea: null,
        bets: [],
        plans: [],
        signals: [],
      });
      await result(
        request("/v1/auth/me", undefined, "GET", { "x-prodspan-workspace-id": DEMO_WORKSPACE_ID }),
        403,
      );
      await result(request("/v1/views", { name: "Bad" }, "POST", { "x-prodspan-csrf": "incorrect" }), 403);
      await result(request("/v1/issues/" + DEMO_ISSUE_ID), 404);
      await result(
        request("/v1/issues", {
          title: "Cross-tenant link",
          promoted_bet_id: "01950000-0000-7000-8000-000000000261",
        }),
        422,
      );
      const page = await result(request("/v1/signals/explore?q=severity:high"));
      expect(page.signals).toEqual([]);
      expect(page.histogram).toHaveLength(60);
    });
    it("persists the rail, validates charter filters and keeps held-out reviews out of training", async () => {
      const path = "/v1/workspaces/" + workspace;
      expect((await result(request(path))).activation_tier).toBe("core_pulse");
      await result(request(path, { activation_tier: "growth_strategy" }, "PATCH"));
      expect((await result(request("/v1/auth/me"))).activation_tier).toBe("growth_strategy");
      await result(request(path, { activation_tier: "core_pulse" }, "PATCH"));
      await result(request(path + "/charter", { glossary_terms_json: { Trial: "segment:trial" } }, "PATCH"));
      expect((await result(request(path + "/charter"))).glossary_md).toContain("Trial = segment:trial");
      await result(
        request(path + "/charter", { glossary_terms_json: { Trial: "unknown_field:X" } }, "PATCH"),
        400,
      );
      const scope = { model_id: "verification", eval_suite_id: "five-trials" };
      const id = randomUUID();
      await chInsert(
        "ai_eval_traces",
        Array.from({ length: 5 }, (_, i) => ({
          ...scope,
          feature_key: "integration",
          workspace_id: workspace,
          timestamp: new Date().toISOString(),
          task_run_group_id: id,
          trace_id: id + "-" + i,
          eval_passed: i < 4 ? 1 : 0,
          attributes: { "prodspan.origin": "synthetic" },
        })),
      );
      const traces = await result(
        request("/v1/evals/traces?sampleMode=pass_pow_k_gap&evalSuiteId=five-trials"),
      );
      expect(traces.rows).toHaveLength(5);
      expect(traces.rows[0].gap).toBeCloseTo(0.6);
      const trace_id = id + "-0",
        annotation = {
          trace_id,
          eval_suite_id: scope.eval_suite_id,
          verdict: "fail",
          failure_tags: ["Grounding"],
          split_role: "test_held_out",
        };
      await result(request("/v1/evals/annotations", annotation));
      expect(
        (await result(request("/v1/evals/annotations?trace_id=" + trace_id + "&eval_suite_id=five-trials")))
          .annotation.failure_tags,
      ).toEqual(["Grounding"]);
      await result(request("/v1/evals/annotations", { ...annotation, split_role: "train" }), 409);
      expect((await result(request("/v1/evals/calibrations", scope))).status).toBe("rejected_synthetic_trap");
      const download = await request(
        "/v1/evals/export-benchmark?eval_suite_id=five-trials&split=test_held_out",
      );
      expect(download.headers["content-type"]).toContain("application/x-ndjson");
      expect(JSON.parse(download.body)).toMatchObject({ trace_id, verdict: "fail", is_real: false });
    });
    it("removes a workspace member and enforces read-only sandbox boundaries", async () => {
      const other = "teammate-" + randomUUID() + "@example.org";
      const added = await result(
        app.inject({
          url: "/v1/auth/register",
          method: "POST",
          payload: { email: other, password, name: "Test member", workspace_name: "Other tests" },
        }),
        201,
      );
      const members = "/v1/workspaces/" + workspace + "/members";
      await result(request(members, { email: other, role: "engineer" }), 201);
      const path = members + "/" + added.user.id;
      await result(request(path, { role: "viewer" }, "PATCH"));
      await result(request(path, undefined, "DELETE"), 204);
      expect((await result(request(members))).some((m: { email: string }) => m.email === other)).toBe(false);
      await result(request(members, { email: other, role: "engineer" }), 201);
      const prior = process.env.PRODSPAN_READ_ONLY;
      process.env.PRODSPAN_READ_ONLY = "true";
      try {
        await result(request("/v1/integrations/slack/actions", {}), 403);
        await result(request("/v1/ingest/signals", { signals: [] }), 403);
        await result(request("/v1/signals/explore", { q: "type:friction" }));
      } finally {
        if (prior === undefined) delete process.env.PRODSPAN_READ_ONLY;
        else process.env.PRODSPAN_READ_ONLY = prior;
      }
      await redis?.srem("prodspan:workspaces", added.workspace_id);
    });
    it("creates views idempotently and rejects changed retries", async () => {
      const extra = { "idempotency-key": randomUUID() };
      const run = (name: string) => request("/v1/views", { name, pql_query: "type:friction" }, "POST", extra);
      const view = await result(run("Friction"), 201);
      const replay = await run("Friction");
      expect(replay.headers["idempotent-replayed"]).toBe("true");
      expect(replay.json().id).toBe(view.id);
      await result(run("Other"), 422);
      const changed = await result(
        request(
          "/v1/views/" + view.id,
          { columns: ["severity"], time_range: "now-1d", module: "issues" },
          "PATCH",
        ),
      );
      expect(changed.view_config).toMatchObject({ columns: ["severity"], time_range: "now-1d" });
      await result(request("/v1/views/" + view.id, undefined, "DELETE"), 204);
    });
    it("validates edges and promotes an issue to a linked opportunity", async () => {
      const surface = await result(request("/v1/surfaces", { name: "Billing", slug: "billing" }), 201);
      await withWorkspace(workspace, (db) =>
        db.query(
          `INSERT INTO releases(workspace_id,surface_id,title,commit_sha,version_tag,deployed_at)
      VALUES ($1,$2,'Currency conversion','729de2f','v1.2.0',now()-interval '1 day'),
        ($1,$2,'Billing v1','728de2f','v1.0.0',now()-interval '10 days')`,
          [workspace, surface.id],
        ),
      );
      const issue = await result(
        request("/v1/issues", {
          title: "Missing invoice",
          surface_id: surface.id,
          culprit_release_sha: "729de2f",
        }),
        201,
      );
      expect(await result(request("/v1/overview/attention-feed"))).toEqual([]);
      await withWorkspace(workspace, (db) =>
        db.query("UPDATE clustered_issues SET arr_at_risk_usd=15000 WHERE id=$1", [issue.id]),
      );
      expect((await result(request("/v1/overview/attention-feed?limit=10")))[0].release).toBe("v1.2.0");
      expect((await result(request("/v1/signals/explore?from=now-2d"))).releases).toMatchObject([
        { version_tag: "v1.2.0", surface_id: surface.id },
      ]);
      const parent = await result(
        request("/v1/ost/nodes", { title: "Improve retention", node_kind: "desired_outcome" }),
        201,
      );
      const node = await result(
        request("/v1/issues/" + issue.id + "/promote", {
          target_type: "opportunity",
          parent_ost_node_id: parent.id,
        }),
        201,
      );
      const graph = await result(request("/v1/ost/graph"));
      expect(graph.edges[0].target_node_id).toBe(node.id);
      const lineage = "/v1/causal-graph/clustered_issue/" + issue.id;
      expect((await result(request(lineage))).edges).toContainEqual(
        expect.objectContaining({ relation: "promoted_to", target_entity_id: node.id }),
      );
      expect((await result(request(lineage + "?as_of_recorded=2000-01-01T00:00:00Z"))).edges).toHaveLength(0);
      await result(request(lineage + "?max_hops=6"), 400);
      await result(request("/v1/ost/edges", { source_node_id: node.id, target_node_id: parent.id }), 422);
      await result(request("/v1/ost/nodes/" + node.id, { position: { x: 40, y: 60 } }, "PATCH"));
      const bet = await result(
        request("/v1/bets", {
          title: "Reissue invoices",
          hypothesis: "Make invoices easy to retrieve",
          surface_id: surface.id,
        }),
        201,
      );
      expect(bet.bet_code).toMatch(/^BET-/);
      const score = await result(
        request(
          "/v1/bets/" + bet.id,
          {
            voi_top_assumption_json: {
              prior: 0.5,
              upsideUsd: 1000,
              downsideUsd: 1000,
              tpr: 1,
              tnr: 1,
              testCostUsd: 50,
              testDays: 1,
              dailyBurnUsd: 100,
            },
          },
          "PATCH",
        ),
      );
      expect(Number(score.voi_score_usd)).toBe(500);
      await result(request("/v1/bets/" + bet.id, { status: "committed" }, "PATCH"), 409);
      const stats = await result(
        request("/v1/bets/" + bet.id + "/forecast", { base_scope_story_points_or_eng_days: 12 }),
      );
      expect(stats.duration_p90_days).toBeGreaterThanOrEqual(stats.duration_p50_days);
    });
    it("requires an opportunity, guardrail, passing evaluations and a deployed release before shipping", async () => {
      const surface = await result(request("/v1/surfaces", { name: "Onboarding", slug: "onboarding" }), 201);
      const node = await result(
        request("/v1/ost/nodes", { title: "Activation", node_kind: "opportunity", surface_id: surface.id }),
        201,
      );
      const metric = await result(
        request("/v1/north-star", {
          name: "Conversion",
          pql_definition: "surface:onboarding",
          surface_id: surface.id,
        }),
        201,
      );
      const risk = { rating: "low" };
      const bet = await result(
        request("/v1/bets", {
          title: "Simplify onboarding",
          surface_id: surface.id,
          north_star_metric_id: metric.id,
          hypothesis: { disconfirming_criteria: "Activation remains flat", kill_threshold: 1 },
          opportunity_cost: { explicit_non_goals: ["Expand pricing plans"] },
          cagan_four_risks: { value: risk, usability: risk, feasibility: risk, viability: risk },
        }),
        201,
      );
      const move = (status: string, data: object = {}) =>
        request("/v1/bets/" + bet.id, { status, ...data }, "PATCH");
      await result(move("discovery"), 422);
      await result(move("discovery", { opportunity_node_id: node.id }));
      await result(move("risk_review"));
      await result(move("committed"), 422);
      const rule = await result(
        request("/v1/rules", {
          name: "Check activation",
          rule_type: "bet_outcome_guardrail",
          linked_bet_id: bet.id,
          surface_id: surface.id,
          pql_query: "surface:onboarding",
          condition: {
            checkpoints_days: [7, 30, 90],
            target_metric_slug: "conversion_rate",
            min_expected_delta: 1,
          },
          enabled: false,
        }),
        201,
      );
      await result(move("committed", { doshi_audit: { verdict: "feature_factory_alert" } }), 422);
      await result(move("committed"));
      await result(move("in_delivery"));
      await result(move("shipped"), 422);
      const check = {
        binary_pass_criteria: "At least 25% complete",
        automated_pql: "surface:onboarding",
        blocking: true,
        result: "fail",
      };
      const spec = await result(
        request("/v1/specs", {
          title: "Activation",
          bet_id: bet.id,
          acceptance_evals: [check],
          content_markdown: "Sign up",
        }),
        201,
      );
      const release = await result(
        request("/v1/releases", { surface_id: surface.id, version_tag: "v2.0", commit_sha: "8ef73f24" }),
        201,
      );
      expect((await result(request("/v1/releases?surface_id=" + surface.id)))[0].id).toBe(release.id);
      await result(move("shipped", { shipped_release_id: release.id }), 422);
      await result(
        request(
          "/v1/specs/" + spec.id,
          { status: "approved", acceptance_evals: [{ ...check, result: "pass" }] },
          "PATCH",
        ),
      );
      const shipped = await result(move("shipped", { shipped_release_id: release.id }));
      expect(Date.parse(shipped.shipped_at)).toBe(Date.parse(release.deployed_at));
      expect((await result(request("/v1/rules/" + rule.id))).enabled).toBe(true);
      await result(move("verifying_outcome"));
      await result(move("verified_win"), 422);
    }, 30000);

    it("paginates manual evidence, reflects split and merge, and invalidates the waterfall", async () => {
      const surface = await result(request("/v1/surfaces", { name: "Portal", slug: "portal" }), 201);
      const ids = Array.from({ length: 3 }, () => randomUUID());
      await chInsert(
        "product_signals",
        ids.map((signal_id, i) => ({
          workspace_id: workspace,
          signal_id,
          surface_id: surface.id,
          account_id: "acct",
          account_arr_usd: 250,
          signal_type: "rage_click",
          timestamp: new Date(Date.now() - 5000 - i * 1000).toISOString(),
        })),
      );
      const create = (list: string[]) =>
        request("/v1/issues", { title: "Portal failure", surface_id: surface.id, signal_ids: list });
      await result(create([randomUUID()]), 422);
      const issue = await result(create(ids), 201);
      expect(issue.signal_count).toBe(3);
      expect(Number(issue.arr_at_risk_usd)).toBe(250);
      const base = "/v1/issues/" + issue.id;
      const range =
        "q=type:friction&group_by=severity&buckets=12&from=" + (Date.now() - 3600000) + "&to=" + Date.now();
      const exploration = await result(request("/v1/signals/explore?" + range));
      expect(exploration.pagination.total).toBe(3);
      expect(exploration.facets).toEqual(await result(request("/v1/signals/facets?" + range)));
      expect(exploration.histogram).toEqual(await result(request("/v1/signals/histogram?" + range)));
      const first = await request(base + "/signals?limit=2");
      expect(first.json().map((s: { signal_id: string }) => s.signal_id)).toEqual(ids.slice(0, 2));
      const second = await result(
        request(base + "/signals?limit=2&cursor=" + first.headers["x-next-cursor"]),
      );
      expect(second[0].signal_id).toBe(ids[2]);
      const waterfall = await result(request(base + "/waterfall"));
      expect(waterfall.signals).toHaveLength(3);
      const split = await result(
        request(base + "/split", { title: "Secondary failure", evidence_ids: [waterfall.evidence[0].id] }),
      );
      expect((await result(request(base + "/waterfall"))).signals).toHaveLength(2);
      expect(await result(request("/v1/issues/" + split.id + "/signals"))).toHaveLength(1);
      const merged = await result(
        request("/v1/issues/" + split.id + "/merge", { target_issue_id: issue.id }),
      );
      expect(Number(merged.arr_at_risk_usd)).toBe(250);
      expect((await result(request(base + "/waterfall"))).signals).toHaveLength(3);
    }, 30000);
    it("measures scoped North Star metrics over half-open windows without overwriting recorded baselines", async () => {
      const create = async (name: string, slug: string, unit: string) =>
        result(
          request("/v1/north-star", {
            name,
            slug,
            unit,
            pql_definition: "surface:metrics",
            baseline_value: 23,
            current_value: 25,
          }),
          201,
        );
      const counter = await create("Activity", "signal-count", "count");
      await create("AI economics", "gross-margin", "percent");
      await create("Customers returning", "m3-retention", "percent");
      await create("Renewals at risk", "exposed-arr", "usd");
      const saved = await create("Board score", "board-score", "score");
      const day = 86400000;
      const end = (Math.floor(Date.now() / day) - 20) * day;
      const rows = [-63, -3, -2, -1, -1, 0].map((d, i) => ({
        workspace_id: workspace,
        surface_slug: "metrics",
        signal_id: randomUUID(),
        trace_id: "measurement-" + i,
        signal_type: "feature_adoption",
        account_id: i === 3 ? "other" : "team",
        account_arr_usd: 500,
        timestamp: new Date(end + d * day).toISOString(),
      }));
      await chInsert("product_signals", rows);
      await chInsert(
        "ai_eval_traces",
        rows.map((r) => ({
          workspace_id: workspace,
          surface_slug: r.surface_slug,
          trace_id: r.trace_id,
          timestamp: r.timestamp,
          feature_key: "measurement",
          model_id: "local",
          cost_usd: 0.25,
          attributed_revenue_usd: 1,
        })),
      );
      const path = "/v1/north-star?from=" + (end - 2 * day) + "&to=" + end;
      const metrics = await result(request(path));
      const bySlug = (slug: string) => metrics.find((row: { slug: string }) => row.slug === slug);
      expect(bySlug("signal-count")).toMatchObject({
        measurement_status: "live",
        current_value: 3,
        previous_value: 1,
        delta: 2,
        period_delta_pct: 200,
      });
      expect(bySlug("gross-margin")).toMatchObject({ current_value: 75, previous_value: 75 });
      expect(bySlug("m3-retention")).toMatchObject({ previous_value: 100 });
      expect(bySlug("exposed-arr")).toMatchObject({ current_value: 1000, previous_value: 500 });
      expect(bySlug("board-score")).toMatchObject({
        id: saved.id,
        measurement_status: "stored",
        current_value: 25,
      });
      expect(await result(request("/v1/north-star/" + counter.id))).toMatchObject({
        current_value: 25,
        baseline_value: 23,
      });
      // Keep the selected and previous windows aligned, including empty bins.
      for (const filter of ["", "&q=surface:metrics"]) {
        const summary = await result(
          request("/v1/overview/summary?from=" + (end - 2 * day) + "&to=" + end + filter),
        );
        expect(summary.degraded).toBe(false);
        const { trend } = summary;
        expect(trend).toMatchObject({ from: end - 2 * day, to: end, step: (2 * day) / 30 });
        expect(trend.current.ai_margin_pct).toHaveLength(30);
        expect(trend.current.ai_margin_pct[0]).toBe(75);
        expect(trend.current.ai_margin_pct[1]).toBeNull();
        expect(trend.previous.ai_margin_pct[0]).toBeNull();
        expect(trend.previous.ai_margin_pct[15]).toBe(75);
        expect(trend.cohorts.from).toBe(end - 90 * day);
        expect(trend.cohorts.values[27]).toBe(100);
        expect(trend.cohorts.values[28]).toBeNull();
        expect(summary.sparklines.ai_margin_pct[1]).toBe(0);
      }
    }, 30000);

    it("marks overdue changes expired before a review attempt returns a conflict", async () => {
      const entry = await result(
        request("/v1/ai/mutations", {
          target_entity_type: "spec_document",
          patch_ops: [{ op: "add", path: "/title", value: "Late proposal" }],
          rationale: "Test expiry",
        }),
        202,
      );
      await withWorkspace(workspace, (db) =>
        db.query("UPDATE ai_mutation_ledger SET expires_at=now()-interval '1 minute' WHERE id=$1", [
          entry.id,
        ]),
      );
      const path = "/v1/ai/mutations/" + entry.id;
      await result(request(path + "/approve", {}), 409);
      expect((await result(request(path))).status).toBe("expired");
    });
    it("locks external proposals, validates edited operations, and preserves later human edits", async () => {
      const issue = await result(request("/v1/issues", { title: "Customer cannot invite a teammate" }), 201);
      const route = "/v1/ai/mutations";
      const draft = (path = "/title") =>
        request(route, {
          target_entity_type: "clustered_issue",
          target_entity_id: issue.id,
          operation: "patch",
          patch_ops: [{ op: "replace", path, value: "Invite fails" }],
          tainted_context_warning: false,
          rationale: "Align with the ticket.",
        });
      await result(draft("/workspace_id"), 422);
      const proposal = await result(draft(), 202);
      expect(proposal.autonomy_tier).toBe("tier_2_strict_hitl");
      const base = route + "/" + proposal.id;
      await result(
        request(base + "/approve", { edited_patch_ops: [{ op: "replace", path: "/role", value: "owner" }] }),
        422,
      );
      const applied = await result(
        request(base + "/approve", {
          edited_patch_ops: [{ op: "replace", path: "/title", value: "Invitation email missing" }],
        }),
      );
      expect(applied.patch_ops[0].value).toBe("Invite fails");
      expect(applied.after_snapshot.title).toBe("Invitation email missing");
      await result(request(base + "/approve", {}), 409);
      const rollback = await result(request(base + "/rollback", {}));
      expect(rollback.status).toBe("rolled_back");
      expect((await result(request("/v1/issues/" + issue.id))).title).toBe(issue.title);
      const second = await result(draft(), 202);
      await result(request(route + "/" + second.id + "/approve", {}));
      await result(request("/v1/issues/" + issue.id, { title: "Manual correction" }, "PATCH"));
      const conflict = await result(request(route + "/" + second.id + "/rollback", {}), 409);
      expect(conflict.code).toBe("ROLLBACK_CONFLICT");
      expect(conflict.details.current.title).toBe("Manual correction");
    });
    it("does not reuse a routine proposal's verdict to kill a bet", async () => {
      const bet = await result(request("/v1/bets", { title: "Review before cancelling" }), 201);
      const path = "/v1/ai/mutations";
      const draft = (field: string, value: string) =>
        result(
          request(path, {
            target_entity_type: "strategic_bet",
            target_entity_id: bet.id,
            operation: "patch",
            patch_ops: [{ op: "replace", path: field, value }],
            rationale: "Review this change",
          }),
          202,
        );
      const rename = await draft("/title", "Updated title");
      const edit = await result(
        request(path + "/" + rename.id + "/approve", {
          edited_patch_ops: [{ op: "replace", path: "/status", value: "killed" }],
        }),
        409,
      );
      expect(edit.code).toBe("REVERIFY_REQUIRED");
      const kill = await draft("/status", "killed");
      expect(kill.polygraph_verdict).toBe("vetoed_ungrounded");
      await result(request(path + "/" + kill.id + "/approve", {}), 409);
    });
    it("rolls back a saga in reverse and aborts the entire undo on stale data", async () => {
      const create = async () => {
        const steps = [];
        for (const label of ["A", "B"]) {
          const issue = await result(request("/v1/issues", { title: "Original " + label }), 201);
          steps.push({
            entity_type: "clustered_issue",
            entity_id: issue.id,
            operation: "patch",
            rationale: "Triage " + label,
            patch_ops: [{ op: "replace", path: "/title", value: "Edited " + label }],
          });
        }
        const saga = await result(request("/v1/ai/sagas", { steps }), 202);
        for (const step of saga.steps) await result(request("/v1/ai/mutations/" + step.id + "/approve", {}));
        return saga;
      };
      const first = await create();
      const rolled = await result(request("/v1/ai/sagas/" + first.saga_id + "/rollback", {}));
      expect(rolled.map((r: { saga_step_order: number }) => r.saga_step_order)).toEqual([2, 1]);
      expect((await result(request("/v1/issues/" + first.steps[1].target_entity_id))).title).toBe(
        "Original B",
      );
      const conflict = await create();
      await result(
        request("/v1/issues/" + conflict.steps[0].target_entity_id, { title: "Human edit" }, "PATCH"),
      );
      await result(request("/v1/ai/sagas/" + conflict.saga_id + "/rollback", {}), 409);
      expect((await result(request("/v1/issues/" + conflict.steps[1].target_entity_id))).title).toBe(
        "Edited B",
      );
    });
    it("allows ten deterministic auto-forecasts and searches all inbox pages by pointer with stable counts", async () => {
      await result(
        request(
          "/v1/workspaces/" + workspace,
          { settings: { autonomy_policy: { strategic_bet: "unknown" } } },
          "PATCH",
        ),
        400,
      );
      await result(
        request(
          "/v1/workspaces/" + workspace,
          { settings: { autonomy_policy: { strategic_bet: "tier_1_guarded_auto" } } },
          "PATCH",
        ),
      );
      const bet = await result(
        request("/v1/bets", { title: "Add invitation resend", hypothesis: "Unblock admin setup" }),
        201,
      );
      for (let i = 0; i < 11; i++) {
        const { proposal } = await result(
          request("/v1/bets/" + bet.id + "/forecast", {
            base_scope_story_points_or_eng_days: 10 + i,
            propose: true,
          }),
        );
        expect(proposal.status).toBe(i === 10 ? "proposed" : "auto_applied");
        expect(proposal.autonomy_tier).toBe(i === 10 ? "tier_2_strict_hitl" : "tier_1_guarded_auto");
      }
      const path =
        "/v1/ai/mutations?target_entity_type=strategic_bet&tainted=false&limit=3&q=%2FDURATION_P50_DAYS";
      const first = await request(path + "&status=auto_applied");
      expect(first.statusCode, first.body.slice(0, 300)).toBe(200);
      expect(first.json()).toHaveLength(3);
      expect(first.headers["x-total-count"]).toBe("10");
      expect(first.headers["x-recent-auto-applied"]).toBe("10");
      expect(JSON.parse(String(first.headers["x-status-counts"]))).toMatchObject({
        auto_applied: 10,
        proposed: 1,
        rejected: 0,
      });
      expect(JSON.parse(String(first.headers["x-origin-agents"]))).toContain("custom_mcp");
      const second = await request(path + "&status=auto_applied&cursor=" + first.headers["x-next-cursor"]);
      expect(second.headers["x-total-count"]).toBe("10");
      expect(second.json().map((m: { id: string }) => m.id)).not.toContain(first.json()[0].id);
      const none = await request(path + "&status=expired");
      expect(none.headers["x-total-count"]).toBe("0");
      expect(none.json()).toEqual([]);
      expect(JSON.parse(String(none.headers["x-status-counts"]))).toMatchObject({
        auto_applied: 10,
        proposed: 1,
      });
    });
    it("measures a weekly checkpoint and erases evidence beyond the ClickHouse result limit", async () => {
      const actor = randomUUID();
      const day = 86400000;
      const ship = Date.now() - 8 * day;
      const ids = Array.from({ length: 10001 }, () => randomUUID());
      const issue = await result(request("/v1/issues", { title: "Check Customer evidence" }), 201);
      const bet = await result(
        request("/v1/bets", {
          title: "Weekly outcomes",
          success_criteria: [{ metric_slug: "weekly-active-teams", target: 2, checkpoint_days: 7 }],
        }),
        201,
      );
      await withWorkspace(workspace, async (db) => {
        await db.query("UPDATE strategic_bets SET status='shipped',shipped_at=$1 WHERE id=$2", [
          new Date(ship),
          bet.id,
        ]);
        await db.query(
          `INSERT INTO issue_evidence_links(workspace_id,issue_id,signal_id,external_ref_id)
        SELECT $1,$2,id,id::text FROM unnest($3::uuid[]) id`,
          [workspace, issue.id, ids],
        );
      });
      await chInsert(
        "product_signals",
        ids.map((signal_id, i) => ({
          workspace_id: workspace,
          signal_id,
          user_id: actor,
          account_id: String(i % 2),
          signal_type: "rage_click",
          timestamp: new Date(ship + (i === 0 ? -day : day)).toISOString(),
        })),
      );
      const checkpoint = () => request("/v1/bets/" + bet.id + "/outcome-check", { window: "d7" });
      const row = await result(checkpoint());
      expect(row.results[0]).toMatchObject({ baseline: 1, actual_value: 2, verdict: "met" });
      expect(await result(checkpoint())).toEqual(row);
      const erased = await result(
        request("/v1/workspaces/" + workspace + "/subjects/" + actor, undefined, "DELETE"),
      );
      expect(erased.pg_deleted_rows).toBe(ids.length);
      const history = await withWorkspace(workspace, (db) =>
        db.query(
          "SELECT 1 FROM temporal_causal_edges WHERE source_entity_id=$1 AND relation='evidenced_by' LIMIT 1",
          [issue.id],
        ),
      );
      expect(history.rows).toEqual([]);
      const remaining = await chQuery(
        "SELECT signal_id FROM product_signals WHERE workspace_id={workspace:UUID} AND user_id={actor:String} LIMIT 1",
        { workspace, actor },
      );
      expect(remaining).toEqual([]);
    }, 60000);
    it("scopes MCP tools, requires human review, and revokes keys immediately", async () => {
      const key = await result(
        request("/v1/api-keys", {
          name: "MCP",
          prefix_kind: "ps_mcp",
          scopes: ["mcp:read", "mutations:propose"],
        }),
        201,
      );
      expect(key.plaintext_key).toMatch(/^ps_mcp_[a-zA-Z0-9]{8}_[a-zA-Z0-9]{43}$/);
      const extra = { authorization: "Bearer " + key.plaintext_key };
      const rpc = (method: string, params: object = {}) =>
        request("/v1/mcp", { jsonrpc: "2.0", id: 1, method, params }, "POST", extra);
      expect((await result(rpc("tools/list"))).result.tools).toHaveLength(15);
      const candidates = await result(rpc("tools/call", { name: "prodspan_get_unicorn_candidates" }));
      expect(JSON.parse(candidates.result.content[0].text)).toEqual([]);
      const invalid = await result(
        rpc("tools/call", {
          name: "prodspan_propose_pivot",
          arguments: {
            target_entity_type: "strategic_bet",
            patch_ops: [{ op: "replace", path: "/title", value: "Wrong entity" }],
          },
        }),
      );
      expect(invalid.error).toBeDefined();
      const response = await result(
        rpc("tools/call", {
          name: "prodspan_propose_spec_draft",
          arguments: { title: "Test spec", markdown_body: "# Acceptance" },
        }),
      );
      const draft = JSON.parse(response.result.content[0].text);
      expect(draft.tainted_context_warning).toBe(true);
      const url = "/v1/ai/mutations/" + draft.id;
      await result(request(url + "/approve", {}, "POST", extra), 403);
      const applied = await result(request(url + "/approve", {}));
      expect(applied.after_snapshot.title).toBe("Test spec");
      await result(request(url + "/rollback", {}));
      const bet = await result(request("/v1/bets", { title: "Delivery artifact" }), 201);
      const plan = await result(
        request("/v1/gtm/blueprints", {
          target_entity_id: bet.id,
          target_entity_type: "strategic_bet",
          category: "consumer",
          title: "Demo release",
          monthly_gtm_budget_usd: 3000,
        }),
        201,
      );
      const fetchLaunch = async () =>
        JSON.parse(
          (
            await result(
              rpc("tools/call", { name: "prodspan_get_gtm_blueprint", arguments: { blueprint_id: plan.id } }),
            )
          ).result.content[0].text,
        );
      const launch = await fetchLaunch();
      expect(launch.title).toBe("Demo release");
      expect(launch.product_weight_pct + launch.distribution_weight_pct).toBe(100);
      expect(launch.growth_engineering_tasks.length).toBeGreaterThan(1);
      const staged = JSON.parse(
        (
          await result(
            rpc("tools/call", {
              name: "prodspan_propose_pivot",
              arguments: {
                target_entity_id: plan.id,
                target_entity_type: "gtm_launch_blueprint",
                patch_ops: [{ op: "replace", path: "/title", value: "Release to a smaller cohort" }],
                rationale: "Test the revised release plan before expanding distribution.",
              },
            }),
          )
        ).result.content[0].text,
      );
      expect(staged).toMatchObject({
        status: "proposed",
        autonomy_tier: "tier_2_strict_hitl",
        tainted_context_warning: true,
      });
      const change = "/v1/ai/mutations/" + staged.id;
      expect((await fetchLaunch()).title).toBe("Demo release");
      await result(request(change + "/approve", {}, "POST", extra), 403);
      await result(request(change + "/approve", {}));
      expect((await fetchLaunch()).title).toBe("Release to a smaller cohort");
      await result(request(change + "/rollback", {}));
      expect((await fetchLaunch()).title).toBe("Demo release");
      const linked = await result(
        rpc("tools/call", {
          name: "prodspan_link_commit_evidence",
          arguments: { bet_id: bet.id, sha: "17b44ff" },
        }),
      );
      expect(linked.error).toBeUndefined();
      const proposal = JSON.parse(linked.result.content[0].text);
      const approved = await result(request("/v1/ai/mutations/" + proposal.id + "/approve", {}));
      expect(approved.after_snapshot.external_links.delivery_artifacts[0].sha).toBe("17b44ff");
      await result(request("/v1/api-keys/" + key.id, undefined, "DELETE"), 204);
      await result(rpc("tools/list"), 401);
    });
    it("respects narrow read permissions over MCP and rejects invalid run credentials", async () => {
      const key = await result(
        request("/v1/api-keys", { name: "Queries", prefix_kind: "ps_qry", scopes: ["query:read"] }),
        201,
      );
      const rpc = (name: string, token = key.plaintext_key) =>
        request("/v1/mcp", { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name } }, "POST", {
          authorization: "Bearer " + token,
        });
      expect((await result(rpc("prodspan_query_signals"))).error.message).toContain("Insufficient");
      expect((await result(rpc("prodspan_get_ost_and_bets"))).error.message).toContain("Insufficient");
      expect((await result(rpc("prodspan_get_top_issues"))).result.content).toHaveLength(1);
      await result(rpc("prodspan_get_top_issues", "eyJinvalid.token.example"), 401);
      await result(request("/v1/api-keys/" + key.id, undefined, "DELETE"), 204);
    });
    it("confines scoped read keys to permitted surfaces, including release markers and individual signals", async () => {
      const allowed = await result(
        request("/v1/surfaces", { name: "Help center", slug: "help-center" }),
        201,
      );
      const denied = await result(request("/v1/surfaces", { name: "Sign in", slug: "login" }), 201);
      const ids = [randomUUID(), randomUUID()];
      await chInsert(
        "product_signals",
        [allowed, denied].map((s, i) => ({
          workspace_id: workspace,
          surface_id: s.id,
          surface_slug: s.slug,
          signal_id: ids[i],
          signal_type: "rage_click",
          timestamp: new Date(Date.now() - 86400000).toISOString(),
        })),
      );
      const options = { name: "Support", prefix_kind: "ps_qry" };
      await result(request("/v1/api-keys", { ...options, surface_allowlist: [randomUUID()] }), 422);
      const key = await result(request("/v1/api-keys", { ...options, surface_allowlist: [allowed.id] }), 201);
      const get = (url: string) =>
        request(url, undefined, "GET", { authorization: "Bearer " + key.plaintext_key });
      await result(get("/v1/onboarding"), 403);
      const page = await result(get("/v1/signals/explore"));
      expect(page.releases).toEqual([]);
      expect(page.signals.map((s: { signal_id: string }) => s.signal_id)).toEqual([ids[0]]);
      expect(page.pagination.total).toBe(1);
      expect(page.facets.surface_slug).toEqual([{ value: "help-center", count: 1 }]);
      expect(await result(get("/v1/surfaces"))).toMatchObject([{ id: allowed.id }]);
      expect(await result(get("/v1/issues?q=type:friction"))).toEqual([]);
      await result(get("/v1/signals/" + ids[1]), 404);
      await result(get("/v1/surfaces/" + denied.id + "/metrics"), 404);
      await result(get("/v1/overview/summary"), 403);
      await result(request("/v1/api-keys/" + key.id, undefined, "DELETE"), 204);
      const logs = await request("/v1/audit-logs?limit=2");
      const cursor = logs.headers["x-next-cursor"];
      expect(cursor).toBeTruthy();
      const more = await result(request("/v1/audit-logs?limit=2&cursor=" + cursor));
      expect(new Set([...logs.json(), ...more].map((x) => x.id)).size).toBe(4);
    });
    it("mines human edits, runs the offline gate, requires an owner and can revert the approved revision", async () => {
      const actor = (await result(request("/v1/auth/me"))).user.id;
      const ids = ["judge-a", "judge-b", "judge-c"];
      await withWorkspace(workspace, async (db) => {
        const thread = (
          await db.query(
            "INSERT INTO expert_threads(workspace_id,user_id,lens) VALUES($1,$2,'discovery_coach') RETURNING id",
            [workspace, actor],
          )
        ).rows[0];
        await db.query(
          `INSERT INTO ai_mutation_ledger(workspace_id,thread_id,title,target_entity_type,patch_ops,applied_patch_ops,status,origin_agent,reviewed_by,reviewed_at)
         SELECT $1,$2,'Reviewed correction','strategic_bet','[{"op":"replace","path":"/title","value":"draft"}]',
         '[{"op":"replace","path":"/title","value":"customer secret"}]','approved','custom_mcp',$3,now() FROM generate_series(1,5)`,
          [workspace, thread.id, actor],
        );
        // Controlled fixtures in this isolated test tenant only.
        for (const judge of ids)
          await db.query(
            `INSERT INTO eval_judge_calibrations(workspace_id,eval_suite_id,judge_id,counts,cohen_kappa,tpr,tnr,theta_hat,real_trace_ratio,status)
          VALUES($1,'panel',$2,'{}',.8,.9,.9,.8,.9,'trusted')`,
            [workspace, judge],
          );
        await db.query(
          `INSERT INTO eval_trace_annotations(workspace_id,eval_suite_id,trace_id,surface_id,annotator_id,verdict,split_role,judge_passed,is_real,model_id)
          SELECT $1,'panel','test-'||i,$2,$3,'pass','test_held_out',true,i<9,'judge-a' FROM generate_series(0,9) i`,
          [workspace, randomUUID(), actor],
        );
      });
      const path = "/v1/ai/skills/evolution";
      expect((await result(request(path, {}))).created).toBe(2);
      expect((await result(request(path, {}))).created).toBe(0);
      const [candidate, alternative] = await result(request(path));
      expect(candidate.overrides).toBe(5);
      expect(candidate.candidate_diff_md).not.toContain("customer secret");
      expect(candidate.staged_mutation_id).toBeNull();
      const panel = {
        eval_suite_id: "panel",
        candidate_sha256: candidate.candidate_sha256,
        judges: ids.map((judge_id) => ({
          judge_id,
          ratings: Array.from({ length: 10 }, (_, i) => ({
            trace_id: "test-" + i,
            baseline: i < 5,
            candidate: i < 7,
          })),
        })),
      };
      const stdout = execFileSync(
        process.execPath,
        ["--import", "tsx", "scripts/evaluate-skill.ts", workspace, candidate.id, "-"],
        {
          input: JSON.stringify([
            panel,
            {
              ...panel,
              candidate_sha256: alternative.candidate_sha256,
              judges: panel.judges.map((j) => ({
                ...j,
                ratings: j.ratings.map((r) => ({ ...r, candidate: r.baseline })),
              })),
            },
          ]),
          encoding: "utf8",
          timeout: 30000,
        },
      );
      expect(stdout).toContain("54/54");
      const revisions = await result(request(path));
      const run = revisions.find((r: { id: string }) => r.id === candidate.id);
      expect(revisions.find((r: { id: string }) => r.id === alternative.id).status).toBe("gated_failed");
      expect(run.status).toBe("proposed_hitl");
      const proposal = "/v1/ai/mutations/" + run.staged_mutation_id;
      await result(
        request(proposal + "/approve", {
          edited_patch_ops: [{ op: "replace", path: "/status", value: "rejected" }],
        }),
        403,
      );
      await result(request(proposal + "/approve", {}));
      expect((await result(request(path))).find((r: { id: string }) => r.id === candidate.id).status).toBe(
        "applied",
      );
      await result(request(proposal + "/rollback", {}));
      expect((await result(request(path))).find((r: { id: string }) => r.id === candidate.id).status).toBe(
        "rejected",
      );
    }, 45000);
  },
);
