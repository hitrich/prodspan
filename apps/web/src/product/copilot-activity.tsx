"use client";

import { Check, TriangleAlert } from "lucide-react";
import { answerText } from "./answer-text";
import type { Frame } from "./stream";

export type Lookup = {
  id: string;
  label: string;
  result?: "ok" | "timeout" | "error";
  records?: number;
};

// Only keep the operation's public label and outcome. Arguments, query previews
// and excerpts stay out of the transcript until the final answer is audited.
export function recordLookup(lookups: Lookup[], { event, data }: Frame): Lookup[] {
  const id = data.callId;
  if (typeof id !== "string" || !id) return lookups;
  const previous = lookups.find((entry) => entry.id === id);
  if (previous?.result || (previous && event === "tool_start")) return lookups;
  const entry: Lookup = {
    id,
    label: previous?.label || answerText(data.label, "Check workspace records"),
  };
  if (event === "tool_result") {
    entry.result = data.status === "ok" || data.status === "timeout" ? data.status : "error";
    if (entry.result === "ok" && Array.isArray(data.citationIds))
      entry.records = new Set(data.citationIds.filter((value) => typeof value === "string" && value)).size;
  }
  return previous ? lookups.map((row) => (row.id === id ? entry : row)) : [...lookups, entry];
}

function resultLabel(lookup: Lookup) {
  if (!lookup.result) return "Checking";
  if (lookup.result === "timeout") return "Timed out";
  if (lookup.result === "error") return "Unavailable";
  if (!lookup.records) return "Done";
  return lookup.records + (lookup.records === 1 ? " record" : " records");
}

export function LiveLookups({ lookups }: { lookups: Lookup[] }) {
  if (!lookups.length) return null;
  return (
    <ol className="ps-lookups" aria-label="Workspace activity">
      {lookups.map((lookup) => {
        const pending = !lookup.result;
        return (
          <li key={lookup.id} data-state={lookup.result ?? "pending"}>
            <span aria-hidden="true">
              {pending ? (
                <i className="ps-reading-mark" />
              ) : lookup.result === "ok" ? (
                <Check size={14} strokeWidth={2.4} />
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
