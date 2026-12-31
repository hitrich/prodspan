import { randomUUID } from "node:crypto";
import type { Client } from "../../packages/db/src/management.ts";
import { chInsert } from "../../packages/db/src/index.ts";
import { embedding } from "../../packages/comp-intel/src/embedding.ts";
import {
  workspace,
  day,
  epoch,
  ago,
  issues,
  surfaces,
  id,
  insert,
  account,
  ssoQuotes,
  sha,
  json,
} from "./catalog.ts";

const SEED = 20260401;
// Equal-sized daily cohorts keep both the rolling week and the full regression
// at exactly 48% gross margin. Costs vary with retry and cache behavior.
const costVariationMicros = [-1300, 700, -1800, 1200, 2000, 350, -1150, 1800, -1100, -700] as const;
function prng() {
  let state = SEED;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

type Signal = {
  workspace_id: string;
  surface_id: string;
  surface_slug: string;
  signal_id: string;
  issue_id: string | null;
  timestamp: string;
  trace_id: string;
  session_id: string;
  source: string;
  title: string;
  body: string;
  user_id: string;
  account_id: string;
  account_arr_usd: number;
  user_segment: string;
  signal_type: string;
  facet_type: string;
  modality: string;
  release_sha: string;
  severity: string;
  is_friction: number;
  competitor_mentions: string[];
  is_churn_signal: number;
  latency_ms: number;
  cls_score: number;
  funnel_name: string;
  funnel_completed: number;
  eval_passed: number | null;
  cost_usd: number;
  sentiment_score: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cluster_fingerprint: string;
};
type Quote = { signal: Signal; issueNo: number };
const issueData = () => ({
  users: new Set<string>(),
  accounts: new Map<string, { arr_usd: number; signal_count: number }>(),
  hits: 0,
  first: ago(0),
  last: ago(90),
  quotes: [] as Quote[],
  representative: null as Signal | null,
});

function seasonal(random: () => number) {
  // Rejection sampling yields busy weekdays, a working-hours crest and modest
  // growth, with every timestamp still inside the trailing 90-day window.
  while (true) {
    const age = random() * 90;
    const date = new Date(epoch - age * day);
    const weekday = date.getUTCDay();
    const hour = date.getUTCHours();
    const weight =
      (weekday === 0 || weekday === 6 ? 0.48 : 1) * (hour >= 8 && hour <= 19 ? 1 : 0.39) * (1 - age / 360);
    if (random() < weight) return age;
  }
}

export async function telemetry(db: Client) {
  const replayScope = randomUUID();
  const stats = issues.map(issueData);
  const random = prng();
  const evalRows: object[] = [];
  let rows: Signal[] = [];
  let lastStarted = 0;
  let pending: Promise<void> = Promise.resolve();
  for (let i = 0; i < 120000; i++) {
    const quote = i < 450;
    const sso = i >= 450 && i < 10450;
    const ai = i >= 10450 && i < 18450;
    const release = i >= 18450 && i < 18454;
    const broken = i >= 18454 && i < 26454;
    let surface = Math.floor(random() * 4);
    let age = seasonal(random);
    let issueNo = -1;
    let kind = "feature_adoption",
      facet = "adoption",
      source = random() < 0.65 ? "sdk" : "posthog";
    let evalPassed: number | null = null;
    let cost = 0,
      inp = 0,
      out = 0,
      cached = 0;
    let body = "",
      funnel = "",
      converted = 0;
    const trace = "trace-" + i.toString(16).padStart(16, "0");
    if (quote) {
      issueNo = i < 19 ? 0 : 1 + ((i - 19) % 17);
      const issue = issues[issueNo];
      if (!issue) throw new Error("Missing issue fixture");
      age = random() * (issueNo <= 2 ? 8 : 55);
      if (i === 0) age = 0.0007;
      kind =
        issueNo === 2
          ? "churn_reason"
          : i % 6 === 0
            ? "sales_objection"
            : i % 4 === 0
              ? "user_interview"
              : "support_ticket";
      source = kind === "churn_reason" ? "stripe" : kind === "support_ticket" ? "intercom" : "csv";
      if (issueNo === 0) {
        kind = "support_ticket";
        source = "zendesk";
      }
      facet = issueNo === 2 ? "churn" : issueNo === 11 ? "competitor_mention" : "feedback";
      const detail = [
        "It happened again today.",
        "It’s affecting our whole group.",
        "This is blocking our weekly review.",
        "Has anything changed?",
        "Please let us know when this is fixed.",
      ];
      body = ssoQuotes[i] ?? issue[6] + " " + detail[i % 5];
    } else if (sso) {
      // Control and exposed cohorts of exactly 5,000 sessions each. Moving
      // from 1,250 failures to 1,730 is a 38.4% relative increase.
      const n = i - 450,
        post = n >= 5000;
      age = (post ? 0 : 10) + random() * 9.999;
      const drop = (n * 97) % 5000 < (post ? 1730 : 1250);
      surface = 3;
      if (post && drop) issueNo = 0;
      if (drop) {
        kind = "funnel_dropoff";
        facet = "friction";
      }
      funnel = "checkout_sso";
      converted = drop ? 0 : 1;
    } else if (ai) {
      const n = i - 10450,
        post = n >= 6000;
      const count = post ? 2000 : 6000;
      const cohort = post ? Math.floor((n - 6000) / 200) : 10 + Math.floor(n / 75);
      const withinDay = n % (post ? 200 : 75);
      age = cohort + (withinDay + random()) / (post ? 200 : 75);
      surface = 2;
      evalPassed = (n * 97) % count < (post ? 1630 : 5652) ? 1 : 0;
      const retries = post ? (n % 5 === 0 ? 1 : 2) : 0;
      const variation = costVariationMicros[cohort % costVariationMicros.length] ?? 0;
      const intraday = Math.round(390 * Math.sin((Math.PI * withinDay) / 100));
      const perRequest = post ? intraday + (retries === 1 ? -120 : 30) : ((n % 5) - 2) * 50;
      cost = ((post ? 52000 + variation : 29000 + variation / 2) + perRequest) / 1_000_000;
      inp = Math.floor(2000 + random() * 8000);
      out = Math.floor(220 + random() * 650);
      cached = Math.floor(inp * (post ? 0.4 : 0.84));
      const undo = random() < (post ? 0.24 : 0.06);
      if (!evalPassed) {
        kind = "ai_eval_regression";
        facet = "eval_fail";
        issueNo = 4;
      } else if (post) {
        kind = "token_cogs_bleed";
        facet = "margin_spike";
        issueNo = 1;
      }
      evalRows.push({
        workspace_id: workspace,
        surface_id: id(13),
        surface_slug: "ai-copilot",
        feature_key: "copilot.answer",
        trace_id: trace,
        model_id: "acme-assistant",
        task_run_group_id: "acme-" + Math.floor(n / 5),
        agentic_cost_multiplier: 1 + retries,
        error_cost_usd: evalPassed ? 0 : 5,
        attributes: { "prodspan.origin": "synthetic" },
        model_provider: "ollama",
        timestamp: ago(age),
        prompt_version: post ? "v2.14.0" : "v2.13.0",
        release_sha: post ? "8f3c91a" : "a14c982",
        eval_passed: evalPassed,
        eval_score: evalPassed ? 0.98 : 0.23,
        failure_mode: evalPassed ? "" : "citation_missing",
        input_tokens: inp,
        cached_input_tokens: cached,
        cache_hit_ratio: cached / inp,
        output_tokens: out,
        retry_count: retries,
        ttft_ms: post ? 610 : 320,
        total_latency_ms: Math.floor((post ? 2500 : 1180) + random() * 300),
        cost_usd: cost,
        attributed_revenue_usd: 0.1,
        user_outcome: undo ? "undone" : "accepted",
        user_undid: Number(undo),
        user_retained_d7: age < 7 ? -1 : Number(random() < 0.83),
        issue_id: issueNo < 0 ? null : id(101 + issueNo),
      });
    } else if (release) {
      const n = i - 18450;
      surface = [3, 1, 0, 2][n] ?? 0;
      age = [10, 34, 44, 63][n] ?? 10;
      source = "github";
      kind = "release_event";
      facet = "release_event";
    } else if (broken) {
      issueNo = 3 + (i % 15);
      kind = i % 7 === 0 ? "latency_cls_spike" : i % 3 === 0 ? "ux_friction" : "rage_click";
      facet = kind === "latency_cls_spike" ? "latency_cls" : "friction";
    } else if (i < 26501) {
      // 47 genuine rage clicks in the post-release cohort. Separate events
      // keep the denominator of the controlled checkout funnel unchanged.
      issueNo = 0;
      kind = "rage_click";
      source = "sdk";
      facet = "friction";
      age = 0.03 + (i - 26454) * 0.14;
    } else if (surface === 3 && age < 20) {
      // The exposed SSO period above has a separately controlled volume.
      surface = i % 3;
    }
    const issue = issues[issueNo];
    if (issue) surface = issue[1];
    const s = surfaces[surface];
    if (!s) throw new Error("Invalid fixture surface");
    const acc = issue
      ? account(issueNo, i)
      : ([`account-${Math.floor(random() * 1350)}`, Math.floor(random() * 7500) + 500] as const);
    const segment =
      issueNo === 0 || issueNo === 2 || sso ? "enterprise" : acc[1] > 5000 ? "mid_market" : "smb";
    const user = `${acc[0]}-member-${Math.floor(random() * 12)}`;
    const stamp = ago(age);
    const row: Signal = {
      workspace_id: workspace,
      surface_id: id(11 + surface),
      surface_slug: s.slug,
      signal_id: id(100000 + i),
      issue_id: issue ? id(101 + issueNo) : null,
      timestamp: stamp,
      trace_id: trace,
      session_id: "session-" + i,
      account_id: acc[0],
      account_arr_usd: acc[1],
      user_id: user,
      user_segment: segment,
      signal_type: kind,
      modality: quote ? "qualitative" : "quantitative",
      source,
      facet_type: facet,
      title:
        issue?.[0] ??
        (release
          ? s.name + " deployed"
          : sso && converted === 0
            ? "Checkout abandoned"
            : s.name + " session completed"),
      body,
      release_sha: age <= 10 ? "8f3c91a" : age <= 34 ? "63ab40d" : age <= 44 ? "7bd401f" : "a14c982",
      severity: issue?.[4] ?? "info",
      is_friction: Number(facet === "friction" || facet === "latency_cls"),
      competitor_mentions: issueNo === 2 ? ["rivalflow"] : issueNo === 11 && quote ? ["stackpilot"] : [],
      is_churn_signal: Number(kind === "churn_reason"),
      sentiment_score: quote ? -0.73 : 0,
      latency_ms: Math.floor(80 + random() * 190 + (issueNo === 7 ? 2000 : 0) + (ai ? 1250 : 0)),
      cls_score: +(0.001 + random() * (kind === "latency_cls_spike" ? 0.14 : 0.008)).toFixed(4),
      funnel_name: funnel,
      funnel_completed: converted,
      eval_passed: evalPassed,
      cost_usd: cost,
      input_tokens: inp,
      cached_input_tokens: cached,
      output_tokens: out,
      cluster_fingerprint: issue ? sha(issue[0]) : "",
    };
    if (ai)
      Object.assign(evalRows.at(-1) ?? {}, {
        account_id: row.account_id,
        user_id: row.user_id,
        user_segment: row.user_segment,
        account_arr_usd: row.account_arr_usd,
        session_id: row.session_id,
      });
    const stat = stats[issueNo];
    if (stat) {
      stat.hits++;
      stat.users.add(user);
      stat.accounts.set(row.account_id, {
        arr_usd: row.account_arr_usd,
        signal_count: (stat.accounts.get(row.account_id)?.signal_count ?? 0) + 1,
      });
      if (stamp < stat.first) stat.first = stamp;
      if (stamp > stat.last) stat.last = stamp;
      if (quote) stat.quotes.push({ signal: row, issueNo });
      else if (!stat.representative) stat.representative = row;
    }
    rows.push(row);
    if (rows.length === 5000) {
      // Overlap generation with one in-flight block, never queue the whole fixture.
      await pending;
      pending = chInsert("product_signals", rows, replayScope);
      lastStarted += rows.length;
      rows = [];
    }
  }
  await pending;
  if (lastStarted !== 120000) throw new Error("Incomplete telemetry seed");
  await chInsert("ai_eval_traces", evalRows, replayScope);
  for (const [i, issue] of issues.entries()) {
    const state = stats[i];
    if (!state) throw new Error("Missing seed statistics");
    const [title, surface, arr, kind, severity, summary] = issue;
    const issueId = id(101 + i);
    const mentions = i === 2 ? ["rivalflow"] : i === 11 ? ["stackpilot"] : [];
    await insert(db, "clustered_issues", {
      id: issueId,
      title,
      summary,
      surface_id: id(11 + surface),
      fingerprint: sha(title),
      arr_at_risk_usd: arr,
      issue_kind: kind,
      severity,
      status: i < 2 ? "confirmed" : i < 5 ? "triaging" : "new",
      impact_score: 99 - i * 4,
      signal_count: state.hits,
      unique_users_count: state.users.size,
      unique_accounts_count: state.accounts.size,
      affected_accounts_map: Object.fromEntries(state.accounts),
      first_seen_at: state.first,
      last_seen_at: state.last,
      sentiment_avg: -0.73,
      culprit_release_id: i < 2 ? id(21) : null,
      culprit_release_sha: i < 2 ? "8f3c91a" : null,
      competitor_mentions: mentions,
      top_attributes: { representative_quotes: state.quotes.slice(0, 3).map((q) => q.signal.body) },
    });
    for (const { signal: q } of state.quotes) {
      await insert(db, "feedback_embeddings", {
        source_kind: "product_signal",
        source_id: q.signal_id,
        surface_id: q.surface_id,
        issue_id: issueId,
        account_id: q.account_id,
        account_arr_usd: q.account_arr_usd,
        user_segment: q.user_segment,
        content_redacted: q.body,
        content_hash: sha(q.body),
        model_name: "offline-hash-v1",
        embedding: json(embedding(q.title + "\n" + q.body)),
        sentiment_score: q.sentiment_score,
        competitor_mentions: q.competitor_mentions,
        signal_timestamp: q.timestamp,
      });
      await insert(db, "issue_evidence_links", {
        issue_id: issueId,
        evidence_stage: "qualitative_voice",
        source_type: "customer_quote",
        signal_id: q.signal_id,
        external_ref_id: q.signal_id,
        source: q.source,
        signal_timestamp: q.timestamp,
        account_id: q.account_id,
        account_arr_usd: q.account_arr_usd,
        excerpt_redacted: q.body,
        metadata: { signal_type: q.signal_type, segment: q.user_segment },
      });
    }
    if (i < 2)
      await insert(db, "issue_evidence_links", {
        issue_id: issueId,
        evidence_stage: "technical_trace",
        source_type: "release",
        source: "github",
        external_ref_id: id(21),
        signal_timestamp: ago(10),
        excerpt_redacted: "v2.14.0 · PR #418 · 8f3c91a",
        trust_zone: "trusted_internal",
        metadata: { pr_number: 418, commit_sha: "8f3c91a", version_tag: "v2.14.0" },
      });
    const anchor = state.representative;
    if (i === 0)
      await insert(db, "issue_evidence_links", {
        issue_id: issueId,
        evidence_stage: "quantitative_trigger",
        source_type: "clickhouse_signal",
        source: "sdk",
        external_ref_id: id(126454),
        signal_id: id(126454),
        signal_timestamp: ago(0.03),
        excerpt_redacted: "47 repeated clicks after the v2.14.0 sign-in change",
        trust_zone: "trusted_internal",
        metadata: { signal_type: "rage_click", count: 47, commit_sha: "8f3c91a" },
      });
    if (anchor)
      await insert(db, "issue_evidence_links", {
        issue_id: issueId,
        evidence_stage: "quantitative_trigger",
        source_type: "clickhouse_signal",
        source: anchor.source,
        external_ref_id: anchor.signal_id,
        signal_id: anchor.signal_id,
        signal_timestamp: anchor.timestamp,
        excerpt_redacted: summary,
        trust_zone: "trusted_internal",
        metadata: { trace_id: anchor.trace_id, count: state.hits },
      });
    for (const [name, value] of state.accounts)
      await insert(db, "issue_evidence_links", {
        issue_id: issueId,
        evidence_stage: "commercial_impact",
        source_type: "external_ticket",
        source: "stripe",
        external_ref_id: "contract-" + name,
        account_id: name,
        account_arr_usd: value.arr_usd,
        excerpt_redacted: name + " annual contract",
        trust_zone: "trusted_internal",
        metadata: { account: name, signal_count: value.signal_count },
      });
  }
}
