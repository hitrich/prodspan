import { answerText } from "./answer-text";
import type { Mutation, Patch } from "./inbox";

const recordNames: Record<string, string> = {
  clustered_issue: "Issue",
  issue_evidence_link: "Issue report",
  north_star_metric: "Success metric",
  opportunity_node: "Opportunity",
  opportunity_edge: "Opportunity connection",
  strategic_bet: "Strategic bet",
  competitor_diff: "Competitor update",
  capability_matrix_cell: "Feature comparison",
  check_rule: "Check rule",
  spec_document: "Product spec",
  decision_log: "Product decision",
  market_opportunity: "Idea",
  pivot_analysis: "Pivot plan",
  gtm_launch_blueprint: "Launch plan",
  workspace_skill_override: "Expert instructions",
  workspace_charter: "Workspace charter",
  product_surface: "Product surface",
};
const fields: Record<string, string> = {
  friction_category: "Issue category",
  duration_p90_days: "Conservative estimate",
  duration_p50_days: "Typical estimate",
  target_value: "Target",
  current_value: "Current result",
  target_ship_date: "Target ship date",
  target_gross_margin_pct: "Target gross margin",
  expected_arr_impact_usd: "Expected annual revenue impact",
  assignee_user_id: "Assigned to",
  owner_user_id: "Owner",
  recommended_path: "Recommendation",
  severity: "Severity",
  evidence_summary: "Supporting information",
  lno_category: "Work type",
  enabled: "Monitoring",
  content_markdown: "Content",
  iron_laws_json: "Required rules",
  golden_rules_json: "Guidelines",
  glossary_terms_json: "Glossary",
};
const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});
function words(key: string) {
  const text = key
    .replace(/_(json|markdown|ids?)$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
export function recordName(key: string) {
  return Object.hasOwn(recordNames, key) ? recordNames[key]! : words(key);
}
function clean(value: unknown) {
  return answerText(value).replace(/\s+/g, " ").trim();
}
export function fieldName(op: Patch) {
  return op.path
    .slice(1)
    .split("/")
    .map((key) =>
      Object.hasOwn(fields, key)
        ? fields[key]
        : /^\d+$/.test(key)
          ? "Item " + (Number(key) + 1)
          : key === "-"
            ? "New item"
            : words(key),
    )
    .join(" · ");
}
export function previousValue(op: Patch, snapshot: unknown) {
  return op.path
    .split("/")
    .slice(1)
    .reduce<unknown>((row, raw) => {
      const key = raw.replaceAll("~1", "/").replaceAll("~0", "~");
      return row && typeof row === "object" && Object.hasOwn(row, key)
        ? (row as Record<string, unknown>)[key]
        : undefined;
    }, snapshot);
}
export function displayValue(op: Patch, value: unknown, m: Mutation, depth = 0): string {
  const key = op.path.split("/").at(-1) ?? "";
  if (value == null || value === "") return "Not set";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "object") {
    if (depth >= 2) return "See full details";
    if (Array.isArray(value))
      return value.map((v) => displayValue(op, v, m, depth + 1)).join(" · ") || "None";
    return (
      Object.entries(value)
        .map(([k, v]) => words(k) + " — " + displayValue({ ...op, path: "/" + k }, v, m, depth + 1))
        .join(" · ") || "None"
    );
  }
  if (typeof value === "number" || (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value))) {
    const n = Number(value);
    const unit = /^(target|current|baseline)_value$/.test(key) ? m.before_snapshot?.unit : undefined;
    if (key.endsWith("_days")) return numbers.format(n) + (n === 1 ? " day" : " days");
    if (key.endsWith("_sec")) return numbers.format(n) + " s";
    if (key.endsWith("_pct") || unit === "percent") return numbers.format(n) + "%";
    if (key.endsWith("_usd") || unit === "usd") return money.format(n);
    if (unit === "ms") return numbers.format(n) + " ms";
    return numbers.format(n);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value)) && Number.isFinite(Date.parse(String(value))))
    return new Date(String(value)).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
  const text = clean(value);
  if (!text || /_ids?$|_sha$/.test(key)) return "See linked record";
  if (key === "friction_category" || /^[a-z]+(?:_[a-z]+)+$/.test(text)) return words(text);
  return text;
}
export function changeText(op: Patch, m: Mutation) {
  const prior = previousValue(op, m.before_snapshot);
  const next = op.op === "remove" ? "Removed" : displayValue(op, op.value, m);
  const field = fieldName(op);
  if (op.op === "test") return "Requires " + field.toLowerCase() + " to match " + next;
  if ((op.path === "/title" || op.path === "/name") && op.op === "replace" && prior != null)
    return "Rename to “" + next + "”";
  if (op.path === "/friction_category" && op.value && prior === "uncategorized")
    return "Classify as " + next.toLowerCase();
  return field + " · " + (prior == null ? next : displayValue(op, prior, m) + " → " + next);
}

