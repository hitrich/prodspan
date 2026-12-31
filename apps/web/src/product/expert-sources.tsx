"use client";

import { Check, FileText, type LucideIcon, TriangleAlert } from "lucide-react";
import type { CSSProperties } from "react";
import type { readableSources } from "./playbook-model";
import { stepReading } from "./step-reading";

type Source = ReturnType<typeof readableSources>[number];
type Icons = ReadonlyMap<string, LucideIcon>;

// Group only the readable, deduplicated evidence that the answer actually kept.
export function groupSources(sources: Source[], icons: Icons) {
  const totals = new Map<string, { count: number; stale: number }>();
  for (const { heading, stale } of sources) {
    const group = totals.get(heading) ?? { count: 0, stale: 0 };
    group.count++;
    if (stale) group.stale++;
    totals.set(heading, group);
  }
  return [...totals].map(([kind, counts]) => ({
    kind,
    ...counts,
    name: kind || "Workspace record",
    Icon: icons.get(kind) ?? FileText,
  }));
}

type Groups = ReturnType<typeof groupSources>;

export function SourceSummary({ sources, groups }: { sources: Source[]; groups: Groups }) {
  const stale = sources.some((source) => source.stale);
  return (
    <span className="ps-source-summary">
      <span>View sources</span>
      <span className="ps-source-total">({sources.length})</span>
      {stale && (
        <span className="ps-source-age" title="Some sources may be out of date">
          <TriangleAlert size={15} aria-hidden />
          <span className="ps-visually-hidden">Some sources may be out of date</span>
        </span>
      )}
      <span className="ps-source-fan" aria-hidden="true">
        {groups.slice(0, 4).map(({ kind, Icon }) => (
          <span key={kind}>
            <Icon size={15} strokeWidth={1.8} />
          </span>
        ))}
      </span>
    </span>
  );
}

export function SourceFilters({
  groups,
  active,
  select,
}: {
  groups: Groups;
  active: string | undefined;
  select: (kind?: string) => void;
}) {
  if (groups.length < 2) return null;
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  return (
    <div
      className="ps-source-mix"
      role="group"
      aria-label="Filter by source type"
      style={total <= 12 ? ({ "--source-slot": 100 / total + "%" } as CSSProperties) : undefined}
      onKeyDown={(event) => stepReading(event, "vertical", (index) => select(groups[index]?.kind))}
    >
      {groups.map(({ kind, name, count, stale, Icon }) => (
        <button
          type="button"
          key={kind}
          aria-pressed={active === kind}
          aria-description={stale ? stale + " of " + count + " may be out of date" : undefined}
          onClick={() => select(active === kind ? undefined : kind)}
        >
          {active === kind ? <Check size={16} aria-hidden /> : <Icon size={16} aria-hidden />}
          <bdi>
            {name}
            {stale > 0 && <TriangleAlert aria-hidden size={13} />}
          </bdi>
          <span aria-hidden="true">
            <i style={{ width: (100 * count) / total + "%" }}>
              {stale > 0 && <b style={{ width: (100 * stale) / count + "%" }} />}
            </i>
          </span>
          <strong>{count}</strong>
        </button>
      ))}
    </div>
  );
}
