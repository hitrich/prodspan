import type { CSSProperties } from "react";
import "./interval-ruler.css";

// One tick per sample. Keep the cursor on the centre of the bin, even in a zoomed window.
export function binCenter(index: number, count: number) {
  return ((index + 0.5) * 100) / count + "%";
}

export function probeStyle(index: number | null, count: number) {
  return index == null ? undefined : ({ "--probe-at": binCenter(index, count) } as CSSProperties);
}

export function IntervalRuler({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span
      aria-hidden="true"
      className="interval-ruler"
      style={{ "--bin-width": 100 / count + "%" } as CSSProperties}
    />
  );
}
