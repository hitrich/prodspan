import { useState, type CSSProperties, type KeyboardEvent } from "react";
import type { LucideIcon } from "lucide-react";
import { Dialog } from "./shared";

type Page = {
  path: string;
  title: string;
  icon: LucideIcon;
  key: string;
  href: string;
  purpose: string;
  current: boolean;
  prepare?: (link: HTMLAnchorElement) => void;
};

// Every junction has a matching page. A focus move changes the symbol and its location,
// without moving the links under the pointer.
const groups = [
  {
    name: "Monitor",
    pages: ["/overview", "/signals", "/surfaces", "/rules", "/briefing"],
    points: [
      [22, 52],
      [75, 27],
      [128, 48],
      [179, 21],
      [232, 35],
    ],
    track: "M-2 57H10Q15 57 22 52L75 27L128 48L179 21L232 35Q241 37 256 32",
  },
  {
    name: "Plan and launch",
    pages: ["/radar", "/strategy", "/bets", "/pivot", "/launch", "/competitors"],
    points: [
      [22, 39],
      [73, 39],
      [129, 19],
      [129, 59],
      [188, 19],
      [231, 59],
    ],
    track: "M-2 39H73C99 39 94 19 120 19H256M73 39C99 39 94 59 120 59H256M145 59C175 59 149 19 188 19",
  },
  {
    name: "Workspace",
    pages: ["/ai/inbox", "/settings/ai", "/sources", "/settings"],
    points: [
      [24, 20],
      [86, 58],
      [165, 20],
      [230, 58],
    ],
    track:
      "M-2 20H24C55 20 55 58 86 58C125 58 126 20 165 20C195 20 200 58 230 58H256M-2 58H24C55 58 55 20 86 20C125 20 126 58 165 58C195 58 200 20 230 20H256",
  },
] as const;

export function pageGroup(path: string) {
  return groups.find((group) => group.pages.some((href) => href === path))?.name;
}

function PageMap({
  group,
  pages,
  letters,
  go,
}: {
  group: (typeof groups)[number];
  pages: Page[];
  letters: boolean;
  go: (path: string) => void;
}) {
  const [hovered, hover] = useState<number | null>(null);
  const [focused, focus] = useState<number | null>(null);
  const here = pages.findIndex((page) => page.current);
  const index = hovered ?? focused ?? (here < 0 ? 1 : here);
  const [x, y] = group.points[index]!;
  const MarkerIcon = pages[index]!.icon;
  return (
    <section onPointerLeave={() => hover(null)} onBlur={() => focus(null)}>
      <h3>{group.name}</h3>
      <div className="page-route" aria-hidden="true" data-index={index}>
        <svg viewBox="0 0 254 78" fill="none" focusable="false">
          <path
            d={group.track}
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
            pathLength="1"
          />
          {group.points.map(([a, b]) => (
            <circle
              key={a + "-" + b}
              cx={a}
              cy={b}
              r="4"
              fill="var(--bg-elevated)"
              stroke="currentColor"
              strokeWidth="2"
            />
          ))}
          <g className="route-marker" style={{ transform: "translate(" + x + "px," + y + "px)" }}>
            <circle r="19" fill="var(--bg-elevated)" />
            <circle r="16" fill="currentColor" />
            <MarkerIcon x={-9} y={-9} width={18} height={18} stroke="var(--bg-elevated)" strokeWidth={2.2} />
          </g>
        </svg>
      </div>
      {pages.map(({ path, title, icon: Icon, href, purpose, current, key, prepare }, i) => (
        <a
          key={path}
          href={href}
          style={
            {
              "--stop-x": group.points[i]![0] / 254,
              "--stop-y": group.points[i]![1] / 254,
            } as CSSProperties
          }
          aria-current={current ? "page" : undefined}
          onFocus={(event) => {
            prepare?.(event.currentTarget);
            hover(null);
            focus(i);
          }}
          onPointerEnter={(event) => {
            if (event.pointerType !== "touch") hover(i);
            if (event.pointerType === "mouse") prepare?.(event.currentTarget);
          }}
          onPointerLeave={() => hover(null)}
          onClick={(e) => {
            if (e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return;
            e.preventDefault();
            go(path);
          }}
        >
          <Icon size={18} aria-hidden />
          <span>
            {title}
            <small>{purpose}</small>
          </span>
          {letters && key && (
            <kbd aria-hidden="true">
              <span>G </span>
              {key.toUpperCase()}
            </kbd>
          )}
        </a>
      ))}
    </section>
  );
}

function move(event: KeyboardEvent<HTMLDivElement>) {
  if (
    !(event.target instanceof HTMLAnchorElement) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const key = event.key;
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
  const rows = Array.from(event.currentTarget.querySelectorAll("a"));
  const from = event.target.getBoundingClientRect();
  const vertical = key === "ArrowUp" || key === "ArrowDown";
  const sign = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1;
  // Resolve neighbors by position so a wrapped two-up phone list keeps natural arrow key order.
  const neighbors = rows
    .map((link) => {
      const rect = link.getBoundingClientRect();
      const dx = rect.left - from.left,
        dy = rect.top - from.top;
      const along = (vertical ? dy : dx) * sign,
        across = Math.abs(vertical ? dx : dy);
      return { link, distance: along + across * 2, along };
    })
    .filter(({ along }) => along > 1)
    .sort((a, b) => a.distance - b.distance);
  event.preventDefault();
  const target = key === "Home" ? rows[0] : key === "End" ? rows.at(-1) : neighbors[0]?.link;
  target?.focus();
}

export function PageDirectory({
  pages,
  letters,
  go,
  close,
}: {
  pages: Page[];
  letters: boolean;
  go: (path: string) => void;
  close: () => void;
}) {
  return (
    <Dialog className="page-browser" title="Browse pages" close={close}>
      <div className="page-groups" onKeyDown={move}>
        {groups.map((group) => (
          <PageMap
            key={group.name}
            group={group}
            pages={group.pages.map((href) => pages.find((page) => page.path === href)!)}
            letters={letters}
            go={go}
          />
        ))}
      </div>
    </Dialog>
  );
}
