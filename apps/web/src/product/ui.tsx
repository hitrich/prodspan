"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { SegmentedControl, Skeleton, Spinner } from "@loreanai/chrome-ui";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Copy,
  Inbox as EmptyIcon,
  RefreshCw,
  X,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type CSSProperties,
  type ReactNode,
  type KeyboardEvent as ReactKey,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useApp } from "../shared";
import { desktop } from "../desktop";
import { allowLetters } from "../core/url";

export type Row = Record<string, unknown>;
export type Surface = { id: string; name: string; slug: string };
export type Options = Record<string, string>;
export type QueryResult = { loading: boolean; error: string | null; reload: () => void; data: unknown };
export function rec(v: unknown): Row {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
}
export function array(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
export function str(v: unknown, blank = ""): string {
  return typeof v === "string" || typeof v === "number" ? String(v) : blank;
}
export function value(v: unknown): string {
  if (v == null || v === "") return "—";
  if (Array.isArray(v)) return v.map(value).join(", ") || "—";
  if (typeof v === "object")
    return (
      Object.entries(v)
        .map(([k, x]) => human(k) + " · " + value(x))
        .join(" / ") || "—"
    );
  return String(v);
}
export function human(v: string): string {
  const s = v
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();
  return (
    s.charAt(0).toUpperCase() +
    s
      .slice(1)
      .replace(
        /\b(ai|arr|sla|sso|api|dhm|ost|pql|usd|lno|pr|cls|icp|mcp|gtm|ltv|cac|cpm|ctr|ugc|plg|seo)\b/g,
        (a) => a.toUpperCase(),
      )
  );
}
export function options(keys: readonly string[]): Options {
  return Object.fromEntries(keys.map((k) => [k, human(k)]));
}
export function byName(items: { id: string; name: string }[] | undefined): Options {
  return Object.fromEntries(items?.map((x) => [x.id, x.name]) ?? []);
}
// Formatting the endpoints during plot interactions must reuse the same ICU formatters.
const dateOptions = { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" } as const;
const dayLabel = new Intl.DateTimeFormat("en-US", dateOptions);
const timeLabel = new Intl.DateTimeFormat("en-US", { ...dateOptions, hour: "numeric", minute: "2-digit" });
export function date(s?: string | null, withTime = false) {
  const d = new Date(s || "");
  return Number.isNaN(d.valueOf()) ? "—" : (withTime ? timeLabel : dayLabel).format(d);
}
export function safePath(input: string): boolean {
  return (
    /^\/(?:overview|signals|issues|surfaces|bets|strategy|competitors|rules|briefing|radar|pivot|launch|ai\/inbox|settings\/ai)(?:[/?#]|$)/.test(
      input,
    ) && !/[\\\r\n\t]/.test(input)
  );
}
export function useMedia(query: string) {
  const [on, set] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const sync = () => set(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [query]);
  return on;
}

export function useTask() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function run(action: () => Promise<unknown>, message?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
      if (message) toast(message);
    } catch (e) {
      const m = e instanceof Error ? e.message : "Request failed";
      setError(m);
      toast(m);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}

export function useShortcuts(keys: Record<string, () => void>, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    let prefix = false;
    let timer: number;
    const press = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.repeat ||
        (e.key.length === 1 && !allowLetters()) ||
        !(e.target instanceof Element) ||
        e.target.closest(
          'input,textarea,select,[contenteditable="true"],dialog,.ps-drawer,.ps-copilot,.popup',
        ) ||
        document.querySelector(".rail-menu .popup, .nav-open .rail")
      )
        return;
      if (prefix) {
        prefix = false;
        return;
      }
      if (e.key === "g" || e.key === "d") {
        prefix = true;
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          prefix = false;
        }, 1300);
        return;
      }
      if (document.querySelector("dialog[open],[role=dialog][aria-modal=true]")) return;
      const act = keys[e.shiftKey && e.key.length === 1 ? e.key.toUpperCase() : e.key];
      if (act) {
        e.preventDefault();
        act();
      }
    };
    document.addEventListener("keydown", press);
    return () => {
      document.removeEventListener("keydown", press);
      clearTimeout(timer);
    };
  }, [enabled, keys]);
}
export function rowKey(e: ReactKey<HTMLElement>, open: () => void, explain?: () => void) {
  const target = e.target as HTMLElement;
  if (
    e.defaultPrevented ||
    e.nativeEvent.isComposing ||
    (e.key.length === 1 && !allowLetters()) ||
    target.closest('input,textarea,select,button,a,[contenteditable="true"]') ||
    e.metaKey ||
    e.altKey ||
    e.ctrlKey
  )
    return;
  if (e.key === "Enter" || e.key === "o") {
    e.preventDefault();
    open();
  }
  if (e.key === "e" && explain) {
    e.preventDefault();
    explain();
  }
  const step = ({ ArrowDown: 1, ArrowUp: -1, j: 1, k: -1 } as Record<string, number>)[e.key];
  if (step) {
    e.preventDefault();
    let sibling = step > 0 ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
    while (sibling && !sibling.hasAttribute("tabindex"))
      sibling = step > 0 ? sibling.nextElementSibling : sibling.previousElementSibling;
    if (sibling instanceof HTMLElement) sibling.focus();
  }
}
export function CopyButton({ text, label = "Copy link" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false),
    [manual, show] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    setDone(false);
    return () => window.clearTimeout(timer.current);
  }, [text]);
  return (
    <>
      <button
        type="button"
        className="icon-btn ps-copy"
        data-copied={done}
        aria-label={label}
        title={done ? "Copied" : label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setDone(true);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setDone(false), 1400);
          } catch {
            show(true);
          }
        }}
      >
        <span className="state-icons" aria-hidden="true" data-alternate={done}>
          <Copy />
          <Check />
        </span>
      </button>
      <span className="ps-visually-hidden" role="status">
        {done ? "Copied to clipboard" : ""}
      </span>
      {manual && (
        <Dialog title={label} close={() => show(false)} width={460}>
          <Field label="Select the text and use your device’s copy command.">
            <textarea
              rows={4}
              readOnly
              value={text}
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
            />
          </Field>
          <button type="button" className="btn primary" onClick={() => show(false)}>
            Done
          </button>
        </Dialog>
      )}
    </>
  );
}

