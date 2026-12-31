"use client";
import { useState, useEffect, useRef, useMemo } from "react";
import {
  astToPills,
  parsePql,
  pillsToPql,
  FIELD_REGISTRY,
  SIGNALS,
  FACETS,
  type FilterPill,
} from "@prodspan/query-lang";
import {
  ArrowRight,
  ChartNoAxesCombined,
  ChevronDown,
  CornerDownLeft,
  Copy,
  EqualNot,
  ListFilter,
  MessageSquareText,
  Pin,
  PinOff,
  Plus,
  Search,
  SquareTerminal,
  X,
} from "lucide-react";
import { SegmentedControl, Checkbox, KeyHint, Spinner } from "@prodspan/ui";
import { api, Dialog, State, useApp, useData, num } from "../shared";
import { fieldOf, pins, conflicts, quoteValue, effectiveQuery, interval } from "./url";
import type { Facets } from "./models";
import { seriesColor, seriesLabel } from "./histogram";
import { scopeLabel, sourceLabel } from "./review-guidance";

export function clauses(input: string): FilterPill[] {
  try {
    return astToPills(parsePql(input));
  } catch {
    return [];
  }
}
const options: Record<string, string[]> = {
  severity: ["critical", "high", "medium", "low", "info"],
  type: FACETS,
  signal: SIGNALS,
  arr: ["10000", "50000", "100000"],
  latency_ms: ["250", "500", "1000"],
  eval_pass: ["true", "false"],
  sentiment: ["negative", "neutral", "positive"],
  modality: ["quantitative", "qualitative"],
};
const keys = [
  "surface",
  "type",
  "severity",
  "source",
  "segment",
  "release",
  "signal",
  "status",
  "competitor",
  "friction",
  "model",
];
const numericFields = ["latency_ms", "arr", "ai_cost", "sentiment", "cls_score"];
type Suggestion = { value: string; detail?: string; partial?: boolean };
const coreFields = ["surface", "type", "severity", "signal", "segment", "source", "status"];
const fields = [...new Set([...coreFields, ...Object.keys(FIELD_REGISTRY)])];
export function QueryFilterBar({ facets }: { facets: Facets }) {
  const { params, setParams, toast } = useApp();
  const q = params.get("q") || "",
    pin = pins(params),
    pills = useMemo(() => clauses(q), [q]);
  const [draft, setDraft] = useState(""),
    [mode, setMode] = useState("pills"),
    [error, setError] = useState(""),
    [busy, loading] = useState(false);
  const [focus, setFocus] = useState(false),
    [atEnd, setAtEnd] = useState(true),
    [highlight, setHighlight] = useState("");
  const [manage, setManage] = useState(false);
  const activeFilters = pin.length + (mode !== "pql" ? pills.length : 0);
  useEffect(() => {
    if (!activeFilters) setManage(false);
  }, [activeFilters]);
  const ref = useRef<HTMLInputElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const translation = useRef(0);
  const collision = conflicts(params, q);
  const [preview, review] = useState<{ pql: string; explanation: string }>();
  const [tokenReady, ready] = useState("");
  useEffect(() => {
    const t = setTimeout(() => ready(draft), 60);
    return () => clearTimeout(t);
  }, [draft]);
  const nl = mode === "natural";
  const clearQuestion = nl && !!draft;
  const completing = focus && !nl && atEnd;
  const token = draft.split(/\s/).pop() ?? "",
    field = token.split(":")[0] ?? "";
  const col = FIELD_REGISTRY[field] ?? field;
  const suffix = token.includes(":") ? token.slice(token.indexOf(":") + 1) : "";
  const operator = suffix.match(/^(?:!=|>=|<=|>|<|=)/)?.[0] ?? "";
  const prefixes = suffix.slice(operator.length);
  const results = useData<{ count: number; value: string }[]>(
    completing &&
      tokenReady === draft &&
      token.includes(":") &&
      keys.includes(field) &&
      prefixes.length <= 120
      ? "/v1/signals/autocomplete?field=" + field + "&prefix=" + encodeURIComponent(prefixes)
      : null,
  );
  const values = results.data ?? (Object.hasOwn(facets, col) ? facets[col] : undefined);
  const suggestions: Suggestion[] = [];
  if (completing && token.includes(":") && Object.hasOwn(FIELD_REGISTRY, field)) {
    if (!suffix) {
      suggestions.push({ value: field + ":!=", detail: "Exclude", partial: true });
      if (numericFields.includes(field) || field === "severity") {
        suggestions.push({ value: field + ":>=", detail: "At least", partial: true });
        suggestions.push({ value: field + ":<=", detail: "At most", partial: true });
      }
    }
    const choices = new Set([...(values?.map((v) => v.value) ?? []), ...(options[field] ?? [])]);
    for (const value of choices) {
      if (!value.toLowerCase().startsWith(prefixes.toLowerCase())) continue;
      if (field === "sentiment" && operator && operator !== "!=") continue;
      const count = values?.find((v) => v.value === value)?.count;
      suggestions.push({
        value: field + ":" + operator + quoteValue(value),
        detail: count == null ? undefined : num(count) + (results.data ? " · 30d" : ""),
      });
    }
  } else if (completing) {
    for (const name of fields.filter((f) => f.startsWith(token))) {
      suggestions.push({
        value: name + ":",
        detail: coreFields.includes(name) ? "Core" : numericFields.includes(name) ? "Impact" : "Correlation",
        partial: true,
      });
    }
  }
  const visible = suggestions.slice(0, token.includes(":") ? 15 : fields.length);
  // Async counts can change the order while keyboard focus stays on the same option.
  const index = visible.findIndex((v) => v.value === highlight);
  useEffect(() => {
    if (index >= 0) document.getElementById("choice-" + index)?.scrollIntoView({ block: "nearest" });
  }, [index]);
  useEffect(() => {
    const el = track.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [q, pin.length, mode]);
  useEffect(() => {
    translation.current++;
    loading(false);
    setDraft(mode === "pql" ? q : "");
    review(undefined);
    setError("");
    setHighlight("");
    setAtEnd(true);
  }, [q, mode]);
  function commit(value: string) {
    try {
      parsePql(value);
      setParams({ q: value.trim() || null });
      if (mode !== "pql") setDraft("");
      setError("");
      setFocus(false);
      setHighlight("");
      ref.current?.blur();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const current = pills.length ? pillsToPql(pills) : q;
  const add = (clause: string) => [mode === "pills" ? current : "", clause].filter(Boolean).join(" ");
  async function run() {
    if (nl) {
      if (!draft.trim() || busy) return;
      const request = ++translation.current;
      loading(true);
      setError("");
      try {
        const res = await api<{ pql: string; explanation: string }>("/v1/signals/nl-to-pql", {
          prompt: draft,
        });
        if (request === translation.current) {
          parsePql(res.pql);
          review(res);
        }
      } catch (err) {
        if (request === translation.current) setError((err as Error).message);
      } finally {
        if (request === translation.current) loading(false);
      }
    } else if (draft.trim() || (mode === "pql" && q)) commit(add(draft));
    else ref.current?.focus();
  }
  function choose(v: Suggestion) {
    const next = draft.slice(0, draft.length - token.length) + v.value;
    setHighlight("");
    setError("");
    if (v.partial || mode === "pql") {
      setDraft(next);
      ref.current?.focus();
    } else commit(add(next));
  }
  function filterChip(text: string, i: number, fixed: boolean) {
    const without = (): Record<string, string> =>
      fixed
        ? { pin: pin.filter((_, n) => i !== n).join(";") }
        : { q: pillsToPql(pills.filter((_, n) => n !== i)) };
    return (
      <span className={"filter-chip" + (fixed ? " fixed" : "")} key={String(fixed) + i + text}>
        <button
          title={fixed ? "Unpin" : "Pin filter"}
          aria-label={(fixed ? "Unpin " : "Pin ") + text}
          onClick={() => {
            if (!fixed && text.includes(";")) {
              toast("A pinned clause cannot contain a semicolon.");
              return;
            }
            setParams({
              ...without(),
              ...(fixed
                ? { q: [current, text].join(" ").trim() }
                : { pin: [...new Set([...pin, text])].join(";") }),
            });
          }}
        >
          {fixed ? <PinOff /> : <Pin />}
        </button>
        {fixed ? (
          <span className="chip-text" title={text}>
            {mode === "pql" ? text : scopeLabel(text)}
          </span>
        ) : (
          <button
            className="chip-text"
            title={text}
            onClick={() => {
              setManage(false);
              setMode("pql");
              requestAnimationFrame(() => ref.current?.focus());
            }}
          >
            {mode === "pql" ? text : scopeLabel(text)}
          </button>
        )}
        {!fixed && (
          <button
            title={pills[i]?.negated ? "Include" : "Exclude"}
            aria-label={(pills[i]?.negated ? "Include " : "Exclude ") + text}
            aria-pressed={pills[i]?.negated}
            onClick={() =>
              setParams({ q: pillsToPql(pills.map((p, n) => (i === n ? { ...p, negated: !p.negated } : p))) })
            }
          >
            <EqualNot />
          </button>
        )}
        <button
          title="Copy filter"
          aria-label={"Copy filter " + text}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              toast("Filter copied");
            } catch {
              toast(text);
            }
          }}
        >
          <Copy />
        </button>
        <button title="Remove filter" aria-label={"Remove " + text} onClick={() => setParams(without())}>
          <X />
        </button>
      </span>
    );
  }
  const keep = () => pin.filter((p) => !collision.includes(p)).join(";");
  const unrelated = pills.filter((p) => !collision.some((c) => fieldOf(c) === p.field));
  const others = pills.filter((p) => !unrelated.includes(p));
  const chips = () => (
    <>
      {pin.map((t, i) => filterChip(t, i, true))}
      {mode !== "pql" && pills.map((p, i) => filterChip(pillsToPql([p]), i, false))}
    </>
  );
  return (
    <>
      {manage && !!activeFilters && (
        <Dialog title="Active filters" close={() => setManage(false)}>
          <div className="filter-manager">{chips()}</div>
        </Dialog>
      )}
      <div className="query-wrap">
        <div className="query-bar" data-mode={mode} data-error={!!error && !preview}>
          {nl ? (
            <MessageSquareText size={16} />
          ) : mode === "pql" ? (
            <SquareTerminal size={16} />
          ) : (
            <Search size={16} />
          )}
          {!!activeFilters && (
            <>
              <div className="filter-track" ref={track}>
                {chips()}
              </div>
              <button className="manage-filters" aria-haspopup="dialog" onClick={() => setManage(true)}>
                {activeFilters} {activeFilters === 1 ? "filter" : "filters"}
              </button>
            </>
          )}
          <div className="query-entry">
            <input
              id="signal-query"
              autoComplete="off"
              spellCheck={false}
              role="combobox"
              aria-label={nl ? "Ask in natural language" : "Filter signals"}
              aria-expanded={visible.length > 0}
              aria-invalid={!!error && !preview}
              aria-describedby={error && !preview ? "query-error" : undefined}
              aria-autocomplete="list"
              aria-controls="completions"
              aria-activedescendant={visible[index] ? "choice-" + index : undefined}
              value={draft}
              placeholder={
                nl
                  ? q
                    ? "Ask a new question…"
                    : "Which enterprise accounts saw errors?"
                  : q && mode === "pills"
                    ? "Add filter…"
                    : mode === "pql"
                      ? "Try severity:critical"
                      : "Filter by surface, severity, release…"
              }
              onFocus={() => setFocus(true)}
              onClick={() => setFocus(true)}
              onSelect={({ currentTarget }) => {
                const end = currentTarget.selectionStart === currentTarget.value.length;
                setAtEnd(end);
                if (!end) setHighlight("");
              }}
              onBlur={() => {
                setFocus(false);
                setHighlight("");
              }}
              onChange={(e) => {
                translation.current++;
                loading(false);
                review(undefined);
                setDraft(e.target.value);
                setFocus(true);
                setHighlight("");
                setError("");
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") {
                  e.stopPropagation();
                  e.preventDefault();
                  if (visible.length) {
                    setHighlight("");
                    setFocus(false);
                  } else ref.current?.blur();
                }
                if (e.key === "Enter" || (e.key === " " && visible[index])) {
                  e.preventDefault();
                  const v = visible[index];
                  if (v) choose(v);
                  else void run();
                }
                if (e.key === "Backspace" && !draft && mode === "pills" && pills.length && !e.repeat)
                  setParams({ q: pillsToPql(pills.slice(0, -1)) });
                if (!nl && atEnd && ["ArrowDown", "ArrowUp"].includes(e.key)) {
                  e.preventDefault();
                  if (!focus) setFocus(true);
                  else if (visible.length) {
                    const next = e.key === "ArrowDown" ? index + 1 : Math.max(0, index) - 1;
                    setHighlight(visible[(next + visible.length) % visible.length]!.value);
                  }
                }
              }}
              ref={ref}
            />
            <div
              role="listbox"
              aria-label="Filter suggestions"
              id="completions"
              className="popup"
              hidden={!visible.length}
            >
              {visible.map((v, i) => (
                <button
                  type="button"
                  tabIndex={-1}
                  role="option"
                  aria-selected={index === i}
                  key={v.value}
                  id={"choice-" + i}
                  title={v.value}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(v)}
                >
                  <span>
                    <b>{v.value.slice(0, token.length)}</b>
                    {v.value.slice(token.length)}
                  </span>
                  {v.detail && <small>{v.detail}</small>}
                  {index === i && <CornerDownLeft size={13} aria-hidden="true" />}
                </button>
              ))}
            </div>
          </div>
          {!q && !draft && !pin.length && !focus && <KeyHint aria-hidden="true">/</KeyHint>}
          {(q || draft) && (
            <button
              className="icon-btn"
              aria-label={clearQuestion ? "Clear question" : "Clear filters"}
              title={clearQuestion ? "Clear question" : "Clear filters"}
              onClick={() => {
                translation.current++;
                loading(false);
                review(undefined);
                setError("");
                if (!clearQuestion) setParams({ q: null });
                setDraft("");
                ref.current?.focus();
              }}
            >
              <X />
            </button>
          )}
          <button
            className="icon-btn query-run"
            aria-label="Run query"
            title="Run query (Enter)"
            disabled={busy || (!draft.trim() && !(mode === "pql" && q))}
            onClick={run}
          >
            {busy ? <Spinner size="sm" label="Translating query" /> : <ArrowRight />}
          </button>
        </div>
        <SegmentedControl
          aria-label="Query mode"
          size="sm"
          value={mode}
          onValueChange={setMode}
          items={[
            { value: "pills", label: "Filters", icon: <ListFilter /> },
            { value: "pql", label: "Query", icon: <SquareTerminal /> },
            { value: "natural", label: "Ask a question", icon: <MessageSquareText /> },
          ]}
        />
      </div>
      {preview && nl && (
        <form
          className="query-preview"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              parsePql(preview.pql);
              commit(preview.pql);
              setMode("pills");
              review(undefined);
            } catch (err) {
              e.currentTarget.querySelector("input")?.focus();
              setError((err as Error).message);
            }
          }}
        >
          <label>
            Suggested query
            <input
              className="field"
              value={preview.pql}
              aria-invalid={!!error}
              aria-describedby={error ? "query-error" : undefined}
              onChange={(e) => {
                setError("");
                review({ ...preview, pql: e.target.value });
              }}
              required
            />
          </label>
          <small>{preview.explanation}</small>
          <div className="row">
            <button className="btn primary">Apply query</button>
            <button
              className="btn"
              type="button"
              onClick={() => {
                setError("");
                review(undefined);
                ref.current?.focus();
              }}
            >
              Dismiss
            </button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="loss" id="query-error">
          {error}
        </p>
      )}
      {collision.length > 0 && (
        <div className="conflicts" role="alert">
          A filter conflicts with {collision.join(", ")}
          <button className="btn" onClick={() => setParams({ q: pillsToPql(unrelated) })}>
            Keep pinned
          </button>
          <button className="btn" onClick={() => setParams({ pin: keep() })}>
            Replace pinned
          </button>
          <button
            className="btn"
            onClick={() =>
              setParams({
                pin: keep(),
                q:
                  "(" +
                  [...collision, pillsToPql(others)].filter(Boolean).join(" OR ") +
                  ") " +
                  pillsToPql(unrelated),
              })
            }
          >
            Merge with OR
          </button>
        </div>
      )}
    </>
  );
}
const facetLabels = {
  surface_slug: ["Surface", "surface"],
  signal_type: ["Signal type", "signal"],
  severity: ["Severity", "severity"],
  facet_type: ["Category", "type"],
  user_segment: ["Segment", "segment"],
  source: ["Source", "source"],
  release_sha: ["Release", "release"],
  status: ["Status", "status"],
};
const matchesFacet = (p: FilterPill, field: string) =>
  p.field === field && p.op === "=" && !p.negated && (p.kind === "field" || p.kind === "set");
