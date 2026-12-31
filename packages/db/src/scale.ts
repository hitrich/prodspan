import assert from "node:assert/strict";

import { setTimeout as wait } from "node:timers/promises";
import { chAdmin } from "./management.ts";
import { chQuery, closeDb } from "./index.ts";

if (process.env.PRODSPAN_DEMO !== "true" || process.env.PRODSPAN_SCALE_CONFIRM !== "empty-store")
  throw Error("Use only an isolated, empty store with the explicit scale flag.");
const action = process.argv[2];
const rows = 50_000_000;
const step = 100_000;
const table = "prodspan.product_signals";
const workspace = "01950000-ffff-7000-8000-000000005000";
let cap = Math.floor(Date.now() / 3600000) * 3600;
const surface = "01950000-0000-7000-8000-000000000002";
async function generate() {
  async function resume() {
    const [r] = await chQuery<{ n: string; foreign: string; latest: string }>(
      "SELECT count() AS n,countIf(workspace_id!={workspace:UUID}) AS foreign,max(toUnixTimestamp(timestamp))+1 AS latest FROM product_signals",
      { workspace },
    );
    assert.equal(Number(r?.foreign), 0, "Use a dedicated scale database");
    const offset = Number(r?.n);
    assert.ok(Number.isSafeInteger(offset) && offset >= 0 && offset <= rows);
    if (offset) cap = Number(r?.latest);
    return offset;
  }
  let offset = await resume(),
    retries = 0;
  const start = Date.now();
  while (offset < rows) {
    const batch = Math.min(step, rows - offset);
    try {
      await chAdmin(
        `INSERT INTO prodspan.product_signals
    (workspace_id,surface_id,surface_slug,facet_type,signal_type,timestamp,signal_id,
     account_id,user_id,user_segment,account_arr_usd,severity,title,body,release_sha,
     is_friction,latency_ms,competitor_mentions,status)
    SELECT {workspace:UUID}, toUUID(concat('01950000-0000-7000-8000-00000000000',toString(slot))),
      ['onboarding','checkout','ai-copilot','sso-enterprise'][slot],
      if(fault,'friction','adoption'),if(fault,if(h%7=0,'dead_click','rage_click'),'feature_adoption'),
      toDateTime64({cap:UInt32},3)-toIntervalSecond(1+intDiv(number*7775999,{rows:UInt64})),
      generateUUIDv4(),concat('team-',toString(h%8300)),concat('user-',toString(h%150000)),
      ['smb','mid_market','enterprise'][h%3+1],toDecimal64(100+h%20000,2),
      if(fault,if(h%9=0,'critical','high'),'info'),
      if(fault,if(h%3=0,'SSO timeout','Checkout retry'),'Session completed'),
      if(fault AND h%13=0,'An SSO timeout occurred on checkout',''),
      if(number<15000000,'8f3c91a','63ab40d'),fault,h%800,
      if(h%5=0,['stripe'],[]),if(h%11=0,'resolved','open')
    FROM (SELECT number,cityHash64(number) AS h,h%4+1 AS slot,h%17=0 AS fault
      FROM numbers({offset:UInt64},{step:UInt64})) SETTINGS max_block_size=8192,max_threads=1,max_insert_threads=1`,
        { workspace, cap, rows, offset, step: batch },
      );
    } catch (e) {
      if (!String(e).includes("ClickHouse admin error 241") || ++retries > 10) throw e;
      console.info("Waiting for merge memory at", offset);
      await wait(3000 * retries);
      offset = await resume();
      continue;
    }
    retries = 0;
    offset += batch;
    if (offset % 1_000_000 === 0)
      console.log("Inserted", offset, "rows in", (Date.now() - start) / 1000, "s");
  }
}
try {
  if (action === "generate") await generate();
  else if (action === "query") await query();
  else throw Error("Choose generate or query");
} finally {
  await closeDb();
}
async function query() {
  const totals = await chQuery<{ n: string; end: string }>(
    "SELECT count() AS n,max(toUnixTimestamp(timestamp))+1 AS end FROM product_signals WHERE workspace_id={workspace:UUID} AND is_deleted=0",
    { workspace },
  );
  assert.equal(Number(totals[0]?.n), rows);
  const hi = Number(totals[0]?.end);
  const bindings = {
    workspace,
    surface,
    lo: hi - 7 * 86400,
    hi,
    facet: "friction",
    minimum: 5000,
    competitor: "stripe",
    excluded: "resolved",
    term: "SSO timeout",
  };
  const conditions = `FROM product_signals WHERE workspace_id={workspace:UUID} AND is_deleted=0 AND surface_id={surface:UUID}
 AND facet_type={facet:String} AND timestamp>=toDateTime({lo:UInt32}) AND timestamp<toDateTime({hi:UInt32})
 AND account_arr_usd>={minimum:Decimal64(2)} AND has(competitor_mentions,{competitor:String})
 AND status!={excluded:String}
 AND (positionCaseInsensitiveUTF8(title,{term:String})>0 OR positionCaseInsensitiveUTF8(body,{term:String})>0)`;
  const run = () =>
    Promise.all([
      chQuery(
        `SELECT toStartOfHour(timestamp) AS bucket,severity,count() AS n,uniqExactIf(account_id,account_id!='') AS accounts
  ${conditions} GROUP BY bucket,severity ORDER BY bucket,severity`,
        bindings,
      ),
      chQuery(
        `SELECT surface_slug,signal_type,severity,user_segment,release_sha,count() AS n ${conditions}
  GROUP BY GROUPING SETS ((surface_slug),(signal_type),(severity),(user_segment),(release_sha))`,
        bindings,
      ),
      chQuery(
        `SELECT timestamp,signal_id,surface_slug,signal_type,facet_type,severity,source,user_segment,account_id,account_arr_usd,title,
    substringUTF8(body,1,240) AS excerpt,release_sha,status,issue_id
    ${conditions} ORDER BY timestamp DESC,signal_id DESC LIMIT 100`,
        bindings,
      ),
    ]);
  const [series, facets, page] = await run();
  const sum = (xs: Record<string, unknown>[]) => xs.reduce((n, x) => n + Number(x.n), 0);
  const matching = sum(series);
  assert.ok(matching > 100);
  assert.equal(sum(facets), matching * 5);
  assert.equal(page.length, 100);
  const ms = [];
  for (let i = 0; i < 30; i++) {
    const now = performance.now();
    const [current, buckets, list] = await run();
    ms.push(performance.now() - now);
    assert.equal(sum(current), matching);
    assert.equal(sum(buckets), 5 * matching);
    assert.equal(list.length, 100);
  }
  ms.sort((a, b) => a - b);
  const p95 = ms[Math.ceil(0.95 * ms.length) - 1]!;
  console.log(JSON.stringify({ rows, matching, samples: ms.length, p50: ms[14], p95, target: 85 }));
  assert.ok(p95 < 85, "Spec 10 Q1 exceeded 85 ms");
}
