import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { processDiff } from "@prodspan/comp-intel";
import { chQuery, withWorkspace, getAttributionRollups } from "@prodspan/db";
import type { ApiHooks } from "@prodspan/domain";
import { compilePql } from "@prodspan/query-lang";
import { decrypt, encrypt } from "@prodspan/security";
import { Worker } from "bullmq";
import Fastify from "fastify";
import { expect, it, vi } from "vitest";
import { inspectPressure, recordWrite } from "./pressure.js";
import { administrative, chAdmin } from "../../db/src/management.ts";
import {
  type Batch,
  evaluateRules,
  flush,
  ingestQueue,
  prefix,
  queueName,
  redis,
  redisConfig,
  registerEngineRoutes,
  registerAttribution,
} from "./index.js";

// Run only on a disposable test stack. Tenant, user and job IDs are generated per run.
it.runIf(process.env.PRODSPAN_ENGINE_INTEGRATION === "true")(
  "ingests and replays real signals, rules and manual clips",
  async () => {
    const ws = randomUUID(),
      user = randomUUID(),
      surface = randomUUID();
    const app = Fastify();
    app.removeContentTypeParser("application/json");
    app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
      req.rawBody = Buffer.from(body);
      done(null, JSON.parse(body.toString()));
    });
    app.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "buffer" },
      (req, body, done) => {
        req.rawBody = Buffer.from(body);
        done(null, Object.fromEntries(new URLSearchParams(body.toString())));
      },
    );
    const artifacts = await mkdtemp(resolve(".test-artifacts-"));
    vi.stubEnv("ARTIFACT_DIR", artifacts);
    vi.stubEnv("PRODSPAN_VAULT_KEY", randomBytes(32).toString("base64"));
    await administrative(async (db) => {
      await db.query(
        "INSERT INTO users(id,email,full_name,password_hash) VALUES($1,$2,'Test Owner','disabled')",
        [user, user + "@example.test"],
      );
      await db.query("INSERT INTO workspaces(id,name,slug) VALUES($1,'Live fixture',$2)", [
        ws,
        "engine-" + ws,
      ]);
      await db.query("INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'owner')", [
        ws,
        user,
      ]);
      await db.query(
        "INSERT INTO product_surfaces(id,workspace_id,slug,name) VALUES($1,$2,'checkout','Checkout')",
        [surface, ws],
      );
    });
    let surface_allowlist: string[] | undefined;
    const hooks: ApiHooks = {
      auth: () => ({ workspace_id: ws, user_id: user, role: "owner", surface_allowlist }),
      encrypt,
      decrypt,
      audit: async () => {},
      propose: async (_, input) => input,
    };
    registerEngineRoutes(app, hooks);
    registerAttribution(app, hooks.auth);
    const worker = new Worker<Batch>(queueName, (job) => flush(job.data), {
      connection: redisConfig(),
      prefix,
    });
    async function post(url: string, payload: object) {
      const res = await app.inject({ method: "POST", url, payload });
      expect(res.statusCode, res.body).toBeLessThan(300);
      return res.json();
    }
    const flushed = () =>
      new Promise<void>((resolve, reject) => {
        const failed = (_: unknown, e: Error) => {
          worker.off("completed", completed);
          reject(e);
        };
        const completed = () => {
          worker.off("failed", failed);
          resolve();
        };
        worker.once("completed", completed);
        worker.once("failed", failed);
      });
    try {
      const done = flushed();
      const body = {
        format: "csv",
        surface_slug: "checkout",
        content:
          "title,body,account_id,arr\nSSO failure,Login alice@example.org,acme,48000\nOkta looping,SSO problem,acme,48000",
      };
      expect((await post("/v1/ingest/import", body)).accepted).toBe(2);
      await done;
      expect((await post("/v1/ingest/import", body)).deduplicated).toBe(2);
      const records = await withWorkspace(
        ws,
        async (db) => (await db.query("SELECT * FROM clustered_issues")).rows,
      );
      expect(records).toHaveLength(1);
      expect(records[0].signal_count).toBe(2);
      expect(Number(records[0].arr_at_risk_usd)).toBe(48000);
      expect(
        await withWorkspace(ws, (db) =>
          db.query("SELECT source_id FROM feedback_embeddings").then((r) => r.rowCount),
        ),
      ).toBe(2);
      const autocomplete = "/v1/signals/autocomplete?field=surface&prefix=check";
      expect((await app.inject(autocomplete)).json()[0].value).toBe("checkout");
      surface_allowlist = [randomUUID()];
      expect((await app.inject(autocomplete)).json()).toEqual([]);
      surface_allowlist = undefined;
      const q = compilePql(
        "surface:checkout arr:>=5k severity:>=info -status:resolved (type:feedback OR type:friction)",
        ws,
      );
      const raw = await chQuery("SELECT body FROM product_signals WHERE " + q.where, q.params);
      expect(raw).toHaveLength(2);
      expect(JSON.stringify(raw)).not.toContain("alice@example.org");
      const rule = {
        name: "SSO threshold",
        rule_type: "threshold_ratio",
        pql_query: "surface:checkout",
        evaluation_delay_sec: 0,
        for_duration_sec: 0,
        condition: { metric: "signal_count", critical_threshold: 1, comparator: "gte" },
      };
      const stored = await post("/v1/rules", rule);
      expect((await post("/v1/rules/" + stored.id + "/auto-tune", {})).tainted_context_warning).toBe(true);
      for (const metric of [
        "signal_count",
        "funnel_conversion_rate",
        "ai_gross_margin_pct",
        "p95_latency_ms",
        "affected_arr_usd",
      ]) {
        const result = await post("/v1/rules/preview", {
          rule_draft: { ...rule, condition: { ...rule.condition, metric } },
        });
        expect(result.evaluated_points).toBe(720);
        if (metric === "signal_count") expect(result.series.at(-1).value).toBe(2);
      }
      for (const type of ["competitor_trigger", "bet_outcome_guardrail", "anomaly_burst"]) {
        const result = await post("/v1/rules/preview", { rule_draft: { ...rule, rule_type: type } });
        expect(result.evaluated_points).toBe(720);
      }
      const grouped = await post("/v1/rules/preview", {
        rule_draft: {
          ...rule,
          condition: {
            ...rule.condition,
            group_by: ["surface_id", "segment"],
            denominator_pql: "surface:checkout",
          },
        },
      });
      expect(grouped.groups[0].group_key).toEqual({ surface_id: surface, segment: "enterprise" });
      expect(grouped.series.at(-1).value).toBe(100);
      await evaluateRules(ws);
      const alerts = (await app.inject("/v1/alerts")).json();
      expect(alerts).toHaveLength(1);
      expect(alerts[0].enrichment.affected_arr_usd).toBe(48000);
      expect((await app.inject("/v1/alerts?status=resolved")).json()).toEqual([]);
      const secret = randomBytes(24).toString("hex");
      const slack = await post("/v1/alert-channels", {
        name: "Interactive",
        provider: "slack",
        config: {
          token: "test-token",
          channel: "C01",
          signing_secret: secret,
          slack_team_id: "T01",
          actors: { U01: user },
        },
      });
      expect(JSON.stringify(slack)).not.toContain(secret);
      const ref = { workspace: ws, channel: slack.id, alert: alerts[0].id };
      const callback = (action_id: string, actor = "U01", age = 0) => {
        const payload = new URLSearchParams({
          payload: JSON.stringify({
            type: "block_actions",
            team: { id: "T01" },
            user: { id: actor },
            channel: { id: "C01" },
            message: { ts: "12.345" },
            actions: [{ action_id, value: JSON.stringify(ref) }],
          }),
        }).toString();
        const seconds = String(Math.floor(Date.now() / 1000) - age);
        return app.inject({
          method: "POST",
          url: "/v1/integrations/slack/actions",
          payload,
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "x-slack-request-timestamp": seconds,
            "x-slack-signature":
              "v0=" +
              createHmac("sha256", secret)
                .update("v0:" + seconds + ":" + payload)
                .digest("hex"),
          },
        });
      };
      expect((await callback("ack_alert", "U01", 301)).statusCode).toBe(401);
      expect((await callback("ack_alert", "U02")).statusCode).toBe(403);
      expect((await callback("ack_alert")).statusCode).toBe(403);
      await withWorkspace(ws, (db) =>
        db.query("UPDATE alert_events SET external_refs=$2 WHERE id=$1", [
          ref.alert,
          { [slack.id]: { channel: "C01", ts: "12.345" } },
        ]),
      );
      expect((await callback("ack_alert")).json().text).toContain("ACKNOWLEDGED");
      expect((await post("/v1/alerts/" + alerts[0].id + "/ack", {})).status).toBe("acknowledged");
      for (let n = 0; n < 2; n++)
        expect((await callback("snooze_rule_24h")).json().text).toContain("SNOOZED");
      expect(
        await withWorkspace(ws, (db) =>
          db.query("SELECT id FROM maintenance_windows").then((r) => r.rowCount),
        ),
      ).toBe(1);
      expect((await callback("resolve_alert")).json().text).toContain("RESOLVED");
      expect((await post("/v1/alerts/" + alerts[0].id + "/resolve", {})).status).toBe("resolved");
      const credential = "vendor-secret-" + randomUUID();
      const channel = await post("/v1/alert-channels", {
        name: "Ops",
        provider: "webhook",
        config: { url: "https://example.org", secret: credential },
      });
      expect(JSON.stringify(channel)).not.toContain(credential);
      const connector = await post("/v1/connectors", {
        name: "Issues",
        provider: "github",
        credentials: credential,
        config: { repos: ["org/repo"] },
      });
      expect(connector.webhook_secret).toHaveLength(64);
      const details = await app.inject("/v1/connectors/" + connector.id);
      expect(details.body).not.toContain(credential);
      expect(details.body).not.toContain(connector.webhook_secret);
      expect(details.json()).toMatchObject({
        has_credentials: true,
        last_webhook_at: null,
        last_webhook_accepted: null,
      });
      const attributes = Object.entries({
        "prodspan.surface": "checkout",
        "gen_ai.request.model": "mock-model",
        "prodspan.cost_usd": "1.25",
        "prodspan.eval.passed": "false",
      }).map(([key, value]) => ({ key, value: { stringValue: value } }));
      const ai = flushed();
      expect(
        await post("/v1/ingest/otlp/v1/traces", {
          resourceSpans: [{ scopeSpans: [{ spans: [{ name: "AI checkout", attributes }] }] }],
        }),
      ).toEqual({});
      await ai;
      const trace = await chQuery(
        "SELECT trace_id,toFloat64(cost_usd) AS cost,eval_passed FROM ai_eval_traces WHERE workspace_id={ws:UUID}",
        { ws },
      );
      expect(trace[0]).toMatchObject({ cost: 1.25, eval_passed: 0 });
      expect(trace[0]?.trace_id).toHaveLength(32);
      const ungraded = flushed();
      await post("/v1/ingest/otlp/v1/traces", {
        resourceSpans: [
          { scopeSpans: [{ spans: [{ name: "AI ungraded", attributes: attributes.slice(0, -1) }] }] },
        ],
      });
      await ungraded;
      expect(
        await chQuery(
          "SELECT eval_passed,eval_score FROM ai_eval_traces WHERE workspace_id={ws:UUID} AND eval_passed IS NULL",
          { ws },
        ),
      ).toEqual([{ eval_passed: null, eval_score: null }]);
      const rejected = await app.inject({
        method: "POST",
        url: "/v1/ingest/signals",
        payload: { password: credential },
      });
      expect(rejected.statusCode).toBe(400);
      const dlq = (await app.inject("/v1/ingest/dlq")).json();
      expect(dlq[0].error_code).toBe("INVALID_SIGNAL");
      expect(JSON.stringify(dlq)).not.toContain(credential);
      const replacement = {
        signal_id: randomUUID(),
        schema_version: "ops/v1",
        title: "Corrected",
        signal_category: "quantitative",
        facet_type: "adoption",
        source: "sdk_ts",
        signal_type: "feature_adoption",
        timestamp: new Date().toISOString(),
        surface_slug: "checkout",
      };
      const replayed = flushed();
      await post("/v1/ingest/dlq/" + dlq[0].id + "/replay", { patched_payload: replacement });
      await replayed;
      expect((await app.inject("/v1/ingest/dlq")).json()).toHaveLength(0);
      surface_allowlist = [surface];
      for (const payload of [
        { ...replacement, surface_slug: undefined },
        { ...replacement, surface_id: randomUUID() },
        { ...replacement, surface_id: surface, surface_slug: "other" },
      ]) {
        expect((await app.inject({ method: "POST", url: "/v1/ingest/signals", payload })).statusCode).toBe(
          403,
        );
      }
      const same = flushed();
      const second = { ...replacement, signal_id: randomUUID() };
      const request = {
        method: "POST" as const,
        url: "/v1/ingest/signals",
        payload: second,
        headers: { "idempotency-key": randomUUID() },
      };
      const receipts = await Promise.all([app.inject(request), app.inject(request)]);
      await same;
      expect(receipts[0]!.json().batch_id).toEqual(receipts[1]!.json().batch_id);
      expect((await app.inject({ ...request, payload: replacement })).statusCode).toBe(409);
      surface_allowlist = undefined;
      // Every item has a distinct event UUID and title. Mix changing scalar
      // dimensions, nested actor objects, malformed and foreign-tenant rows.
      const mixed = Array.from({ length: 100 }, (_, i) => ({
        ...replacement,
        signal_id: randomUUID(),
        title: "Distinct item " + i,
        ...(i % 3 === 0
          ? {
              actor: { account_id: "acct-" + i, account_arr: 1000 + i },
              metrics: { latency_ms: 25 + i },
              attributes: { label: "tag-" + i },
            }
          : {}),
      }));
      const incoming = {
        signals: [
          ...mixed,
          { ...replacement, signal_id: randomUUID(), title: "Bearer privatevalue" },
          { ...replacement, signal_id: randomUUID(), workspace_id: randomUUID() },
          { ...replacement, signal_id: randomUUID(), title: "" },
          { ...replacement, signal_id: randomUUID(), timestamp: "2099-01-01T00:00:00Z" },
          { ...replacement, signal_id: "bad" },
        ],
      };
      const many = flushed();
      const waitKey = ingestQueue().toKey("wait");
      await worker.pause();
      const prior = (await inspectPressure(redis(), waitKey)).pending;
      const receipt = await post("/v1/ingest/signals", incoming);
      expect((await inspectPressure(redis(), waitKey)).pending).toBe(prior + 101);
      await worker.resume();
      expect(receipt).toMatchObject({ accepted: 101, rejected: 4 });
      expect(receipt.errors.map((e: { index: number }) => e.index)).toEqual([101, 102, 103, 104]);
      await many;
      expect((await inspectPressure(redis(), waitKey)).pending).toBe(prior);
      const inserted = await chQuery(
        "SELECT signal_id,title,account_id,latency_ms,attributes['label'] AS label FROM product_signals WHERE workspace_id={ws:UUID} AND signal_id IN {ids:Array(UUID)}",
        { ws, ids: mixed.map((r) => r.signal_id) },
      );
      const events = new Map(inserted.map((s) => [s.signal_id, s]));
      expect(events.size).toBe(100);
      mixed.forEach((row, i) =>
        expect(events.get(row.signal_id)).toMatchObject({
          title: row.title,
          account_id: i % 3 ? "" : "acct-" + i,
          latency_ms: i % 3 ? 0 : 25 + i,
          label: i % 3 ? "" : "tag-" + i,
        }),
      );
      expect(
        await chQuery(
          "SELECT title FROM product_signals WHERE workspace_id={ws:UUID} AND title='[REDACTED_SECRET]'",
          { ws },
        ),
      ).toHaveLength(1);
      const variable = Array.from({ length: 4 }, (_, i) => ({
        ...replacement,
        signal_id: randomUUID(),
        title: "Variable " + i,
        actor: { account_id: i === 1 ? "alice@example.com" : "acct-" + i, account_arr: 100 + i },
        metrics: { latency_ms: i === 2 ? 1e39 : 200 + i },
      }));
      variable[3]!.actor.account_arr = -1;
      const doneVariable = flushed();
      const variableReceipt = await post("/v1/ingest/signals", { signals: variable });
      expect(variableReceipt).toMatchObject({ accepted: 2, rejected: 2 });
      await doneVariable;
      const variableData = await chQuery<{ account_id: string; latency_ms: number }>(
        "SELECT account_id,latency_ms FROM product_signals WHERE workspace_id={ws:UUID} AND signal_id IN {ids:Array(UUID)} ORDER BY title",
        { ws, ids: variable.map((row) => row.signal_id) },
      );
      expect(variableData).toEqual([
        { account_id: "acct-0", latency_ms: 200 },
        { account_id: expect.stringMatching(/^\[EMAIL_/), latency_ms: 201 },
      ]);
      const pressure = ingestQueue().toKey("wait") + ":pressure";
      await redis().set(pressure, "red", "EX", 5);
      try {
        const blocked = await app.inject({
          method: "POST",
          url: "/v1/ingest/signals",
          payload: { ...replacement, signal_id: randomUUID() },
        });
        expect(blocked.statusCode).toBe(429);
        expect(Number(blocked.headers["retry-after"])).toBeGreaterThanOrEqual(5);
      } finally {
        await redis().del(pressure);
      }
      const comp = await post("/v1/competitors", {
        name: "Test Vendor",
        website_url: "https://example.org",
        tracked_surface_ids: [surface],
      });
      expect(comp.tracked_surface_ids).toEqual([surface]);
      const clip = await post("/v1/competitors/" + comp.id + "/teardowns", { notes: "Independent clip" });
      const artifact = await app.inject("/v1/competitors/snapshots/" + clip.snapshot_id + "/artifact");
      expect(artifact.body).toBe("Independent clip");
      const changed = await post("/v1/competitors/" + comp.id + "/teardowns", {
        notes: "New feature includes SAML authentication.",
      });
      const evidence = flushed();
      const churn = {
        ...replacement,
        signal_id: randomUUID(),
        signal_category: "qualitative",
        signal_type: "churn_reason",
        facet_type: "churn",
        actor: { account_id: "acme", account_arr: 48000 },
        title: "Switch to Test Vendor",
      };
      const overlap = {
        ...churn,
        signal_id: randomUUID(),
        signal_type: "support_ticket",
        facet_type: "feedback",
        title: "New feature includes SAML authentication.",
        actor: { account_id: "beta", account_arr: 4000 },
      };
      await post("/v1/ingest/signals", { signals: [churn, overlap] });
      await evidence;
      const diff = { workspace: ws, snapshot: changed.snapshot_id, previous: clip.snapshot_id };
      await processDiff(diff, hooks);
      await processDiff(diff, hooks);
      const differences = (await app.inject("/v1/competitors/diffs")).json();
      expect(differences).toHaveLength(1);
      expect(Number(differences[0].direct_competitor_arr_usd)).toBe(48000);
      expect(Number(differences[0].thematic_overlap_arr_usd)).toBe(4000);
      expect(differences[0].evidence_quotes[0]).toMatchObject({ verified_exact_match: true, side: "after" });
      expect(differences[0].surface_id).toBe(surface);
      const path = "/v1/competitors/diffs/" + differences[0].id + "/counter-opportunity";
      const promotion = await post(path, { create_gap_issue: true });
      expect(promotion.promoted_issue_id).toBeTruthy();
      expect((await post(path, { create_gap_issue: true })).id).toBe(promotion.id);
      expect(promotion.node_kind).toBe("opportunity");
      // Completion depends on the number of persisted records, independent of batch boundaries.
      const large = [
        "Label,facet_type,signal_type",
        ...Array.from({ length: 1001 }, (_, i) => "Adoption " + i + ",adoption,feature_adoption"),
      ].join("\n");
      let imported = 0;
      const batches = new Promise<void>((resolve, reject) => {
        worker.on("completed", (job) => {
          if (job.data.workspace === ws) imported += job.data.signals.length;
          if (imported === 1001) resolve();
        });
        worker.once("failed", (_, e) => reject(e));
      });
      expect(
        (await post("/v1/ingest/import", { format: "csv", content: large, mapping: { title: "Label" } }))
          .accepted,
      ).toBe(1001);
      await batches;
      const count = await chQuery(
        "SELECT count() AS n FROM product_signals WHERE workspace_id={ws:UUID} AND startsWith(title,'Adoption ')",
        { ws },
      );
      expect(Number(count[0]?.n)).toBe(1001);
      const shipped = new Date(Date.now() - 2 * 3600000);
      const bet = await withWorkspace(
        ws,
        async (db) =>
          (
            await db.query(
              "INSERT INTO strategic_bets(workspace_id,bet_code,surface_id,title,status,shipped_at) VALUES($1,'BET-010',$2,'Fast checkout','shipped',$3) RETURNING id",
              [ws, surface, shipped],
            )
          ).rows[0],
      );
      const telemetry = flushed();
      await post("/v1/ingest/signals", {
        signals: [100, 150].map((latency, i) => ({
          ...replacement,
          signal_id: randomUUID(),
          timestamp: new Date(Date.now() - (i ? 25 : 240) * 60000).toISOString(),
          metrics: { latency_ms: latency },
          attributes: { test_scope: "guardrail" },
        })),
      });
      await telemetry;
      const preview = await post("/v1/rules/preview", {
        lookback_days: 1,
        resolution_sec: 900,
        rule_draft: {
          ...rule,
          rule_type: "bet_outcome_guardrail",
          linked_bet_id: bet.id,
          condition: {
            continuous_guardrails: [
              {
                name: "Checkout latency",
                metric: "p95_latency_ms",
                pql_query: "attr.test_scope:guardrail",
                max_regression_pct: 10,
                for_duration_sec: 0,
              },
            ],
          },
        },
      });
      expect(preview.groups[0].group_key).toMatchObject({ bet_id: bet.id, surface_id: surface });
      expect(preview.incidents[0].severity).toBe("critical");
      const campaign = randomUUID();
      await withWorkspace(ws, (db) =>
        db.query(
          `
        WITH plan AS (
          INSERT INTO gtm_launch_blueprints(workspace_id,target_entity_type,target_entity_id,title,
            product_weight_pct,distribution_weight_pct,primary_gtm_motion)
          VALUES($1,'strategic_bet',$2,'Trial pipeline',20,80,'clip_farming_ugc') RETURNING id
        )
        INSERT INTO gtm_channel_campaigns(id,workspace_id,blueprint_id,channel_type,campaign_name,utm_campaign)
        SELECT $3,$1,id,'clip_farming_ugc','Trial wave','trial' FROM plan`,
          [ws, bet.id, campaign],
        ),
      );
      const source = {
        campaign_id: campaign,
        surface_id: surface,
        timestamp: new Date(Date.now() - 5000).toISOString(),
      };
      const uid = "usr_" + "b".repeat(32);
      const funnel = { ...source, user_id_hash: uid, signal_type: "acquisition_funnel_drop" };
      const attribution = {
        batch_id: randomUUID(),
        events: [
          {
            ...source,
            signal_type: "gtm_campaign_metric",
            impressions: 1200,
            clicks: 24,
            spend_usd: 27,
            bounty_payout_usd: 3,
          },
          { ...funnel, funnel_step: "signup_completed", hdyhau_source: "video" },
          { ...funnel, funnel_step: "paid_converted", account_arr_usd: 228 },
          {
            ...source,
            signal_type: "viral_referral_event",
            referrer_actor_hash: uid,
            referral_mechanic: "public_embed",
            invites_sent: 2,
            invitee_signups: 1,
          },
        ],
      };
      const url = "/v1/gtm/ingest/attribution";
      surface_allowlist = [randomUUID()];
      expect((await app.inject({ method: "POST", url, payload: attribution })).statusCode).toBe(403);
      // Permission to write an event on another surface cannot grant
      // access to the checkout campaign linked to this strategic bet.
      const other = randomUUID();
      await withWorkspace(ws, (db) =>
        db.query("INSERT INTO product_surfaces(id,workspace_id,slug,name) VALUES($1,$2,'upsell','Upsell')", [
          other,
          ws,
        ]),
      );
      surface_allowlist = [other];
      expect(
        (
          await app.inject({
            method: "POST",
            url,
            payload: {
              events: [{ ...attribution.events[0], surface_id: other }],
            },
          })
        ).statusCode,
      ).toBe(403);
      surface_allowlist = [surface];
      const reported = flushed();
      const accepted = await post(url, attribution);
      expect(accepted.accepted).toBe(4);
      await reported;
      expect(await post(url, attribution)).toEqual(accepted);
      expect(await post(url, { ...attribution, batch_id: randomUUID() })).toMatchObject({
        accepted: 0,
        deduplicated: 4,
      });
      surface_allowlist = undefined;
      const reports = await getAttributionRollups(ws, { surfaceId: surface, campaignIds: [campaign] });
      expect(reports).toMatchObject([
        {
          campaign_id: campaign,
          impressions: 1200,
          clicks: 24,
          signups: 1,
          hdyhau_signups: 1,
          paid_conversions: 1,
          attributed_arr_usd: 228,
          total_spend_usd: 30,
          effective_cac_usd: 30,
          viral_k_factor: 1,
        },
      ]);
      expect(await getAttributionRollups(ws, { surfaceId: randomUUID() })).toEqual([]);
      expect(await getAttributionRollups(ws, { days: 7, offsetDays: 7, campaignIds: [campaign] })).toEqual(
        [],
      );
      const visitor = flushed();
      await post(url, {
        events: [
          {
            ...funnel,
            user_id_hash: "usr_" + "9".repeat(32),
            funnel_step: "signup_completed",
            dropoff_flag: 1,
          },
          {
            ...source,
            campaign_id: undefined,
            utm_campaign: "trial",
            signal_type: "gtm_campaign_metric",
            clicks: 1,
          },
        ],
      });
      await visitor;
      const saved = await withWorkspace(
        ws,
        async (db) =>
          (
            await db.query(
              "SELECT impressions,clicks,spend_usd,effective_cac_usd,signups,paid_conversions,viral_k_factor FROM gtm_channel_campaigns WHERE id=$1",
              [campaign],
            )
          ).rows[0],
      );
      expect(saved).toMatchObject({
        impressions: "1200",
        clicks: "25",
        spend_usd: "30.00",
        effective_cac_usd: "30.00",
        signups: 1,
        paid_conversions: 1,
        viral_k_factor: "1.0000",
      });
      expect(preview.series.find((s: { value: number }) => s.value === 150).baseline).toBe(100);
      const deliver = (data: object, key: string, requestId?: string) => {
        const payload = JSON.stringify(data);
        return app.inject({
          method: "POST",
          url: connector.webhook_url,
          payload,
          headers: {
            "content-type": "application/json",
            ...(requestId ? { "idempotency-key": requestId } : {}),
            "x-hub-signature-256": "sha256=" + createHmac("sha256", key).update(payload).digest("hex"),
          },
        });
      };
      const issue = { issue: { id: 1, title: "Playback freezes", updated_at: new Date().toISOString() } };
      const status = async () => (await app.inject("/v1/connectors/" + connector.id)).json();
      expect((await deliver(issue, "invalid")).statusCode).toBe(401);
      expect((await deliver({ zen: "ping" }, connector.webhook_secret)).json().accepted).toBe(0);
      expect((await status()).last_webhook_at).toBeNull();
      const delivered = flushed();
      const deliveryId = randomUUID();
      expect((await deliver(issue, connector.webhook_secret, deliveryId)).json().accepted).toBe(1);
      await delivered;
      const scope = compilePql("attr.provenance.connector_id:" + connector.id, ws);
      const scoped = await chQuery("SELECT title FROM product_signals WHERE " + scope.where, scope.params);
      expect(scoped).toEqual([{ title: "Playback freezes" }]);
      const verified = await status();
      expect(verified).toMatchObject({
        last_webhook_at: expect.any(String),
        last_webhook_accepted: 1,
        last_synced_at: null,
      });
      expect((await deliver(issue, connector.webhook_secret)).json().accepted).toBe(0);
      expect((await status()).last_webhook_at).toBe(verified.last_webhook_at);
      const patch = async (payload: object) => {
        const response = await app.inject({
          method: "PATCH",
          url: "/v1/connectors/" + connector.id,
          payload,
        });
        expect(response.statusCode, response.body).toBe(200);
        return response.json();
      };
      const checkpoint = () =>
        withWorkspace(ws, (db) =>
          db.query("UPDATE connectors SET last_synced_at=now(),sync_cursor=$2 WHERE id=$1", [
            connector.id,
            { since: new Date().toISOString() },
          ]),
        );
      await checkpoint();
      expect(await patch({ config: { repos: ["org/repo"], poll_interval_sec: 900 } })).toMatchObject({
        last_webhook_at: verified.last_webhook_at,
        last_synced_at: expect.any(String),
      });
      expect(await patch({ credentials: randomUUID() })).toMatchObject({
        last_webhook_at: verified.last_webhook_at,
        last_synced_at: null,
      });
      await checkpoint();
      expect(await patch({ config: { repos: ["org/other"] } })).toMatchObject({
        last_webhook_at: null,
        last_webhook_accepted: null,
        last_synced_at: null,
      });
      const internal = await withWorkspace(ws, (db) =>
        db.query("SELECT last_webhook_batch_id,sync_cursor FROM connectors WHERE id=$1", [connector.id]),
      );
      expect(internal.rows[0]).toMatchObject({ last_webhook_batch_id: null, sync_cursor: {} });
      expect((await deliver(issue, connector.webhook_secret, deliveryId)).json().accepted).toBe(1);
      expect((await status()).last_webhook_at).toBeNull();
      const updated = flushed();
      expect(
        (await deliver({ issue: { ...issue.issue, id: 2 } }, connector.webhook_secret)).json().accepted,
      ).toBe(1);
      await updated;
      expect((await status()).last_webhook_at).toEqual(expect.any(String));
      const rotated = await patch({ webhook_secret: randomBytes(32).toString("hex") });
      expect(rotated).toMatchObject({ last_webhook_at: null, last_webhook_accepted: null });
      expect((await deliver(issue, connector.webhook_secret)).statusCode).toBe(401);
      for (const path of [
        "/v1/competitors",
        "/v1/competitors/" + comp.id,
        "/v1/competitors/matrix",
        "/v1/competitors/diffs",
        "/v1/rules",
        "/v1/alerts",
        "/v1/signals/autocomplete?field=surface",
      ]) {
        const res = await app.inject(path);
        expect(res.statusCode, res.body).toBe(200);
      }
    } finally {
      await worker.close();
      await app.close();
      vi.unstubAllEnvs();
      await rm(artifacts, { force: true, recursive: true });
      await administrative(async (db) => {
        await db.query("DELETE FROM competitor_diffs WHERE workspace_id=$1", [ws]);
        await db.query("DELETE FROM workspaces WHERE id=$1", [ws]);
        await db.query("DELETE FROM users WHERE id=$1", [user]);
      });
      for (const table of [
        "product_signals",
        "ai_eval_traces",
        "surface_metrics_1m",
        "surface_metrics_1h",
        "signal_facets_1h",
        "ai_eval_rollups_1h",
      ]) {
        if (
          Number(
            (await chQuery("SELECT count() AS n FROM " + table + " WHERE workspace_id={ws:UUID}", { ws }))[0]
              ?.n,
          )
        )
          await chAdmin(
            "ALTER TABLE prodspan." +
              table +
              " DELETE WHERE workspace_id={ws:UUID} SETTINGS mutations_sync=2",
            { ws },
          );
      }
    }
  },
  60000,
);