// Older drafts can refer to a whole question's source list. If this proposal
// identifies a record, keep its reports together and leave the full list in details.
export function reviewSources(m: Mutation) {
  const all = (m.citations_json ?? []).filter(
    (r): r is Record<string, unknown> => !!r && typeof r === "object",
  );
  const ids = new Set<unknown>([m.target_entity_id]);
  for (const { path, value } of m.applied_patch_ops ?? m.patch_ops) {
    if (["/issue_id", "/bet_id", "/opportunity_node_id"].includes(path)) ids.add(value);
    if (path === "/linked_issue_ids" && Array.isArray(value)) for (const id of value) ids.add(id);
    if (path === "/evidence_summary" && value && typeof value === "object" && "issue_id" in value)
      ids.add(value.issue_id);
  }
  const direct = all.filter((c) => c.sourceId && ids.has(c.sourceId));
  if (!direct.length) return all;
  const links = new Set(direct.map((c) => c.sourceUri).filter(Boolean));
  return all.filter((c) => direct.includes(c) || links.has(c.sourceUri));
}

// New records have no previous value. Show the decision and what approval does.
export function draftReview(m: Mutation, ops: Patch[]) {
  if (m.operation_kind !== "create") return;
  const values = Object.fromEntries(
    ops.filter((op) => op.op === "add" || op.op === "replace").map((op) => [op.path.slice(1), op.value]),
  );
  const rows = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v) ? v.filter((r) => r && typeof r === "object") : [];
  const lines = (heading: string, items: unknown[]) => ({ heading, items: items.map(clean).filter(Boolean) });
  switch (m.target_entity_type) {
    case "spec_document":
      if (!values.content_markdown) return;
      return {
        effect: "Approval saves a product spec for the team. The fix still needs to be built and tested.",
        sections: [
          lines(
            "Before this can ship",
            rows(values.acceptance_evals).map((r) => r.assertion || r.binary_pass_criteria),
          ),
        ],
        draft: answerText(values.content_markdown).replace(/^- EVAL-\d+ · /gm, "- "),
      };
    case "decision_log":
      if (!values.decision_markdown) return;
      return {
        effect: "Approval records this decision in the team’s history. The bet’s status stays the same.",
        sections: [
          lines("Proposed decision", [values.decision_markdown]),
          lines("What happens next", [values.consequences_markdown]),
          lines(
            "Alternatives considered",
            rows(values.alternatives_rejected).map((r) =>
              [r.title, r.rejection_reason].map(clean).filter(Boolean).join(" — "),
            ),
          ),
        ],
      };
    case "opportunity_node":
      if (!values.description) return;
      return {
        effect:
          "Approval adds this to the opportunity tree. The team can explore it before committing to a build.",
        sections: [lines("What to investigate", [values.description])],
      };
    case "strategic_bet": {
      const hypothesis = rows([values.hypothesis])[0];
      if (!hypothesis?.statement) return;
      return {
        effect: "Approval saves the proposed bet for planning.",
        sections: [
          lines("What we expect", [hypothesis.statement]),
          lines("When to stop", [hypothesis.kill_criteria]),
        ],
      };
    }
    case "check_rule":
      if (!values.description || values.rule_type !== "anomaly_burst") return;
      return {
        effect: values.enabled
          ? "The check will start watching for unusual spikes."
          : "Approval saves the check. Turn it on in Check rules to start monitoring.",
        sections: [
          lines("How often it would have alerted", [values.description]),
          lines("When to notify the team", [
            Number(values.for_duration_sec) > 0
              ? "After an unusual spike lasts " +
                numbers.format(Number(values.for_duration_sec) / 60) +
                " minutes."
              : "As soon as a spike is detected.",
          ]),
        ],
      };
    default:
      return;
  }
}

