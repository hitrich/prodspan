import { randomUUID } from "node:crypto";
import { networkInterfaces } from "node:os";
import { isIP } from "node:net";
import { setTimeout as wait } from "node:timers/promises";

// Run this from a second machine, pointing at a dedicated disposable Acme instance.
// No production tokens or customer input are accepted.
if (process.env.PRODSPAN_BENCH_CONFIRM !== "acme-only") {
  throw new Error("Set PRODSPAN_BENCH_CONFIRM=acme-only to test a disposable demo.");
}
const target = new URL(process.env.BASE_URL);
const host = target.hostname.replace(/^\[|\]$/g, "");
const own = Object.values(networkInterfaces())
  .flat()
  .some((entry) => entry?.address === host);
if (
  !isIP(host) ||
  own ||
  /^(?:127\.|0\.0\.0\.0$|::1$)/.test(host) ||
  !["http:", "https:"].includes(target.protocol) ||
  target.username ||
  target.password
) {
  throw new Error("Use the test server's IP address on a different machine.");
}
const interval = Number(process.env.PRODSPAN_BENCH_INTERVAL_MS ?? 60);
if (!Number.isInteger(interval) || interval < 0 || interval > 5000)
  throw new Error("Use a request interval between 0 and 5000 ms.");
const extended = process.argv.includes("--extended");
let appMs;
async function call(path, payload, poll = false) {
  const res = await fetch(new URL(path, target), {
    method: payload ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: payload ? { "Content-Type": "application/json", Origin: target.origin } : {},
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (poll && res.status === 404) {
    await res.body?.cancel();
    return null;
  }
  if (!res.ok) throw new Error(path + " returned " + res.status);
  const timing = res.headers.get("server-timing")?.match(/(?:^|,\s*)(?:app|edge);dur=([\d.]+)/);
  appMs = timing ? Number(timing[1]) : undefined;
  return res.json();
}
const profile = await call("/v1/auth/me");
if (!profile.demo || profile.workspace_id !== "01950000-0000-7000-8000-000000000001" || profile.read_only)
  throw new Error("The target must be a writable, isolated Acme demo.");
const checks = [
  ["Overview summary", 25, () => call("/v1/overview/summary?from=now-7d&to=now"), (x) => x.active_users > 0],
  [
    "Signal explorer",
    150,
    () => call("/v1/signals/explore?from=now-30d&to=now&q=surface%3Asso-enterprise&limit=100"),
    (x) => x.histogram.length === 60 && x.signals.length === 100,
  ],
  [
    "Rule preview",
    220,
    () =>
      call("/v1/rules/preview", {
        lookback_days: 30,
        rule_draft: {
          name: "SSO threshold",
          rule_type: "threshold_ratio",
          pql_query: "surface:sso-enterprise",
          condition: { metric: "signal_count", critical_threshold: 10, comparator: "gte" },
        },
      }),
    (x) => x.evaluated_points === 720,
  ],
];
if (extended)
  checks.push(
    [
      "Surface health",
      25,
      () => call("/v1/surfaces?from=now-7d&to=now"),
      (x) => Array.isArray(x) && x.some((s) => s.health_score > 0),
    ],
    [
      "Attention feed",
      25,
      () => call("/v1/overview/attention-feed?from=now-7d&to=now"),
      (x) => Array.isArray(x) && x.length > 0,
    ],
    [
      "Autocomplete",
      35,
      () => call("/v1/signals/autocomplete?field=surface&prefix=sso"),
      (x) => Array.isArray(x) && x.some((f) => f.value === "sso-enterprise"),
    ],
    [
      "Waterfall",
      110,
      () => call("/v1/issues/01950000-0000-7000-8000-000000000101/waterfall"),
      (x) => x.evidence.length > 0 && x.timeline.length === 5,
    ],
  );
if (process.argv.includes("--ingest"))
  checks.push([
    "Ingest receipt",
    25,
    () =>
      call("/v1/ingest/signals", {
        signals: [
          {
            schema_version: "ops/v1",
            signal_id: randomUUID(),
            source: "sdk_ts",
            signal_category: "quantitative",
            signal_type: "feature_adoption",
            facet_type: "adoption",
            surface_slug: "onboarding",
            timestamp: new Date().toISOString(),
            title: "Synthetic acceptance check",
          },
        ],
      }),
    (x) => x.accepted === 1,
  ]);
if (extended && process.argv.includes("--ingest"))
  checks.push([
    "Ingest batch of 100",
    25,
    () =>
      call("/v1/ingest/signals", {
        signals: Array.from({ length: 100 }, (_, idx) => ({
          schema_version: "ops/v1",
          signal_id: randomUUID(),
          source: "sdk_ts",
          signal_category: "quantitative",
          signal_type: "feature_adoption",
          facet_type: "adoption",
          surface_slug: "onboarding",
          timestamp: new Date().toISOString(),
          title: "Synthetic batch acceptance check " + idx,
          actor: { account_id: "demo-" + idx, account_arr: 1000 + idx },
          metrics: { latency_ms: idx + 1 },
        })),
      }),
    (x) => x.accepted === 100 && x.rejected === 0,
  ]);
// A bounded write run. Validate eventual persistence with the Explorer's total,
// including any tail of queued work after the last HTTP acknowledgement.
if (process.argv.includes("--throughput") || process.argv.includes("--burst")) {
  if (process.argv.includes("--pipeline")) throw Error("Run throughput and pipeline checks separately");
  const burst = process.argv.includes("--burst");
  const batches = burst ? 30 : 120;
  const parallel = burst ? 6 : 3;
  const budget = burst ? 15000 : 5000;
  const tag = "bench" + randomUUID().slice(0, 8);
  const started = performance.now();
  let next = 0,
    accepted = 0;
  const times = [];
  const writer = async () => {
    while (next < batches) {
      const batch = next++;
      const due = started + (burst ? 0 : batch * 150);
      if (due > performance.now()) await wait(due - performance.now());
      const timestamp = new Date().toISOString();
      const signals = Array.from({ length: 1000 }, (_, i) => ({
        schema_version: "ops/v1",
        signal_id: randomUUID(),
        source: "sdk_ts",
        signal_category: "quantitative",
        signal_type: "feature_adoption",
        facet_type: "adoption",
        surface_slug: "onboarding",
        timestamp,
        title: tag + " onboarding step " + (batch * 1000 + i),
      }));
      const before = performance.now();
      const result = await call("/v1/ingest/signals", { signals });
      times.push(performance.now() - before);
      if (result.accepted !== signals.length || result.rejected || result.deduplicated)
        throw Error("Ingest receipt did not match the submitted batch");
      accepted += result.accepted;
    }
  };
  const runs = await Promise.allSettled(Array.from({ length: parallel }, writer));
  const error = runs.find((r) => r.status === "rejected");
  if (error) throw error.reason;
  const receipt = performance.now() - started;
  const url = "/v1/signals/explore?from=now-1h&to=now&limit=1&q=" + encodeURIComponent('"' + tag + '"');
  let visible = 0;
  do {
    visible = Number((await call(url)).pagination.total);
    if (visible >= accepted) break;
    await wait(400);
  } while (performance.now() - started - receipt < 60000);
  const elapsed = performance.now() - started;
  const acknowledgedPerSecond = (1000 * accepted) / receipt;
  const visiblePerSecond = (1000 * visible) / elapsed;
  const pass =
    accepted === 1000 * batches &&
    visible === accepted &&
    acknowledgedPerSecond >= budget &&
    (burst || visiblePerSecond >= budget);
  times.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      operation: burst ? "Burst admission" : "Sustained ingestion",
      tag,
      batches,
      accepted,
      visible,
      parallel,
      receipt_ms: Math.round(receipt),
      elapsed_ms: Math.round(elapsed),
      batch_p95_ms: +times[Math.ceil(times.length * 0.95) - 1].toFixed(2),
      accepted_per_second: Math.floor(acknowledgedPerSecond),
      visible_per_second: Math.floor(visiblePerSecond),
      min_per_second: budget,
      pass,
    }),
  );
  if (!pass) process.exitCode = 1;
  checks.length = 0;
}
// The worker is asynchronous. Verify both stores by following each fresh event
// through the same HTTP routes used by the Explorer and the issue drawer.
if (process.argv.includes("--pipeline")) {
  const measurements = [
    { operation: "Signal queryable", budget: 1500, samples: [] },
    { operation: "Linked issue queryable", budget: 5000, samples: [] },
  ];
  for (let n = -3; n < 40; n++) {
    const id = randomUUID();
    const start = performance.now();
    const receipt = await call("/v1/ingest/signals", {
      signals: [
        {
          schema_version: "ops/v1",
          signal_id: id,
          source: "sdk_ts",
          signal_category: "quantitative",
          signal_type: "rage_click",
          facet_type: "friction",
          surface_slug: "onboarding",
          timestamp: new Date().toISOString(),
          title: "Acceptance test for an unresponsive button",
          context: { selector: "#synthetic-save" },
        },
      ],
    });
    if (receipt.accepted !== 1) throw Error("Pipeline signal was not accepted");
    let row;
    do {
      await wait(55);
      row = await call("/v1/signals/" + id, undefined, true);
    } while (!row && performance.now() - start < 6000);
    if (row?.signal_id !== id || !/^[0-9a-f-]{36}$/i.test(row.issue_id))
      throw Error("Signal is missing or has no issue");
    const queryable = performance.now() - start;
    const linked = await call("/v1/issues/" + row.issue_id + "/signals?limit=100");
    if (!linked.some((event) => event.signal_id === id)) throw Error("Issue does not contain signal");
    if (n >= 0) {
      measurements[0].samples.push(queryable);
      measurements[1].samples.push(performance.now() - start);
    }
    if (interval) await wait(interval);
  }
  for (const { operation, budget, samples } of measurements) {
    samples.sort((a, b) => a - b);
    const at = (p) => +samples[Math.ceil(p * samples.length) - 1].toFixed(2);
    console.log(
      JSON.stringify({
        operation,
        budget,
        samples: samples.length,
        p50: at(0.5),
        p95: at(0.95),
        p99: at(0.99),
        pass: at(0.95) < budget,
        unit: "ms",
      }),
    );
    if (at(0.95) >= budget) process.exitCode = 1;
  }
  checks.length = 0;
}
if (
  process.env.PRODSPAN_BENCH_ONLY &&
  !checks.some(([name]) => name.toLowerCase().includes(process.env.PRODSPAN_BENCH_ONLY.toLowerCase()))
)
  throw Error("No matching benchmark selected");
