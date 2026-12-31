import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { num } from "../shared";
import "./readings.css";

type Reading = {
  label: string;
  icon: LucideIcon;
  count?: number;
  tone?: string;
  pressed?: boolean;
  select?: () => void;
};

/** A fixed footprint while independent feeds resolve. A missing reading is distinct from zero. */
export function Readings({ items, children }: { items: Reading[]; children: ReactNode }) {
  return (
    <div className="ps-box ps-readings">
      <div className="ps-readings-values">
        {items.map(({ icon: Icon, label, count, tone, pressed, select }) => {
          const content = (
            <>
              <span>
                <Icon size={14} aria-hidden="true" />
                {label}
              </span>
              <strong key={count}>{count == null ? "—" : num(count)}</strong>
            </>
          );
          const style = {
            color: tone && !!count ? "var(--status-" + tone + "-text)" : "var(--text-secondary)",
          };
          return select ? (
            <button
              key={label}
              type="button"
              style={style}
              aria-pressed={pressed}
              onClick={select}
              title={"Filter rules by state · " + label}
            >
              {content}
            </button>
          ) : (
            <div key={label} style={style}>
              {content}
            </div>
          );
        })}
      </div>
      <div className="ps-readings-chart">{children}</div>
    </div>
  );
}
