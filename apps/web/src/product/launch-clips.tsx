"use client";
import { computeHookChannelBanditAllocation } from "@prodspan/idea-gtm/decisions";
import { Split } from "./decision-tools";
import { useMemo, useState } from "react";
import {
  Calculator,
  ChevronRight,
  Plus,
  RotateCcw,
  ArrowLeft,
  ArrowRight,
  Banknote,
  CalendarDays,
  Eye,
  Film,
  UsersRound,
  Wallet,
} from "lucide-react";
import {
  calculateClipFarmingEconomics,
  clipInput,
  hookNames,
  hookScripts,
  ratio,
  reviewClip,
  type ClipDay,
  type ClipFarmingEconomicsInput,
  type ClipReview,
  type TrackedBlueprint,
  type TrackedCampaign,
} from "@prodspan/idea-gtm/launch";
import { api, useApp, useData } from "../shared";
import { CopyButton, Dialog, Load, Select, Submit, useTask } from "./ui";
import {
  Numeric,
  Stat,
  campaignsPath,
  plansPath,
  launchInputs,
  usd,
  pct,
  count,
  dec,
  type Save,
} from "./launch-controls";

const dayMs = 86400000;
const dateOf = (stamp: number) => new Date(stamp).toISOString().slice(0, 10);
const pretty = (key: string) =>
  new Date(key).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const sum = (rows: ClipDay[], field: keyof ClipDay) =>
  rows.reduce((n, row) => n + Number(row[field] ?? 0), 0);
