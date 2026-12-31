"use client";
import { useRef, useState } from "react";
import {
  Activity,
  CalendarDays,
  Compass,
  Copy,
  History,
  Inbox,
  LayoutGrid,
  type LucideIcon,
  Search,
  SlidersHorizontal,
  Target,
  X,
} from "lucide-react";
import { KeyHint } from "@prodspan/ui";
import { Dialog, useApp } from "./shared";
import { desktop, TeamAccess } from "./desktop";
import { absoluteRange, defaultFrom, epoch, pins, returnLocation } from "./core/url";

type Keys = [string, string];
const global: Keys[] = [
  ["⌘ K", "Search or run a command"],
  ["⌘ J", "Toggle product expert"],
  ["⌘ ⇧ L", "Switch reasoning lens"],
  ["⌘ ⇧ C", desktop ? "Export a report" : "Copy link with exact dates"],
  ["⌘ ⇧ D", desktop ? "Share this view" : "Build a shareable URL"],
  ["Ctrl ⇧ F", "Clear the query"],
  ["?", "Keyboard shortcuts"],
  ["Esc", "Close a menu or dialog"],
];
const view: Keys[] = [
  ["d t", "Switch density"],
  ["[", "Toggle navigation"],
  ["]", "Toggle signal facets"],
  ["/", "Focus query bar"],
  ["t", "Pick dates"],
  ["< / >", "Previous or next window"],
];
const records: Keys[] = [
  ["j / k", "Browse rows"],
  ["Enter", "Open details"],
  ["x", "Select row"],
  ["e", "Ask expert"],
  ["f", "Expand issue"],
  ["z", "Undo zoom"],
];
const planning: Keys[] = [
  ["n", "New bet, rule or strategy item"],
  ["1 – 4", "Strategy or competitor view"],
  ["⇧ A", "Show reports linked to revenue"],
  ["0", "Fit strategy to screen"],
  ["p", "Preview rule"],
  ["⌘ S", "Save rule"],
];
const inbox: Keys[] = [
  ["a", "Approve change"],
  ["u", "Undo change"],
  ["d", "Dismiss change"],
];

