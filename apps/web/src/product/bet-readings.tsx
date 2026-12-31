"use client";
import { PlanningReading } from "./planning-reading";
import { HoverCard, Meter, Popover } from "@loreanai/chrome-ui";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CircleCheck,
  CircleAlert,
  Gauge,
  GitCompare,
  ScanSearch,
  Trophy,
} from "lucide-react";
import { answerText } from "./answer-text";
import { ReadingScale } from "./strategy-reading";
import { stepReading } from "./step-reading";
import type { Bet } from "./graph";
import { date, human, rec, str, array, Status, value } from "./ui";
import { useState } from "react";
import { money, num, useApp } from "../shared";
import { BetStatus, delivery, DurationLabel, ForecastRail, risk, Risks, risks } from "./strategy-data";

export function highRisk(bet: Bet) {
  return risks.some((key) => risk(bet, key) === "high");
}
export function forecastLate(bet: Bet, today: number) {
  return (
    !bet.shipped_at &&
    !["killed", "regressed_rolled_back"].includes(bet.status) &&
    delivery(bet, today).tailDrift > 0
  );
}

export function PortfolioFollowUp({
  bets,
  today,
  results,
  open,
}: {
  bets: Bet[];
  today: number;
  results: boolean;
  open: (id: string, tab?: string, checkpoint?: number) => void;
}) {
  const [checkpoint, inspect] = useState<{ id: string; day: number }>();
  const [deadline, select] = useState<string>();
  if (!bets.length) return null;
  if (results) {
    const missed = bets
      .flatMap((bet) => {
        if (bet.status === "killed") return [];
        const last = array(bet.outcome_ledger)
          .map(rec)
          .sort((a, b) => Number(b.checkpoint_days) - Number(a.checkpoint_days))[0];
        if (!last || !["flat_missed", "regressed_rolled_back", "partial_win"].includes(str(last.verdict)))
          return [];
        return [{ bet, day: Number(last.checkpoint_days), last }];
      })
      .sort((a, b) => str(b.last.evaluated_at).localeCompare(str(a.last.evaluated_at)))[0];
    if (!missed || !Number.isFinite(missed.day)) return null;
    const reviews = array(missed.bet.outcome_ledger)
      .map(rec)
      .filter((row) => Number.isFinite(Number(row.checkpoint_days)))
      .sort((a, b) => Number(a.checkpoint_days) - Number(b.checkpoint_days));
    const active =
      (checkpoint?.id === missed.bet.id &&
        reviews.find((row) => Number(row.checkpoint_days) === checkpoint.day)) ||
      missed.last;
    const selectedDay = Number(active.checkpoint_days);
    const criterion = array(missed.bet.success_criteria)
      .map(rec)
      .find((r) => Number(r.checkpoint_days) === selectedDay);
    const measure = human(str(criterion?.metric_slug, "Actual").replaceAll("-", " "));
    const target = active.target_value ?? criterion?.target;
    return (
      <div className="ps-follow-up">
        <div aria-live="polite">
          <strong>
            {answerText(missed.bet.title, "A shipped bet")}{" "}
            {selectedDay === missed.day ? "fell short on day " : "· Day "}
            {selectedDay}
          </strong>
          <p>
            {measure} <b>{reading(active.actual_value)}</b> · Target {reading(target)}
          </p>
        </div>
        {reviews.length > 1 && (
          <div
            className="ps-follow-marks"
            role="group"
            aria-label="Reviewed checkpoints"
            onKeyDown={(event) =>
              stepReading(event, "horizontal", (index) =>
                inspect({ id: missed.bet.id, day: Number(reviews[index]?.checkpoint_days) }),
              )
            }
          >
            {reviews.map((row, index) => {
              const day = Number(row.checkpoint_days);
              const state = str(row.verdict);
              const Icon =
                state === "verified_win" ? CircleCheck : state === "pending" ? CalendarClock : CircleAlert;
              return (
                <button
                  key={index}
                  type="button"
                  aria-pressed={day === selectedDay}
                  data-verdict={state}
                  title={human(state)}
                  onClick={() => inspect({ id: missed.bet.id, day })}
                >
                  <Icon size={16} aria-hidden="true" /> Day {day}
                </button>
              );
            })}
          </div>
        )}
        <button className="btn" onClick={() => open(missed.bet.id, "verification", selectedDay)}>
          Review results <ArrowUpRight aria-hidden />
        </button>
      </div>
    );
  }
  const delayed = bets
    .filter((bet) => forecastLate(bet, today))
    .sort((a, b) => String(a.target_ship_date).localeCompare(String(b.target_ship_date)));
  const upcoming = delayed.slice(0, 5);
  const urgent = upcoming.find((item) => item.id === deadline) ?? upcoming[0];
  if (!urgent) return null;
  const { drift, tailDrift } = delivery(urgent, today);
  const slip = drift > 0 ? drift : tailDrift;
  const estimate = new Date(Date.parse(urgent.target_ship_date!) + slip * 86400000);
  return (
    <div className="ps-follow-up">
      <div aria-live="polite">
        <strong>
          {answerText(urgent.title, "A bet")} could miss its {date(urgent.target_ship_date)} deadline
        </strong>
        <p>
          {drift > 0 ? "Median delivery" : "90% delivery estimate"} <b>{date(estimate.toISOString())}</b> ·{" "}
          <PlanningReading value={num(slip)} /> {slip === 1 ? "day" : "days"} late
        </p>
      </div>
      {upcoming.length > 1 && (
        <div
          role="group"
          className="ps-follow-marks ps-deadlines"
          aria-label="Upcoming deadlines at risk"
          onKeyDown={(event) => stepReading(event, "horizontal", (index) => select(upcoming[index]?.id))}
        >
          {upcoming.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-description={item.title + " · target " + date(item.target_ship_date)}
              title={item.title + " · " + date(item.target_ship_date)}
              aria-pressed={item === urgent}
              onClick={() => select(item.id)}
            >
              <small>
                {new Date(item.target_ship_date!).toLocaleDateString("en-US", {
                  timeZone: "UTC",
                  month: "short",
                })}
              </small>{" "}
              <b>{new Date(item.target_ship_date!).getUTCDate()}</b>
            </button>
          ))}
        </div>
      )}
      <button className="btn" onClick={() => open(urgent.id)}>
        Review scope <ArrowUpRight aria-hidden />
      </button>
    </div>
  );
}