type Screen = { plan: TrackedBlueprint; writable: boolean; start: () => void; save: Save };
type ClipMetric = "assets" | "qualified";
function Velocity({
  rows,
  start,
  end,
  onRange,
  zoomed,
  period,
  selectPeriod,
  clear,
}: {
  rows: ClipDay[];
  start: string;
  end: string;
  onRange: (lo: string, hi: string) => void;
  zoomed: boolean;
  period: string;
  selectPeriod: (value: string) => void;
  clear: () => void;
}) {
  const { params, setParams } = useApp();
  const metric: ClipMetric = params.get("clipMetric") === "qualified" ? "qualified" : "assets";
  const [brush, drag] = useState<[number, number] | null>(null);
  const [anchor, lock] = useState<number | null>(null);
  const [hovered, inspect] = useState<number | null>(null);
  const length = Math.round((Date.parse(end) - Date.parse(start)) / dayMs) + 1;
  const days = Array.from({ length }, (_, i) => dateOf(Date.parse(start) + dayMs * i));
  const hover = hovered === null ? null : Math.min(hovered, length - 1);
  const chart = days.map((date) => {
    const matches = rows.filter((r) => r.day === date && r[metric] !== null);
    return matches.length ? sum(matches, metric) : null;
  });
  const max = Math.max(1, ...chart.map((n) => n ?? 0));
  const unit = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.max(1, Math.ceil(max / (unit * 4)) * unit);
  const ceiling = step * 4;
  const index = (el: HTMLElement, x: number) =>
    Math.max(
      0,
      Math.min(
        days.length - 1,
        Math.floor(((x - el.getBoundingClientRect().left) / el.clientWidth) * days.length),
      ),
    );
  const info = hover === null ? null : days[hover];
  const nTicks = length <= 7 ? length : 4;
  const available = chart.some((value) => value !== null);
  const range = brush ?? (anchor !== null ? [anchor, hover ?? length - 1] : null);
  const first = range ? Math.min(...range) : (hover ?? 0);
  const last = range ? Math.max(...range) : (hover ?? length - 1);
  const reports = chart.slice(first, last + 1).filter((value): value is number => value !== null);
  const subtotal = reports.length ? reports.reduce((total, n) => total + n, 0) : null;
  const annotation =
    first === last ? pretty(days[first]!) : pretty(days[first]!) + " – " + pretty(days[last]!);
  const peak = chart.indexOf(max);
  return (
    <div className="launch-velocity">
      <div className="ps-split">
        <h3>
          Daily output <small>UTC</small>
        </h3>
        <div className="ps-line">
          {zoomed && (
            <button
              className="btn"
              onClick={() => {
                clear();
                inspect(null);
                lock(null);
              }}
            >
              <RotateCcw /> Reset
            </button>
          )}
          <Select
            label="Clip period"
            value={period}
            items={{ "7": "7 days", "30": "30 days" }}
            change={(value) => {
              inspect(null);
              lock(null);
              selectPeriod(value);
            }}
          />
          <Select
            label="Daily output"
            value={metric}
            items={{ assets: "Clips shipped", qualified: "Qualified views" }}
            change={(v) => setParams({ clipMetric: v === "assets" ? null : v })}
          />
        </div>
      </div>
      <div className="clip-reading">
        {metric === "assets" ? <Film size={23} aria-hidden /> : <Eye size={23} aria-hidden />}
        <strong>{count(subtotal)}</strong>
        <span>
          {metric === "assets" ? "Clips shipped" : "Qualified views"}
          <small>{annotation}</small>
        </span>
        {available && (
          <span className="clip-coverage">
            {reports.length === 0
              ? "No reports"
              : first === last
                ? chart[first] === max
                  ? "Peak day"
                  : peak < 0
                    ? "Reported"
                    : "Peak " + count(max) + " on " + pretty(days[peak]!)
                : reports.length + " of " + (last - first + 1) + " days reported"}
          </span>
        )}
      </div>
      <div className="launch-chart" data-missing={!available}>
        <div className="launch-scale">
          {[4, 3, 2, 1, 0].map((tick) => (
            <span key={tick}>{count(tick * step)}</span>
          ))}
        </div>
        <div
          className="launch-bars"
          role="slider"
          tabIndex={0}
          aria-label="Daily clip history"
          aria-valuemin={1}
          aria-valuemax={length}
          aria-valuenow={(hover ?? length - 1) + 1}
          aria-valuetext={
            range
              ? annotation + " · " + (subtotal === null ? "No reports" : count(subtotal) + " total")
              : pretty(days[hover ?? length - 1]!) + " · " + count(chart[hover ?? length - 1])
          }
          aria-describedby="clip-instructions"
          onBlur={() => {
            inspect(null);
            lock(null);
          }}
          onPointerLeave={() => {
            if (!brush && anchor === null) inspect(null);
          }}
          onKeyDown={(e) => {
            const pos = hover ?? length - 1;
            if (["ArrowRight", "ArrowLeft", "Home", "End", "Enter", "Escape"].includes(e.key))
              e.preventDefault();
            if (e.key === "ArrowRight") inspect(Math.min(length - 1, pos + 1));
            if (e.key === "ArrowLeft") inspect(Math.max(0, pos - 1));
            if (e.key === "Home") inspect(0);
            if (e.key === "End") inspect(length - 1);
            if (e.key === "Escape") {
              lock(null);
              inspect(null);
              clear();
            }
            if (e.key === "Enter") {
              if (anchor === null) lock(pos);
              else {
                onRange(days[Math.min(pos, anchor)]!, days[Math.max(pos, anchor)]!);
                lock(null);
                inspect(null);
              }
            }
          }}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return;
            lock(null);
            const i = index(e.currentTarget, e.clientX);
            e.currentTarget.setPointerCapture(e.pointerId);
            drag([i, i]);
            inspect(i);
          }}
          onPointerMove={(e) => {
            const i = index(e.currentTarget, e.clientX);
            inspect(i);
            if (brush) drag([brush[0], i]);
          }}
          onPointerCancel={() => {
            inspect(null);
            drag(null);
          }}
          onPointerUp={(e) => {
            if (!brush) return;
            const i = index(e.currentTarget, e.clientX);
            if (i !== brush[0]) {
              onRange(days[Math.min(i, brush[0])]!, days[Math.max(i, brush[0])]!);
              inspect(null);
            }
            drag(null);
          }}
        >
          {[0, 25, 50, 75].map((top) => (
            <div className="clip-gridline" key={top} style={{ top: top + "%" }} />
          ))}
          {!available && <strong className="clip-no-data">No reports in this period</strong>}
          {chart.map((v, i) => {
            return (
              <span
                key={days[i]}
                data-peak={available && !range && hover === null && v === max}
                data-selected={range ? i >= first && i <= last : hover === i}
                data-missing={v === null}
              >
                {v !== null && (
                  <i style={{ height: (v / ceiling) * 100 + "%", animationDelay: 12 * i + "ms" }}>
                    {length <= 7 && metric === "assets" && <b>{count(v)}</b>}
                  </i>
                )}
              </span>
            );
          })}
        </div>
        <div className="launch-ticks">
          {Array.from({ length: nTicks }, (_, i) => {
            const tick = Math.round((i * (length - 1)) / Math.max(1, nTicks - 1));
            const offset = ((tick + 0.5) / length) * 100;
            return (
              <span key={tick} style={{ left: offset + "%" }}>
                {pretty(days[tick]!)}
              </span>
            );
          })}
        </div>
      </div>
      <p className="ps-muted" id="clip-instructions">
        {range
          ? anchor !== null
            ? "Enter to finish range · Esc to cancel"
            : "Release to zoom into these days."
          : info
            ? "Drag to zoom, or press Enter to start a range."
            : !available
              ? "Choose another date range or check campaign tracking."
              : "Drag across days to zoom, or use arrow keys and Enter twice."}
      </p>
    </div>
  );
}

