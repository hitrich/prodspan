import { embedding } from "../../packages/comp-intel/src/embedding.ts";
import { artifact } from "../../packages/db/src/artifacts.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { ago, json, sha } from "../fixture.ts";
import { annual, id, insert, owner, workspace } from "./catalog.ts";
import { reportId } from "./telemetry.ts";

const features = [
  ["approval-log", "Version approval log", "core_workflow", 3, 2, [5, 2, 1]],
  ["speaker-lock", "Speaker tracking", "ai_quality", 0, 4, [3, 5, 2]],
  ["show-glossary", "Guest name glossary", "ai_quality", 2, 4, [3, 3, 4]],
  ["render-speed", "Portrait render speed", "speed_reliability", 0, 2, [4, 3, 3]],
  ["context", "Question and answer selection", "ai_quality", 1, 4, [2, 3, 3]],
  ["pricing", "Included render minutes", "pricing_packaging", 4, 3, [3, 5, 2]],
] as const;
const rivals = [
  [
    "ReelHarbor",
    "high",
    91,
    "verified_icp_threat",
    35,
    [
      "Signed approval receipts join the $35 studio plan",
      "Pin a guest to the vertical frame",
      "Share guest names across episodes",
      "Faster approval previews",
      "Mark candidate answers in the transcript",
      "Studio adds 100 monthly render minutes",
    ],
  ],
  [
    "TrimPier",
    "moderate",
    62,
    "watch_list",
    24,
    [
      "Client comments on individual scenes",
      "Lock two speakers in a split frame",
      "Import a glossary from a text file",
      "Background portrait rendering",
      "Search highlights by question",
      "Double render minutes for the creator plan",
    ],
  ],
  [
    "FrameFern",
    "low",
    17,
    "feature_envy_noise",
    19,
    [
      "New emoji reactions for reviews",
      "Dissolve between hosts",
      "Color presets for highlighted words",
      "Animated progress indicator",
      "Animated chapter headings",
      "New pricing page illustrations",
    ],
  ],
] as const;
export async function competition(db: Client) {
  for (const [i, [name, level, score, classification, price, titles]] of rivals.entries()) {
    const cid = id(401 + i),
      source = id(411 + i),
      slug = name.toLowerCase(),
      domain = slug + ".example",
      url = "https://" + domain + "/updates";
    const exposed = i === 0 ? annual(9) : 0;
    await insert(db, "competitors", {
      id: cid,
      name,
      slug,
      domain,
      website_url: "https://" + domain,
      icp_overlap_score: score,
      threat_level: level,
      tracked_surface_ids: [id(11), id(12), id(13), id(14), id(15)],
      created_by: owner,
      positioning_note: titles[i],
      pricing_summary: { per_seat_usd: price },
      win_loss_summary: { churn_arr_usd: exposed },
      dhm_moat_score: { delight: 4, hard_to_copy: 2, margin_enhancing: 3 },
    });
    await insert(db, "competitor_sources", {
      id: source,
      competitor_id: cid,
      url,
      source_kind: "changelog",
      status: "paused",
      health_reason: "Fictional studio example",
      created_by: owner,
    });
    for (const [n, [key, label, category, surface, ours, ratings]] of features.entries()) {
      const title = titles[n]!,
        sid = id(451 + i * 10 + n),
        did = id(501 + i * 10 + n);
      const surf = id(11 + surface),
        age = 0.24 + i * 0.4 + n * 3;
      const direct = i === 0 && n === 0;
      const text = direct
        ? "Studio now includes an approval receipt for every approved version. The seat price drops from $45 to $35."
        : title + ".";
      const theirs = ratings[i]!;
      await insert(db, "competitor_snapshots", {
        id: sid,
        source_id: source,
        competitor_id: cid,
        capture_method: "manual_clip",
        provenance_type: "manual_unverified",
        source_url: url,
        content_sha256: sha(text),
        canonical_md_uri: await artifact(workspace, Buffer.from(text)),
        extracted_text_preview: text,
        byte_size: Buffer.byteLength(text),
        fetched_at: ago(age),
      });
      await insert(db, "competitor_diffs", {
        id: did,
        competitor_id: cid,
        source_id: source,
        surface_id: surf,
        curr_snapshot_id: sid,
        event_type: direct
          ? "PRICING_CHANGE"
          : i === 2
            ? "UX_REDESIGN"
            : n === 5
              ? "PACKAGING_SHIFT"
              : "NEW_FEATURE",
        title,
        summary: text,
        embedding: json(embedding(text)),
        classification: i === 0 && !direct ? "watch_list" : classification,
        triage_status:
          i === 2 ? "feature_envy_dismissed" : i === 0 && !direct ? "watch_list" : classification,
        significance_score: direct ? score : Math.max(3, score - 25 - n),
        threat_score: direct ? score : Math.max(3, score - 30 - n),
        confidence: 0.92,
        extracted_capability_keys: [key],
        affected_surface_ids: [surf],
        evidence_quotes: json([{ text, source_url: url }]),
        pricing_deltas: json(direct ? [{ from: 45, to: 35, currency: "USD", unit: "seat" }] : []),
        correlated_signal_count: direct ? 3 : 0,
        correlated_churn_count: direct ? 3 : 0,
        direct_competitor_arr_usd: direct ? exposed : 0,
        correlated_arr_exposed_usd: direct ? exposed : 0,
        cited_signal_ids: direct ? [reportId(2, 0), reportId(2, 1), reportId(2, 2)] : [],
        promoted_issue_id: direct ? id(103) : null,
        detected_at: ago(age),
        scored_at: ago(age),
      });
      await insert(db, "capability_matrix_cells", {
        id: id(551 + i * 10 + n),
        surface_id: surf,
        competitor_id: cid,
        capability_key: key,
        capability_name: label,
        capability_category: category,
        our_rating: ours,
        competitor_rating: theirs,
        parity_status: theirs === ours ? "parity" : theirs > ours ? "behind" : "ahead",
        evidence_summary: title,
        evidence_snapshot_ids: [sid],
        evidence_diff_ids: [did],
        customer_mention_count: direct ? 3 : 0,
        churn_attribution_count: direct ? 3 : 0,
        arr_at_risk_usd: direct ? exposed : 0,
        verified_by_user_id: owner,
        dhm_score: { delight: ours, hard_to_copy: 3, margin_enhancing: 2 },
      });
    }
  }
}
