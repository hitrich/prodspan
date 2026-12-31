"use client";

import { useState } from "react";
import "./planning-reading.css";

// Keep formatting, units and the accessible value intact. Only the turning
// wheels have a second face, painted in CSS so copy and paste stays exact.
export function PlanningReading({ value }: { value: string | number }) {
  const text = String(value);
  const [pair, setPair] = useState({ from: text, to: text });
  if (pair.to !== text) setPair({ from: pair.to, to: text });
  const previous = pair.from.replace(/\D/g, "");
  const digits = text.replace(/\D/g, "");
  let place = digits.length;
  return (
    <span
      className="planning-reading"
      data-down={Number(pair.from.replace(/[^\d.-]/g, "")) > Number(text.replace(/[^\d.-]/g, ""))}
    >
      {Array.from(text, (character, index) => {
        if (!/\d/.test(character)) return character;
        const old = previous.at(-place);
        const delay = Math.min(--place, 5) * 16;
        return (
          <span key={index + character} className="planning-wheel">
            {old && old !== character && (
              <span aria-hidden="true" data-was={old} style={{ animationDelay: delay + "ms" }} />
            )}
            <span style={{ animationDelay: delay + "ms" }}>{character}</span>
          </span>
        );
      })}
    </span>
  );
}