for (const [operation, budget, run, valid] of checks) {
  const elapsed = [],
    server = [],
    other = [];
  let cold;
  if (
    process.env.PRODSPAN_BENCH_ONLY &&
    !operation.toLowerCase().includes(process.env.PRODSPAN_BENCH_ONLY.toLowerCase())
  )
    continue;
  for (let n = -3; n < 40; n++) {
    const start = performance.now();
    const response = await run();
    if (!valid(response)) throw new Error("Unexpected result from " + operation);
    const duration = performance.now() - start;
    if (n === -3) cold = +duration.toFixed(2);
    if (n >= 0) {
      elapsed.push(duration);
      if (Number.isFinite(appMs)) {
        server.push(appMs);
        other.push(duration - appMs);
      }
    }
    if (interval) await wait(interval);
  }
  elapsed.sort((a, b) => a - b);
  const percentile = (p) => +elapsed[Math.ceil(elapsed.length * p) - 1].toFixed(2);
  const p95 = percentile(0.95);
  const timing = (arr) =>
    arr.length === elapsed.length
      ? +arr.sort((a, b) => a - b)[Math.ceil(arr.length * 0.95) - 1].toFixed(2)
      : null;
  console.log(
    JSON.stringify({
      operation,
      samples: elapsed.length,
      p50: percentile(0.5),
      p95,
      interval_ms: interval,
      first_ms: cold,
      p99: percentile(0.99),
      server_p95: timing(server),
      outside_server_p95: timing(other),
      budget,
      unit: "ms",
      pass: p95 < budget,
    }),
  );
  if (p95 >= budget) process.exitCode = 1;
}