const estimates: [keyof ClipFarmingEconomicsInput, string, number, number, number][] = [
  ["monthlyBudgetUsd", "Monthly budget ($)", 0, 99999999999, 0.01],
  ["bountyUsdPer1kViews", "Rate ($/1,000 views)", 1, 3, 0.01],
  ["creatorRetainerTotalUsd", "Creator retainers ($)", 0, 99999999999, 0.01],
  ["avgViewsPerClip", "Views per clip", 1, 1e9, 1],
  ["directLinkCtrPct", "Link click rate (%)", 0, 100, 0.01],
  ["darkSocialMultiplier", "Dark social multiplier", 1, 10, 0.01],
  ["landingToSignupPct", "Visits to signups (%)", 0, 100, 0.01],
  ["signupToPaidPct", "Signups to paid (%)", 0, 100, 0.01],
  ["arpuMonthlyUsd", "Revenue per user ($/month)", 0, 99999999999, 0.01],
  ["grossMarginPct", "Gross margin (%)", 0, 100, 0.01],
  ["monthlyLogoChurnPct", "Monthly churn (%)", 0, 100, 0.01],
  ["viralKFactor", "Viral K", 0, 0.95, 0.01],
];
function Economics({ plan, writable, save, close }: Omit<Screen, "start"> & { close: () => void }) {
  const [m, set] = useState(() => clipInput(launchInputs(plan)));
  const task = useTask();
  const invalid = estimates.some(([k, , lo, hi]) => !Number.isFinite(m[k]) || m[k] < lo || m[k] > hi);
  const budget = m.creatorRetainerTotalUsd > m.monthlyBudgetUsd;
  const result = calculateClipFarmingEconomics(m);
  return (
    <Dialog
      title="Clip economics"
      width={724}
      close={() => {
        if (!task.busy) close();
      }}
    >
      <form
        className="ps-stack launch-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!writable || invalid || budget) return;
          void task.run(async () => {
            await api(
              plansPath + "/" + plan.id,
              {
                expected_updated_at: plan.updated_at,
                monthly_gtm_budget_usd: m.monthlyBudgetUsd,
                bounty_usd_per_1k_views: m.bountyUsdPer1kViews,
                creator_retainer_usd: m.creatorRetainerTotalUsd,
                avg_views_per_clip: m.avgViewsPerClip,
                direct_link_ctr_pct: m.directLinkCtrPct,
                dark_social_multiplier: m.darkSocialMultiplier,
                landing_to_signup_pct: m.landingToSignupPct,
                signup_to_paid_pct: m.signupToPaidPct,
                arpu_monthly_usd: m.arpuMonthlyUsd,
                gross_margin_pct: m.grossMarginPct,
                monthly_churn_pct: m.monthlyLogoChurnPct,
                viral_k_factor: m.viralKFactor,
              },
              "PATCH",
            );
            await save();
            close();
          }, "Forecast assumptions saved");
        }}
      >
        <p>
          Model a 30-day scenario using the full launch budget for clips. Saving updates this launch’s
          assumptions. Campaign budgets stay separate.
        </p>
        <div className="launch-fields launch-model">
          {estimates.map(([k, label, min, max, step]) => (
            <Numeric
              key={k}
              label={label}
              value={m[k]}
              change={(v) => set({ ...m, [k]: v })}
              min={min}
              max={max}
              step={step}
            />
          ))}
        </div>
        <div aria-live="polite" className="launch-preview">
          {invalid || budget ? (
            <p role="alert">
              {budget ? "Retainers exceed the monthly budget." : "Check the highlighted inputs."}
            </p>
          ) : (
            <>
              <h3>Monthly projection</h3>
              <dl className="launch-stats">
                <Stat name="Clips / day" value={count(result.requiredClipsPerDay)} />
                <Stat name="Views" value={count(result.totalProjectedViews)} />
                <Stat name="Blended CPM" value={usd(result.effectiveBlendedCpmUsd)} />
                <Stat name="Paid customers" value={count(result.totalPaidCustomersWithViral)} />
                <Stat name="Acquisition cost" value={usd(result.effectiveCacUsd)} />
                <Stat name="Payback" value={dec(result.cacPaybackMonths, " mo")} />
                <Stat name="Referral lift" value={dec(result.viralAmplifierFactor, "×")} />
                <Stat name="LTV / CAC" value={dec(result.ltvToCacRatio, "×")} />
                <Stat name="Added MRR" value={usd(result.projectedNewMrrUsd)} />
              </dl>
              {result.guardrailAlerts.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </>
          )}
        </div>
        {task.error && <p role="alert">{task.error}</p>}
        <div className="ps-btns">
          <button className="btn ghost" type="button" onClick={close}>
            Close
          </button>
          {writable && (
            <Submit disabled={invalid || budget} busy={task.busy}>
              Save assumptions
            </Submit>
          )}
        </div>
      </form>
    </Dialog>
  );
}

