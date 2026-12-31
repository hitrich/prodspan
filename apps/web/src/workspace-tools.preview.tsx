import type { ReactNode } from "react";
import { pageGroup } from "./page-directory";

// Small diagrams of each tool. One quiet construction line and one traced gesture.
// These are wayfinding symbols, never samples of a workspace's data.
const diagrams: Record<string, readonly [string, string]> = {
  "/overview": [
    "M14 82H186M14 59H186M14 36H186M26 20V84M175 20V84",
    "M15 68C35 68 34 44 54 44S76 73 96 66S119 24 140 37S166 56 184 21",
  ],
  "/surfaces": [
    "M12 29C67 29 57 78 111 78S152 45 188 45M12 73C53 73 74 17 109 17S139 69 188 69",
    "M12 51C61 51 49 30 84 30S112 62 138 62S161 22 188 22",
  ],
  "/signals": [
    "M15 51H185M33 40V62M58 24V78M83 16V86M108 33V69M133 24V78M158 40V62",
    "M16 51H46L55 40L67 62L81 18L98 83L112 44L122 62L140 33L152 51H184",
  ],
  "/strategy": [
    "M31 51H63Q74 51 74 38V30Q74 20 85 20H107M74 44V71Q74 81 84 81H107M110 51H137Q149 51 149 67V69Q149 81 161 81H181",
    "M19 51H132Q149 51 149 36V32Q149 20 163 20H181M173 12L181 20L173 28",
  ],
  "/bets": ["M16 26H184M16 51H184M16 76H184M63 12V89M138 12V89", "M23 26H67M48 51H122M98 76H176"],
  "/competitors": [
    "M15 82H185M15 53H185M15 24H185M27 80V32H48V80M85 80V46H106V80M144 80V26H165V80",
    "M42 81V50H63V81ZM100 81V22H121V81ZM159 81V36H180V81Z",
  ],
  "/rules": [
    "M12 71H36L46 61L60 71H71L93 19L110 70H138L157 57L171 71H188",
    "M14 44H24M34 44H44M54 44H64M74 44H84L93 19L102 44H112M122 44H132M142 44H152M162 44H172M182 44H188",
  ],
  "/briefing": [
    "M49 29H37V86H124M59 19H48V76H135M59 11H149V67H59ZM71 53H132M108 26H138M108 38H126",
    "M71 39L80 30L88 34L98 23M121 80H172M164 72L172 80L164 88",
  ],
  "/radar": [
    "M31 51H169M100 10V92M61 51A39 39 0 1 0 139 51A39 39 0 1 0 61 51M78 51A22 22 0 1 0 122 51A22 22 0 1 0 78 51",
    "M100 51L126 22A39 39 0 0 1 139 51M73 61a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M111 44a3 3 0 1 0 6 0a3 3 0 1 0 -6 0",
  ],
  "/pivot": [
    "M21 51H175M167 43L175 51L167 59M72 51C113 51 88 81 130 81H175M167 73L175 81L167 89",
    "M21 51H72C113 51 88 21 130 21H175M167 13L175 21L167 29",
  ],
  "/launch": [
    "M39 78H161M63 62H137M79 46H121M82 89Q35 67 63 30M118 89Q165 67 137 30",
    "M83 73L100 13L117 73L100 61ZM100 74V88",
  ],
  "/ai/inbox": [
    "M46 60L57 35H81M154 60L143 35H119M57 70H143M65 78H135M73 86H127",
    "M85 26L96 37L116 15M46 60H82L90 67H110L118 60H154",
  ],
  "/settings/ai": [
    "M14 19H44C75 19 48 51 86 51M14 83H44C75 83 48 51 86 51M114 51H186",
    "M14 51H74V36H87Q100 36 100 51Q100 66 87 66H74V51M100 44H110M100 58H110M116 36V66M116 51H186",
  ],
  "/sources": [
    "M24 22H126C146 22 132 51 153 51H178M24 80H126C146 80 132 51 153 51H178M32 34V68M48 34V68",
    "M24 51H178M166 39L178 51L166 63",
  ],
  "/settings": [
    "M25 24H175M25 51H175M25 78H175",
    "M25 24H66M66 24a6 6 0 1 0 12 0a6 6 0 1 0 -12 0M25 51H134M134 51a6 6 0 1 0 12 0a6 6 0 1 0 -12 0M25 78H93M93 78a6 6 0 1 0 12 0a6 6 0 1 0 -12 0",
  ],
  expert: [
    "M110 44H158Q169 44 169 55V69Q169 78 158 78H154V89L138 78H104Q94 78 94 69M121 61H145",
    "M51 58H43Q32 58 32 47V25Q32 14 43 14H103Q114 14 114 25V47Q114 58 103 58H67L51 70ZM50 30H96M50 42H79",
  ],
};

export function CommandPreview({
  id,
  label,
  icon,
  detail,
  section,
  route,
  current,
  children,
}: {
  id: string;
  label: string;
  icon?: ReactNode;
  detail?: string;
  section?: string;
  route?: string;
  current: boolean;
  children?: ReactNode;
}) {
  const group = pageGroup(route ?? id);
  const drawing = diagrams[route ?? id];
  return (
    <div className="command-preview" aria-hidden="true" data-group={group} data-command={id}>
      <div className="command-illustration" key={route ?? id}>
        {children ??
          (drawing ? (
            <svg
              viewBox="0 0 200 102"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={drawing[0]} opacity="0.25" strokeWidth="2" />
              <path d={drawing[1]} strokeWidth="3.5" pathLength="1" />
            </svg>
          ) : (
            icon
          ))}
      </div>
      <div className="command-description">
        <span>
          {section ?? group ?? "Action"}
          {current && " · Current"}
        </span>
        <strong>{label}</strong>
        {detail && <p>{detail}</p>}
      </div>
    </div>
  );
}
