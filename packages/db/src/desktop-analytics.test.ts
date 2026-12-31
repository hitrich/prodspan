import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { closeDesktopAnalytics } from "./desktop-analytics.ts";
import { Queue, Worker } from "./desktop-jobs.ts";
import Redis from "./desktop-redis.ts";
import { chInsert, chQuery, eraseSignals, getAttributionRollups } from "./index.ts";

const ws = "01950000-0000-7000-8000-000000000001";
const surface = "01950000-0000-7000-8000-000000000002";
const base = {
  workspace_id: ws,
  surface_id: surface,
  timestamp: new Date(Date.now() - 60000).toISOString(),
  user_id: "user",
  account_id: "team",
  signal_id: "a",
  source: "csv",
  modality: "qualitative",
  severity: "high",
};
let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "prodspan-analytics-"));
  vi.stubEnv("PRODSPAN_DESKTOP", "true");
  vi.stubEnv("PRODSPAN_DESKTOP_DATA", directory);
});
afterEach(() => {
  closeDesktopAnalytics();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

test("a local import survives reopening, scopes evidence to the workspace, and erases the user's signals", async () => {
  const rows = [base, { ...base, signal_id: "b", account_id: "other" }, { ...base, workspace_id: surface }];
  await chInsert("product_signals", rows);
  await chInsert("product_signals", rows);
  closeDesktopAnalytics();
  expect(
    await chQuery(
      "SELECT signal_id FROM product_signals WHERE workspace_id={ws:UUID} AND signal_id IN {ids:Array(UUID)} ORDER BY signal_id LIMIT 1 BY signal_id",
      { ws, ids: ["a", "b"] },
    ),
  ).toEqual([{ signal_id: "a" }, { signal_id: "b" }]);
  expect(
    await chQuery(
      "SELECT count() AS n,uniqExactIf(account_id,account_id!='') AS accounts,countIf(modality='qualitative') AS qualitative FROM product_signals WHERE workspace_id={ws:UUID}",
      { ws },
    ),
  ).toEqual([{ n: 2, accounts: 2, qualitative: 2 }]);
  expect(
    await chQuery("SELECT sum(signal_count) AS n FROM surface_metrics_1h WHERE workspace_id={ws:UUID}", {
      ws,
    }),
  ).toEqual([{ n: 2 }]);
  await eraseSignals(ws, "user");
  expect(await chQuery("SELECT workspace_id FROM product_signals")).toEqual([{ workspace_id: surface }]);
});

test("judge calibration excludes ungraded traces and reads the persisted trial groups", async () => {
  await chInsert(
    "ai_eval_traces",
    [1, 0, null, 1].map((eval_passed, i) => ({
      ...base,
      eval_passed,
      trace_id: "trace-" + i,
      attributes: { "prodspan.origin": i === 0 ? "synthetic" : "real" },
      task_run_group_id: "experiment",
    })),
  );
  const [row] = await chQuery(
    "SELECT avgOrNull(eval_passed) AS observed FROM ai_eval_traces FINAL WHERE workspace_id={ws:UUID} AND timestamp>=now()-INTERVAL 30 DAY",
    { ws },
  );
  expect(row?.observed).toBeCloseTo(2 / 3);
  expect(
    await chQuery(
      "SELECT attributes['prodspan.origin'] AS origin FROM ai_eval_traces WHERE match(attributes[{field:String}],{pattern:String})",
      { field: "prodspan.origin", pattern: "^syn" },
    ),
  ).toEqual([{ origin: "synthetic" }]);
  expect(
    await chQuery(
      "SELECT count(eval_passed) OVER g AS n,countIf(eval_passed=1) OVER g AS c FROM ai_eval_traces FINAL WINDOW g AS (PARTITION BY task_run_group_id) LIMIT 1",
    ),
  ).toEqual([{ n: 3, c: 2 }]);
  await eraseSignals(ws, "user");
  expect(await chQuery("SELECT count() AS n FROM ai_eval_traces")).toEqual([{ n: 0 }]);
});

test("facet limits are independent and attribution uses real campaign amounts and distinct buyers", async () => {
  const campaign = "seller's launch";
  const sale = {
    ...base,
    facet_type: "distribution",
    signal_type: "acquisition_funnel_drop",
    funnel_step: "paid_converted",
    attributes: { campaign_id: "one", utm_campaign: campaign },
  };
  await chInsert("product_signals", [
    sale,
    { ...sale, signal_id: "b" },
    {
      ...sale,
      signal_id: "c",
      signal_type: "gtm_campaign_metric",
      numeric_attributes: { spend_usd: 25, bounty_payout_usd: 5 },
    },
  ]);
  const counts = await chQuery(
    "SELECT * FROM (SELECT multiIf(grouping(severity)=0,'severity','source') AS field,multiIf(grouping(severity)=0,toString(severity),toString(source)) AS value,count() AS n FROM product_signals WHERE workspace_id={ws:UUID} GROUP BY GROUPING SETS ((severity),(source))) WHERE value!='' ORDER BY field,n DESC,value LIMIT 25 BY field",
    { ws },
  );
  expect(counts).toEqual([
    { field: "severity", value: "high", n: 3 },
    { field: "source", value: "csv", n: 3 },
  ]);
  expect(await getAttributionRollups(ws, { campaigns: [campaign] })).toMatchObject([
    { total_spend_usd: 30, paid_conversions: 1, effective_cac_usd: 30 },
  ]);
  expect(await getAttributionRollups(ws, { campaigns: ["' OR 1=1 --"] })).toEqual([]);
});

test("local ingestion waits for the real handler and cache claims are atomic", async () => {
  const queue = new Queue("ingest-signals", { prefix: "test" });
  const consumer = new Worker(
    "ingest-signals",
    async (job) => chInsert("product_signals", [job.data as object]),
    { prefix: "test" },
  );
  try {
    await queue.add("flush", base);
    expect(await chQuery("SELECT count() AS n FROM product_signals")).toEqual([{ n: 1 }]);
  } finally {
    await consumer.close();
    await queue.close();
  }
  const cache = new Redis();
  const key = "claim-" + directory;
  expect(await cache.set(key, "owner", "EX", 60, "NX")).toBe("OK");
  expect(await cache.set(key, "other", "EX", 60, "NX")).toBeNull();
  expect(await cache.getdel(key)).toBe("owner");
  expect(await cache.set(key, "other", "EX", 60, "XX")).toBeNull();
  await cache.multi().xadd(key, "1-0", "frame", "Hello").expire(key, 30).exec();
  expect(await cache.xrange(key, "1-0", "+", "COUNT", 1)).toEqual([["1-0", ["frame", "Hello"]]]);
  cache.disconnect();
});
