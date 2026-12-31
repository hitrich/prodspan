"use client";
import { useId, useState, type ReactNode } from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Share,
  Check,
  Clock3,
  Radio,
} from "lucide-react";
import { Switch } from "@prodspan/ui";
import { Dialog, useApp, refreshData } from "../shared";
import { desktop } from "../desktop";
import { defaultFrom, epoch } from "./url";
import "./time.css";
export const ranges = [
  ["now-15m", "Last 15 minutes"],
  ["now-1h", "Last hour"],
  ["now-24h", "Last 24 hours"],
  ["now-7d", "Last 7 days"],
  ["now-30d", "Last 30 days"],
  ["now-90d", "Last 90 days"],
] as const;
function describeWindow(from: string, to: string, utc: boolean) {
  const preset = to === "now" && from.startsWith("now-") && relative.test(from.slice(4));
  if (preset) {
    const label = ranges.find(([key]) => from === key)?.[1] ?? "Last " + from.slice(4);
    return { label, short: from.slice(4), description: label, sameDay: false };
  }
  const now = Date.now();
  const start = new Date(epoch(from, now));
  const end = new Date(epoch(to, now));
  const timeZone = utc ? "UTC" : undefined;
  const annual = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" });
  const differentYears = annual.format(start) !== annual.format(end);
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: differentYears ? "numeric" : undefined,
  });
  const sameDay = day.format(start) === day.format(end);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: end.getTime() - start.getTime() < 60000 ? "2-digit" : undefined,
  });
  const times = time.format(start) + "–" + time.format(end);
  const label = sameDay ? day.format(start) + " · " + times : day.format(start) + " – " + day.format(end);
  const description =
    day.format(start) +
    " " +
    time.format(start) +
    " – " +
    day.format(end) +
    " " +
    time.format(end) +
    (utc ? " UTC" : " local time");
  return { label, short: sameDay ? times : "Dates", description, sameDay };
}
const maxWindow = 730 * 86400000;
const relative = /^[1-9]\d*[mhdw]$/;
function dateField(timestamp: number) {
  const date = new Date(timestamp);
  return date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 16) : "";
}
function duration(ms: number) {
  const minutes = Math.floor(ms / 60000);
  return [Math.floor(minutes / 1440) + "d", (Math.floor(minutes / 60) % 24) + "h", (minutes % 60) + "m"]
    .filter((part) => !part.startsWith("0"))
    .join(" ");
}
export function PageHeading({
  title,
  children,
  refresh,
}: {
  title: string;
  children?: ReactNode;
  refresh?: () => void;
}) {
  const { params, share, toast } = useApp();
  const [choose, setChoose] = useState(false),
    [busy, setBusy] = useState(false);
  const from = params.get("from") || defaultFrom(),
    to = params.get("to") || "now";
  const { label, short, description, sameDay } = describeWindow(from, to, params.get("tz") === "UTC");
  return (
    <div className="page-heading between">
      <h1>{title}</h1>
      <div className="actions">
        {children}
        <button
          className="btn choose-time"
          aria-expanded={choose}
          aria-haspopup="dialog"
          aria-description={"Time range, " + description}
          data-same-day={sameDay}
          title="Time range (t)"
          onClick={() => setChoose(true)}
        >
          {params.get("live") === "1" ? <Radio className="win" aria-label="Live" /> : <CalendarDays />}
          <span className="range-description">{label}</span>
          <span className="short-range">{short}</span>
          <ChevronDown />
        </button>
        <button
          className="btn square"
          aria-label="Refresh data"
          title="Refresh data"
          aria-busy={busy}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              refresh?.();
              await refreshData();
            } catch (e) {
              toast(e instanceof Error ? e.message : "Refresh failed. Try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw className={busy ? "spinning" : ""} />
        </button>
        <button
          className="btn share-time"
          aria-label="Share this view"
          title={desktop ? "Share this view" : "Copy link with exact dates"}
          onClick={share}
        >
          <Share /> <span>Share</span>
        </button>
      </div>
      {choose && <TimeRangePicker onClose={() => setChoose(false)} />}
    </div>
  );
}
export function TimeRangePicker({ onClose }: { onClose: () => void }) {
  const { params, setParams } = useApp();
  const originalFrom = params.get("from") || defaultFrom(),
    originalTo = params.get("to") || "now";
  const [now] = useState(() => Date.now());
  const [from, setFrom] = useState(() => dateField(epoch(originalFrom, now))),
    [to, setTo] = useState(() => dateField(epoch(originalTo, now)));
  const [relativeError, setRelativeError] = useState("");
  const customId = useId(),
    errorId = useId(),
    datesErrorId = useId();
  const [compare, setCompare] = useState(params.get("compare") !== "none"),
    [local, setLocal] = useState(params.get("tz") !== "UTC");
  const [live, setLive] = useState(params.get("live") === "1");
  const start = Date.parse(from + "Z"),
    end = Date.parse(to + "Z"),
    valid = end > start && end - start <= maxWindow && !!dateField(start) && !!dateField(end);
  const customError =
    !dateField(start) || !dateField(end)
      ? "Choose both dates."
      : end <= start
        ? "The end must be after the start."
        : end - start > maxWindow
          ? "Choose up to 730 days."
          : "";
  function apply(a: string, b: string) {
    setParams({
      from: a,
      to: b,
      compare: compare ? "prev_period" : "none",
      tz: local ? "local" : "UTC",
      live: live && b === "now" ? 1 : 0,
    });
    onClose();
  }
  function shift(direction: number) {
    if (!valid) return;
    const offset = direction * (end - start);
    setFrom(new Date(start + offset).toISOString().slice(0, 16));
    setTo(new Date(end + offset).toISOString().slice(0, 16));
  }
  return (
    <Dialog title="Time range" close={onClose}>
      <div className="stack ps-range-picker">
        <form
          className="ps-range-relative"
          onSubmit={(e) => {
            e.preventDefault();
            const input = e.currentTarget.querySelector("input")!;
            const value = input.value.trim().toLowerCase().replace(/^now-/, "");
            const elapsed = now - epoch("now-" + value, now);
            if (!relative.test(value) || elapsed <= 0 || elapsed > maxWindow) {
              setRelativeError("Use a duration up to 730 days, such as 6h or 30d.");
              input.focus();
              return;
            }
            apply("now-" + value, "now");
          }}
        >
          <input
            className="field"
            placeholder="15m, 6h, 2d, 3w…"
            aria-label="Relative time range"
            aria-invalid={!!relativeError}
            aria-describedby={relativeError ? errorId : undefined}
            required
            onInput={() => setRelativeError("")}
          />
          <button className="btn">
            <Clock3 /> Set range
          </button>
          {relativeError && (
            <small className="ps-range-error" role="alert" id={errorId}>
              {relativeError}
            </small>
          )}
        </form>
        <div className="time-presets">
          {ranges.map(([key, label]) => (
            <button
              className="btn"
              key={key}
              aria-pressed={originalTo === "now" && originalFrom === key}
              onClick={() => apply(key, "now")}
            >
              {label}
              {originalTo === "now" && originalFrom === key && <Check />}
            </button>
          ))}
        </div>
        <form
          className="ps-range-dates"
          id={customId}
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) apply(new Date(start).toISOString(), new Date(end).toISOString());
          }}
        >
          <div className="ps-range-heading">
            <b>Custom dates · UTC</b>
            {valid && <output>{duration(end - start)}</output>}
            <div className="actions">
              <button
                type="button"
                className="btn square"
                aria-label="Previous window"
                title="Previous window"
                disabled={!valid || !dateField(2 * start - end)}
                onClick={() => shift(-1)}
              >
                <ChevronLeft />
              </button>
              <button
                type="button"
                className="btn square"
                aria-label="Next window"
                title="Next window"
                disabled={!valid || !dateField(2 * end - start)}
                onClick={() => shift(1)}
              >
                <ChevronRight />
              </button>
            </div>
          </div>
          <label>
            From
            <input
              type="datetime-local"
              className="field"
              required
              max="9999-12-31T23:59"
              aria-invalid={!!customError}
              aria-describedby={customError ? datesErrorId : undefined}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            To
            <input
              type="datetime-local"
              className="field"
              required
              max="9999-12-31T23:59"
              aria-invalid={!!customError}
              aria-describedby={customError ? datesErrorId : undefined}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          {customError && (
            <small role="status" className="ps-range-error" id={datesErrorId}>
              {customError}
            </small>
          )}
        </form>
        <label className="between">
          Compare with previous period
          <Switch checked={compare} onCheckedChange={setCompare} />
        </label>
        <label className="between">
          Show signal times in local time
          <Switch checked={local} onCheckedChange={setLocal} />
        </label>
        <label className="between">
          Live updates for relative dates
          <Switch checked={live} onCheckedChange={setLive} />
        </label>
        {live && (
          <small className="ps-range-live">
            <Radio /> Custom dates pause live updates.
          </small>
        )}
        <div className="actions ps-range-actions">
          <button
            className="btn"
            onClick={() => apply(originalFrom, originalTo)}
            title="Save preferences without changing the current dates"
          >
            Keep dates
          </button>
          <button className="btn primary" disabled={!valid} form={customId} type="submit">
            Apply custom dates
          </button>
        </div>
      </div>
    </Dialog>
  );
}