function PortfolioDial({ count, total }: { count: number; total: number }) {
  if (total === 0) return null;
  // At small sample sizes one sector corresponds to one bet.
  const unit = total <= 16 ? 100 / total : 100;
  const gap = total > 1 && total <= 16 ? 2 : 0;
  return (
    <svg className="ps-portfolio-dial" aria-hidden="true" viewBox="0 0 40 40" fill="none">
      <g transform="rotate(-90 20 20)" strokeWidth="5">
        <circle
          cx="20"
          cy="20"
          r="16"
          pathLength="100"
          stroke="var(--border-default)"
          strokeDasharray={unit - gap + " " + gap}
        />
        {count > 0 && (
          <circle
            cx="20"
            cy="20"
            r="16"
            pathLength="100"
            stroke="currentColor"
            strokeDasharray={
              gap
                ? Array.from({ length: count }, () => unit - gap + " " + gap).join(" ") + " 0 100"
                : (100 * count) / total + " 100"
            }
          />
        )}
      </g>
    </svg>
  );
}

export function PortfolioBar({
  rows,
  selected,
  today,
  loading,
  riskFilter,
  driftFilter,
}: {
  rows: Bet[];
  selected?: string;
  today: number;
  loading: boolean;
  riskFilter: boolean;
  driftFilter: boolean;
}) {
  const { params, setParams } = useApp();
  const allocation = ["leverage", "neutral", "overhead"].map((kind) => {
    const count = rows.filter((b) => b.lno_category === kind).length;
    return { kind, count, share: count / Math.max(1, rows.length) };
  });
  const overhead = allocation[2]!.share > 0.25;
  const unbalanced = rows.length > 0 && (allocation[0]!.share < 0.5 || overhead);
  const eligible = rows.filter((b) => !selected || b.lno_category === selected);
  const evaluated = eligible.filter((b) =>
    ["verified_win", "partial_win", "flat_missed", "regressed_rolled_back"].includes(b.status),
  );
  const wins = evaluated.filter((b) => b.status === "verified_win").length;
  const warnings = eligible.filter(highRisk).length;
  const delays = eligible.filter((bet) => forecastLate(bet, today));
  function choose(kind: string) {
    const q = (params.get("q") || "")
      .replace(/\blno:(leverage|neutral|overhead)\b/g, "")
      .replace(/\bAND\s+AND\b/gi, "AND")
      .replace(/(^\s*AND\s+|\s+AND\s*$)/gi, "")
      .trim();
    setParams({ lno: null, q: selected === kind ? q : [q, "lno:" + kind].filter(Boolean).join(" AND ") });
  }
  return (
    <div className="ps-portfolio-summary" aria-busy={loading}>
      <div className="ps-lno" role="group" aria-label="Share of bets by category">
        <div className="ps-lno-key">
          {allocation.map(({ kind, count, share }) => (
            <button
              key={kind}
              data-kind={kind}
              aria-pressed={selected === kind}
              title={count + " " + kind + (count === 1 ? " bet" : " bets")}
              onClick={() => choose(kind)}
            >
              <i />
              {human(kind)} <b>{loading || !rows.length ? "—" : Math.round(100 * share) + "%"}</b>
            </button>
          ))}
        </div>
        <div className="ps-lno-rail">
          {allocation
            .filter(({ count }) => count)
            .map(({ kind, share }) => (
              <button
                key={kind}
                data-kind={kind}
                data-dim={!!selected && selected !== kind}
                aria-label={"Filter by " + kind}
                aria-pressed={selected === kind}
                onClick={() => choose(kind)}
                style={{ flexGrow: share }}
              />
            ))}
        </div>
      </div>
      <div className="ps-portfolio-counters">
        <button
          aria-pressed={driftFilter}
          title="Show bets whose 90% delivery estimate falls after the target date"
          onClick={() => setParams({ duration_drift: driftFilter ? null : 1, sub: "timeline" })}
        >
          <span>
            <CalendarClock />
            May slip
          </span>
          <strong>
            <PlanningReading value={loading ? "—" : delays.length} />
          </strong>
          {!loading && <PortfolioDial count={delays.length} total={eligible.length} />}
        </button>
        <button
          aria-pressed={riskFilter}
          title="Show bets with at least one high risk"
          onClick={() => setParams({ risk: riskFilter ? null : "high" })}
        >
          <span>
            <ScanSearch />
            High risk
          </span>
          <strong>
            <PlanningReading value={loading ? "—" : warnings} />
          </strong>
          {!loading && <PortfolioDial count={warnings} total={eligible.length} />}
        </button>
        <button
          title="View verified outcomes"
          onClick={() => setParams({ sub: "ledger", risk: null, duration_drift: null })}
        >
          <span>
            <Trophy />
            Verified wins
          </span>
          <strong>
            <PlanningReading value={loading ? "—" : wins} />
            <small> / {loading ? "—" : evaluated.length}</small>
          </strong>
          {!loading && <PortfolioDial count={wins} total={evaluated.length} />}
        </button>
      </div>
      {unbalanced && (
        <div className="ps-mix-alert">
          <CircleAlert aria-hidden size={14} />
          <span>
            {overhead
              ? "Over a quarter of the bets are overhead. Check which ones can wait."
              : "Under half the bets are marked as leverage. Check which ones could make the biggest difference."}
          </span>
          {overhead && (
            <button
              className="ps-link"
              aria-pressed={selected === "overhead"}
              onClick={() => choose("overhead")}
            >
              {selected === "overhead" ? "Clear category" : "Review overhead"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Coordinates use the same filtered estimates as the list. The stepper also
 * reaches bets with identical forecasts, without displacing their points. */
export function ImpactPlot({ bets, open }: { bets: Bet[]; open: (id: string) => void }) {
  const [preview, focus] = useState<string>();
  const [pinned, pin] = useState<string>();
  const [axis, setAxis] = useState("median");
  const horizon = axis === "median";
  const rows = bets.filter(
    (b) =>
      Number.isFinite(b.expected_arr_impact_usd) &&
      (horizon ? b.duration_p50_days > 0 : Number.isFinite(b.confidence_score)),
  );
  const position = Math.max(
    0,
    rows.findIndex((b) => b.id === preview),
  );
  const bet = rows[position];
  const reference = rows.length > 1 ? rows.find((b) => b.id === pinned) : undefined;
  const go = (delta: number) => {
    const next = rows[(position + delta + rows.length) % rows.length];
    if (next) focus(next.id);
  };
  const x = (b: Bet) => (horizon ? b.duration_p50_days : b.confidence_score);
  // The forecast ends at the reported 90th percentile. Do not invent a tail for a missing estimate.
  const outer = (b: Bet) =>
    horizon && Number.isFinite(b.duration_p90_days) && b.duration_p90_days > b.duration_p50_days
      ? b.duration_p90_days
      : x(b);
  const windows = rows.some((b) => outer(b) > x(b));
  const end = horizon ? Math.max(2, Math.ceil(rows.reduce((a, b) => Math.max(a, outer(b)), 0) / 2) * 2) : 100;
  const min = rows.reduce((a, b) => Math.min(a, b.expected_arr_impact_usd), 0);
  const max = rows.reduce((a, b) => Math.max(a, b.expected_arr_impact_usd), 0);
  const across = (b: Bet) => (x(b) / end) * 100;
  const up = (b: Bet) => ((b.expected_arr_impact_usd - min) / (max - min || 1)) * 100;
  const coords = (b: Bet) => ({ left: across(b) + "%", bottom: up(b) + "%" });
  const arrDiff = bet && reference ? bet.expected_arr_impact_usd - reference.expected_arr_impact_usd : 0;
  const axisDiff = bet && reference ? x(bet) - x(reference) : 0;
  const suffix = horizon ? "d" : "%";
  if (bets.length < 2) return null;
  return (
    <section className="impact-study" aria-label="Compare expected returns">
      <div className="impact-grid">
        <div className="ps-split">
          <h2>Annual revenue potential</h2>
          <select
            className="field"
            aria-label="Compare returns by"
            value={axis}
            onChange={(e) => setAxis(e.currentTarget.value)}
          >
            <option value="median">Median delivery</option>
            <option value="confidence">Confidence</option>
          </select>
        </div>
        {bet ? (
          <div className="impact-chart">
            <div className="impact-y" aria-hidden="true">
              {[max, (max + min) / 2, min].map((n, i) => (
                <span key={i} data-near={Math.abs(up(bet) - (100 - i * 50)) < 18}>
                  {max === min && i < 2 ? "" : money(n)}
                </span>
              ))}
            </div>
            <div
              className="impact-plane"
              role="group"
              aria-label="Bet estimates"
              onKeyDown={(event) => stepReading(event, "horizontal")}
            >
              {outer(bet) > x(bet) && (
                <span
                  aria-hidden="true"
                  className="impact-band"
                  style={{ left: coords(bet).left, width: ((outer(bet) - x(bet)) / end) * 100 + "%" }}
                />
              )}
              {windows &&
                rows.map(
                  (b) =>
                    outer(b) > x(b) && (
                      <span
                        key={b.id}
                        aria-hidden="true"
                        className="impact-window"
                        data-current={bet.id === b.id}
                        data-reference={b === reference}
                        style={{ ...coords(b), width: ((outer(b) - x(b)) / end) * 100 + "%" }}
                        onPointerEnter={(event) => {
                          if (event.pointerType === "mouse") focus(b.id);
                        }}
                      />
                    ),
                )}
              {reference && reference !== bet && (
                <svg className="impact-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
                  <line
                    key={bet.id + axis}
                    pathLength="1"
                    x1={across(reference)}
                    y1={100 - up(reference)}
                    x2={across(bet)}
                    y2={100 - up(bet)}
                    vectorEffect="non-scaling-stroke"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                </svg>
              )}
              <i
                className="impact-guide"
                aria-hidden="true"
                style={{ width: coords(bet).left, height: coords(bet).bottom }}
              />
              <span className="impact-probe-y" aria-hidden="true" style={{ bottom: coords(bet).bottom }}>
                {money(bet.expected_arr_impact_usd)}
              </span>
              <span className="impact-probe-x" aria-hidden="true" style={{ left: coords(bet).left }}>
                {num(x(bet))}
                {suffix}
              </span>
              {rows.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  tabIndex={bet.id === b.id ? 0 : -1}
                  aria-label={
                    b.title +
                    ", " +
                    num(x(b)) +
                    suffix +
                    ", " +
                    money(b.expected_arr_impact_usd) +
                    " expected ARR" +
                    (outer(b) > x(b) ? ", 90% within " + num(outer(b)) + " days" : "")
                  }
                  aria-pressed={bet.id === b.id}
                  data-reference={b === reference}
                  style={coords(b)}
                  onFocus={() => focus(b.id)}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") focus(b.id);
                  }}
                  onClick={() => focus(b.id)}
                />
              ))}
            </div>
            <div className="impact-x" aria-hidden="true">
              {[0, end / 2, end].map((tick, i) => (
                <span key={tick} data-near={Math.abs(across(bet) - i * 50) < 22}>
                  {num(tick)}
                  {suffix}
                </span>
              ))}
            </div>
            <small className="impact-key" aria-hidden="true">
              {windows ? (
                <>
                  <i />
                  Median to 90% delivery estimate
                </>
              ) : horizon ? (
                "Median delivery"
              ) : (
                "Confidence"
              )}
            </small>
          </div>
        ) : (
          <p>No delivery estimates for these bets. Compare by confidence or add a forecast.</p>
        )}
      </div>
      {bet && (
        <div className="impact-detail">
          <div className="ps-split">
            <small>
              Bet {position + 1} of {rows.length}
              {rows.length < bets.length ? " with estimates" : ""}
            </small>
            {/* The same order as the table and stepper. Overlapping points get independent targets. */}
            {rows.length > 1 && rows.length <= 12 && (
              <div
                className="impact-picker"
                role="group"
                aria-label="Expected annual revenue by bet"
                onKeyDown={(event) => stepReading(event, "horizontal")}
              >
                {rows.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    title={b.title + " · " + money(b.expected_arr_impact_usd)}
                    aria-label={b.title + ", " + money(b.expected_arr_impact_usd) + " expected ARR"}
                    aria-pressed={b === bet}
                    data-reference={b === reference}
                    tabIndex={b === bet ? 0 : -1}
                    onFocus={() => focus(b.id)}
                    onClick={() => focus(b.id)}
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") focus(b.id);
                    }}
                  >
                    <i
                      style={{
                        bottom: Math.min(up(b), (-min / (max - min || 1)) * 100) + "%",
                        height: (Math.abs(b.expected_arr_impact_usd) / (max - min || 1)) * 100 + "%",
                      }}
                    />
                  </button>
                ))}
              </div>
            )}
            <div className="ps-line">
              <button
                className="icon-btn"
                aria-label="Previous estimate"
                disabled={rows.length < 2}
                onClick={() => go(-1)}
              >
                <ArrowLeft />
              </button>
              <button
                className="icon-btn"
                aria-label="Next estimate"
                disabled={rows.length < 2}
                onClick={() => go(1)}
              >
                <ArrowRight />
              </button>
            </div>
          </div>
          <div aria-live="polite">
            <h3>{answerText(bet.title, "Untitled bet")}</h3>
            <div className="impact-value">
              <PlanningReading value={money(bet.expected_arr_impact_usd)} />{" "}
              <small>
                {rows.length > 1 && max > 0 && max === bet.expected_arr_impact_usd
                  ? "highest estimate in view"
                  : "expected per year"}
              </small>
            </div>
            <p className="impact-assumptions">
              <span>
                <Gauge size={15} aria-hidden />
                {num(bet.confidence_score)}% confidence
              </span>
              <span>
                <CalendarClock size={15} aria-hidden />
                {bet.duration_p50_days > 0
                  ? "Typically " +
                    num(bet.duration_p50_days) +
                    (bet.duration_p50_days === 1 ? " day" : " days")
                  : "No delivery estimate"}
                {outer(bet) > x(bet) && " · 90% within " + num(outer(bet)) + "d"}
              </span>
            </p>
            {reference && (
              <div className="impact-diff">
                {reference !== bet ? (
                  <>
                    <small>Compared with {answerText(reference.title, "Untitled bet")}</small>
                    <strong>
                      {arrDiff > 0 ? "+" : ""}
                      {money(arrDiff)}/yr
                    </strong>
                    {" · "}
                    {horizon
                      ? axisDiff === 0
                        ? "Same duration"
                        : num(Math.abs(axisDiff)) +
                          (Math.abs(axisDiff) === 1 ? " day " : " days ") +
                          (axisDiff > 0 ? "longer" : "faster")
                      : (axisDiff > 0 ? "+" : "") + num(axisDiff) + " pts confidence"}
                  </>
                ) : (
                  <span>Choose another estimate to compare with this bet.</span>
                )}
              </div>
            )}
          </div>
          <div className="impact-actions">
            <button className="btn primary" onClick={() => open(bet.id)}>
              Review bet <ArrowUpRight />
            </button>
            {rows.length > 1 && (
              <button
                className="btn"
                aria-pressed={!!reference}
                onClick={() => {
                  pin(reference ? undefined : bet.id);
                  if (!reference) go(1);
                }}
              >
                <GitCompare aria-hidden /> {reference ? "End comparison" : "Compare bets"}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export function RiskCell({ bet, open }: { bet: Bet; open: () => void }) {
  return (
    <HoverCard.Root openDelay={200} closeDelay={100}>
      <HoverCard.Trigger asChild>
        <button
          type="button"
          className="ps-risk-open"
          aria-description={"Review product risks for " + answerText(bet.title, bet.bet_code)}
          aria-haspopup="dialog"
          onClick={(e) => {
            e.stopPropagation();
            open();
          }}
        >
          <Risks bet={bet} />
        </button>
      </HoverCard.Trigger>
      <HoverCard.Content side="top" collisionPadding={12} className="ps ps-bet-flyout" arrow={false}>
        <strong>{answerText(bet.title, "Product risks")}</strong>
        {risks.map((key) => {
          const info = rec(bet.cagan_four_risks?.[key]);
          const owner = answerText(info.owner);
          return (
            <div key={key} className="ps-risk-fact">
              <div className="ps-split">
                <b>{human(key)}</b>
                <Status state={risk(bet, key)} />
              </div>
              {answerText(info.rationale) && <p>{answerText(info.rationale)}</p>}
              {answerText(info.mitigation) && <small>Next step · {answerText(info.mitigation)}</small>}
              {owner && <small>Owner · {owner}</small>}
            </div>
          );
        })}
      </HoverCard.Content>
    </HoverCard.Root>
  );
}

export function Confidence({ score, label }: { score: number; label: string }) {
  if (score == null || !Number.isFinite(Number(score))) return <>—</>;
  return (
    <div className="ps-row ps-confidence">
      <span className="ps-num">{num(score)}%</span>
      <Meter
        className="ps-calibrated"
        value={Number(score)}
        aria-label={label}
        segments={10}
        showValue={false}
      />
    </div>
  );
}

type Reading = ReturnType<typeof delivery>;
export function Horizon({
  bet,
  reading,
  maximum,
  open,
  timeline,
}: {
  bet: Bet;
  reading: Reading;
  maximum: number;
  open: () => void;
  timeline: boolean;
}) {
  const { median, outer, remaining, drift, tailDrift } = reading;
  if (!(median > 0 && outer >= median)) return <small>{timeline ? "Awaiting forecast" : "—"}</small>;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="ps-forecast-open"
          aria-label={
            num(median) +
            "d / " +
            num(outer) +
            "d · Delivery forecast for " +
            answerText(bet.title, "this bet") +
            " · typical " +
            median +
            " days, 90% within " +
            outer +
            " days"
          }
          onClick={(e) => e.stopPropagation()}
        >
          <DurationLabel median={median} outer={outer} />
          <ForecastRail
            median={median}
            outer={outer}
            maximum={maximum}
            target={remaining}
            drift={tailDrift > 0}
          />
        </button>
      </Popover.Trigger>
      <Popover.Content
        className="ps ps-bet-flyout"
        aria-label={"Delivery forecast for " + answerText(bet.title, "this bet")}
        arrow={false}
        side="top"
        collisionPadding={12}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="ps-split">
          <strong>{answerText(bet.title, "Delivery estimate")}</strong>
          <Confidence score={bet.duration_confidence} label="Forecast confidence" />
        </div>
        <div className="ps-forecast-summary">
          <div className="ps-split">
            <span>
              Typical <b>{num(median)} days</b>
            </span>
            <span>
              90% within <b>{num(outer)} days</b>
            </span>
          </div>
          <ForecastRail
            median={median}
            outer={outer}
            maximum={Math.max(outer, remaining ?? 0)}
            target={remaining}
            drift={tailDrift > 0}
          />
          {bet.target_ship_date && <small>Target {date(bet.target_ship_date)}</small>}
          {bet.shipped_at ? (
            <small>
              Shipped {date(bet.shipped_at)}
              {drift > 0 ? " · " + drift + " days late" : ""}
            </small>
          ) : (
            tailDrift > 0 && (
              <small className="ps-critical">The 90% estimate is {num(tailDrift)} days past target.</small>
            )
          )}
        </div>
        {bet.ai_duration_rationale && <p>{answerText(bet.ai_duration_rationale)}</p>}
        <Popover.Close asChild>
          <button type="button" className="ps-link" onClick={open}>
            Open bet <ArrowUpRight size={14} />
          </button>
        </Popover.Close>
      </Popover.Content>
    </Popover.Root>
  );
}

function reading(input: unknown) {
  return input != null && input !== "" && Number.isFinite(Number(input)) ? num(Number(input)) : value(input);
}

export function LedgerCell({ bet, day, open }: { bet: Bet; day: number; open: () => void }) {
  const row = array(bet.outcome_ledger)
    .map(rec)
    .find((r) => Number(r.checkpoint_days) === day);
  const target = array(bet.success_criteria)
    .map(rec)
    .find((r) => Number(r.checkpoint_days) === day);
  const due = bet.shipped_at ? Date.parse(bet.shipped_at) + day * 86400000 : 0;
  const goal = row?.target_value ?? target?.target;
  const measured = row?.actual_value;
  return (
    <button
      className="ps-ledger-reading"
      type="button"
      aria-haspopup="dialog"
      onClick={(event) => {
        event.stopPropagation();
        open();
      }}
    >
      <span className="ps-visually-hidden">
        {answerText(bet.title, "Bet")} · Day {day} checkpoint
      </span>
      {row ? (
        <>
          <BetStatus state={str(row.verdict, "pending")} />
          <small>
            <b>{reading(measured)}</b> · Target {reading(goal)}
          </small>
          {goal != null &&
            measured != null &&
            Number.isFinite(Number(goal)) &&
            Number.isFinite(Number(measured)) && (
              <ReadingScale
                current={Number(measured)}
                reference={Number(goal)}
                domain={[Number(target?.baseline ?? 0)]}
              />
            )}
        </>
      ) : (
        <>
          <small>{due ? "Due " + date(new Date(due).toISOString()) : "Awaiting release"}</small>
          {target && <small>Target {reading(target.target)}</small>}
        </>
      )}
    </button>
  );
}
