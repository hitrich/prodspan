import { randomUUID } from "node:crypto";
import { embedding } from "../../packages/comp-intel/src/embedding.ts";
import { chInsert } from "../../packages/db/src/index.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { ago, json, sha } from "../fixture.ts";
import { annual, cohorts, id, insert, issues, releases, surfaces, workspace } from "./catalog.ts";

const verbs = [
  "Vertical clip exported",
  "Interview highlights ranked",
  "Captions synced to voice",
  "Client approved a cut",
  "Studio plan selected",
];
const studios = [
  "Nightjar Audio",
  "Third Chair",
  "Fifth Take",
  "Trailhead Media",
  "North Pier",
  "Early Edit",
  "Plum Studio",
  "Hourglass",
  "Studio Six",
  "Mirror Room",
  "Quiet Light",
  "Longform Club",
];
export const reportId = (i: number, j: number) => id(20000 + i * 10 + j);

export async function telemetry(db: Client) {
  const events: object[] = [],
    traces: object[] = [];
  const push = (surface: number, age: number, data: object) => {
    const signal_id = id(100000 + events.length);
    events.push({
      workspace_id: workspace,
      signal_id,
      idempotency_key: signal_id,
      surface_id: id(11 + surface),
      surface_slug: surfaces[surface]![0],
      timestamp: ago(age),
      signal_type: "feature_adoption",
      facet_type: "adoption",
      title: verbs[surface],
      release_sha: age <= releases[surface]![5] ? releases[surface]![1] : "b81a927",
      latency_ms: 135 + (events.length % 160),
      ...data,
    });
  };

  // Entry and exact day-30/day-60 returns match the measurement convention
  // used by Pivot Studio. Recent accounts cannot contaminate a mature cohort.
  for (const [group, c] of cohorts.entries())
    for (let i = 0; i < c.accounts; i++) {
      const account_id = "pilot-" + group + "-" + i;
      const actor = {
        account_id,
        user_id: account_id + "-editor",
        user_segment: c.segment,
        account_arr_usd: annual(1),
      };
      const anchor = 88 - (i % 15) + 0.35;
      push(0, anchor, { ...actor, title: "First pilot export" });
      push(0, anchor, {
        ...actor,
        source: "gtm_attribution",
        signal_type: "acquisition_funnel_drop",
        facet_type: "distribution",
        title: "Pilot activation",
        funnel_step: "aha_activated",
        funnel_name: "acquisition",
        numeric_attributes: { dropoff_flag: 0 },
      });
      if (i < c.returned30) push(0, anchor - 30, actor);
      if (i < c.returned60) push(0, anchor - 60, actor);
      for (const age of [93, 3]) if (age !== 3 || i < c.returned60) push(0, age + (i % 12) / 6, actor);
      // Launch tracks prior-week accounts active again this week, while Pivot
      // measures exact return days. Keep independent, equal sized windows.
      const trial = {
        ...actor,
        account_id: "trial-" + group + "-" + i,
        user_id: "trial-editor-" + group + "-" + i,
      };
      push(0, 34 + (i % 12) / 6, trial);
      if (i < c.returned30) push(0, 2 + (i % 12) / 6, trial);
    }
  // Keep the daily activity curve uneven. All examples are generated locally.
  for (let d = 0; d < 58; d++) {
    const volume = (d < 7 ? 215 : 127) + [35, 9, 52, 11, 21, 60, 5][d % 7]!;
    for (let i = 0; i < volume; i++) {
      const surface = [d >= 28 ? 3 : 0, 1, 2, d >= 28 ? 1 : 0, 1, 3, 2, d >= 28 ? 2 : 0, 4][(i + 3 * d) % 9]!;
      const age = d + (i + 0.25) / volume;
      const account = "studio-" + ((i * 31 + d * 11) % 360);
      push(surface, age, {
        user_id: account + "-editor",
        account_id: account,
        user_segment: cohorts[(i + d) % 3]!.segment,
        cls_score: 0.002 + 0.001 * (i % 15),
        account_arr_usd: i % 4 === 0 ? annual(1) : 0,
        session_id: "editing-" + d + "-" + i,
        source: i % 3 ? "sdk" : "posthog",
        ...(surface === 4 ? { funnel_name: "studio_checkout", funnel_completed: Number(i % 5 !== 0) } : {}),
      });
    }
    for (let i = 0; i < 100; i++) {
      const surface = i % 4 === 0 ? 2 : 1;
      const age = d + (i + 0.7) / 100;
      const passed = (i * 37 + 13 * d) % 100 >= (d < 7 ? 12 : 6);
      const account = "studio-" + ((i * 17 + d) % 320);
      const release = releases[surface]!;
      const trace_id = "cut-" + d + "-" + i;
      const base = {
        timestamp: ago(age),
        user_id: account + "-editor",
        account_id: account,
        user_segment: cohorts[i % 3]!.segment,
        account_arr_usd: annual(1),
        trace_id,
        session_id: "review-" + trace_id,
        eval_passed: Number(passed),
        release_sha: age < release[5] ? release[1] : "b81a927",
        input_tokens: 4200 + i * 48,
        cached_input_tokens: 1800 + i * 14,
        output_tokens: 320 + i * 4,
        cost_usd: d < 7 ? 0.028 : 0.022,
      };
      const latency = 980 + ((i * 107) % 900) + (passed ? 0 : 410);
      push(surface, age, {
        ...base,
        signal_type: passed ? "feature_adoption" : "ai_eval_regression",
        facet_type: passed ? "adoption" : "eval_fail",
        title: passed
          ? verbs[surface]
          : surface === 1
            ? "Missing question in highlight"
            : "Caption timing check failed",
        latency_ms: latency,
      });
      traces.push({
        ...base,
        workspace_id: workspace,
        surface_id: id(11 + surface),
        surface_slug: surfaces[surface]![0],
        feature_key: surface === 1 ? "clips.rank" : "captions.align",
        model_id: surface === 1 ? "cutroom-ranker" : "cutroom-aligner",
        model_provider: "vllm",
        prompt_version: age < release[5] ? release[0] : "v1.2.0",
        eval_score: passed ? 0.97 : 0.32,
        failure_mode: passed ? "" : surface === 1 ? "incomplete_context" : "caption_drift",
        retry_count: passed ? 0 : 1,
        ttft_ms: 240,
        total_latency_ms: latency,
        cache_hit_ratio: base.cached_input_tokens / base.input_tokens,
        attributed_revenue_usd: 0.1,
        user_outcome: passed ? "accepted" : "undone",
        user_undid: Number(!passed),
        user_retained_d7: d < 7 ? -1 : Number(i % 4 !== 0),
      });
    }
  }

  for (const [version_tag, commit_sha, title, surface, , age] of releases)
    push(surface, age, {
      source: "github",
      signal_type: "release_event",
      facet_type: "release_event",
      release_sha: commit_sha,
      title: version_tag + " · " + title,
    });
  for (const [i, issue] of issues.entries()) {
    const { surface, title, summary, kind, severity, seats } = issue;
    const issue_id = id(101 + i);
    const release = releases[surface]!;
    const mentions = i === 2 ? ["reelharbor"] : [];
    const count = i === 0 ? 168 : i === 1 ? 48 : i === 2 ? 3 : 16 - i;
    const groups = i === 2 ? 3 : issue.quotes.length;
    const accounts = Array.from({ length: groups }, (_, j) => ({
      account_id: studios[(i * 3 + j) % studios.length]! + " · " + (i + 1),
      account_arr_usd: annual(Math.floor(seats / groups) + Number(j < seats % groups)),
      signal_count: Math.floor(count / groups) + Number(j < count % groups),
    }));
    const last = 0.002 + i * 0.09;
    const first = 6.75 - i * 0.25;
    const topQuotes = [...issue.quotes];
    const fingerprint = sha(title);
    await insert(db, "clustered_issues", {
      id: issue_id,
      title,
      summary,
      surface_id: id(11 + surface),
      fingerprint,
      arr_at_risk_usd: annual(seats),
      issue_kind: kind,
      severity,
      status: i === 0 ? "confirmed" : i < 4 ? "triaging" : "new",
      impact_score: 99 - i * 8,
      signal_count: count,
      unique_users_count: groups,
      unique_accounts_count: groups,
      affected_accounts_map: Object.fromEntries(
        accounts.map((a) => [a.account_id, { arr_usd: a.account_arr_usd, signal_count: a.signal_count }]),
      ),
      first_seen_at: ago(first),
      last_seen_at: ago(last),
      sentiment_avg: -0.71,
      competitor_mentions: mentions,
      culprit_release_id: i < 2 ? id(21 + surface) : null,
      culprit_release_sha: i < 2 ? release[1] : null,
      top_attributes: { representative_quotes: topQuotes },
    });
    for (let j = 0; j < count; j++) {
      const { account_id, account_arr_usd } = accounts[j % groups]!;
      const user_segment = cohorts[(i + (j % groups)) % 3]!.segment;
      const age = last + ((first - last) * j) / (count - 1);
      const body = issue.quotes[j] ?? (i === 2 ? "We moved three client approvals to ReelHarbor." : "");
      const quote = !!body;
      const source = i === 2 ? "stripe" : quote ? "intercom" : "sdk";
      const signal_id = quote ? reportId(i, j) : id(30000 + i * 1000 + j);
      const signal_type =
        i === 2 ? "churn_reason" : quote ? "support_ticket" : j % 3 ? "rage_click" : "funnel_dropoff";
      const stamp = ago(age);
      push(surface, age, {
        signal_id,
        idempotency_key: signal_id,
        issue_id,
        title,
        body,
        source,
        signal_type,
        severity,
        account_id,
        user_id: account_id + " editor",
        user_segment,
        account_arr_usd,
        session_id: "session-" + signal_id,
        trace_id: "render-" + signal_id,
        modality: quote ? "qualitative" : "quantitative",
        is_friction: Number(!quote),
        is_churn_signal: Number(i === 2),
        facet_type: i === 2 ? "churn" : quote ? "feedback" : "friction",
        cluster_fingerprint: fingerprint,
        competitor_mentions: mentions,
        latency_ms: i === 0 ? 2310 : 620,
        sentiment_score: quote ? -0.71 : 0,
      });
      if (quote) {
        await insert(db, "feedback_embeddings", {
          source_kind: "product_signal",
          source_id: signal_id,
          surface_id: id(11 + surface),
          issue_id,
          account_id,
          account_arr_usd,
          user_segment,
          content_redacted: body,
          content_hash: sha(body),
          model_name: "offline-hash-v1",
          embedding: json(embedding(title + " " + body)),
          sentiment_score: -0.71,
          competitor_mentions: mentions,
          signal_timestamp: stamp,
        });
        await insert(db, "issue_evidence_links", {
          issue_id,
          evidence_stage: "qualitative_voice",
          source_type: "customer_quote",
          signal_id,
          external_ref_id: signal_id,
          source,
          signal_timestamp: stamp,
          account_id,
          account_arr_usd,
          excerpt_redacted: body,
          metadata: { signal_type, segment: user_segment },
        });
      }
      if (j === count - 1 && !quote)
        await insert(db, "issue_evidence_links", {
          issue_id,
          evidence_stage: "quantitative_trigger",
          source_type: "clickhouse_signal",
          signal_id,
          external_ref_id: signal_id,
          source,
          signal_timestamp: stamp,
          excerpt_redacted: summary,
          trust_zone: "trusted_internal",
          metadata: { trace_id: "render-" + signal_id, count },
        });
    }
    if (i < 2)
      await insert(db, "issue_evidence_links", {
        issue_id,
        evidence_stage: "technical_trace",
        source_type: "release",
        source: "github",
        external_ref_id: id(21 + surface),
        signal_timestamp: ago(release[5]),
        excerpt_redacted: release[0] + " · " + release[2],
        trust_zone: "trusted_internal",
        metadata: { pr_number: release[4], commit_sha: release[1], version_tag: release[0] },
      });
    for (const a of accounts)
      await insert(db, "issue_evidence_links", {
        issue_id,
        evidence_stage: "commercial_impact",
        source_type: "external_ticket",
        source: "stripe",
        external_ref_id: "contract-" + a.account_id,
        account_id: a.account_id,
        account_arr_usd: a.account_arr_usd,
        excerpt_redacted: a.account_id + " annual plan",
        trust_zone: "trusted_internal",
        metadata: { account: a.account_id, signal_count: a.signal_count },
      });
  }
  const scope = randomUUID();
  for (let offset = 0; offset < events.length; offset += 4000)
    await chInsert("product_signals", events.slice(offset, offset + 4000), scope);
  await chInsert("ai_eval_traces", traces, scope);
  console.info(events.length + " product and pilot events, " + traces.length + " evaluation traces");
}