function Bounty({ campaign, close }: { campaign?: TrackedCampaign; close: () => void }) {
  const [m, set] = useState<ClipReview>({
    views: 0,
    likes: 0,
    tierOnePct: 0,
    verified: false,
    disclosed: false,
    original: false,
    accountWarmupDays: campaign?.metadata_json.account_warmup_days ?? 0,
    bounty: campaign?.metadata_json.clipper_bounty_cpm_usd ?? 2,
    cap: campaign?.metadata_json.clip_cap_usd ?? 750,
  });
  const result = reviewClip(m);
  const valid =
    Object.values(m).every((v) => typeof v === "boolean" || (Number.isFinite(v) && v >= 0)) &&
    m.likes <= m.views &&
    m.tierOnePct <= 100;
  return (
    <Dialog title="Check a creator bounty" close={close} width={550}>
      <div className="ps-stack launch-form">
        <p>Check one clip against the campaign terms. This estimate never initiates a payout.</p>
        <div className="launch-fields">
          <Numeric label="Verified views" value={m.views} step={1} change={(v) => set({ ...m, views: v })} />
          <Numeric label="Likes" value={m.likes} step={1} change={(v) => set({ ...m, likes: v })} />
          <Numeric
            label="US, CA, UK, AU or EU (%)"
            max={100}
            value={m.tierOnePct}
            change={(v) => set({ ...m, tierOnePct: v })}
          />
          <Numeric
            label="Warm-up (days)"
            value={m.accountWarmupDays}
            step={1}
            change={(v) => set({ ...m, accountWarmupDays: v })}
          />
          <Numeric
            label="Rate ($/1,000 views)"
            min={1}
            max={3}
            value={m.bounty}
            change={(v) => set({ ...m, bounty: v })}
          />
          <Numeric
            label="Cap per clip ($)"
            min={500}
            max={1500}
            value={m.cap}
            change={(v) => set({ ...m, cap: v })}
          />
        </div>
        {(
          [
            ["verified", "Verified creator analytics and genuine engagement"],
            ["original", "Original, rights-cleared edit without a reposted watermark"],
            ["disclosed", "Clear sponsorship disclosure, including #ad or #partner"],
          ] as const
        ).map(([key, label]) => (
          <label className="ps-line" key={key}>
            <input
              type="checkbox"
              checked={m[key]}
              onChange={(e) => set({ ...m, [key]: e.target.checked })}
            />
            {label}
          </label>
        ))}
        <div className="launch-preview" aria-live="polite">
          {!valid ? (
            <p>Check the counts. Likes can’t exceed views, and region share must be between 0% and 100%.</p>
          ) : result.eligible ? (
            <b>Eligible estimate · {usd(result.bountyUsd)}</b>
          ) : (
            <>
              <b>Hold for review</b>
              {result.reasons.map((r) => (
                <p key={r}>{r}</p>
              ))}
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

const hookMeasures = {
  views: "Views",
  hold: "3s hold",
  ctr: "Click rate",
  conversion: "Install rate",
  cpi: "Cost per install",
};
type HookMeasure = keyof typeof hookMeasures;
const formatHook = (field: HookMeasure, value: number | null) =>
  field === "views" ? count(value) : field === "cpi" ? usd(value) : pct(value);
export function ClipStudio({ plan, writable, start, save }: Screen) {
  const q = useData<TrackedCampaign[]>(
    campaignsPath + "?blueprint_id=" + plan.id + "&channel_type=clip_farming_ugc&history_days=30",
  );
  const { params, setParams, go } = useApp();
  const [mode, open] = useState<"economics" | "bounty" | null>(null);
  const [measure, rankBy] = useState<HookMeasure>("hold");
  const [hook, inspect] = useState<keyof typeof hookNames | null>(null);
  const channel = params.get("clipCampaign");
  const close = () => open(null);
  const today = dateOf(Date.now()),
    first = dateOf(Date.now() - 29 * dayMs);
  const chosen = q.data?.find((c) => c.id === channel) ?? q.data?.[0];
  const requested = params.get("clipsFrom") ?? "",
    until = params.get("clipsTo") ?? "";
  const valid =
    requested >= first &&
    until <= today &&
    requested <= until &&
    /^\d{4}-\d{2}-\d{2}$/.test(requested) &&
    /^\d{4}-\d{2}-\d{2}$/.test(until) &&
    Number.isFinite(Date.parse(requested)) &&
    Number.isFinite(Date.parse(until)) &&
    dateOf(Date.parse(requested)) === requested &&
    dateOf(Date.parse(until)) === until;
  const period = params.get("clipDays") === "30" ? "30" : "7";
  const from = valid ? requested : period === "30" ? first : dateOf(Date.now() - 6 * dayMs),
    to = valid ? until : today;
  const rows = chosen?.history?.filter((day) => day.day >= from && day.day <= to) ?? [];
  const performance = (Object.keys(hookNames) as (keyof typeof hookNames)[])
    .map((key) => {
      const list = rows.filter((row) => row.hook === key);
      const views = sum(list, "views");
      const installs = list.some((row) => row.installs !== null) ? sum(list, "installs") : null;
      const measured = list.filter((row) => row.hold !== null);
      const hold = sum(measured, "views")
        ? measured.reduce((n, r) => n + (r.hold ?? 0) * (r.views ?? 0), 0) / sum(measured, "views")
        : null;
      return {
        key,
        views: list.some((row) => row.views !== null) ? views : null,
        hold,
        ctr: list.some((row) => row.clicks !== null) ? ratio(sum(list, "clicks"), views) : null,
        conversion: installs === null ? null : ratio(installs, views),
        cpi: installs && list.some((row) => row.spend !== null) ? sum(list, "spend") / installs : null,
      };
    })
    .sort((a, b) => {
      const x = a[measure],
        y = b[measure];
      if (x === y) return (b.views ?? -1) - (a.views ?? -1);
      if (x === null || y === null) return x === null ? 1 : -1;
      return measure === "cpi" ? x - y : y - x;
    });
  const allocations = useMemo(
    () =>
      computeHookChannelBanditAllocation(
        Object.keys(hookNames).map((key) => {
          const samples =
            chosen?.history?.filter(
              (row) => row.hook === key && row.day >= from && row.day <= to && row.qualified != null,
            ) ?? [];
          const wins = samples.filter((r) => Number(r.qualified) >= 5000).length;
          return { key, wins, losses: samples.length - wins };
        }),
      ),
    [chosen, from, to],
  );
  const [leader, runnerUp] = performance;
  const best = leader?.[measure];
  const comparable = runnerUp && runnerUp[measure] != null;
  const maxMeasure = measure === "hold" ? 100 : Math.max(0, ...performance.map((row) => row[measure] ?? 0));
  const position = performance.findIndex((h) => h.key === hook);
  const activeHook = performance[position];
  const move = (direction: number) =>
    inspect(performance[(position + direction + performance.length) % performance.length]!.key);
  const meta = chosen?.metadata_json;
  const zeros = new Set(rows.filter((row) => row.views === 0 && (row.assets ?? 0) > 0).map((row) => row.day));
  const noReach = Array.from(zeros).filter(
    (day) => !rows.some((row) => row.day === day && (row.views ?? 0) > 0),
  );
  const warming = meta?.account_warmup_days != null && meta.account_warmup_days < 5;
  return (
    <div className="ps-stack">
      <div className="ps-split launch-actions">
        <div className="ps-line clip-picker">
          <h2>Clip studio</h2>
          {chosen && (
            <Select
              label="Clip campaign"
              value={chosen.id}
              change={(clipCampaign) => setParams({ clipCampaign })}
              items={Object.fromEntries((q.data ?? []).map((c) => [c.id, c.campaign_name]))}
            />
          )}
        </div>
        <div className="ps-line">
          <button className="btn" onClick={() => open("economics")}>
            <Calculator /> Model costs
          </button>
          {writable && (
            <button className="btn primary" onClick={start}>
              <Plus /> New campaign
            </button>
          )}
        </div>
      </div>
      <Load query={q}>
        {chosen ? (
          <div className="ps-stack">
            <div className="launch-clip-overview">
              <Velocity
                key={[chosen.id, from, to].join(":")}
                period={period}
                selectPeriod={(clipDays) => setParams({ clipDays, clipsFrom: null, clipsTo: null })}
                zoomed={valid}
                rows={rows}
                start={from}
                end={to}
                onRange={(lo, hi) => setParams({ clipsFrom: lo, clipsTo: hi })}
                clear={() => setParams({ clipsFrom: null, clipsTo: null })}
              />
              <div className="launch-terms">
                <div className="ps-split">
                  <h3>Creator terms</h3>
                  <button className="ps-link" onClick={() => setParams({ drawer: "campaign:" + chosen.id })}>
                    Campaign <ChevronRight size={14} />
                  </button>
                </div>
                <dl className="launch-stats">
                  <Stat icon={Banknote} name="Per 1,000 views" value={usd(meta?.clipper_bounty_cpm_usd)} />
                  <Stat icon={Film} name="Clip cap" value={usd(meta?.clip_cap_usd)} />
                  <Stat icon={UsersRound} name="Creators" value={count(meta?.active_clippers_count)} />
                  <Stat
                    icon={CalendarDays}
                    name="Warm-up"
                    value={
                      meta?.account_warmup_days == null ? "—" : count(meta.account_warmup_days) + " days"
                    }
                  />
                  <Stat icon={Eye} name="Minimum views" value="5,000" />
                  <Stat icon={Wallet} name="Pending payouts" value={usd(meta?.pending_bounties_usd)} />
                </dl>
                {warming && <p>Hold new clips until day five of account setup.</p>}
                {!!noReach.length && (
                  <p>
                    No views reported on {noReach.map(pretty).join(", ")} despite new clips.{" "}
                    <button className="ps-link" onClick={() => go("/rules")}>
                      Check rules
                    </button>
                  </p>
                )}
                <button className="btn" onClick={() => open("bounty")}>
                  Check a bounty
                </button>
              </div>
            </div>
          </div>
        ) : (
          <p className="launch-empty">
            Add a clips campaign to track creator activity.{" "}
            <button className="ps-link" onClick={() => open("bounty")}>
              Check a bounty
            </button>
          </p>
        )}
        {chosen && (
          <section className="hook-study">
            <div className="ps-split">
              <h2>
                Opening hooks{" "}
                <span>
                  {pretty(from)} – {pretty(to)}
                </span>
              </h2>
              <div className="ps-line">
                <span>Rank by</span>
                <Select
                  label="Rank hooks by"
                  items={hookMeasures}
                  value={measure}
                  change={(next) => rankBy(next as HookMeasure)}
                />
              </div>
            </div>
            <p className="hook-advice" aria-live="polite">
              {leader && best != null && runnerUp && comparable && runnerUp[measure] !== best ? (
                <>
                  <button className="ps-link" onClick={() => inspect(leader.key)}>
                    {hookNames[leader.key]}
                  </button>{" "}
                  leads on {hookMeasures[measure].toLowerCase()} at{" "}
                  <strong>{formatHook(measure, best)}</strong>.{" "}
                  <button className="ps-link" onClick={() => inspect(runnerUp.key)}>
                    {hookNames[runnerUp.key]}
                  </button>{" "}
                  follows at <strong>{formatHook(measure, runnerUp[measure])}</strong>.
                </>
              ) : comparable ? (
                "The top openings are tied. Compare a second measure before choosing one."
              ) : (
                "Compare at least two openings with results in this period before choosing one."
              )}
            </p>
            <div className="launch-hooks">
              <table aria-label="Hook performance">
                <tbody>
                  {performance.map((h, index) => (
                    <tr key={h.key} data-best={best != null && h[measure] === best}>
                      <td>
                        <button className="hook-track" onClick={() => inspect(h.key)}>
                          <span>{index + 1}</span>
                          <span>{hookNames[h.key]}</span>
                          <i aria-hidden="true">
                            <i
                              style={{
                                width: maxMeasure ? ((h[measure] ?? 0) / maxMeasure) * 100 + "%" : "0%",
                              }}
                            />
                          </i>
                          <b>{formatHook(measure, h[measure])}</b>
                          <small>
                            {measure === "views" ? pct(h.hold) + " held 3s" : count(h.views) + " views"}
                          </small>
                          <span className="hook-allocation">
                            <Split arm={allocations.find((a) => a.key === h.key)} />
                          </span>
                          <ChevronRight size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <small>
              {measure === "hold"
                ? "Share of viewers still watching at three seconds."
                : measure === "cpi"
                  ? "Lowest cost first. Bars show cost relative to the highest."
                  : "Bars compare each hook with the highest reading."}{" "}
              Next week’s split favors openings with 5,000 qualified views a day.
            </small>
          </section>
        )}
      </Load>
      <details className="launch-preview">
        <summary>Cadence, rights and attribution</summary>
        <p>
          Days 1–14 · Test 2–3 clips daily. Aim for 65% average watch time, 70% three-second retention and
          1.2% saves plus shares. Wait for two formats to exceed 25,000 organic views each before funding
          bounties.
        </p>
        <p>
          Day 15 onward · If activation supports it, test 5–15 original clips a day with 15–50 vetted
          creators. Use a clean, licensed edit for each platform. Disclose sponsorship clearly in the clip and
          caption.
        </p>
        <p>
          Allow 5–7 days for account setup. Verify creator analytics before weekly payments. Ask new customers
          how they found the product and reconcile replies against tagged links.
        </p>
      </details>
      {hook && (
        <Dialog title={hookNames[hook]} close={() => inspect(null)} width={430}>
          <div className="ps-stack launch-form">
            <div className="ps-split">
              <small>
                {pretty(from)} – {pretty(to)}
              </small>
              <CopyButton text={hookScripts[hook]} label="Copy opening script" />
            </div>
            <blockquote className="hook-sample" aria-live="polite">
              {hookScripts[hook]}
            </blockquote>
            {activeHook && (
              <dl className="launch-stats">
                {(Object.keys(hookMeasures) as HookMeasure[]).map((field) => (
                  <Stat key={field} name={hookMeasures[field]} value={formatHook(field, activeHook[field])} />
                ))}
              </dl>
            )}
            <div className="ps-split hook-browse">
              <button className="icon-btn" aria-label="Previous opening" onClick={() => move(-1)}>
                <ArrowLeft />
              </button>
              <small role="status">
                {position + 1} of {performance.length} · {hookMeasures[measure]}
              </small>
              <button className="icon-btn" aria-label="Next opening" onClick={() => move(1)}>
                <ArrowRight />
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {mode === "bounty" && <Bounty campaign={chosen} close={close} />}
      {mode === "economics" && <Economics plan={plan} save={save} writable={writable} close={close} />}
    </div>
  );
}