it.runIf(process.env.PRODSPAN_ENGINE_INTEGRATION === "true")(
  "uses ClickHouse latency and live reservations for admission recovery",
  async () => {
    const wait = "prodspan:test:wait:" + randomUUID();
    const p = wait + ":pressure";
    const db = redis();
    const inspect = async () => {
      await db.del(p);
      return inspectPressure(db, wait);
    };
    try {
      await db.zadd(wait + ":pending", 1, "expired", Math.ceil(Date.now() / 1000) + 300, "reserved");
      for (let i = 0; i < 18; i++) await recordWrite(db, wait, 32);
      await recordWrite(db, wait, 1600);
      await recordWrite(db, wait, 2400);
      expect(await inspect()).toEqual({ pending: 1, level: "yellow", p95: 1600 });
      await db.del(p + ":writes");
      await recordWrite(db, wait, 16);
      expect((await inspect()).level).toBe("yellow");
      expect(await db.ttl(p + ":yellow")).toBeGreaterThan(50);
      await db.del(p + ":yellow");
      expect((await inspect()).level).toBe("green");
      await db.eval(
        "for i=1,80000 do redis.call('ZADD',KEYS[1],ARGV[1],i) end",
        1,
        wait + ":pending",
        Math.ceil(Date.now() / 1000) + 300,
      );
      expect(await inspect()).toMatchObject({ pending: 80001, level: "red" });
      await db.del(wait + ":pending");
      expect((await inspect()).level).toBe("red");
      expect(await db.ttl(p + ":red")).toBeGreaterThan(20);
      await db.del(p + ":red");
      expect((await inspect()).level).toBe("yellow");
    } finally {
      await db.del(wait + ":pending", p, p + ":p95", p + ":red", p + ":yellow", p + ":state", p + ":writes");
    }
  },
);
