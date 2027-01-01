"use client";

import {
  Activity,
  Calculator,
  CalendarRange,
  Check,
  CodeXml,
  FilePenLine,
  GitBranch,
  Globe,
  Layers,
  type LucideIcon,
  MessageSquareQuote,
  Radar,
  ScanSearch,
  TriangleAlert,
} from "lucide-react";
import {
  type Lookup,
  recordLookup,
  resultLabel,
  toolDisplayLabel,
  toolPhaseLabel,
} from "./copilot-activity-model";

export { type Lookup, recordLookup, toolDisplayLabel, toolPhaseLabel };

const toolIcons: Record<string, LucideIcon> = {
  inspect_product_website: Globe,
  query_product_signals: Activity,
  search_customer_evidence: MessageSquareQuote,
  get_surface_health: Layers,
  get_ost_and_bets: GitBranch,
  get_competitor_diffs: Radar,
  read_repo_specs_via_mcp: CodeXml,
  simulate_margin_impact: Calculator,
  forecast_bet_duration: CalendarRange,
  create_draft_bet_or_spec: FilePenLine,
  propose_data_mutation: FilePenLine,
  generate_decision_playbook: ScanSearch,
};

function LookupList({ lookups }: { lookups: Lookup[] }) {
  return (
    <ol className="ps-lookups" aria-label="Workspace activity">
      {lookups.map((lookup) => {
        const pending = !lookup.result;
        const ToolIcon = lookup.toolName ? toolIcons[lookup.toolName] : undefined;
        return (
          <li key={lookup.id} data-state={lookup.result ?? "pending"}>
            <span aria-hidden="true">
              {pending ? (
                <i className="ps-reading-mark" />
              ) : lookup.result === "ok" ? (
                ToolIcon ? (
                  <ToolIcon size={14} strokeWidth={2} />
                ) : (
                  <Check size={14} strokeWidth={2.4} />
                )
              ) : (
                <TriangleAlert size={14} />
              )}
            </span>
            <span>{lookup.label}</span>
            <small key={lookup.result ?? "pending"}>{resultLabel(lookup)}</small>
          </li>
        );
      })}
    </ol>
  );
}

export function LiveLookups({ lookups }: { lookups: Lookup[] }) {
  if (!lookups.length) return null;
  return <LookupList lookups={lookups} />;
}

export function CompletedLookups({ lookups }: { lookups: Lookup[] }) {
  if (!lookups.length) return null;
  return (
    <details className="ps-tool-trace">
      <summary>
        <ScanSearch size={14} aria-hidden="true" />
        <span>
          Checked {lookups.length} {lookups.length === 1 ? "step" : "steps"}
        </span>
      </summary>
      <LookupList lookups={lookups} />
    </details>
  );
}