export function Head({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="ps-head">
      <h1 tabIndex={-1}>{title}</h1>
      <div className="ps-line">{children}</div>
    </div>
  );
}
export function Tabs({
  label,
  items,
  active,
  change,
}: {
  label: string;
  items: Record<string, ReactNode>;
  active: string;
  change: (key: string) => void;
}) {
  const reduce = useReducedMotion();
  const highlight = useId();
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = strip.current;
    if (!bar || bar.scrollWidth <= bar.clientWidth) return;
    const selected = bar.querySelector('button[aria-pressed="true"]')?.getBoundingClientRect();
    if (!selected) return;
    const { left, right } = bar.getBoundingClientRect();
    const delta = Math.min(0, selected.left - left - 10) || Math.max(0, selected.right - right + 10);
    if (delta) bar.scrollBy({ left: delta, behavior: reduce ? "instant" : "smooth" });
  }, [active, reduce]);
  return (
    <div
      ref={strip}
      className="ps-tabs"
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
        const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
        const index = buttons.indexOf(e.target as HTMLButtonElement);
        if (index < 0) return;
        const next = (
          {
            ArrowLeft: (index + buttons.length - 1) % buttons.length,
            ArrowRight: (index + 1) % buttons.length,
            Home: 0,
            End: buttons.length - 1,
          } as Record<string, number>
        )[e.key];
        if (next === undefined) return;
        // Some tabs navigate to another page. Explore with arrows and activate with Enter or Space.
        e.preventDefault();
        e.stopPropagation();
        buttons[next]?.focus();
      }}
    >
      {Object.entries(items).map(([k, node]) => (
        <button type="button" key={k} aria-pressed={active === k} onClick={() => change(k)}>
          {node}
          {active === k && (
            <motion.span
              aria-hidden="true"
              className="ps-line-active"
              layoutId={reduce ? undefined : highlight}
              initial={false}
              style={{ borderRadius: 9 }}
              transition={{ duration: 0.21, ease: [0.2, 0, 0, 1] }}
            />
          )}
        </button>
      ))}
    </div>
  );
}
export function Segments({
  label,
  items,
  active,
  change,
}: {
  label: string;
  items: Options;
  active: string;
  change: (key: string) => void;
}) {
  return (
    <SegmentedControl
      size="sm"
      aria-label={label}
      items={Object.entries(items).map(([value, label]) => ({ value, label }))}
      value={active}
      onValueChange={change}
    />
  );
}
// Keep ordinary tables in document flow. Only long result sets need a separate scroll port.
export function TableRows<T>({
  rows,
  children,
  estimate = 58,
  followIndex = -1,
}: {
  rows: T[];
  children: (item: T, index: number) => ReactElement | null;
  estimate?: number;
  followIndex?: number;
}) {
  const body = useRef<HTMLTableSectionElement>(null);
  const enabled = rows.length > 100;
  const virtual = useVirtualizer({
    enabled,
    count: rows.length,
    estimateSize: () => estimate,
    getScrollElement: () => body.current?.parentElement?.parentElement ?? null,
    overscan: 10,
  });
  useEffect(() => {
    if (followIndex < 0 || !matchMedia("(min-width: 1024px)").matches) return;
    if (enabled) virtual.scrollToIndex(followIndex, { align: "auto" });
    else body.current?.rows[followIndex]?.scrollIntoView({ block: "nearest" });
  }, [enabled, followIndex, virtual]);
  if (!enabled) return <tbody ref={body}>{rows.map(children)}</tbody>;
  const items = virtual.getVirtualItems();
  const spacer = (height: number) =>
    height > 0 ? (
      <tr aria-hidden="true" className="ps-spacer">
        <td style={{ height, padding: 0, border: 0 }} />
      </tr>
    ) : null;
  return (
    <tbody ref={body} data-virtual="true">
      {spacer(items[0]?.start ?? 0)}
      {items.map(({ index }) => {
        const row = children(rows[index]!, index);
        return row
          ? cloneElement(row as ReactElement<Record<string, unknown>>, {
              "data-index": index,
              ref: virtual.measureElement,
              "aria-rowindex": index + 2,
            })
          : null;
      })}
      {spacer(virtual.getTotalSize() - (items.at(-1)?.end ?? 0))}
    </tbody>
  );
}

