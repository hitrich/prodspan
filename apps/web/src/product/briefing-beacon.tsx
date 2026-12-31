import { useId } from "react";
import { useHelpers } from "../helpers/companions";

// The headline action lights the lantern. The beam and sea are an illustration,
// never a chart or an indication of live alert activity.
export function BriefingBeacon() {
  const { still } = useHelpers();
  const hatch = useId();
  const sea = useId();
  const stamp = useId();
  const beam = useId();
  return (
    <svg
      className="briefing-beacon"
      aria-hidden="true"
      data-still={still}
      viewBox="0 0 368 174"
      preserveAspectRatio="xMaxYMid slice"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <path d="M0 0V4" stroke="currentColor" strokeWidth="1.8" />
        </pattern>
        <pattern id={sea} width="62" height="8" patternUnits="userSpaceOnUse">
          <path d="M0 4q15-4 31 0t31 0" stroke="currentColor" strokeWidth="1.3" />
        </pattern>
        <clipPath id={stamp}>
          <circle cx="257" cy="91" r="80" />
        </clipPath>
        <linearGradient id={beam}>
          <stop stopColor="var(--chart-4)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--chart-4)" stopOpacity="0.54" />
        </linearGradient>
      </defs>
      <g className="beacon-print" clipPath={`url(#${stamp})`}>
        <circle cx="257" cy="91" r="77" fill="var(--bg-surface)" />
        <circle cx="257" cy="91" r="77" fill={`url(#${hatch})`} opacity=".18" />
        <g stroke="currentColor" strokeWidth="1.4">
          <path d="M133 23q5-1 9 4 2-6 8-6M113 43q3-1 6 2 2-4 5-4m184 27q6-1 9 4 3-6 9-6" />
          <path d="M117 94h50m143-9h40M79 102h64m188-10h13" opacity=".55" />
        </g>
        <g className="beacon-light" fill={`url(#${beam})`}>
          <path d="M252 41 53 3 31 81 252 47Z" opacity=".62" />
          <path d="M252 43 77 34 44 60 252 45Z" opacity=".72" />
          <path d="M242 44H112" stroke="currentColor" strokeWidth=".8" strokeDasharray="2 6" />
        </g>
        <path d="M19 135q39-12 78-9 46 5 96-10 45-14 126-6l49-7v71H3Z" fill={`url(#${sea})`} opacity=".6" />
        <path d="m141 125 29-10 21-1 20-12 29 4 41-9 35 4 18 10 34-3v24Z" fill="currentColor" opacity=".2" />
        <g stroke="var(--text-primary)" strokeWidth="1.65">
          <path d="M233 128 245 57h22l13 71Z" fill="var(--bg-surface)" />
          <path d="m241 81 28-15 3 17-35 18Zm-6 34 39-20 3 16-29 17h-15Z" fill="var(--chart-1)" />
          <path d="M256 58h11l13 70h-15Z" fill={`url(#${hatch})`} stroke="none" opacity=".68" />
          <path d="M236 55h40l-9 6h-22Zm7-20 13-10 13 10Z" fill="var(--text-primary)" />
          <path d="M245 35h22v19h-22Zm11-10V14" fill="var(--bg-surface)" />
          <path d="M256 14q9-6 18-1l-5 3 5 3q-8-4-18 1Z" fill="var(--chart-1)" strokeWidth="1.15" />
          <path d="M236 55v-7h9m22 0h9v7" />
          <path d="M251 54V35m10 19V35m-12 86v-6q0-6 5-6t5 6v6" fill="var(--text-primary)" />
          <circle className="beacon-lens" cx="256" cy="44" r="5.75" fill="var(--chart-4)" />
        </g>
        <path
          d="m97 160 46-13 22-1 34-14 26-5 17-10 35-1 11-6 18 10 22 1 13 13 27 6v34H97Z"
          fill="currentColor"
        />
        <path d="m61 174 28-13 76-6 50-19 30-5 19-10 32 5 30 15 42 8v25Z" fill="var(--bg-surface)" />
        <path d="m61 174 28-13 76-6 50-19 30-5 19-10 32 5 30 15 42 8v25Z" fill={`url(#${hatch})`} />
        <path d="m172 175 67-23 23-3 16-12 43 10 31 15 16-1v14Z" fill="currentColor" />
        <g stroke="var(--bg-surface)" strokeWidth="1.2">
          <path d="m192 143 27-11 19-4 10-7m17 38 19-13 25 5m-39 12 16-10 14 1" />
        </g>
      </g>
    </svg>
  );
}