const selectedValues = (pills: FilterPill[], field: string) => [
  ...new Set(pills.filter((p) => matchesFacet(p, field)).flatMap((p) => p.values)),
];

export function FacetSidebar({ facets, baseline }: { facets: Facets; baseline?: Facets }) {
  const { params, setParams, toast } = useApp(),
    q = params.get("q") ?? "",
    pills = clauses(q);
  const pinned = pins(params);
  const [expanded, set] = useState<string[]>([]);
  const [chooser, choose] = useState<{ col: string; title: string; field: string }>();
  const [draft, setDraft] = useState<string[]>([]);
  const without = (field: string) => pillsToPql(pills.filter((p) => !matchesFacet(p, field)));
  // A filtered response contains only the checked values. Fetch alternatives
  // on demand, holding the other filters and the exact time window fixed.
  function alternatives({ col, field }: { col: string; field: string }) {
    const scope = new URLSearchParams(params);
    scope.set("q", without(field));
    const query = interval(params);
    const clauses = [effectiveQuery(scope)];
    if (params.get("triage") === "1")
      clauses.push(params.get("triageGroup") || "severity:(critical OR high)");
    query.set(
      "q",
      clauses
        .filter(Boolean)
        .map((v) => "(" + v + ")")
        .join(" AND "),
    );
    query.set("fields", col);
    return "/v1/signals/facets?" + query;
  }
  const more = useData<Facets>(chooser ? alternatives(chooser) : null);
  const choices = chooser ? (more.data?.[chooser.col] ?? []) : [];
  const toggle = (selected: string[], value: string) =>
    selected.includes(value) ? selected.filter((x) => x !== value) : [...selected, value];
  function update(field: string, values: string[]) {
    const pre = without(field);
    const clause =
      values.length === 0
        ? ""
        : field +
          ":" +
          (values.length === 1
            ? quoteValue(values[0] ?? "")
            : "(" + values.map(quoteValue).join(" OR ") + ")");
    setParams({ q: [pre, clause].filter(Boolean).join(" ") });
  }
  function shortcut(field: string, value: string, action: "only" | "exclude" | "pin") {
    const quoted = quoteValue(value);
    const rest = pillsToPql(pills.filter((p) => p.field !== field));
    if (action === "pin") {
      if (value.includes(";")) {
        toast("A pinned clause cannot contain a semicolon.");
        return;
      }
      const same = pinned.find((p) => fieldOf(p) === field);
      if (same) {
        toast("Unpin " + same + " to change this filter.");
        return;
      }
      setParams({ q: rest, pin: [...pinned, field + ":" + quoted].join(";") });
      return;
    }
    const clause = field + (action === "exclude" ? "!=" : ":") + quoted;
    // Excluding a checked value must remove it from the positive set first.
    const excluding = pillsToPql(
      pills.flatMap((p) => {
        if (p.field !== field || p.negated || p.op !== "=" || !p.values.includes(value)) return [p];
        const values = p.values.filter((v) => v !== value);
        return values.length ? [{ ...p, values, value: values[0]! }] : [];
      }),
    );
    setParams({ q: [action === "exclude" ? excluding : rest, clause].filter(Boolean).join(" ") });
  }
  return (
    <aside className="facets" aria-label="Signal filters" data-facet-sidebar="true" id="signal-facets">
      {chooser && (
        <Dialog title={"Filter by " + chooser.title.toLowerCase()} close={() => choose(undefined)}>
          {more.error || !more.data ? (
            <State error={more.error} retry={more.reload} />
          ) : (
            <>
              <p className="muted">Match any selected value within the other active filters.</p>
              <div className="signal-columns">
                {[...new Set([...selectedValues(pills, chooser.field), ...choices.map((x) => x.value)])].map(
                  (v) => {
                    const match = choices.find((x) => x.value === v);
                    return (
                      <Checkbox
                        key={v}
                        checked={draft.includes(v)}
                        onCheckedChange={() => setDraft(toggle(draft, v))}
                      >
                        <span>
                          {["surface_slug", "source"].includes(chooser.col)
                            ? sourceLabel(v)
                            : v.replaceAll("_", " ")}
                        </span>
                        <small>{match ? num(match.count) : "—"}</small>
                      </Checkbox>
                    );
                  },
                )}
              </div>
              <div className="between">
                <button className="btn" disabled={!draft.length} onClick={() => setDraft([])}>
                  Clear selection
                </button>
                <button
                  className="btn primary"
                  onClick={() => {
                    update(chooser.field, draft);
                    choose(undefined);
                  }}
                >
                  {draft.length ? "Apply filters" : "Remove filter"}
                </button>
              </div>
            </>
          )}
        </Dialog>
      )}
      {baseline && <p className="muted">Lift against baseline</p>}
      {Object.entries(facetLabels).map(([col, [title, field = ""]]) => {
        const current = facets[col] ?? [],
          all = baseline?.[col] ?? [];
        const sum = current.reduce((s, x) => s + x.count, 0),
          control = all.reduce((s, x) => s + x.count, 0);
        const selected = selectedValues(pills, field);
        const entries = current.map((x) => {
          const ref = all.find((v) => v.value === x.value)?.count;
          return { ...x, lift: sum && control ? (ref ? (x.count * control) / (sum * ref) : Infinity) : 0 };
        });
        if (baseline) entries.sort((a, b) => b.lift - a.lift);
        for (const value of selected)
          if (!entries.some((x) => x.value === value)) entries.unshift({ value, count: 0, lift: 0 });
        if (!entries.length) return null;
        return (
          <details key={col} open>
            <summary>
              {title} <small>{entries.length}</small>
              <ChevronDown size={14} />
            </summary>
            {entries.slice(0, expanded.includes(col) ? undefined : 5).map((x) => (
              <div className="facet" key={x.value} data-selected={selected.includes(x.value)}>
                <Checkbox
                  checked={selected.includes(x.value)}
                  onCheckedChange={() => update(field, toggle(selected, x.value))}
                >
                  <span title={x.value}>
                    {["signal_type", "facet_type", "severity"].includes(col)
                      ? seriesLabel(x.value)
                      : col === "release_sha"
                        ? x.value
                        : sourceLabel(x.value)}
                  </span>
                  <small>
                    {!baseline && (
                      <svg
                        className="facet-share"
                        viewBox="0 0 16 16"
                        aria-hidden
                        style={{
                          color: ["signal_type", "facet_type", "severity"].includes(col)
                            ? seriesColor(x.value)
                            : undefined,
                        }}
                      >
                        <circle cx="8" cy="8" r="6" />
                        <circle
                          cx="8"
                          cy="8"
                          r="6"
                          pathLength={1}
                          strokeDashoffset={1 - x.count / Math.max(1, sum)}
                        />
                      </svg>
                    )}
                    {baseline
                      ? x.lift === Infinity
                        ? "New"
                        : x.lift
                          ? x.lift.toFixed(2) + "×"
                          : "—"
                      : num(x.count)}
                  </small>
                </Checkbox>
                <div className="facet-shortcuts">
                  <button
                    title={"Only " + x.value}
                    aria-label={"Only " + x.value}
                    onClick={() => shortcut(field, x.value, "only")}
                  >
                    Only
                  </button>
                  <button
                    title={"Exclude " + x.value}
                    aria-label={"Exclude " + x.value}
                    onClick={() => shortcut(field, x.value, "exclude")}
                  >
                    <EqualNot size={13} />
                  </button>
                  <button
                    title={"Pin " + x.value}
                    aria-label={"Pin " + x.value}
                    onClick={() => shortcut(field, x.value, "pin")}
                  >
                    <Pin size={13} />
                  </button>
                </div>
              </div>
            ))}
            {selected.length > 0 && (
              <button
                className="facet-add"
                aria-haspopup="dialog"
                aria-label={"Choose " + title?.toLowerCase() + " values"}
                onClick={() => {
                  setDraft(selected);
                  choose({ col, field, title: title ?? field });
                }}
              >
                <Plus size={13} /> Add value
              </button>
            )}
            {entries.length > 5 && (
              <button
                className="muted"
                aria-expanded={expanded.includes(col)}
                aria-label={
                  expanded.includes(col)
                    ? "Show less · " + title
                    : "Show " + (entries.length - 5) + " more " + title + " values"
                }
                onClick={() =>
                  set(expanded.includes(col) ? expanded.filter((x) => x !== col) : [...expanded, col])
                }
              >
                {expanded.includes(col) ? "Show less" : "Show " + (entries.length - 5) + " more"}
              </button>
            )}
          </details>
        );
      })}
    </aside>
  );
}

