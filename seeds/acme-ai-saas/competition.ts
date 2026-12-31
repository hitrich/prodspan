import { embedding } from "../../packages/comp-intel/src/embedding.ts";
import { artifact } from "../../packages/db/src/artifacts.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { id, owner, ago, insert, json, sha, workspace } from "./catalog.ts";

const dimensions = [
  ["scim", "SCIM provisioning", "enterprise_security", 14, 1, [5, 1, 0]],
  ["saml", "SAML single sign-on", "enterprise_security", 14, 4, [5, 3, 4]],
  ["seats", "Per-seat pricing", "pricing_packaging", 12, 3, [4, 2, 3]],
  ["limits", "Usage limits", "pricing_packaging", 13, 3, [2, 3, 5]],
  ["source-links", "Source citations", "ai_quality", 13, 4, [3, 4, 3]],
  ["export", "Invoice export", "core_workflow", 12, 4, [3, 4, 2]],
  ["templates", "Workspace templates", "ux_craft", 11, 4, [4, 5, 3]],
  ["latency", "Time to first answer", "speed_reliability", 13, 3, [4, 2, 4]],
] as const;
const competitors = [
  [
    "RivalFlow",
    "high",
    96,
    "verified_icp_threat",
    96000,
    91,
    [
      "SCIM provisioning added at $35 per seat",
      "SAML group sync leaves beta",
      "Team seats drop from $49 to $35",
      "More monthly assistant requests",
      "Source links in exports",
      "Consolidated receipts",
      "Compliance templates",
      "Faster directory search",
    ],
  ],
  [
    "VectraOps",
    "low",
    19,
    "feature_envy_noise",
    0,
    8,
    [
      "3D Animated Canvas Themes",
      "New workspace illustrations",
      "New annual plan page",
      "Updated credit labels",
      "Nested source cards",
      "Brand refresh for PDFs",
      "Interactive canvas gallery",
      "Motion preferences added",
    ],
  ],
  [
    "StackPilot",
    "moderate",
    62,
    "watch_list",
    7600,
    54,
    [
      "Pro usage caps increase 3×",
      "SSO included in Business",
      "Usage-based billing option",
      "Monthly limits triple",
      "Citation sidebar",
      "Invoice CSV download",
      "Import templates",
      "Streaming replies in beta",
    ],
  ],
] as const;

export async function competition(db: Client) {
  for (const [i, competitor] of competitors.entries()) {
    const [name, threat, icp, classification, arr, score, titles] = competitor;
    const slug = name.toLowerCase(),
      domain = slug + ".example",
      url = "https://" + domain + "/changelog";
    const cid = id(401 + i),
      source = id(411 + i),
      surface = id(i === 0 ? 14 : i === 1 ? 11 : 13);
    await insert(db, "competitors", {
      id: cid,
      name,
      slug,
      domain,
      website_url: "https://" + domain,
      icp_overlap_score: icp,
      threat_level: threat,
      tracked_surface_ids: [surface],
      created_by: owner,
      positioning_note: titles[0],
      pricing_summary: { per_seat_usd: [35, 39, 29][i] },
      win_loss_summary: { churn_arr_usd: arr },
      dhm_moat_score: { delight: 4, hard_to_copy: i === 0 ? 3 : 1, margin_enhancing: 3 },
    });
    // Reserved example domains must never generate crawler traffic.
    await insert(db, "competitor_sources", {
      id: source,
      competitor_id: cid,
      url,
      source_kind: "changelog",
      status: "paused",
      health_reason: "Synthetic demo snapshots",
      created_by: owner,
    });
    for (const [n, title] of titles.entries()) {
      const did = id(501 + i * 10 + n),
        sid = id(451 + i * 10 + n);
      const age = 0.17 + i * 0.28 + n * 3.5;
      const price = i === 0 && [0, 2].includes(n);
      const key = dimensions[n]?.[0] ?? "scim";
      const text = price
        ? "SCIM user provisioning is now included. Team pricing changes from $49 to $35 per seat."
        : title + ".";
      await insert(db, "competitor_snapshots", {
        id: sid,
        competitor_id: cid,
        source_id: source,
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
        surface_id: surface,
        curr_snapshot_id: sid,
        event_type: price
          ? "PRICING_CHANGE"
          : i === 1
            ? "UX_REDESIGN"
            : i === 2 && n === 0
              ? "PACKAGING_SHIFT"
              : "NEW_FEATURE",
        title,
        summary: text,
        embedding: json(embedding(text)),
        classification,
        triage_status: i === 1 ? "feature_envy_dismissed" : classification,
        significance_score: Math.max(3, score - n * 3),
        threat_score: Math.max(3, score - n * 2),
        confidence: 0.92,
        extracted_capability_keys: [i === 2 && n === 0 ? "limits" : key],
        affected_surface_ids: [surface],
        evidence_quotes: json([{ text, source_url: url }]),
        pricing_deltas: json(price ? [{ from: 49, to: 35, currency: "USD", unit: "seat" }] : []),
        correlated_signal_count: n === 0 && i === 0 ? 26 : 0,
        correlated_churn_count: n === 0 && i === 0 ? 3 : 0,
        direct_competitor_arr_usd: n === 0 ? arr : 0,
        correlated_arr_exposed_usd: n === 0 ? arr : 0,
        cited_signal_ids: n === 0 && i === 0 ? [id(100020), id(100037), id(100054)] : [],
        promoted_issue_id: n === 0 && i === 0 ? id(103) : null,
        detected_at: ago(age),
        scored_at: ago(age),
      });
    }
    for (const [n, dimension] of dimensions.entries()) {
      const [key, label, category, surfaceNo, ours, ratings] = dimension;
      const theirs = ratings[i] ?? 0;
      const related = (i === 0 && n === 0) || (i === 2 && n === 3);
      await insert(db, "capability_matrix_cells", {
        id: id(551 + i * 10 + n),
        surface_id: id(surfaceNo),
        competitor_id: cid,
        capability_key: key,
        capability_name: label,
        capability_category: category,
        our_rating: ours,
        competitor_rating: theirs,
        parity_status:
          theirs === 0 ? "unknown" : theirs === ours ? "parity" : ours > theirs ? "ahead" : "behind",
        evidence_summary: titles[n],
        evidence_snapshot_ids: [id(451 + i * 10 + n)],
        evidence_diff_ids: [id(501 + i * 10 + n)],
        customer_mention_count: related ? 26 : 0,
        churn_attribution_count: i === 0 && n === 0 ? 3 : 0,
        arr_at_risk_usd: related ? arr : 0,
        verified_by_user_id: owner,
        dhm_score: { delight: ours, hard_to_copy: 3, margin_enhancing: 2 },
      });
    }
  }
}