export function Select({
  label,
  value,
  change,
  items,
  disabled,
  "aria-describedby": description,
}: {
  label: string;
  value: string;
  change: (key: string) => void;
  items: Options;
  disabled?: boolean;
  "aria-describedby"?: string;
}) {
  return (
    <select
      className="field"
      aria-label={label}
      aria-describedby={description}
      value={value}
      onChange={(e) => change(e.target.value)}
      disabled={disabled}
    >
      {Object.entries(items).map(([k, s]) => (
        <option key={k} value={k}>
          {s}
        </option>
      ))}
    </select>
  );
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  const id = useId();
  const required =
    isValidElement<{ required?: boolean; disabled?: boolean }>(children) &&
    children.props.required &&
    !children.props.disabled;
  const described =
    !!hint &&
    isValidElement<{ "aria-describedby"?: string }>(children) &&
    (typeof children.type === "string" || children.type === Select);
  return (
    <label className="ps-field">
      <span>
        {label}
        {required && (
          <span className="ps-required" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </span>
      {described
        ? cloneElement(children, {
            "aria-describedby": [children.props["aria-describedby"], id].filter(Boolean).join(" "),
          })
        : children}
      {hint && (
        <small id={id} aria-hidden={described}>
          {hint}
        </small>
      )}
    </label>
  );
}
export function Submit({
  busy,
  children,
  disabled,
}: {
  busy: boolean;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button className="btn primary" type="submit" aria-busy={busy} disabled={busy || disabled}>
      {busy && <Spinner size="sm" />}
      {children}
    </button>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="ps-empty">
      <EmptyIcon size={22} />
      <strong>{title}</strong>
      {children}
    </div>
  );
}
export function Load({
  query,
  children,
  rows = 5,
}: {
  query: QueryResult;
  children: ReactNode;
  rows?: number;
}) {
  if (query.error)
    return (
      <div className="ps-notice ps-danger" role="alert">
        <AlertCircle />
        <span className="ps-grow">{query.error}</span>
        <button className="btn" type="button" onClick={query.reload}>
          <RefreshCw /> Retry
        </button>
      </div>
    );
  if (query.data === undefined && query.loading)
    return (
      <div className="ps-stack ps-pad" aria-busy="true" aria-label="Loading data">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} height={34} />
        ))}
      </div>
    );
  return <>{children}</>;
}
export function Status({ state, children }: { state: string; children?: ReactNode }) {
  const tone =
    /^(critical|high|firing|failed|error|failing|spam_risk|regressed_rolled_back|flat_missed|invalidated|kill|rejected)$/.test(
      state,
    )
      ? "critical"
      : /^(pending|medium|degraded|watch_list|risk_review|noisy|validate_first|proposed|robots_blocked|tainted)$/.test(
            state,
          )
        ? "regression"
        : /^(active|acknowledged|in_delivery|leverage|iterate|decision_playbook|committed|verified|decomposes_into|opportunity|sub_opportunity|shipped)$/.test(
              state,
            )
          ? "opportunity"
          : /^(behind|competitor_trigger|pricing_change|verified_icp_threat|counter_competitor)$/.test(state)
            ? "competitor-threat"
            : /^(verified_win|validated|connected|ok|low|quiet|ahead|build|approved|completed|resolved|auto_applied)$/.test(
                  state,
                )
              ? "verified-win"
              : "neutral";
  return (
    <span
      className="ps-badge"
      style={{ color: "var(--status-" + tone + "-text)", background: "var(--status-" + tone + "-bg)" }}
    >
      {tone === "verified-win" ? (
        <Check size={12} />
      ) : tone === "critical" ? (
        <AlertCircle size={12} />
      ) : (
        <Circle size={6} fill="currentColor" />
      )}
      {children ?? (state === "ok" ? "OK" : human(state))}
    </span>
  );
}
export function Stats({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="ps-stats">
      {items.map(([label, n], i) => (
        <div key={i}>
          <dt>{label}</dt>
          <dd>{n}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Gauge({
  value,
  max = 100,
  color = "var(--status-opportunity-solid)",
}: {
  value: number;
  max?: number;
  color?: string;
}) {
  return (
    <span className="ps-gauge" aria-hidden="true">
      <i
        style={{
          transform: "scaleX(" + Math.max(0, Math.min(1, value / Math.max(max, 1))) + ")",
          background: color,
        }}
      />
    </span>
  );
}
export function Detail({
  heading,
  children,
  initial = false,
}: {
  heading: ReactNode;
  children: ReactNode;
  initial?: boolean;
}) {
  return (
    <details className="ps-detail" open={initial}>
      <summary>
        <ChevronRight />
        {heading}
      </summary>
      <div>{children}</div>
    </details>
  );
}
type Triage = { index: number; total: number; move: (step: number) => void };
export function triage<T extends { id: string }>(
  rows: T[],
  current: string | undefined,
  open: (item: T) => void,
): Triage | undefined {
  const index = rows.findIndex((row) => row.id === current);
  if (index < 0 || rows.length < 2) return;
  return {
    index,
    total: rows.length,
    move: (step) => {
      const row = rows[index + step];
      if (row) open(row);
    },
  };
}

function onBackdrop(dialog: HTMLDialogElement, x: number, y: number) {
  const r = dialog.getBoundingClientRect();
  return x < r.left || x > r.right || y < r.top || y > r.bottom;
}

export function Dialog({
  title,
  close,
  children,
  drawer = false,
  dock = false,
  width = 640,
  navigation,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  drawer?: boolean;
  dock?: boolean;
  width?: number;
  navigation?: Triage;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    label = useId();
  const backdropPress = useRef(false);
  const drag = useRef<{ pointer: number; x: number; width: number } | null>(null);
  const [requestedSize, resize] = useState(width);
  const [limit, setLimit] = useState(960);
  const clamp = (value: number) => Math.min(limit, Math.max(480, value));
  const size = clamp(requestedSize);
  const move = (step: number) => {
    if (!navigation || navigation.index + step < 0 || navigation.index + step >= navigation.total) return;
    navigation.move(step);
    ref.current?.querySelector(".ps-scroll")?.scrollTo({ top: 0 });
  };
  const { params } = useApp();
  const copilot = ["1", "open"].includes(params.get("copilot") || "");
  const mobile = useMedia("(max-width: 1023px)");
  const modal = !drawer || mobile;
  const narrow = useMedia("(max-width:1599px)");
  const hidden = drawer && copilot && narrow;
  const [mounted, setMounted] = useState(false);
  const split = dock && mounted && !modal && !hidden;
  // Measure the whole stage. Only its children shrink, so resizing the inspector
  // does not retrigger the observer or change the user's preferred width.
  useLayoutEffect(() => {
    if (!split) {
      setLimit(960);
      return;
    }
    const stage = document.querySelector<HTMLElement>(".shell > .stage");
    if (!stage) return;
    const measure = () => setLimit(Math.max(480, Math.min(960, stage.clientWidth - 360)));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(stage);
    return () => watch.disconnect();
  }, [split]);
  useLayoutEffect(() => {
    if (!split) return;
    const stage = document.querySelector<HTMLElement>(".shell > .stage");
    if (!stage) return;
    stage.classList.add("reviewing");
    stage.style.setProperty("--review-width", size + "px");
    return () => {
      stage.classList.remove("reviewing");
      stage.style.removeProperty("--review-width");
    };
  }, [split, size]);
  const panelWidth = params.get("cw") === "wide" ? 600 : params.get("cw") === "compact" ? 400 : 440;
  useEffect(() => {
    setMounted(true);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || !mounted || hidden) return;
    const from = document.activeElement;
    if (modal) el.showModal();
    else el.show();
    // Leave confirmation prompts on Close. Desktop editors begin at their first field,
    // even when the form arrives after a loading skeleton.
    let observer: MutationObserver | undefined;
    if (!drawer && window.matchMedia("(pointer: fine) and (min-width: 768px)").matches) {
      const focusEditor = () => {
        if (el.querySelector(".ps-scroll > [aria-busy=true]")) return;
        observer?.disconnect();
        if (document.activeElement !== el.querySelector(".ps-modal-top button")) return;
        const field = el.querySelector<HTMLElement>(
          '.ps-scroll > form .ps-field :is(input:not([type="hidden"]), textarea, select):enabled, .ps-scroll > .ps-field > textarea[readonly]',
        );
        field?.focus({ preventScroll: true });
      };
      if (el.querySelector(".ps-scroll > [aria-busy=true]")) {
        observer = new MutationObserver(focusEditor);
        observer.observe(el, { childList: true, subtree: true });
      } else focusEditor();
    }
    return () => {
      observer?.disconnect();
      el.close();
      if (from instanceof HTMLElement && from.isConnected && !hidden) from.focus({ preventScroll: true });
    };
  }, [mounted, modal, hidden, drawer]);
  useEffect(() => {
    if (modal || hidden || !mounted) return;
    const escape = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.key !== "Escape" ||
        document.querySelector("dialog[open]:not(.ps-drawer)")
      )
        return;
      if (e.target instanceof Element && e.target.closest("[role=dialog],.ps-copilot,input,textarea,select"))
        return;
      e.preventDefault();
      close();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close, modal, hidden, mounted]);
  if (!mounted || hidden) return null;
  return createPortal(
    <dialog
      ref={ref}
      aria-modal={modal}
      aria-labelledby={label}
      className={"ps ps-modal" + (drawer ? " ps-drawer" : "")}
      onKeyDown={(e) => {
        const target = e.target as Element;
        if (e.defaultPrevented || e.nativeEvent.isComposing || target.closest("dialog") !== e.currentTarget)
          return;
        if (e.key === "Escape") {
          e.stopPropagation();
          // Customizable selects dispatch Escape from an option inside the dialog.
          // Its native default action must dismiss only the open picker.
          if (CSS.supports("selector(select:open)") && target.closest("select:open")) return;
          e.preventDefault();
          close();
          return;
        }
        if (
          !navigation ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          target.closest("input,textarea,select,[contenteditable=true]")
        )
          return;
        if ((e.key === "j" || e.key === "k") && allowLetters()) {
          e.preventDefault();
          e.stopPropagation();
          move(e.key === "j" ? 1 : -1);
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onPointerDown={(e) => {
        // The browser light-dismisses an open picker between pointerdown and click.
        backdropPress.current =
          modal &&
          e.target === e.currentTarget &&
          e.button === 0 &&
          onBackdrop(e.currentTarget, e.clientX, e.clientY) &&
          !(CSS.supports("selector(select:open)") && e.currentTarget.querySelector("select:open"));
      }}
      onClick={(e) => {
        if (
          backdropPress.current &&
          e.target === e.currentTarget &&
          onBackdrop(e.currentTarget, e.clientX, e.clientY)
        )
          close();
        backdropPress.current = false;
      }}
      style={
        {
          "--ps-width": (drawer ? size : width) + "px",
          "--ps-inset": drawer && copilot ? panelWidth + "px" : "0px",
        } as CSSProperties
      }
    >
      <div className="ps-modal-top">
        <h2 id={label} title={title}>
          {title}
        </h2>
        <div className="ps-line">
          {navigation && (
            <div className="ps-row ps-triage">
              <button
                type="button"
                className="icon-btn"
                aria-label="Previous record"
                aria-keyshortcuts={allowLetters() ? "k" : undefined}
                title="Previous (k)"
                disabled={navigation.index === 0}
                onClick={() => move(-1)}
              >
                <ChevronUp />
              </button>
              <small aria-live="polite">
                {navigation.index + 1} / {navigation.total}
              </small>
              <button
                type="button"
                className="icon-btn"
                aria-label="Next record"
                aria-keyshortcuts={allowLetters() ? "j" : undefined}
                title="Next (j)"
                disabled={navigation.index === navigation.total - 1}
                onClick={() => move(1)}
              >
                <ChevronDown />
              </button>
            </div>
          )}
          {drawer &&
            (desktop ? (
              <CopyButton label="Copy title" text={title} />
            ) : (
              <CopyButton text={window.location.href} />
            ))}
          <button
            type="button"
            className="icon-btn"
            onClick={close}
            aria-label="Close"
            aria-keyshortcuts="Escape"
            title="Close (Esc)"
          >
            <X />
          </button>
        </div>
      </div>
      {drawer && !mobile && (
        <div
          className="ps-resize"
          role="separator"
          aria-label="Inspector width"
          aria-orientation="vertical"
          aria-valuemin={480}
          aria-valuemax={limit}
          aria-valuenow={size}
          aria-valuetext={size + " pixels"}
          title="Drag or use arrow keys to resize. Double-click or press Enter to reset."
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return;
            drag.current = { pointer: e.pointerId, x: e.clientX, width: size };
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId))
              resize(clamp(Math.round(drag.current.width + drag.current.x - e.clientX)));
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onDoubleClick={() => resize(width)}
          onKeyDown={(e) => {
            if (
              e.key === "Escape" &&
              drag.current &&
              e.currentTarget.hasPointerCapture(drag.current.pointer)
            ) {
              e.preventDefault();
              e.stopPropagation();
              resize(drag.current.width);
              e.currentTarget.releasePointerCapture(drag.current.pointer);
              drag.current = null;
              return;
            }
            const v = (
              { ArrowLeft: size + 24, ArrowRight: size - 24, Home: 480, End: 960, Enter: width } as Record<
                string,
                number
              >
            )[e.key];
            if (v) {
              e.preventDefault();
              e.stopPropagation();
              resize(clamp(v));
            }
          }}
        />
      )}
      <div className="ps-stack ps-pad ps-scroll">{children}</div>
    </dialog>,
    document.querySelector(".prodspan.chrome-root") ?? document.body,
  );
}
