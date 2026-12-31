/**
 * Opt-in scale gate for an isolated development cluster. This is a serial
 * query-latency benchmark, not a load generator. It never reads customer rows.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chAdmin } from "./management.ts";
import { chQuery, closeDb } from "./index.ts";

if (process.env.PRODSPAN_DEMO !== "true") {
  throw new Error("Use an isolated demo cluster for the million-row gate");
}
const tenant = randomUUID();
const count = 1_000_000;
// A half-open 30-day range ending at the last UTC hour. Twelve hours per
// histogram bucket keeps every boundary exactly representable by the 1h MV.
const hi = Math.floor(Date.now() / 3600000) * 3600;
const base = { tenant, hi, lo: hi - 30 * 86400 };
const source =
  "FROM product_signals WHERE workspace_id={tenant:UUID} AND is_deleted=0 AND timestamp>=toDateTime({lo:UInt32}) AND timestamp<toDateTime({hi:UInt32})";
console.info("Synthetic benchmark workspace", tenant);

async function generate() {
  for (let offset = 0; offset < count; offset += 50000) {
    // Keep the peak block size small enough for a 512 MiB ClickHouse profile.
    await chAdmin(
      `INSERT INTO prodspan.product_signals
      (workspace_id, surface_id, surface_slug, facet_type, signal_type, timestamp,
       signal_id, account_id, user_id, user_segment, account_arr_usd, severity,
       title, release_sha, is_friction, latency_ms)
      SELECT {tenant:UUID}, toUUID(concat('01950000-0000-7000-8000-00000000000',toString(slot))),
        ['onboarding','checkout-billing','ai-copilot','sso-enterprise'][slot],
        if(is_fault,'friction','adoption'),if(is_fault,'rage_click','feature_adoption'),
        toDateTime64({hi:UInt32},3)-toIntervalSecond(1+intDiv(number*2591999,1000000)),
        generateUUIDv4(), concat('team-',toString(h%8300)),concat('user-',toString(h%150000)),
        ['smb','mid_market','enterprise'][h%3+1],toDecimal64(100+(h%20000),2),
        if(is_fault,'critical','info'),if(is_fault,'Checkout retry','Session completed'),
        if(number<300000,'8f3c91a','63ab40d'),is_fault,h%800
      FROM (
        SELECT number,cityHash64(number) AS h,h%4+1 AS slot,h%17=0 AS is_fault
        FROM numbers({offset:UInt64},50000)
      ) SETTINGS max_block_size=8192`,
      { ...base, offset },
    );
  }
  const [row] = await chQuery("SELECT count() AS n " + source, base);
  assert.equal(Number(row?.n), count);
}

async function latency(name: string, gate: number, run: () => Promise<unknown>) {
  await run();
  const times = [];
  for (let i = 0; i < 40; i++) {
    const start = performance.now();
    await run();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const p95 = times[37] ?? Infinity;
  console.info(
    JSON.stringify({
      name,
      rows: count,
      samples: times.length,
      p50_ms: times[19],
      p95_ms: p95,
      gate_ms: gate,
    }),
  );
  assert.ok(p95 < gate, name + " latency gate exceeded");
}

try {
  await generate();
  const rollup = `FROM signal_facets_1h WHERE workspace_id={tenant:UUID}
    AND bucket_1h>=toDateTime({lo:UInt32}) AND bucket_1h<toDateTime({hi:UInt32})`;
  const page = (narrow: boolean) =>
    chQuery(
      `SELECT * ${source}
    ${narrow ? "AND timestamp>=toDateTime({hi:UInt32}) - INTERVAL 6 HOUR" : ""}
    ORDER BY timestamp DESC,signal_id DESC LIMIT 101`,
      base,
    );
  const latest = async () => {
    const candidates = await page(true);
    return candidates.length === 101 ? candidates : page(false);
  };
  const rows = async () =>
    Promise.all([
      chQuery(
        `SELECT intDiv(toUInt32(bucket_1h)-{lo:UInt32},43200) AS bin,facet_type,sum(signal_count) AS n
      ${rollup} GROUP BY bin,facet_type ORDER BY bin`,
        base,
      ),
      chQuery(
        `SELECT surface_slug,user_segment,severity,sum(signal_count) AS n ${rollup}
      GROUP BY surface_slug,user_segment,severity ORDER BY n DESC LIMIT 100`,
        base,
      ),
      latest(),
    ]);
  const [histogram, facets, recent] = await rows();
  assert.equal(
    histogram.reduce((n, r) => n + Number(r.n), 0),
    count,
  );
  assert.equal(new Set(histogram.map((r) => r.bin)).size, 60);
  assert.equal(
    facets.reduce((n, r) => n + Number(r.n), 0),
    count,
  );
  assert.deepEqual(
    recent.map((r) => r.signal_id),
    (await page(false)).map((r) => r.signal_id),
  );
  // Let ClickHouse compact the just-inserted micro-batches before measuring
  // steady-state reads. The same fixed delay applies on every host.
  await delay(5000);
  await latency("Explorer SQL (aligned 30 days, 60 bins, facets and page)", 150, rows);
  await latency("Command Center (30 days)", 20, () =>
    chQuery(
      `SELECT surface_id,toDate(bucket_1h) AS day,
    sum(signal_count),sum(friction_count),sum(critical_count)
    FROM surface_metrics_1h WHERE workspace_id={tenant:UUID} AND bucket_1h>=toDateTime({lo:UInt32}) AND bucket_1h<toDateTime({hi:UInt32})
    GROUP BY surface_id,day`,
      base,
    ),
  );
} finally {
  // Mask the temporary rows immediately and let ordinary part merges reclaim
  // disk space. Rewriting four entire tables here competes with background
  // merges for the laptop profile's 1.5 GB ClickHouse memory budget.
  for (const table of ["product_signals", "surface_metrics_1m", "surface_metrics_1h", "signal_facets_1h"]) {
    const rows = `prodspan.${table} WHERE workspace_id={tenant:UUID}`;
    await chAdmin(`DELETE FROM ${rows} SETTINGS lightweight_deletes_sync=2`, base);
    assert.equal(await chAdmin(`SELECT count() FROM ${rows}`, base), "0", table);
  }
  console.info("Temporary benchmark rows removed from all four tables");
  await closeDb();
}