export function TriageReport({
  sample,
  baseline,
  error,
  predicate,
}: {
  sample?: Facets;
  baseline?: Facets;
  error: string | null;
  predicate: string;
}) {
  const { params, setParams } = useApp();
  const [validation, setError] = useState("");
  const findings = Object.entries(facetLabels)
    .flatMap(([dimension, [, field]]) => {
      const observed = sample?.[dimension] ?? [],
        control = baseline?.[dimension] ?? [];
      const a = observed.reduce((sum, x) => sum + x.count, 0),
        b = control.reduce((sum, x) => sum + x.count, 0);
      if (!field || !a || !b || field === fieldOf(predicate)) return [];
      return observed.map((row) => {
        const current = row.count / a,
          reference = (control.find((x) => x.value === row.value)?.count ?? 0) / b;
        const lift = Number((current * 100).toFixed(1)) - Number((reference * 100).toFixed(1));
        return { current, reference, lift, difference: current - reference, field, value: row.value };
      });
    })
    .filter((x) => x.lift > 0)
    .sort((a, b) => b.difference - a.difference)
    .slice(0, 6);
  function add(field: string, value: string, exclude: boolean) {
    const q = params.get("q");
    setParams({ q: (q ? "(" + q + ") AND " : "") + field + (exclude ? "!=" : ":") + quoteValue(value) });
  }
  return (
    <section className="triage-report" aria-label="Comparative triage">
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const v = String(new FormData(e.currentTarget).get("group") ?? "").trim();
          if (!v) {
            setError("Enter a comparison query.");
            return;
          }
          try {
            parsePql(v);
            setParams({ triageGroup: v });
            setError("");
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <label htmlFor="triageGroup">
          <ChartNoAxesCombined size={15} /> Compare with filtered baseline
        </label>
        <input
          key={predicate}
          id="triageGroup"
          className="field"
          name="group"
          required
          aria-invalid={!!validation}
          aria-describedby={validation ? "comparison-error" : undefined}
          onChange={() => setError("")}
          defaultValue={predicate}
        />
        <button className="btn">Compare</button>
      </form>
      <div className="triage-hint">
        <span>{predicate === "severity:(critical OR high)" ? "Critical + high" : "Selected group"}</span>
        <span>All matching signals</span>
      </div>
      {error || validation ? (
        <p role="alert" id="comparison-error">
          {validation || error}
        </p>
      ) : !sample || !baseline ? (
        <p role="status">Comparing signal groups…</p>
      ) : findings.length ? (
        <div className="triage-items">
          {findings.map(({ field, value, current, reference, lift }) => (
            <div key={field + ":" + value}>
              <strong title={field + ":" + value}>
                {sourceLabel(field)} ·{" "}
                {field === "release"
                  ? value
                  : ["type", "signal"].includes(field)
                    ? seriesLabel(value)
                    : sourceLabel(value) || "Unknown"}
              </strong>
              <div className="triage-ratio" aria-hidden="true">
                <i style={{ transform: "scaleX(" + current + ")" }} />
                <i style={{ transform: "scaleX(" + reference + ")" }} />
              </div>
              <span>
                {(current * 100).toFixed(1)}% vs {(reference * 100).toFixed(1)}%
              </span>
              <span>
                +{lift.toFixed(1)} points · {reference ? (current / reference).toFixed(1) + "×" : "New"}
              </span>
              <div className="row">
                <button
                  className="text-link"
                  aria-label={"+ Filter by " + field + " " + value}
                  onClick={() => add(field, value, false)}
                >
                  <Plus size={13} aria-hidden /> Filter
                </button>
                <button
                  className="text-link"
                  aria-label={"Exclude " + field + " " + value}
                  onClick={() => add(field, value, true)}
                >
                  <EqualNot size={13} aria-hidden /> Exclude
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p>No attribute is more common in this group.</p>
      )}
    </section>
  );
}