export function Shortcuts({
  close,
  letters,
  toggle,
  shortcut,
  routes,
}: {
  close: () => void;
  letters: boolean;
  toggle: (enabled: boolean) => void;
  shortcut: (keys: string) => string;
  routes: { key: string; title: string }[];
}) {
  const [query, search] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const sections: [string, LucideIcon, Keys[]][] = [
    ["Workspace", LayoutGrid, global],
    ["Go to", Compass, routes.filter((r) => r.key).map((r) => ["g " + r.key, r.title])],
    ["View and filters", SlidersHorizontal, view],
    ["Customer reports and issues", Activity, records],
    ["Planning", Target, planning],
    ["AI inbox", Inbox, inbox],
  ];
  const matches = sections
    .map(([title, Icon, entries]) => ({
      title,
      Icon,
      entries: entries.filter(([keys, name]) => {
        const text = [name, title, shortcut(keys), keys.replace("⌘", "command").replace("⇧", "shift")]
          .join(" ")
          .toLowerCase();
        return query
          .toLowerCase()
          .trim()
          .split(/\s+/)
          .every((t) => text.includes(t));
      }),
    }))
    .filter((group) => group.entries.length);
  function clear() {
    search("");
    input.current?.focus();
  }
  return (
    <Dialog title="Keyboard shortcuts" className="shortcut-dialog" close={close}>
      <div className="shortcut-search">
        <Search size={17} aria-hidden="true" />
        <input
          ref={input}
          className="field"
          data-initial-focus=""
          type="text"
          aria-label="Find a shortcut"
          value={query}
          placeholder="Find an action or key"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            search(e.target.value);
            e.currentTarget.closest("dialog")?.querySelector(".shortcut-results")?.scrollTo(0, 0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.preventDefault();
              e.stopPropagation();
              clear();
            }
          }}
        />
        {query && (
          <button type="button" className="icon-btn" aria-label="Clear search" onClick={clear}>
            <X />
          </button>
        )}
      </div>
      <div className="shortcut-results" tabIndex={0} role="region" aria-label="Shortcut reference">
        {matches.length ? (
          matches.map(({ title, Icon, entries }) => (
            <section key={title}>
              <h3>
                <Icon size={16} aria-hidden="true" />
                {title}
              </h3>
              <dl>
                {entries.map(([keys, name]) => {
                  const disabled = !letters && !/⌘|Ctrl|\?|Enter|Esc/.test(keys);
                  return (
                    <div key={keys} data-inactive={disabled}>
                      <dt>{name}</dt>
                      <dd>
                        {disabled ? (
                          <span className="muted">Off</span>
                        ) : (
                          <KeyHint keys={shortcut(keys).split(" ")} />
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ))
        ) : (
          <p role="status">No matching shortcuts. Try a page name or a key.</p>
        )}
      </div>
      <label className="shortcut-toggle">
        <input type="checkbox" checked={letters} onChange={(e) => toggle(e.target.checked)} />
        Enable single-key navigation and chords
      </label>
    </Dialog>
  );
}

const detailKeys = [
  "drawer",
  "tab",
  "step",
  "playbook",
  "returnTo",
  "inspect",
  "betId",
  "ostNode",
  "opportunityId",
  "analysisId",
  "blueprintId",
  "campaignId",
  "new",
  "targetId",
];
const expertKeys = ["copilot", "threadId", "ctx", "lens", "cw"];
// Copy the chosen context only. Preserve the page, filters and current time
// window even if the receiving browser uses a different default density.
export function LinkBuilder({ close }: { close: () => void }) {
  const { params, path, toast, go } = useApp();
  const [frozen, setFrozen] = useState(true);
  const [details, setDetails] = useState(true);
  const [preservePins, setPreservePins] = useState(true);
  const [thread, setThread] = useState(false);
  const [manual, setManual] = useState(false);
  const [now] = useState(Date.now);
  const next = new URLSearchParams(params);
  const range = absoluteRange(params, now);
  next.set("density", document.documentElement.dataset.density ?? "compact");
  if (frozen) {
    next.set("from", range.from);
    next.set("to", range.to);
    next.set("live", "0");
  }
  if (!details) for (const key of detailKeys) next.delete(key);
  // A saved view could bring excluded filters back when the link opens.
  // Apply the same choices to the back link from an expanded issue.
  function limitContext(scope: URLSearchParams) {
    if (!preservePins) {
      scope.delete("pin");
      scope.delete("view");
    }
    if (!thread) for (const key of expertKeys) scope.delete(key);
  }
  limitContext(next);
  // Source setup uses a destination name (bets or competitors) instead of a URL.
  const origin = params.get("returnTo");
  const back = origin?.startsWith("/") ? new URL(returnLocation(origin), location.origin) : null;
  const hasPins = pins(params).length || (details && back && pins(back.searchParams).length);
  const hasExpert = expertKeys.some((k) => params.has(k) || (details && back?.searchParams.has(k)));
  if (details && back) {
    limitContext(back.searchParams);
    back.searchParams.delete("returnTo");
    if (frozen) {
      back.searchParams.set("from", range.from);
      back.searchParams.set("to", range.to);
      back.searchParams.set("live", "0");
    }
    next.set("returnTo", back.pathname + back.search);
  }
  const link = location.origin + path + "?" + next;
  const input = useRef<HTMLInputElement>(null);
  if (desktop)
    return (
      <Dialog title="Share this view" close={close} className="link-dialog">
        <p>
          This workspace is private to your computer. To share a copy, export a briefing or a list of signals.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() => {
              close();
              go("/briefing");
            }}
          >
            Open briefing
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              close();
              go("/signals");
            }}
          >
            Open signals
          </button>
        </div>
        <p>
          <TeamAccess>Share live links with members of a team workspace.</TeamAccess>
        </p>
      </Dialog>
    );
  const fmt = new Intl.DateTimeFormat("en-GB", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
  const label = (value: string) => {
    if (value === "now") return "Now";
    const relative = /^now-(\d+)([mhdw])$/.exec(value);
    if (!relative) return fmt.format(epoch(value, now));
    const units: Record<string, string> = { m: "minute", h: "hour", d: "day", w: "week" };
    return relative[1] + " " + units[relative[2]!] + (relative[1] === "1" ? "" : "s") + " ago";
  };
  const choices: [string, boolean, (v: boolean) => void][] = [];
  if (hasPins) choices.push(["Include pinned filters", preservePins, setPreservePins]);
  if (detailKeys.some((k) => params.has(k))) choices.push(["Include open details", details, setDetails]);
  if (hasExpert) choices.push(["Include expert context", thread, setThread]);
  return (
    <Dialog title="Build a shareable URL" close={close} className="link-dialog">
      <div className="link-scope">
        <div className="link-window" aria-live="polite">
          <span className="state-icons" data-alternate={!frozen} aria-hidden="true">
            <CalendarDays />
            <History />
          </span>
          <span>
            {frozen
              ? label(range.from) + " – " + label(range.to) + " UTC"
              : label(params.get("from") || defaultFrom()) + " – " + label(params.get("to") || "now")}
          </span>
        </div>
        <label>
          <input
            type="checkbox"
            data-initial-focus=""
            checked={frozen}
            onChange={(e) => {
              setManual(false);
              setFrozen(e.target.checked);
            }}
          />
          Lock dates to UTC
        </label>
        {choices.map(([title, checked, change]) => (
          <label key={title}>
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => {
                setManual(false);
                change(e.target.checked);
              }}
            />
            {title}
          </label>
        ))}
      </div>
      <div className="link-preview">
        <label htmlFor="link-preview">Shareable URL</label>
        <input
          id="link-preview"
          ref={input}
          className="field"
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
        />
        {manual ? (
          <p role="status">Use your device’s Copy command on the selected link.</p>
        ) : (
          <p>Only people with access to this workspace can open the link.</p>
        )}
      </div>
      <button
        className="btn primary"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(link);
            close();
            toast("Link copied");
          } catch {
            setManual(true);
            input.current?.focus();
            input.current?.select();
          }
        }}
      >
        <Copy /> Copy URL
      </button>
    </Dialog>
  );
}
