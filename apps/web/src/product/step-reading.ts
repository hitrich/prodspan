import type { KeyboardEvent } from "react";

// Some plots already preview a reading on focus. The others change it only on explicit selection.
export function stepReading(
  event: KeyboardEvent<HTMLDivElement>,
  axis: "horizontal" | "vertical",
  select?: (index: number) => void,
) {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.nativeEvent.isComposing
  )
    return;
  const prev = axis === "horizontal" ? "ArrowLeft" : "ArrowUp";
  const next = axis === "horizontal" ? "ArrowRight" : "ArrowDown";
  if (![prev, next, "Home", "End"].includes(event.key)) return;
  const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"));
  const index = options.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const position =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? options.length - 1
        : (index + (event.key === next ? 1 : -1) + options.length) % options.length;
  options[position]?.focus();
  select?.(position);
}
