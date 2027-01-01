"use client";
import { Avatar, Button, SegmentedControl, Spinner, Switch } from "@prodspan/ui";
import {
  ArrowRight,
  Building2,
  CalendarDays,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Clipboard,
  CloudUpload,
  Code2,
  Compass,
  Database,
  FileDiff,
  Globe,
  History,
  KeyRound,
  Layers,
  Lock,
  type LucideIcon,
  Moon,
  PanelsTopLeft,
  Plus,
  RefreshCw,
  Rows3,
  ScanSearch,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Users,
  Waypoints,
} from "lucide-react";
import { motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import { type FormEvent, Fragment, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { SpanMascot } from "../brand";
import { desktop, TeamAccess } from "../desktop";
import { Guidance } from "../guidance";
import { usePages } from "../product/pages";
import { Detail } from "../product/ui";
import { api, Dialog, num, refreshData, State, timeAgo, useApp, useData } from "../shared";
import { type Connector, isProvider, needsActivation, providers } from "./connector-model";
import { type ConnectorEntry, ConnectorSetup, Secret, sourceMarks } from "./connector-setup";
import type { ProductWebsiteSnapshot, Surface } from "./models";
import { type Destination, ImportSignals } from "./source-import";
import {
  anyDetectedPosthogOrigin,
  crawlErrorMessage,
  formatWebsiteHost,
  normalizeWebsiteUrlInput,
  surfaceWebsiteBadge,
} from "./surface-website";
import "./settings.css";

type PlanningStep = { screen: "bets" | "competitors" | "journey" | "tracking"; ostNode?: string };
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
function sourceActivity(c: Connector) {
  if (c.last_error) return "Open details to review the last error";
  if (
    c.last_webhook_at &&
    (!c.last_synced_at || Date.parse(c.last_webhook_at) > Date.parse(c.last_synced_at))
  )
    return "Last event " + timeAgo(c.last_webhook_at);
  if (c.last_synced_at) return "Last sync · " + timeAgo(c.last_synced_at);
  return c.has_credentials ? "Waiting for the first import" : "Waiting for the first event";
}
const quickSources = [
  ["slack", "Feedback from your channels"],
  ["posthog", "Exceptions, custom events & page activity"],
  ["github", "Issues, releases and pull requests"],
  ["linear", "Issue details and priorities"],
  ["stripe", "Subscriptions and billing"],
  ["intercom", "Conversations and replies"],
  ["zendesk", "Tickets and satisfaction ratings"],
  ["custom_webhook", "Events from your server"],
] as const;
function SourceIcon({ provider }: { provider: string }) {
  const Mark = isProvider(provider) ? sourceMarks[provider] : Database;
  return <Mark size={18} aria-hidden="true" />;
}
const roles = ["viewer", "engineer", "product_lead", "owner"];
const roleHelp: Record<string, string> = {
  viewer: "Explore signals, surfaces and briefings.",
  engineer: "Import signals, review failed imports and create API keys.",
  product_lead: "Manage surfaces, connectors, competitors and check rules.",
  owner: "Manage members, workspace settings and administrative keys.",
};
const roleName = (role: string) => role.charAt(0).toUpperCase() + role.slice(1).replaceAll("_", " ");
function RoleGuide({ current }: { current: string }) {
  const [preview, setPreview] = useState(current);
  const highlight = useId();
  const still = useReducedMotion();
  return (
    <div className="ps-role-preview">
      <div
        className="ps-role-picker"
        role="group"
        aria-label="Preview role permissions"
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = buttons.findIndex((button) => button === event.target);
          if (index < 0) return;
          // On narrow screens the four roles wrap into two columns.
          const columns = buttons[0]?.offsetTop === buttons[1]?.offsetTop ? 2 : 1;
          const next: Record<string, number> = {
            Home: 0,
            End: buttons.length - 1,
            ArrowLeft: index - 1,
            ArrowRight: index + 1,
            ArrowDown: index + columns,
            ArrowUp: index - columns,
          };
          const target = next[event.key];
          if (target === undefined) return;
          event.preventDefault();
          const button = buttons[(target + buttons.length) % buttons.length];
          button?.focus();
          button?.click();
        }}
      >
        {roles.map((role, rank) => (
          <button
            key={role}
            type="button"
            aria-pressed={preview === role}
            aria-description={role === current ? "Your current workspace role" : undefined}
            onClick={() => setPreview(role)}
          >
            {preview === role && (
              <motion.span
                aria-hidden="true"
                className="ps-role-selection"
                layoutId={still ? undefined : highlight}
                transition={{ type: "spring", stiffness: 470, damping: 36 }}
              />
            )}
            <svg aria-hidden="true" height="16" width="22" viewBox="0 0 22 16" fill="currentColor">
              {roles.map((name, i) => (
                <rect
                  key={name}
                  x={6 * i}
                  y={11 - 3 * i}
                  width={4}
                  height={4 + 3 * i}
                  rx="1"
                  opacity={rank >= i ? 1 : 0.18}
                />
              ))}
            </svg>
            {roleName(role)}
          </button>
        ))}
      </div>
      <ul className="ps-role-guide" aria-label={roleName(preview) + " access"} aria-live="polite">
        {roles.map((role, index) => {
          const allowed = index <= roles.indexOf(preview);
          const Icon = allowed ? Check : Lock;
          return (
            <li key={role} data-allowed={allowed}>
              <Icon size={16} key={String(allowed)} aria-label={allowed ? "Included" : "Restricted"} />
              {roleHelp[role]}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
function auditLabel(label: string) {
  return roleName(label.replaceAll(".", " ").replaceAll("_", " "))
    .replace(/\bai mutation ledger\b/gi, "AI inbox")
    .replace(/\bai mutation\b/gi, "AI change")
    .replace(/\b(ai|api|mcp)\b/gi, (word) => word.toUpperCase());
}
type AuditEntry = {
  id: string;
  action: string;
  actor_role: string;
  resource_type: string;
  created_at: string;
};

function FirstAudit() {
  const { setParams, go } = useApp();
  const destinations = [
    ["View members", Users, () => setParams({ tab: "members" })],
    ["View API keys", KeyRound, () => setParams({ tab: "keys" })],
    ["View sources", Waypoints, () => go("/sources")],
  ] as const;
  return (
    <div className="ps-first-audit">
      <div role="status">
        <svg aria-hidden="true" viewBox="0 0 164 100" fill="none">
          <path d="M12 56 34 20H131L152 56V86H12Z" fill="var(--chart-2)" fillOpacity=".36" />
          {destinations.map(([name, Icon], i) => (
            <g key={name} transform={"rotate(" + (i * 18 - 18) + " 82 72)"}>
              <g className="ps-audit-slip">
                <rect
                  x={20 + i * 40}
                  y={i === 1 ? 5 : 14}
                  width="44"
                  height="64"
                  rx="6"
                  fill="var(--bg-surface)"
                  stroke="var(--border-default)"
                />
                <Icon
                  x={32 + i * 40}
                  y={i === 1 ? 16 : 26}
                  width={20}
                  height={20}
                  stroke="currentColor"
                  strokeWidth={1.7}
                />
              </g>
            </g>
          ))}
          <path
            d="M12 54H57Q60 54 62 58L65 65H99L102 58Q104 54 107 54H152V85Q152 93 144 93H20Q12 93 12 85Z"
            fill="var(--chart-2)"
          />
          <path d="M70 79H94" stroke="var(--bg-surface)" strokeWidth="4" strokeLinecap="round" />
        </svg>
        <h3>No events recorded yet</h3>
        <p className="muted">Changes to workspace roles, API keys and data sources will appear here.</p>
      </div>
      <div role="group" aria-label="Review workspace access">
        {destinations.map(([name, Icon, visit]) => (
          <button key={name} type="button" onClick={visit}>
            <Icon size={17} aria-hidden="true" /> {name} <ArrowRight size={15} aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}

function AuditHistory({ entries }: { entries: AuditEntry[] }) {
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<number>();
  const search = query.trim().toLowerCase();
  const filtered = entries.filter((e) =>
    [e.action, e.resource_type, e.actor_role].some(
      (value) => value && auditLabel(value).toLowerCase().includes(search),
    ),
  );
  const byMinute = new Set(filtered.map((item) => new Date(item.created_at).toDateString())).size === 1;
  const interval = (item: AuditEntry) => {
    const date = new Date(item.created_at);
    return byMinute ? date.setSeconds(0, 0) : date.setHours(0, 0, 0, 0);
  };
  const dates = new Map<number, number>();
  for (const item of filtered) {
    const date = interval(item);
    dates.set(date, (dates.get(date) ?? 0) + 1);
  }
  const recent = [...dates].slice(0, 8);
  const peak = Math.max(1, ...recent.map(([, count]) => count));
  const selected = recent.length > 1 && recent.some(([date]) => date === period) ? period : undefined;
  const matches = selected === undefined ? filtered : filtered.filter((item) => interval(item) === selected);
  return (
    <div className="ps-audit-timeline">
      <div className="ps-audit-filter">
        <Search aria-hidden="true" size={16} />
        <input
          type="search"
          value={query}
          aria-label="Search loaded events"
          placeholder="Find an action, resource or role"
          onChange={(e) => {
            setPeriod(undefined);
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              setPeriod(undefined);
              setQuery("");
            }
          }}
        />
        <small role="status">
          {matches.length} of {entries.length} loaded
        </small>
      </div>
      {recent.length > 1 && (
        <div className="ps-audit-days" role="group" aria-label="Filter by activity">
          <small>{byMinute ? "Recent active minutes" : "Recent active days"}</small>
          <div>
            {recent.map(([date, count]) => {
              const when = new Date(date);
              const short = byMinute
                ? when.toTimeString().slice(0, 5)
                : when.toLocaleDateString(undefined, { month: "short", day: "numeric" });
              const label =
                (byMinute ? when.toLocaleString() : when.toDateString()) +
                " · " +
                count +
                (count === 1 ? " event" : " events");
              return (
                <button
                  key={date}
                  type="button"
                  aria-label={short + " " + count + (count === 1 ? " event" : " events")}
                  aria-description={when.toDateString()}
                  title={label}
                  aria-pressed={selected === date}
                  onClick={() => setPeriod(selected === date ? undefined : date)}
                >
                  <i aria-hidden="true" style={{ transform: "scaleY(" + count / peak + ")" }} />
                  <span>{short}</span> <b>{count}</b>
                </button>
              );
            })}
          </div>
          {selected !== undefined && (
            <button className="text-link" onClick={() => setPeriod(undefined)}>
              Show all times
            </button>
          )}
        </div>
      )}
      {!matches.length && (
        <p className="muted">
          No matches in the loaded events.{" "}
          <button className="text-link" onClick={() => setQuery("")}>
            Clear search
          </button>
        </p>
      )}
      {matches.map((l, i) => {
        const date = new Date(l.created_at);
        const firstOfDay = !i || date.toDateString() !== new Date(matches[i - 1]!.created_at).toDateString();
        const resource = l.resource_type || l.action;
        const Icon = /member|user/i.test(resource)
          ? Users
          : /key/i.test(resource)
            ? KeyRound
            : /workspace/i.test(resource)
              ? Building2
              : /connector/i.test(resource)
                ? Waypoints
                : History;
        return (
          <Fragment key={l.id}>
            {firstOfDay && <h3>{date.toLocaleDateString(undefined, { dateStyle: "full" })}</h3>}
            <div className="setting-row ps-log-entry">
              <Icon size={16} aria-hidden="true" />
              <div>
                <b title={l.action}>{auditLabel(l.action)}</b>
                <small>
                  {l.actor_role ? roleName(l.actor_role) : "Role unavailable"}
                  {l.resource_type && !auditLabel(l.action).startsWith(auditLabel(l.resource_type) + " ") && (
                    <> · {auditLabel(l.resource_type)}</>
                  )}
                </small>
              </div>
              <time dateTime={l.created_at} title={date.toUTCString()}>
                {date.toLocaleTimeString(undefined, { timeStyle: "medium" })}
              </time>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

type Member = { user_id: string; email: string; full_name: string; role: string };
type Key = {
  id: string;
  key_prefix: string;
  scopes: string[];
  name: string;
  created_at: string;
  expires_at: string | null;
  surface_allowlist: string[] | null;
  ip_allowlist: string[] | null;
  last_used_at: string | null;
};
const scopes: Record<string, string[]> = {
  ps_ing: ["ingest:write"],
  ps_qry: ["signals:read", "strategy:read", "query:read"],
  ps_mcp: ["mcp:read", "ai:invoke", "mutations:propose"],
  ps_adm: [
    "ingest:write",
    "signals:read",
    "strategy:read",
    "query:read",
    "rules:write",
    "competitors:write",
    "ai:invoke",
    "mutations:propose",
    "bridge:connect",
    "mcp:read",
    "admin:write",
    "admin:all",
  ],
};
const permissions: Record<string, string> = {
  "ingest:write": "Send signals",
  "signals:read": "Read signals",
  "strategy:read": "Read strategy",
  "query:read": "Run searches",
  "rules:write": "Edit check rules",
  "competitors:write": "Edit competitors",
  "ai:invoke": "Ask the expert",
  "mutations:propose": "Propose changes",
  "bridge:connect": "Pair an agent",
  "mcp:read": "Read through MCP",
  "admin:write": "Manage settings",
  "admin:all": "Full admin access",
};
function NameAndSlug({ workspace = false }: { workspace?: boolean }) {
  const [slug, setSlug] = useState("");
  const manual = useRef(false);
  const hint = workspace
    ? "Use 2–63 lowercase letters, numbers or hyphens. Begin with a letter or number."
    : "Use 2–63 lowercase letters, numbers, hyphens or underscores. Begin with a letter or number.";
  return (
    <>
      <label>
        Name
        <input
          className="field"
          name="name"
          placeholder={workspace ? "Product team" : "Checkout"}
          maxLength={120}
          pattern=".*\S.*"
          required
          onChange={(e) => {
            if (!manual.current)
              setSlug(
                e.target.value
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-|-$/g, "")
                  .slice(0, 63),
              );
          }}
        />
      </label>
      <label>
        {workspace ? "Workspace short name" : "Short name for imports"}
        <input
          className="field"
          required
          name="slug"
          value={slug}
          maxLength={63}
          onChange={(e) => {
            manual.current = true;
            setSlug(e.target.value);
          }}
          placeholder={workspace ? "product-team" : "checkout"}
          title={hint}
          pattern={workspace ? "[a-z0-9][a-z0-9\\-]{1,62}" : "[a-z0-9][a-z0-9_\\-]{1,62}"}
          aria-describedby="ps-slug-hint"
        />
      </label>
      <small id="ps-slug-hint">{hint}</small>
    </>
  );
}
function Block({
  title,
  icon: Icon,
  children,
  action,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="panel setting-block">
      <div className="between ps-setting-title">
        <h2>
          <Icon size={17} aria-hidden="true" />
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const endpoints = [
  "/v1/ingest/signals",
  "/v1/gtm/ingest/attribution",
  "/v1/ingest/otlp/v1/logs",
  "/v1/ingest/otlp/v1/traces",
  "/v1/ingest/otlp/v1/metrics",
];

function IngestionEndpoints() {
  const { toast } = useApp();
  const origin = desktop ? "" : location.origin;
  const copyLabel = desktop ? "Copy API path" : "Copy full URL";
  const [copied, setCopied] = useState("");
  const [manual, setManual] = useState("");
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(""), 2000);
    return () => clearTimeout(timeout);
  }, [copied]);
  return (
    <div className="ps-endpoints">
      {endpoints.map((path) => (
        <button
          type="button"
          key={path}
          aria-description={copyLabel}
          title={copied === path ? "Copied" : copyLabel}
          data-copied={copied === path}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(origin + path);
              setCopied(path);
              setManual("");
              toast(desktop ? "API path copied" : "Endpoint URL copied");
            } catch {
              setManual(origin + path);
            }
          }}
        >
          <span className="ps-method">POST</span>
          <code>{path}</code>
          <span className="state-icons" aria-hidden="true" data-alternate={copied === path}>
            <Clipboard />
            <Check />
          </span>
        </button>
      ))}
      {manual && (
        <label className="ps-manual-copy">
          {desktop ? "Select and copy this API path" : "Select and copy this URL"}
          <input
            key={manual}
            autoFocus
            readOnly
            className="field"
            value={manual}
            onFocus={(e) => e.target.select()}
          />
        </label>
      )}
    </div>
  );
}

// Keep the plan still as daylight changes. The landscape belongs only to this preview.
function PreviewSky({ night }: { night: boolean }) {
  const still = useReducedMotion();
  // A single spring follows the cable in SVG space, including mid-trip reversals.
  const stop = night ? 0.21 : 0.84;
  const travel = useSpring(stop, { stiffness: 90, damping: 19, restDelta: 0.0001, restSpeed: 0.001 });
  const x = useTransform(travel, (t) => 420 * t);
  const y = useTransform(travel, (t) => 9 * (1 - t) ** 2 + 180 * t * (1 - t) + 20 * t ** 2);
  useEffect(() => {
    if (still) travel.jump(stop);
    else travel.set(stop);
  }, [still, stop, travel]);
  const transition = { duration: still ? 0 : 0.5, ease: [0.2, 0, 0, 1] as const };
  return (
    <div className="ps-sky" aria-hidden="true">
      <motion.div
        className="ps-twilight"
        initial={false}
        animate={{ opacity: night ? 1 : 0 }}
        transition={transition}
      />
      <motion.svg
        className="ps-daylight"
        viewBox="0 0 48 48"
        initial={false}
        animate={night ? { y: 56, x: 24, opacity: 0 } : { y: 0, x: 0, opacity: 1 }}
        transition={transition}
      >
        <circle cx="24" cy="24" r="20" fill="#ffb450" />
        <circle cx="24" cy="24" r="16" fill="#fff1ad" />
      </motion.svg>
      <motion.svg
        className="ps-moonlight"
        viewBox="0 0 48 48"
        initial={false}
        animate={night ? { y: 0, x: 0, opacity: 1 } : { y: 56, x: -24, opacity: 0 }}
        transition={transition}
      >
        <path fill="#fff7d8" d="M31 6a19 19 0 1 0 11 24A17 17 0 0 1 31 6Z" />
        <path fill="#fff7d8" d="M37 5l1 4 4 1-4 1-1 4-1-4-4-1 4-1z" />
      </motion.svg>
      <svg className="ps-horizon" viewBox="0 0 420 240" preserveAspectRatio="none" fill="currentColor">
        <motion.g
          initial={false}
          animate={{ x: night ? 46 : 0, opacity: night ? 0 : 1 }}
          transition={transition}
        >
          <path
            fill="#fff6d9"
            opacity=".65"
            d="M154 32h69c-8-6-12-6-20-5-4-10-17-8-20-3-12-2-17-1-20 6zm118-19h46c-3-3-7-5-15-4-6-7-15-5-18 0-5-1-9 0-13 4Z"
          />
          <path
            d="M242 23q6-1 9 4 4-6 9-6m-28-4q4 0 6 3 2-4 6-4"
            strokeWidth="1.3"
            strokeLinecap="round"
            fill="none"
            stroke="currentColor"
          />
        </motion.g>
        <motion.g initial={false} animate={{ x: night ? -8 : 0 }} transition={transition}>
          <path
            opacity=".38"
            d="M0 67 65 27 96 47 137 31 176 55 225 36 268 52 330 31 361 50 425 19 435 22V240H0Z"
          />
          <path
            opacity=".76"
            fill="#fff8e8"
            d="M37 44 65 27 85 40 68 35 67 40 60 35 58 38 55 36Zm83-6 17-7 13 8-12-3-5 3-2-3Zm79 8 26-10 19 7-10-1-3 3-7-5-9 4 2-3Z"
          />
        </motion.g>
        <motion.path
          initial={false}
          animate={{ x: night ? -14 : 0 }}
          transition={transition}
          opacity=".66"
          d="M0 54 45 37 82 68 117 48 177 75 236 51 276 68 347 38 388 57 438 32V240H0Z"
        />
        <path d="M0 9Q210 90 420 20" fill="none" stroke="currentColor" strokeWidth="1.1" />
        <motion.path
          initial={false}
          animate={{ x: night ? 16 : 0 }}
          transition={transition}
          d="M-18 52Q24 44 70 78T186 105Q310 114 358 73L420 45V240H-18Z"
        />
        <path d="M11 60H2l6-10H4l5-9H6l6-10 6 10h-3l5 9h-4l6 10Zm17 4h-8l6-10h-3l5-10 6 10h-3l6 10Zm322 26 18-29h-7l12-16 12 16h-7l10 13Zm36-22 12-20h-6l9-15 9 15h-5l10 18Z" />
        <motion.g style={{ x, y }}>
          <g transform="scale(.8) translate(-16 -2)">
            <path
              d="M13 2h7M16 2v7m-4 0h8"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path d="M5 12q0-2 3-2h16q3 0 3 2l3 12q0 7-5 7H7q-5 0-5-7Z" fill="#a64336" />
            <path d="M8 13h6v9H6Zm10 0h6l2 9h-8Z" fill={night ? "#ffdf8b" : "#472941"} />
            <path d="M4 25h24" stroke="#ffe7b5" strokeWidth="1.8" />
          </g>
        </motion.g>
      </svg>
    </div>
  );
}

function Appearance({ workspace }: { workspace?: string }) {
  const { params, setParams, theme, toggleTheme, toggleDensity } = useApp();
  const brief = (params.get("density") ?? document.documentElement.dataset.density) === "brief";
  const changes = params.get("aiDiffs") !== "0";
  const preferences = [
    {
      label: "Dark theme",
      help: theme === "dark" ? "Ink" : "Satin",
      Icon: theme === "dark" ? Moon : Sun,
      active: theme === "dark",
      toggle: toggleTheme,
    },
    {
      label: "Roomier layout",
      help: "Add space between rows and panels.",
      Icon: Rows3,
      active: brief,
      toggle: toggleDensity,
    },
    {
      label: "Show AI changes",
      help: "Preview suggested edits next to the original.",
      Icon: FileDiff,
      active: changes,
      toggle: (v: boolean) => setParams({ aiDiffs: v ? 1 : 0 }),
    },
  ];
  return (
    <Block title="Appearance" icon={PanelsTopLeft}>
      <div className="ps-appearance">
        <div>
          {preferences.map(({ label, help, Icon, active, toggle }) => (
            <label className="ps-pref" key={label}>
              <Icon size={17} aria-hidden="true" />
              <span>
                <b>{label}</b>
                <small>{help}</small>
              </span>
              <Switch aria-label={label} checked={active} onCheckedChange={toggle} />
            </label>
          ))}
        </div>
        <figure className="ps-appearance-sample" data-brief={brief} data-night={theme === "dark"}>
          <PreviewSky night={theme === "dark"} />
          <button
            type="button"
            className="ps-sky-switch"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch workspace to Satin" : "Switch workspace to Ink"}
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <div aria-hidden="true" className="ps-miniature">
            <b>
              <Building2 size={14} />
              <em>{workspace}</em>
            </b>
            <span>
              <CircleCheck size={14} className="win" />
              Interview users
              <strong>Done</strong>
            </span>
            <span>
              <CircleDot size={14} />
              Test signup
              <strong>
                {changes ? (
                  <>
                    <s>2 days</s>
                    <ins>3 days</ins>
                  </>
                ) : (
                  "2 days"
                )}
              </strong>
            </span>
            <span>
              <CircleDashed size={14} />
              Launch pilot<strong>Next</strong>
            </span>
          </div>
          <figcaption>Sample plan · {brief ? "Roomy" : "Compact"} view</figcaption>
        </figure>
      </div>
    </Block>
  );
}
function useSubmit() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  function submit(callback: (values: Record<string, string>, form: FormData) => Promise<void>) {
    return async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (busy) return;
      const form = new FormData(e.currentTarget);
      setBusy(true);
      setError("");
      try {
        await callback(Object.fromEntries(form) as Record<string, string>, form);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    };
  }
  return { busy, submit, error, reset: () => setError("") };
}
type Confirmation = {
  title: string;
  detail: string;
  action: string;
  confirm: () => Promise<void>;
};
function ConfirmChange({ change, close }: { change: Confirmation; close: () => void }) {
  const { busy, submit, error } = useSubmit();
  return (
    <Dialog title={change.title} busy={busy} close={close}>
      <form
        className="stack ps-setup-form"
        aria-busy={busy}
        onSubmit={submit(async () => {
          await change.confirm();
          close();
        })}
      >
        <p>{change.detail}</p>
        {error && (
          <p className="loss" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="btn" disabled={busy} type="button" onClick={close}>
            Cancel
          </button>
          <button className="btn ps-confirm-change" disabled={busy} type="submit">
            {busy && <Spinner />}
            {change.action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
export function Sources() {
  const { go, toast, session, params, setParams } = useApp();
  const connectors = useData<Connector[]>("/v1/connectors");
  const surfaces = useData<Surface[]>("/v1/surfaces");
  const [created, setCreated] = useState<Destination & { next?: PlanningStep }>();
  const next = useRef<PlanningStep | undefined>(undefined);
  const continueButton = useRef<HTMLButtonElement>(null);
  const setupForm = useRef<HTMLFormElement>(null);
  const options = surfaces.data ?? [];
  // A newly created surface may not be in the cached health rollup yet.
  const surfaceList = {
    ...surfaces,
    options: created && !options.some((s) => s.id === created.id) ? [created, ...options] : options,
  };
  const [modal, setModal] = useState("");
  const [entry, setEntry] = useState<ConnectorEntry>();
  const { busy, error, submit, reset } = useSubmit();
  const failureButton = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState("");
  const [scanningSurfaceId, setScanningSurfaceId] = useState("");
  const [surfaceWebsiteDraft, setSurfaceWebsiteDraft] = useState("");
  const [scanOnCreate, setScanOnCreate] = useState(true);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const canImport = !session.read_only && session.role !== "viewer";
  const canManage = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const canScan = !session.read_only && !session.demo && session.role !== "viewer";
  const detectedPosthogOrigin = anyDetectedPosthogOrigin(connectors.data);
  const [allSources, setAllSources] = useState(false);
  const [dlq, setDlq] = useState(false);
  const failures = useData<{ id: string; name: string; reason: string; failed_at: string; status: string }[]>(
    dlq ? "/v1/ingest/dlq" : null,
  );
  function open(m: string, followUp?: PlanningStep) {
    reset();
    next.current = followUp;
    if (m === "surface") {
      setSurfaceWebsiteDraft("");
      setScanOnCreate(true);
    }
    setModal(m);
  }
  async function scanSurface(s: Surface) {
    if (scanningSurfaceId || !canScan || !s.website_url) return;
    setScanningSurfaceId(s.id);
    try {
      const result = await api<{ surface: Surface; snapshot: ProductWebsiteSnapshot }>(
        "/v1/surfaces/" + s.id + "/crawl",
        {},
        "POST",
      );
      const count = result.snapshot?.pages_crawled ?? result.snapshot?.pages?.length ?? 0;
      surfaces.reload();
      void refreshData();
      toast(
        count > 0
          ? `Scanned ${count} ${count === 1 ? "page" : "pages"} for ${s.name}`
          : `Finished scanning ${s.name}`,
      );
    } catch (e) {
      toast(crawlErrorMessage(e));
    } finally {
      setScanningSurfaceId("");
    }
  }
  const setup = params.get("setup");
  const returnTo = params.get("returnTo");
  const ostNode = params.get("ostNode");
  const provider = params.get("provider");
  const connectorId = params.get("connectorId");
  const requestedSurface = params.get("surface");
  useEffect(() => {
    if (!setup || new URLSearchParams(location.search).get("setup") !== setup) return;
    if (setup === "surface" || setup === "connector") {
      if (setup === "connector" && connectorId) {
        if (uuid.test(connectorId)) setEntry({ connectorId });
        else toast("This connector link is invalid. Choose a source from the list.");
      } else if (canManage && setup === "connector") {
        if (provider && !isProvider(provider)) toast("Choose a supported provider to continue.");
        setEntry({
          provider: isProvider(provider) ? provider : undefined,
          surface: requestedSurface ?? undefined,
        });
      } else if (canManage) {
        const node = ostNode && uuid.test(ostNode) ? ostNode : undefined;
        const planning =
          returnTo === "bets" ||
          returnTo === "competitors" ||
          returnTo === "journey" ||
          returnTo === "tracking";
        open("surface", planning ? { screen: returnTo, ostNode: node } : undefined);
      } else
        toast(
          session.read_only
            ? "This workspace is read only."
            : "Ask a product lead or owner to add a " + setup + ".",
        );
    } else if (setup === "import" || setup === "sample") {
      if (canImport) return; // The import form handles focus and consumes these entries.
    } else return;
    setParams({
      setup: null,
      surface: null,
      returnTo: null,
      ostNode: null,
      provider: null,
      connectorId: null,
    });
  }, [
    setup,
    returnTo,
    ostNode,
    provider,
    connectorId,
    requestedSurface,
    setParams,
    session.read_only,
    canImport,
    canManage,
    toast,
  ]);
  useEffect(() => {
    if (modal) setupForm.current?.querySelector<HTMLElement>("input, select")?.focus();
  }, [modal]);
  useEffect(() => {
    if (created?.next) continueButton.current?.focus();
  }, [created]);
  async function update(c: Connector, remove = false) {
    if (pending) return;
    setPending(c.id);
    try {
      await api(
        "/v1/connectors/" + c.id,
        remove ? undefined : { status: needsActivation(c.status) ? "active" : "paused" },
        remove ? "DELETE" : "PATCH",
      );
      connectors.reload();
      toast(c.name + (remove ? " disconnected" : needsActivation(c.status) ? " enabled" : " paused"));
    } catch (e) {
      if (remove) throw e;
      toast((e as Error).message);
    } finally {
      setPending("");
    }
  }
  return (
    <div className="settings-page stack ps-settings ps-sources">
      <div className="between">
        <h1>Data sources</h1>
        {canManage && (
          <Button size="sm" leadingIcon={<Plus />} onClick={() => open("surface")}>
            Add surface
          </Button>
        )}
      </div>
      {created?.next && (
        <div className="ps-added-surface">
          <Check className="win" size={17} aria-hidden="true" />
          <p role="status">
            <b>{created.name}</b> is ready. Continue planning or import signals below.
          </p>
          <button
            ref={continueButton}
            className="btn primary"
            onClick={() =>
              created.next?.screen === "bets"
                ? go("/bets", { create: 1, surfaceId: created.id, ostNode: created.next.ostNode ?? null })
                : go("/competitors")
            }
          >
            {created.next.screen === "bets" ? "Continue to bets" : "Continue to competitors"}
            <ArrowRight />
          </button>
        </div>
      )}
      <div className="ps-ingestion">
        <Block title="Import signals" icon={CloudUpload}>
          {canImport ? (
            <ImportSignals list={surfaceList} created={created} />
          ) : (
            <Guidance
              compact
              icon={Lock}
              title={session.read_only ? "Read-only workspace" : "You have viewer access"}
              description={
                session.read_only
                  ? "Explore the signals already in this workspace. Imports are turned off."
                  : "Ask a workspace owner for engineer access to import feedback or transcripts."
              }
              action={
                <button className="btn" onClick={() => go("/signals")}>
                  View signals
                </button>
              }
              secondary={
                !session.read_only && (
                  <button className="text-link" onClick={() => go("/settings", { tab: "members" })}>
                    View members
                  </button>
                )
              }
            />
          )}
        </Block>
        <div className="stack">
          <Block
            title="Connected sources"
            icon={Waypoints}
            action={
              canManage && (
                <Button size="sm" leadingIcon={<Plus />} onClick={() => setEntry({ surface: created?.slug })}>
                  Add connector
                </Button>
              )
            }
          >
            {connectors.error && <State error={connectors.error} retry={connectors.reload} />}
            {connectors.data?.length
              ? connectors.data.map((c) => (
                  <div className="setting-row" key={c.id}>
                    <SourceIcon provider={c.provider} />
                    <div>
                      <b>{c.name}</b>
                      <small>
                        {isProvider(c.provider) ? providers[c.provider].name : c.provider} ·{" "}
                        {roleName(c.status)} · {sourceActivity(c)}
                      </small>
                    </div>
                    <button className="btn" onClick={() => setEntry({ connectorId: c.id })}>
                      Details
                    </button>
                    {canManage && (
                      <>
                        <button
                          className="btn"
                          disabled={!!pending}
                          aria-busy={pending === c.id}
                          onClick={() => update(c)}
                        >
                          {pending === c.id && <Spinner />}
                          {needsActivation(c.status) ? "Enable" : "Pause"}
                        </button>
                        <button
                          className="icon-btn"
                          aria-label={"Disconnect " + c.name}
                          title={"Disconnect " + c.name}
                          disabled={!!pending}
                          onClick={() =>
                            setConfirmation({
                              title: "Disconnect " + c.name + "?",
                              detail: "This stops new imports and revokes this connector’s credentials.",
                              action: "Disconnect",
                              confirm: () => update(c, true),
                            })
                          }
                        >
                          <Trash2 />
                        </button>
                      </>
                    )}
                  </div>
                ))
              : !connectors.error &&
                (connectors.loading ? (
                  <div className="ps-source-loading" role="status">
                    <Spinner /> Loading connectors…
                  </div>
                ) : canManage ? (
                  <>
                    <div className="ps-catalog-head">
                      <p className="muted">No connected sources yet</p>
                      <button
                        type="button"
                        className="text-link"
                        aria-expanded={allSources}
                        onClick={() => setAllSources(!allSources)}
                      >
                        {allSources ? "Show fewer" : "All " + quickSources.length + " sources"}
                        <ChevronDown size={15} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="ps-source-shortcuts" data-expanded={allSources}>
                      {quickSources.slice(0, allSources ? quickSources.length : 3).map(([provider, hint]) => (
                        <button
                          type="button"
                          key={provider}
                          data-provider={provider}
                          aria-haspopup="dialog"
                          onClick={() => setEntry({ provider, surface: created?.slug })}
                        >
                          <span className="source-emblem">
                            <SourceIcon provider={provider} />
                          </span>
                          <span>
                            <b>{providers[provider].name}</b>
                            <small>{hint}</small>
                          </span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                      ))}
                      {!allSources && (
                        <div className="source-destination" aria-hidden="true">
                          <svg viewBox="0 0 92 192" preserveAspectRatio="none" fill="none">
                            {[
                              "M0 32 H12 C48 32 28 96 74 96 H92",
                              "M0 96 H92",
                              "M0 160 H12 C48 160 28 96 74 96 H92",
                            ].map((d) => (
                              <g key={d}>
                                <path d={d} />
                                <path d={d} pathLength="100" />
                              </g>
                            ))}
                          </svg>
                          <SpanMascot />
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <Guidance
                    compact
                    helper="forge"
                    title="No connected sources yet"
                    description={
                      session.read_only
                        ? "This workspace is read only. You can explore existing signals."
                        : "Ask a product lead or workspace owner to connect a source."
                    }
                    action={
                      <button className="btn" onClick={() => go("/settings", { tab: "members" })}>
                        View members
                      </button>
                    }
                  />
                ))}
            {session.role !== "viewer" && (
              <button
                className="text-link"
                ref={failureButton}
                aria-expanded={dlq}
                onClick={() => setDlq(!dlq)}
              >
                <ChevronRight size={15} />
                {dlq ? "Hide" : "Review"} failed imports
              </button>
            )}
            {dlq && (
              <div>
                {failures.loading ? (
                  <Spinner />
                ) : failures.error ? (
                  <State error={failures.error} retry={failures.reload} />
                ) : failures.data?.length ? (
                  failures.data.map((j) => (
                    <div className="setting-row" key={j.id}>
                      <div>
                        <b>{j.name}</b>
                        <small>
                          {j.reason} · {timeAgo(j.failed_at)}
                        </small>
                        <details>
                          <summary>Import reference</summary>
                          <code>{j.id}</code>
                        </details>
                      </div>
                      {canImport && (
                        <button
                          className="btn"
                          disabled={!!pending || j.status === "replaying"}
                          aria-busy={pending === j.id || j.status === "replaying"}
                          onClick={async () => {
                            setPending(j.id);
                            try {
                              await api("/v1/ingest/dlq/" + j.id + "/retry", {});
                              failures.reload();
                              toast("Import queued for retry");
                            } catch (e) {
                              toast((e as Error).message);
                            } finally {
                              setPending("");
                            }
                          }}
                        >
                          <RefreshCw className={pending === j.id ? "spinning" : ""} />
                          {j.status === "replaying" ? "Retrying" : "Retry"}
                        </button>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="ps-import-ok" role="status">
                    <Check size={16} aria-hidden="true" /> No failed imports.
                  </div>
                )}
              </div>
            )}
          </Block>
          <Block
            title="Product events"
            icon={Code2}
            action={
              session.role !== "viewer" && (
                <button className="text-link" onClick={() => go("/settings", { tab: "keys" })}>
                  API keys
                  <ArrowRight />
                </button>
              )
            }
          >
            <p className="muted">See where people drop off between signup and first use.</p>
            {canImport && (
              <button
                className="text-link"
                onClick={() => go("/sources", { setup: "tracking", surface: created?.slug ?? null })}
              >
                Set up event tracking <ArrowRight />
              </button>
            )}
            <Detail heading="Developer setup">
              <p className="muted">
                {desktop ? (
                  <TeamAccess>
                    These are example API paths. Live events need a team address your app can reach.
                  </TeamAccess>
                ) : (
                  "Use an ingestion key with the SDK or OpenTelemetry. Select an endpoint to copy its URL."
                )}
              </p>
              <IngestionEndpoints />
            </Detail>
          </Block>
          {!!surfaces.data?.length && (
            <Block
              title="Product surfaces & websites"
              icon={Layers}
              action={
                <button className="text-link" onClick={() => go("/surfaces")}>
                  All surfaces
                  <ArrowRight />
                </button>
              }
            >
              <p className="muted">
                Add a public website URL and scan it so Ask expert understands your actual product pages.
              </p>
              {surfaces.data.map((s) => {
                const site = surfaceWebsiteBadge(s);
                const crawledAt = s.website_crawled_at ?? s.website_snapshot?.crawled_at ?? null;
                const scanningNow = scanningSurfaceId === s.id;
                return (
                  <div className="setting-row ps-surface-site-row" key={s.id}>
                    <Globe size={17} aria-hidden="true" />
                    <div>
                      <b>{s.name}</b>
                      <small>
                        {site ? (
                          <>
                            {site.host}
                            {" · "}
                            {site.scanned
                              ? `${num(site.pages)} ${site.pages === 1 ? "page" : "pages"} indexed${crawledAt ? " · " + timeAgo(crawledAt) : ""}`
                              : "Not scanned yet"}
                          </>
                        ) : (
                          "No website URL set"
                        )}
                      </small>
                    </div>
                    {canScan && s.website_url && (
                      <button
                        type="button"
                        className="btn"
                        disabled={!!scanningSurfaceId}
                        aria-busy={scanningNow}
                        onClick={() => void scanSurface(s)}
                      >
                        {scanningNow ? (
                          <Spinner />
                        ) : site?.scanned ? (
                          <RefreshCw size={14} aria-hidden="true" />
                        ) : (
                          <ScanSearch size={14} aria-hidden="true" />
                        )}
                        {scanningNow ? "Scanning…" : site?.scanned ? "Refresh scan" : "Scan website"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setParams({ drawer: "surface:" + s.slug, tab: null })}
                    >
                      {s.website_url ? "Details" : "Add URL"}
                    </button>
                  </div>
                );
              })}
            </Block>
          )}
        </div>
      </div>
      {confirmation && <ConfirmChange change={confirmation} close={() => setConfirmation(undefined)} />}
      {entry && (
        <ConnectorSetup
          entry={entry}
          list={surfaceList}
          sources={connectors.data}
          close={() => setEntry(undefined)}
          reload={connectors.reload}
          viewFailures={() => {
            setEntry(undefined);
            setDlq(true);
            requestAnimationFrame(() => failureButton.current?.focus());
          }}
        />
      )}
      {modal === "surface" && (
        <Dialog busy={busy} title="Add product surface" close={() => open("")}>
          <form
            ref={setupForm}
            className="stack ps-setup-form"
            onChange={reset}
            aria-busy={busy}
            onSubmit={submit(async (values) => {
              const websiteCheck = normalizeWebsiteUrlInput(surfaceWebsiteDraft);
              if (websiteCheck.error) throw new Error(websiteCheck.error);
              const payload = {
                name: values.name?.trim(),
                slug: values.slug?.trim(),
                description: values.description?.trim() || undefined,
                ...(websiteCheck.url ? { website_url: websiteCheck.url } : {}),
              };
              const added = await api<Destination>("/v1/surfaces", payload);
              let crawlNotice = "";
              if (websiteCheck.url && scanOnCreate && canScan) {
                try {
                  const crawled = await api<{ surface: Surface; snapshot: ProductWebsiteSnapshot }>(
                    "/v1/surfaces/" + added.id + "/crawl",
                    {},
                    "POST",
                  );
                  const count = crawled.snapshot?.pages_crawled ?? crawled.snapshot?.pages?.length ?? 0;
                  crawlNotice =
                    count > 0
                      ? ` and scanned ${count} ${count === 1 ? "page" : "pages"}`
                      : " and scanned website";
                } catch (crawlErr) {
                  crawlNotice =
                    " (website scan can be retried from surface details: " +
                    crawlErrorMessage(crawlErr) +
                    ")";
                }
              }
              const target = next.current;
              surfaces.reload();
              void refreshData();
              open("");
              if (target?.screen === "journey") return go("/get-started", { surface: added.slug });
              if (target?.screen === "tracking")
                return go("/sources", { setup: "tracking", surface: added.slug });
              setCreated({ ...added, next: target });
              if (!target) toast(added.name + " created" + (crawlNotice || " and selected for import"));
            })}
          >
            <fieldset disabled={busy} className="stack ps-setup-fields">
              <p>Group signals from one part of your product, like checkout or search.</p>
              <NameAndSlug />
              <label>
                Website / App URL (optional)
                <input
                  className="field"
                  type="url"
                  name="website_url"
                  placeholder="https://yourproduct.com"
                  maxLength={2048}
                  value={surfaceWebsiteDraft}
                  onChange={(e) => setSurfaceWebsiteDraft(e.currentTarget.value)}
                />
              </label>
              <small>
                Public https:// URL for your product or app. ProdSpan can index public pages so Ask expert
                understands what you’re building.
              </small>
              {detectedPosthogOrigin && surfaceWebsiteDraft.trim() !== detectedPosthogOrigin && (
                <div className="ps-detected-site-hint">
                  <Sparkles size={14} aria-hidden="true" />
                  <span>
                    Detected from PostHog: <b>{formatWebsiteHost(detectedPosthogOrigin)}</b>
                  </span>
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => setSurfaceWebsiteDraft(detectedPosthogOrigin)}
                  >
                    Use URL
                  </button>
                </div>
              )}
              {canScan && !!surfaceWebsiteDraft.trim() && (
                <label className="row ps-scan-after-create">
                  <input
                    type="checkbox"
                    checked={scanOnCreate}
                    onChange={(e) => setScanOnCreate(e.currentTarget.checked)}
                  />
                  <span>Scan public pages right after creating</span>
                </label>
              )}
              <label>
                Description (optional)
                <textarea className="field" name="description" rows={3} />
              </label>
            </fieldset>
            {error && (
              <p role="alert" className="loss">
                {error}
              </p>
            )}
            <Button type="submit" size="sm" finish="smoked" disabled={busy} loading={busy}>
              Create surface
            </Button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
const keyPurposes = [
  ["ps_ing", "Ingestion", "Send signals from your server", CloudUpload],
  ["ps_qry", "Read only", "Read signals or run reports", ChartNoAxesColumn],
  ["ps_mcp", "MCP", "Give an MCP client access", Waypoints],
  ["ps_adm", "Administration", "Choose workspace permissions", ShieldCheck],
] as const;

function KeyCut({ purpose }: { purpose: string }) {
  const still = useReducedMotion();
  const index = keyPurposes.findIndex(([kind]) => purpose === kind);
  const [prefix, , , Mark] = keyPurposes[index] ?? keyPurposes[0];
  const cut =
    [
      [11, 3, 8, 4],
      [6, 12, 2, 8],
      [3, 9, 6, 13],
      [9, 4, 12, 6],
    ][index] ?? [];
  return (
    <div className="ps-key-cut" data-kind={purpose} aria-hidden="true">
      <svg viewBox="0 0 228 95" fill="none">
        <g transform="rotate(-7 114 47)">
          <path d="M70 36H201L218 49L206 60H70Z" fill="currentColor" />
          <path d="M70 36H201L206 40H70Z" fill="white" opacity=".4" />
          <path d="M73 47H191L201 52H73Z" fill="#171629" opacity=".28" />
          {cut.map((depth, i) => (
            <motion.path
              key={i}
              initial={false}
              animate={{ d: "M" + (136 + i * 16) + " 59v" + depth + "h10v-" + depth + "Z" }}
              transition={{ duration: still ? 0 : 0.32, delay: still ? 0 : i * 0.035 }}
              fill="currentColor"
            />
          ))}
          <path d="M10 34 30 14H66L85 33V62L66 81H30L10 61Z" fill="currentColor" />
          <path d="M10 34 30 14H66L85 33V38L65 19H31L10 40Z" fill="white" opacity=".4" />
          <circle cx="48" cy="48" r="24" fill="var(--bg-surface)" />
          <Mark key={purpose} x={36} y={36} width={24} height={24} aria-hidden="true" />
        </g>
      </svg>
      <code>Prefix · {prefix}</code>
    </div>
  );
}

function FirstKey({ owner, create }: { owner: boolean; create: (kind: string) => void }) {
  const { go } = useApp();
  const [purpose, setPurpose] = useState("ps_ing");
  return (
    <div className="ps-first-key">
      <div>
        <h3>No API keys yet</h3>
        <p className="muted">Use one key per client. Choose its permissions before saving.</p>
        <KeyCut purpose={purpose} />
      </div>
      <fieldset>
        <legend>What should this key do?</legend>
        {keyPurposes.map(
          ([kind, name, hint, Icon]) =>
            (kind !== "ps_adm" || owner) && (
              <label key={kind}>
                <Icon size={17} aria-hidden="true" />
                <span>
                  {hint}
                  <small>{name}</small>
                </span>
                <input
                  type="radio"
                  name="purpose"
                  value={kind}
                  checked={purpose === kind}
                  onChange={() => setPurpose(kind)}
                />
              </label>
            ),
        )}
      </fieldset>
      <div className="row wrap">
        <button className="btn primary" onClick={() => create(purpose)}>
          <Plus />
          Create key
        </button>
        <button className="text-link" onClick={() => go("/sources")}>
          Data sources <ArrowRight />
        </button>
      </div>
    </div>
  );
}
export function Settings() {
  const { params, setParams, session, go, toast, openGuide } = useApp();
  const { busy, error, submit, reset } = useSubmit();
  const owner = session.role === "owner",
    membersPath = "/v1/workspaces/" + session.workspace_id + "/members";
  const tabs = [
    { value: "general", label: "General" },
    { value: "members", label: "Members" },
    ...(session.role === "viewer" ? [] : [{ value: "keys", label: "API keys" }]),
    ...(owner ? [{ value: "audit", label: "Audit log" }] : []),
  ];
  const tab = tabs.find((item) => item.value === params.get("tab"))?.value ?? "general";
  const tracking = tab === "keys" && params.get("returnTo") === "tracking";
  const trackingSlug = tracking ? params.get("surface") : null;
  const returnToTracking = () =>
    go("/sources", {
      setup: "tracking",
      surface: trackingSlug,
      campaignId: params.get("campaignId"),
    });
  const members = useData<Member[]>(tab === "members" ? membersPath : null),
    keys = useData<Key[]>(tab === "keys" ? "/v1/api-keys" : null);
  const logs = usePages<AuditEntry>(tab === "audit" ? "/v1/audit-logs" : null);
  const [modal, setModal] = useState(""),
    [secret, setSecret] = useState(""),
    [confirmation, setConfirmation] = useState<Confirmation>(),
    [scopeCount, setScopeCount] = useState(1),
    [selectedIds, setSelectedIds] = useState<string[]>([]),
    [kind, setKind] = useState("ps_ing");
  const editForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (modal) editForm.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [modal]);
  const limited = kind === "ps_qry" || kind === "ps_ing";
  const surfaces = useData<Surface[]>(trackingSlug || (limited && modal === "key") ? "/v1/surfaces" : null);
  const trackingSurface = surfaces.data?.find((surface) => surface.slug === trackingSlug);
  function close() {
    reset();
    setKind("ps_ing");
    setScopeCount(1);
    setSelectedIds([]);
    setSecret("");
    setModal("");
  }
  const workspace = session.workspaces.find((w) => w.workspace_id === session.workspace_id);
  const canInvite = owner && !session.demo && !session.read_only && !desktop;
  const createKey = !session.read_only && (
    <button
      className={"btn" + (keys.data?.length === 0 ? " primary" : "")}
      disabled={!!trackingSlug && surfaces.loading}
      onClick={() => {
        if (trackingSurface) setSelectedIds([trackingSurface.id]);
        setModal("key");
      }}
    >
      <Plus />
      Create key
    </button>
  );
  function change(m: Member, role?: string) {
    const name = m.full_name || m.email;
    setConfirmation({
      title: role ? "Change role for " + name + "?" : "Remove " + name + "?",
      detail: role
        ? "Changing their role to " + role.replaceAll("_", " ") + " revokes active sessions and API keys."
        : "They will lose access to this workspace and their sessions and API keys will be revoked.",
      action: role ? "Change role" : "Remove member",
      confirm: async () => {
        await api(membersPath + "/" + m.user_id, role ? { role } : undefined, role ? "PATCH" : "DELETE");
        members.reload();
        toast(role ? "Member role changed" : "Member removed");
      },
    });
  }
  return (
    <div className="settings-page stack ps-settings">
      <h1>Settings</h1>
      <SegmentedControl
        aria-label="Settings sections"
        items={tabs}
        value={tab}
        onValueChange={(tab) => setParams({ tab })}
      />
      {tab === "general" && (
        <>
          <section className="panel setting-block" aria-label="Workspace">
            <div className="setting-row ps-workspace">
              {workspace && <Avatar name={workspace.name} size="lg" aria-hidden="true" />}
              <div>
                <h2>{workspace?.name || "Workspace"}</h2>
                <small>
                  {session.demo ? "Demo workspace" : "Workspace"} · {roleName(session.role)}
                </small>
              </div>
              {owner && session.preferences && (
                <dl className="ps-workspace-defaults">
                  {session.preferences.sprint_length_days != null && (
                    <div>
                      <dt>
                        <CalendarDays size={15} aria-hidden="true" />
                        Sprint length
                      </dt>
                      <dd>
                        {session.preferences.sprint_length_days}{" "}
                        {session.preferences.sprint_length_days === 1 ? "day" : "days"}
                      </dd>
                    </div>
                  )}
                  {session.preferences.attention_arr_threshold_cents != null && (
                    <div>
                      <dt>
                        <ChartNoAxesColumn size={15} aria-hidden="true" />
                        Minimum ARR at risk
                      </dt>
                      <dd>
                        {(session.preferences.attention_arr_threshold_cents / 100).toLocaleString("en-US", {
                          style: "currency",
                          currency: "USD",
                          minimumFractionDigits: 0,
                          maximumFractionDigits: 2,
                        })}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
              {!session.demo && !session.read_only && (
                <button className="btn" onClick={() => setModal("workspace")}>
                  <Plus />
                  New workspace
                </button>
              )}
              {owner && !session.read_only && (
                <Button size="sm" onClick={() => setModal("preferences")}>
                  Edit workspace
                </Button>
              )}
              <button className="text-link" onClick={() => go("/settings/ai")}>
                AI connections
                <ArrowRight />
              </button>
            </div>
          </section>
          <Appearance workspace={workspace?.name} />
          <section className="panel ps-guide-row">
            <Compass size={19} aria-hidden="true" />
            <div>
              <h2>Getting started</h2>
              <p>Choose a theme, meet the AI helpers and pick your first task.</p>
            </div>
            <button className="btn" onClick={openGuide}>
              Open guide
            </button>
          </section>
        </>
      )}
      {tab === "members" && (
        <>
          <Block
            title="Workspace members"
            icon={Users}
            action={
              canInvite && (
                <button className="btn" onClick={() => setModal("member")}>
                  <Plus />
                  Add member
                </button>
              )
            }
          >
            {members.loading && <State />}
            {members.error && <State error={members.error} retry={members.reload} />}
            <p className="muted">
              {desktop ? (
                <TeamAccess>
                  Invite people in a team workspace. Projects on this computer stay private.
                </TeamAccess>
              ) : session.demo ? (
                "Membership is fixed in this demo. Workspace owners can add teammates in a private workspace."
              ) : session.read_only ? (
                "This workspace is read only. Membership changes are turned off."
              ) : !owner ? (
                "Ask a workspace owner to add a teammate or change a role."
              ) : members.data?.length === 1 ? (
                "You’re the only member. Add a teammate using their ProdSpan account email."
              ) : (
                "Add teammates using their ProdSpan account email."
              )}
            </p>
            {members.data?.map((m) => (
              <div className="setting-row" key={m.user_id}>
                <Avatar name={m.full_name || m.email} aria-hidden="true" />
                <div>
                  <b>{m.full_name || m.email}</b>
                  {session.user.id === m.user_id && <span className="ps-self">You</span>}
                  {m.full_name && (
                    <small>{desktop && session.user.id === m.user_id ? "On this computer" : m.email}</small>
                  )}
                </div>
                {canInvite && session.user.id !== m.user_id ? (
                  <div className="row">
                    <select
                      className="field"
                      aria-label={"Role for " + (m.full_name || m.email)}
                      value={m.role}
                      onChange={(e) => change(m, e.target.value)}
                    >
                      {roles.map((r) => (
                        <option value={r} key={r}>
                          {roleName(r)}
                        </option>
                      ))}
                    </select>
                    <button
                      className="btn"
                      title={"Remove " + (m.full_name || m.email)}
                      onClick={() => change(m)}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <span>{roleName(m.role)}</span>
                )}
              </div>
            ))}
          </Block>
          <Block title="Role permissions" icon={ShieldCheck}>
            <RoleGuide key={session.workspace_id} current={session.role} />
          </Block>
        </>
      )}
      {tab === "keys" && (
        <Block title="API keys" icon={KeyRound} action={!!keys.data?.length && createKey}>
          {desktop && (
            <p>
              <TeamAccess>
                Other apps can only connect to a shared workspace. Create their API keys there.
              </TeamAccess>
            </p>
          )}
          {tracking && (
            <div className="ps-added-surface">
              <p>
                Use an ingestion key with ingest:write.{" "}
                {trackingSurface ? (
                  <>
                    Your new key will default to <b>{trackingSurface.name}</b>.
                  </>
                ) : trackingSlug && !surfaces.loading ? (
                  "The requested surface is unavailable. Check the key’s access before saving."
                ) : (
                  "Keep the key on your server."
                )}
              </p>
              <button className="btn" type="button" onClick={returnToTracking}>
                Return to tracking <ArrowRight />
              </button>
            </div>
          )}
          {!!keys.data?.length && (
            <p className="muted">
              {owner ? "All workspace keys." : "Only keys you created appear here."} Keep tokens private.
            </p>
          )}
          {keys.loading && <State />}
          {keys.error && <State error={keys.error} retry={keys.reload} />}
          {!keys.error &&
            keys.data?.length === 0 &&
            (!tracking && !session.read_only ? (
              <FirstKey
                owner={owner}
                key={session.workspace_id}
                create={(purpose) => {
                  setKind(purpose);
                  setScopeCount(purpose === "ps_adm" ? 0 : 1);
                  setModal("key");
                }}
              />
            ) : (
              <Guidance
                compact
                icon={KeyRound}
                title="No API keys yet"
                description={
                  session.read_only
                    ? "Key creation is turned off in this read-only workspace."
                    : "Create an ingestion key to send events from your server."
                }
                action={createKey}
                secondary={
                  <button className="btn" onClick={() => go("/sources")}>
                    Data sources
                  </button>
                }
              />
            ))}
          {keys.data?.map((k) => (
            <div className="setting-row" key={k.id}>
              <KeyRound size={17} />
              <div>
                <b>{k.name}</b>
                <small>
                  <code>{k.key_prefix}…</code> ·{" "}
                  <span title={k.scopes.join(", ")}>
                    {k.scopes.map((s) => permissions[s] ?? s).join(", ")}
                  </span>
                </small>
                <small>
                  {k.surface_allowlist?.length
                    ? k.surface_allowlist.length +
                      " selected surface" +
                      (k.surface_allowlist.length === 1 ? "" : "s")
                    : "All surfaces"}
                  {k.ip_allowlist?.length
                    ? " · " +
                      k.ip_allowlist.length +
                      " allowed network" +
                      (k.ip_allowlist.length === 1 ? "" : "s")
                    : ""}
                  {" · "}
                  {k.last_used_at ? "Last used " + timeAgo(k.last_used_at) : "Never used"}
                  {" · "}
                  {k.expires_at ? (
                    <time dateTime={k.expires_at} title={new Date(k.expires_at).toUTCString()}>
                      {Date.parse(k.expires_at) <= Date.now() ? "Expired" : "Expires"} {timeAgo(k.expires_at)}
                    </time>
                  ) : (
                    "No expiry"
                  )}
                </small>
              </div>
              {!session.read_only && (
                <button
                  className="btn"
                  title={"Revoke " + k.name}
                  onClick={() =>
                    setConfirmation({
                      title: "Revoke " + k.name + "?",
                      detail:
                        "Clients using " +
                        k.key_prefix +
                        "… will immediately lose access. This cannot be undone.",
                      action: "Revoke key",
                      confirm: async () => {
                        await api("/v1/api-keys/" + k.id, undefined, "DELETE");
                        keys.reload();
                        toast("API key revoked");
                      },
                    })
                  }
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </Block>
      )}
      {tab === "audit" && (
        <Block
          title="Audit log"
          icon={History}
          action={
            <button className="btn" disabled={logs.loadingMore} onClick={logs.reload}>
              <RefreshCw aria-hidden="true" className={logs.loadingMore ? "spinning" : ""} />
              Refresh
            </button>
          }
        >
          {logs.loading && <State />}
          {logs.error && <State error={logs.error} retry={logs.reload} />}
          {!logs.error && logs.data?.length === 0 && <FirstAudit />}
          {!!logs.data?.length && <AuditHistory entries={logs.data} />}
          {logs.more && (
            <button className="btn" type="button" disabled={logs.loadingMore} onClick={logs.loadMore}>
              {logs.loadingMore && <Spinner />} Load older events
            </button>
          )}
        </Block>
      )}
      {confirmation && <ConfirmChange change={confirmation} close={() => setConfirmation(undefined)} />}
      {modal && (
        <Dialog
          title={
            secret
              ? "API key created"
              : modal === "member"
                ? "Add member"
                : modal === "workspace"
                  ? "Create workspace"
                  : modal === "preferences"
                    ? "Edit workspace"
                    : "Create API key"
          }
          busy={busy}
          close={close}
        >
          {secret ? (
            <>
              <p>Copy this token now. It will only be shown once.</p>
              <Secret value={secret} label="API key" />
              {tracking && kind === "ps_ing" && (
                <button className="btn" type="button" onClick={returnToTracking}>
                  Return to tracking <ArrowRight />
                </button>
              )}
              <button className="btn primary" onClick={close}>
                Done
              </button>
            </>
          ) : (
            <form
              className="stack ps-setup-form"
              ref={editForm}
              aria-busy={busy}
              onChange={reset}
              onSubmit={submit(async (v, f) => {
                if (modal === "preferences") {
                  await api(
                    "/v1/workspaces/" + session.workspace_id,
                    {
                      name: v.name,
                      settings: {
                        attention_arr_threshold_cents: Math.round(Number(v.threshold) * 100),
                        sprint_length_days: Number(v.sprint),
                      },
                    },
                    "PATCH",
                  );
                  location.reload();
                  return;
                }
                if (modal === "key") {
                  if (limited && selectedIds.some((id) => !surfaces.data?.some((s) => s.id === id)))
                    throw new Error("A selected surface is unavailable. Review the surface restrictions.");
                  if (!f.has("scope")) throw new Error("Choose at least one permission.");
                  const networks = v.networks
                    ?.trim()
                    .split(/[,\s]+/)
                    .filter(Boolean);
                  const k = await api<{ plaintext_key: string }>("/v1/api-keys", {
                    name: v.name,
                    prefix_kind: kind,
                    scopes: f.getAll("scope"),
                    expires_at: v.expires || null,
                    surface_allowlist: limited && selectedIds.length ? selectedIds : undefined,
                    ip_allowlist: networks?.length ? networks : undefined,
                  });
                  setSecret(k.plaintext_key);
                  keys.reload();
                } else if (modal === "member") {
                  await api(membersPath, v);
                  members.reload();
                  toast("Member added");
                  close();
                } else {
                  const created = await api<{ id: string }>("/v1/workspaces", v);
                  sessionStorage.setItem("prodspan.workspace", created.id);
                  location.assign("/overview");
                }
              })}
            >
              <fieldset disabled={busy} className="stack ps-setup-fields">
                {modal === "preferences" ? (
                  <>
                    <label>
                      Workspace name
                      <input
                        className="field"
                        name="name"
                        required
                        pattern=".*\S.*"
                        defaultValue={workspace?.name}
                        maxLength={120}
                      />
                    </label>
                    <label>
                      Minimum ARR at risk (USD)
                      <input
                        className="field"
                        name="threshold"
                        type="number"
                        required
                        min="0"
                        max="90071992547409"
                        step="0.01"
                        defaultValue={(session.preferences?.attention_arr_threshold_cents ?? 1000000) / 100}
                      />
                      <small>
                        Issues at or above this amount appear in Needs attention. Firing alerts always appear.
                      </small>
                    </label>
                    <label>
                      Engineering days per sprint
                      <input
                        className="field"
                        name="sprint"
                        type="number"
                        min="1"
                        max="90"
                        required
                        defaultValue={session.preferences?.sprint_length_days ?? 10}
                      />
                    </label>
                  </>
                ) : modal === "member" ? (
                  <>
                    <label>
                      Existing user's email
                      <input type="email" required className="field" name="email" />
                    </label>
                    <label>
                      Role
                      <select name="role" className="field">
                        {roles.map((r) => (
                          <option key={r} value={r}>
                            {roleName(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : modal === "workspace" ? (
                  <NameAndSlug workspace />
                ) : (
                  <label>
                    Name
                    <input className="field" name="name" required maxLength={120} pattern=".*\S.*" />
                  </label>
                )}
                {modal === "key" && (
                  <>
                    <label>
                      Key type
                      <select
                        className="field"
                        value={kind}
                        onChange={(e) => {
                          setKind(e.target.value);
                          setScopeCount(e.target.value === "ps_adm" ? 0 : 1);
                        }}
                      >
                        <option value="ps_ing">Ingestion</option>
                        <option value="ps_qry">Read only</option>
                        <option value="ps_mcp">MCP</option>
                        {owner && <option value="ps_adm">Administration</option>}
                      </select>
                    </label>
                    {limited && (
                      <details className="ps-key-surfaces" open={!!trackingSlug}>
                        <summary>
                          <ChevronRight size={15} /> Restrict to product surfaces
                          <span>
                            {selectedIds.length ? selectedIds.length + " selected" : "All surfaces"}
                          </span>
                        </summary>
                        <p>Leave all unchecked for workspace-wide access.</p>
                        {selectedIds.length > 0 && (
                          <button type="button" className="text-link" onClick={() => setSelectedIds([])}>
                            Clear surface selection
                          </button>
                        )}
                        {surfaces.loading && <Spinner />}
                        {surfaces.error && (
                          <p role="alert" className="loss">
                            {surfaces.error}{" "}
                            <button type="button" className="text-link" onClick={surfaces.reload}>
                              Try again
                            </button>
                          </p>
                        )}
                        {surfaces.data?.length === 0 && (
                          <p>Create a product surface in Data sources to limit access to it.</p>
                        )}
                        {surfaces.data?.map((s) => (
                          <label className="row" key={s.id}>
                            <input
                              name="surface"
                              type="checkbox"
                              value={s.id}
                              checked={selectedIds.includes(s.id)}
                              onChange={(e) =>
                                setSelectedIds(
                                  e.target.checked
                                    ? [...selectedIds, s.id]
                                    : selectedIds.filter((id) => id !== s.id),
                                )
                              }
                            />
                            {s.name}
                          </label>
                        ))}
                      </details>
                    )}
                    {!limited && selectedIds.length > 0 && (
                      <small role="status">
                        This key type applies to the entire workspace. Choose Ingestion or Read only to use
                        the selected surfaces.
                      </small>
                    )}
                    <label>
                      Allowed IP networks (optional)
                      <input className="field" name="networks" placeholder="192.0.2.0/24, 2001:db8::/32" />
                    </label>
                    <label>
                      Expires (optional)
                      <input
                        type="date"
                        className="field"
                        name="expires"
                        min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
                      />
                      <small>Access ends at 00:00 UTC on the selected day.</small>
                    </label>
                    <div className="between wrap ps-key-scope-count">
                      <b>Permissions</b>
                      <small role="status">
                        {scopeCount} of {scopes[kind]?.length} selected
                      </small>
                    </div>
                    <div className="scopes ps-key-scopes" key={kind} role="group" aria-label="Scopes">
                      {scopes[kind]?.map((s, i) => (
                        <label key={s}>
                          <input
                            type="checkbox"
                            name="scope"
                            value={s}
                            onChange={(e) =>
                              setScopeCount(
                                e.currentTarget.form?.querySelectorAll('input[name="scope"]:checked')
                                  .length ?? 0,
                              )
                            }
                            defaultChecked={kind !== "ps_adm" && i === 0}
                          />{" "}
                          <span>
                            {permissions[s] ?? s}
                            <small>{s}</small>
                          </span>
                        </label>
                      ))}
                    </div>
                    {!scopeCount && (
                      <small role="status">Choose at least one permission to create a key.</small>
                    )}
                  </>
                )}
              </fieldset>
              {error && (
                <p className="loss" role="alert">
                  {error}
                </p>
              )}
              <Button
                type="submit"
                size="sm"
                finish="smoked"
                disabled={busy || (modal === "key" && !scopeCount)}
                loading={busy}
              >
                {modal === "preferences"
                  ? "Save changes"
                  : modal === "key"
                    ? "Create key"
                    : modal === "member"
                      ? "Add member"
                      : "Create workspace"}
              </Button>
            </form>
          )}
        </Dialog>
      )}
    </div>
  );
}