export function describeChange(m: Mutation, ops = m.applied_patch_ops ?? m.patch_ops ?? []) {
  const type = m.target_entity_type;
  const original = m.before_snapshot;
  const record = recordName(type);
  const create = m.operation_kind === "create";
  const changes = ops.filter((op) => op.op !== "test");
  const only = changes.length === 1 ? changes[0] : undefined;
  const text = (name: string) =>
    clean(original?.[name] ?? changes.find((op) => op.path === "/" + name)?.value);
  const subject = text("title") || text("name") || text("capability_name");
  let title = clean(m.title) || (create ? "Create " : "Update ") + (subject || record.toLowerCase());
  let why = clean(m.rationale);
  if (why === "Review the cited evidence before applying this draft.") why = "";
  if (create && !why) {
    if (type === "decision_log") why = text("context_markdown");
    else if (type === "check_rule") why = "Check how often this would alert your team before turning it on.";
    else if (type === "spec_document")
      why = "Check that the release tests cover the problem customers reported.";
    else if (type === "opportunity_node")
      why = "Check whether customers still need a way past this obstacle.";
    else if (type === "strategic_bet") why = "Decide how to measure progress and when to stop the work.";
  }
  let effect = create ? "This adds a new " + record.toLowerCase() + " to the workspace." : "";
  let next = "";
  if (type === "clustered_issue" && only?.path === "/friction_category") {
    why = text("summary") || why;
    effect =
      "Approve if these reports belong together. This only changes the grouping. The problem still needs a fix.";
    if (original?.status === "resolved" || original?.status === "closed")
      effect = "This changes only how the issue is grouped.";
    next = "Open the issue to check the reports and decide who should follow up.";
  } else if (type === "strategic_bet" && /^\/duration_p(90|50)_days$/.test(only?.path ?? "")) {
    const before = previousValue(only!, original);
    const days = Number(only?.value) - Number(before);
    effect = "This changes the delivery estimate. The target ship date stays the same.";
    if (before != null && only?.value != null && Number.isFinite(days) && days !== 0) {
      const amount = numbers.format(Math.abs(days)) + (Math.abs(days) === 1 ? " day" : " days");
      effect =
        "The estimate " +
        (days > 0 ? "increases" : "decreases") +
        " by " +
        amount +
        ". The target ship date stays the same.";
    }
    next = "Check the ship date against the revised estimate.";
  } else if (type === "north_star_metric" && only?.path === "/target_value") {
    effect = "Future reviews will use this target. The measured result stays the same.";
    next = "Check progress against the revised target.";
  } else if (type === "check_rule" && only?.path === "/enabled") {
    effect = only.value
      ? "This resumes checks and can trigger alerts."
      : "This pauses the check. New problems could go unnoticed.";
  } else if (type === "workspace_skill_override") {
    why = text("candidate_diff_md") || why;
    effect = "Future answers in this workspace will follow the new instructions.";
  } else if (type === "workspace_charter") {
    effect = "These rules will apply to future expert requests across the workspace.";
  } else if (!create && only?.path === "/title") {
    if (title === why && subject) {
      const proposed = clean(only.value);
      title = proposed ? "Rename to “" + proposed + "”" : "Rename this " + record.toLowerCase();
      why = text("summary");
    }
    effect = "This changes the title everyone in the workspace sees.";
  } else if (!create && type === "gtm_launch_blueprint") {
    effect = "This updates the launch plan. Publishing and ad spend still require separate actions.";
  } else if (!create && type === "market_opportunity") {
    effect = "This moves the idea to a different stage in Idea Radar.";
  } else if (!create && type === "pivot_analysis") {
    effect = "This updates the pivot plan. Your team decides when to put it into practice.";
  } else if (!create && type === "spec_document") {
    effect = "This updates the product spec. Shipping the change is a separate step.";
  } else if (!create && type === "decision_log") {
    effect = "This changes the decision recorded for your team.";
  }
  if (m.rollback_of_mutation_id) {
    title = "Undone · " + title.replace(/^Undo /, "");
  }
  return {
    record,
    title,
    subject: subject !== title ? subject : "",
    why: why !== title ? why : "",
    effect,
    next,
  };
}

export function inputType(op: Patch) {
  if (!["add", "replace"].includes(op.op)) return;
  if (typeof op.value === "boolean") return "checkbox";
  if (typeof op.value === "number") return "number";
  if (typeof op.value !== "string") return;
  if (/^\/(target_ship_date|target_date|launch_target_date)$/.test(op.path)) return "date";
  if (/^\/(name|title|friction_category|capability_name)$/.test(op.path)) return "text";
  if (
    /^\/(summary|description|rationale|opportunity_cost|ai_duration_rationale|excerpt_redacted)$/.test(
      op.path,
    )
  )
    return "textarea";
}
export function editValues(
  ops: Patch[],
  edits: Record<number, string>,
  before?: Mutation["before_snapshot"],
) {
  const patch = ops.slice();
  for (const [i, val] of Object.entries(edits)) {
    const op = ops[Number(i)];
    if (!op) continue;
    const kind = inputType(op);
    if (!kind) continue;
    if (!val.trim() || (kind === "number" && !Number.isFinite(Number(val)))) {
      return { issue: "Enter a value for " + fieldName(op).toLowerCase() + " before approving." };
    }
    const value =
      kind === "number"
        ? Number(val)
        : kind === "checkbox"
          ? val === "true"
          : op.path === "/friction_category"
            ? val.trim().toLowerCase().replace(/\s+/g, "_")
            : val.trim();
    if (kind === "number" && op.path.endsWith("_days") && Number(value) < 0) {
      return { issue: "Enter zero or more days for " + fieldName(op).toLowerCase() + "." };
    }
    patch[Number(i)] = { ...op, value };
  }
  if (patch.some((op) => op.op !== "test" && /^\/duration_p(50|90)_days$/.test(op.path))) {
    const days = (key: string) => {
      const op = patch.findLast((entry) => entry.op !== "test" && entry.path === "/" + key);
      return op ? op.value : before?.[key];
    };
    const typical = days("duration_p50_days");
    const conservative = days("duration_p90_days");
    if (typical != null && conservative != null && Number(conservative) < Number(typical)) {
      return {
        issue:
          "The conservative estimate must be at least as long as the typical estimate (" +
          numbers.format(Number(typical)) +
          " days).",
      };
    }
  }
  return { patch };
}
