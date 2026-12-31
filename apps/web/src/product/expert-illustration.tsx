import { useId } from "react";
import type { Id } from "../helpers/crew";

// Small two-ink prints for the ten specialties. The moving parts are decorative.
// No data points or measurements are implied by these illustrations.
const paper = "var(--print-paper)";
const tint = "var(--print-tint)";
const ink = "var(--ps-helper-mark)";

function Print({ id, hatch }: { id: Id; hatch: string }) {
  switch (id) {
    case "orbit":
      return (
        <>
          <ellipse cx="62" cy="58" rx="59" ry="37" transform="rotate(-34 62 58)" strokeDasharray="1 4" />
          <ellipse cx="60" cy="56" rx="50" ry="20" transform="rotate(50 60 56)" stroke={ink} />
          <g transform="rotate(-24 60 56)">
            <ellipse cx="60" cy="56" rx="56" ry="15" />
            <circle cx="60" cy="56" r="30" fill={ink} />
            <circle cx="60" cy="56" r="30" fill={hatch} />
            <path d="M30 56a30 30 0 0 1 56-15Q58 28 34 71A30 30 0 0 1 30 56Z" fill={tint} stroke="none" />
            <path d="M39 43q7-11 21-11" stroke={paper} strokeWidth="3" />
            <path d="M5 58c8 24 104 22 110 0" stroke={paper} strokeWidth="6" />
            <path d="M4 56c0 21 112 21 112 0" strokeWidth="2" />
            <circle className="ps-etch-shift" cx="99" cy="67" r="5" fill={paper} />
          </g>
          <g className="ps-etch-spin">
            <circle cx="28" cy="21" r="6" fill={ink} />
            <circle cx="90" cy="91" r="3" fill={paper} />
          </g>
        </>
      );
    case "forge":
      return (
        <>
          <g transform="translate(3 4) skewY(-7)">
            <path d="M12 43V20h37m54 46v29H68M5 62h104M60 10v96" strokeDasharray="2 5" stroke={ink} />
            {[0, 1, 2].map((n) => (
              <g key={n} transform={"translate(0 " + 23 * n + ")"}>
                <path d="M22 27h63l7 7v19H28l-6-6Z" fill={n === 2 ? ink : tint} />
                <path d="M22 27h63v20H22Z" fill={paper} />
                <path d="M22 47h63l7 6H28Z" fill={hatch} />
                <circle cx="32" cy="37" r="3" fill={ink} />
                <path d="M43 37h27" strokeDasharray={n === 2 ? "4 3" : undefined} />
              </g>
            ))}
          </g>
          <g className="ps-etch-pop">
            <circle cx="86" cy="70" r="23" fill={ink} />
            <path d="m75 70 7 7 15-16" strokeWidth="4" stroke={paper} />
          </g>
        </>
      );
    case "pico":
      return (
        <>
          <path d="M9 93h102M30 34V14h29" strokeDasharray="2 4" />
          <g transform="rotate(8 44 84)">
            {[78, 68, 58, 48].map((y, i) => (
              <g key={y} transform={"translate(" + (i % 2 ? 4 : 0) + " " + y + ")"}>
                <path d="M14 0a29 10 0 0 0 58 0v10a29 10 0 0 1-58 0Z" fill={ink} />
                <path d="M14 0a29 10 0 0 0 58 0v10a29 10 0 0 1-58 0Z" fill={hatch} />
                <ellipse cx="43" cy="0" rx="29" ry="10" fill={tint} />
              </g>
            ))}
          </g>
          <g className="ps-etch-pop">
            <g transform="rotate(27 79 46)">
              <ellipse cx="74" cy="47" rx="25" ry="33" fill={ink} />
              <ellipse cx="80" cy="44" rx="25" ry="33" fill={paper} />
              <ellipse cx="80" cy="44" rx="20" ry="27" fill={tint} />
              <path d="M88 35c-2-8-18-7-16 3 2 8 18 3 16 13-1 8-14 9-17 1m9-26v36" strokeWidth="3" />
            </g>
          </g>
        </>
      );
    case "bloom":
      return (
        <>
          <circle cx="60" cy="56" r="49" strokeDasharray="1 4" />
          <g className="ps-etch-spin">
            {Array.from({ length: 8 }, (_, n) => (
              <g key={n} transform={"rotate(" + n * 45 + " 60 56)"}>
                <path d="M60 56Q29 9 61 11 84 17 60 56" fill={n % 2 ? ink : paper} />
                <path d="M60 56Q29 9 61 11 84 17 60 56" stroke="none" fill={hatch} />
              </g>
            ))}
          </g>
          <circle cx="60" cy="56" r="15" fill={paper} />
          <path d="M60 46v20M50 56h20" strokeWidth="3" />
        </>
      );
    case "ember":
      return (
        <>
          <path d="M9 74 59 48l51 26-51 27Z" fill={ink} />
          <path d="M9 74 59 48l51 26-51 27Z" fill={hatch} />
          <path d="M9 59 59 33l51 26-51 27Z" fill={tint} />
          <g className="ps-etch-shift">
            <path d="M9 44 59 18l51 26-51 27Z" fill={paper} />
            <path d="m35 46 24-13 25 13m-49 9 24-13 25 13" stroke={ink} strokeWidth="5" />
          </g>
          <path d="M9 25v62m101-62v62" strokeDasharray="1 5" />
        </>
      );
    case "wisp":
      return (
        <>
          <path d="M6 56h108M60 7v98" strokeDasharray="2 5" />
          <g transform="rotate(-27 60 56)">
            <circle r="33" cx="43" cy="56" fill={tint} />
            <circle r="33" cx="77" cy="56" fill={hatch} />
            <path d="M60 27.7a33 33 0 0 0 0 56.6 33 33 0 0 0 0-56.6" fill={ink} />
            <g className="ps-etch-spin">
              <circle cx="60" cy="10" r="5" fill={ink} />
              <circle cx="60" cy="102" r="5" fill={paper} />
            </g>
          </g>
        </>
      );
    case "scout":
      return (
        <>
          {[18, 38, 58, 78, 98].map((y) => (
            <path key={y} d={"M10 " + y + "h92"} strokeDasharray="1 6" stroke={ink} />
          ))}
          <g className="ps-etch-shift">
            <path d="m69 75 24 24q10 6 13-8L82 65Z" fill={ink} />
            <circle cx="54" cy="45" r="36" fill={tint} />
            <circle cx="54" cy="45" r="31" fill={paper} />
            <path d="M29 45h12l7-14 10 29 9-15h12" stroke={ink} strokeWidth="3" />
            <path d="M33 59q9 14 26 10" strokeDasharray="2 4" />
          </g>
        </>
      );
    case "regent":
      return (
        <>
          <circle cx="53" cy="61" r="43" fill={hatch} />
          <circle cx="53" cy="61" r="32" fill={paper} />
          <circle cx="53" cy="61" r="21" fill={ink} />
          <circle cx="53" cy="61" r="10" fill={paper} />
          <g className="ps-etch-shift">
            <path d="m53 61 50-47" strokeWidth="3" />
            <path d="M86 30V16L103 2v12h13l-16 16Z" fill={tint} />
          </g>
        </>
      );
    case "val":
      return (
        <>
          <path d="M15 28h90v62H70l-20 13V90H15Z" fill={ink} />
          <path d="M15 28h90v62H70l-20 13V90H15Z" fill={hatch} />
          <path
            d="M23 16h74q13 0 13 13v37q0 13-13 13H68L44 95V79H23q-13 0-13-13V29q0-13 13-13Z"
            fill={paper}
          />
          {[4, 10, 18, 11, 24, 8, 15, 20, 6].map((h, i) => (
            <path
              key={i}
              className="ps-etch-wave"
              d={"M" + (24 + i * 9) + " " + (48 - h) + "v" + 2 * h}
              strokeWidth="5"
              stroke={ink}
              style={{ animationDelay: i * 44 + "ms" }}
            />
          ))}
        </>
      );
    case "volt":
      return (
        <>
          <circle cx="60" cy="56" r="43" fill={hatch} strokeDasharray="2 5" />
          <path d="M3 58h20l6-14 8 27 9-13h30l6-11 9 22 6-11h19" strokeWidth="2" />
          <g className="ps-etch-pop">
            <path d="M61 6 36 62h20l-9 45 42-64H67L82 6Z" fill={ink} />
            <path d="M61 6 36 62h20l-9 45 36-62H60L76 6Z" fill={tint} />
          </g>
        </>
      );
  }
}
export function ExpertIllustration({ id }: { id: Id }) {
  const slug = useId();
  return (
    <svg
      viewBox="0 0 120 112"
      className="ps-print"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <defs>
        <pattern id={slug} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <path d="M0 0v4" strokeWidth="2" stroke="currentColor" opacity=".58" />
        </pattern>
      </defs>
      <Print id={id} hatch={"url(#" + slug + ")"} />
    </svg>
  );
}
