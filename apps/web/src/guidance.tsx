"use client";
import { CircleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Mascot, useGaze, useHelpers } from "./helpers/companions";
import type { Id } from "./helpers/crew";

export function Guidance({
  title,
  description,
  helper,
  icon,
  action,
  secondary,
  compact = false,
  error = false,
}: {
  title: string;
  description: string;
  helper?: Id;
  icon?: LucideIcon;
  action?: ReactNode;
  secondary?: ReactNode;
  compact?: boolean;
  error?: boolean;
}) {
  const { still } = useHelpers();
  const group = useGaze<HTMLDivElement>(still || !helper || compact || error, helper);
  const Icon = icon ?? (error ? CircleAlert : null);
  return (
    <div ref={group} className="guidance" data-compact={compact} data-still={still}>
      {helper && !(compact && Icon) && !error ? (
        <Mascot id={helper} />
      ) : (
        Icon && (
          <Icon aria-hidden="true" size={compact ? 19 : 29} className="guidance-mark" strokeWidth={1.6} />
        )
      )}
      <div className="guidance-copy" role={error ? "alert" : "status"}>
        <strong>{title}</strong>
        <p>{description}</p>
      </div>
      {(action || secondary) && (
        <div className="guidance-actions">
          {action}
          {secondary}
        </div>
      )}
    </div>
  );
}
