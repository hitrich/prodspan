"use client";
import { Button } from "@prodspan/ui";
import {
  categoryNames,
  channelName,
  defaultLaunchInputs,
  generateGtmLaunchBlueprint,
  opsProgress,
  type LaunchSummary,
} from "@prodspan/idea-gtm/launch";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  CircleCheck,
  Layers,
  Target,
  Megaphone,
  ListChecks,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useMemo, useState } from "react";
import { mutate } from "swr";
import { useJourney } from "../journey-choice";
import { api, useApp, useData } from "../shared";
import {
  canLaunch,
  emptyBuild,
  goal,
  launchRequest,
  measure,
  measures,
  relatedPlan,
  rememberBuild,
  restoreBuild,
  steps,
  type BuildDraft,
} from "./build-start-model";
import { surfaceFilter } from "./context";
import { BuildVsDistSplitBar } from "./distribution-split";
import type { Bet } from "./graph";
import { plansPath, usd } from "./launch-controls";
import { usePlanningAccess } from "./strategy-data";
import { date, Dialog, Field, human, Load, rec, Status, str, useTask, type Surface } from "./ui";
import "./build-start.css";

type Edit = { draft: BuildDraft; change: (patch: Partial<BuildDraft>) => void };
type Source = Pick<Bet, "id" | "title" | "surface_id"> & { kind: string };
const pickerPath = plansPath + "?picker=1";
const headings = {
  Product: "What are you building?",
  Target: "How will you measure success?",
  Channel: "Where will you reach people?",
  Review: "Review your launch",
};
const today = () => new Date().toISOString().slice(0, 10);
const ease = [0.2, 0, 0, 1] as const;

function Progress({ step }: { step: BuildDraft["step"] }) {
  const position = steps.indexOf(step);
  const marks = { Product: Layers, Target, Channel: Megaphone, Review: ListChecks };
  return (
    <ol className="build-steps" aria-label="Launch setup">
      {steps.map((name, index) => {
        const Icon = index < position ? Check : marks[name];
        return (
          <li
            key={name}
            aria-current={index === position ? "step" : undefined}
            data-filled={index <= position}
          >
            <span>
              <Icon key={index < position ? "done" : "next"} size={14} aria-hidden="true" />
              {name}
            </span>
            <i aria-hidden="true" />
          </li>
        );
      })}
    </ol>
  );
}

function Product({ draft, change, surfaces, sources }: Edit & { surfaces: Surface[]; sources: Source[] }) {
  const available = sources.filter((s) => s.kind === "strategic_bet" && s.surface_id === draft.surface);
  return (
    <>
      <p>
        Choose the part of your product that will collect feedback. A bet records the change you want to test.
      </p>
      <div className={available.length || draft.bet ? "build-pair" : undefined}>
        <Field label="Product surface">
          <select
            required
            value={draft.surface}
            onChange={(e) => change({ ...(draft.bet ? emptyBuild : {}), surface: e.target.value })}
          >
            <option value="" disabled>
              Choose a surface
            </option>
            {surfaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        {(available.length > 0 || !!draft.bet) && (
          <Field label="Product bet">
            <select
              value={draft.bet}
              onChange={(e) => change({ ...emptyBuild, surface: draft.surface, bet: e.target.value })}
            >
              <option value="">Create a new bet</option>
              {available.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {!draft.bet && (
        <>
          <Field label="Bet title">
            <input
              required
              maxLength={220}
              pattern=".*\S.*"
              placeholder="One-click captions for video editors"
              value={draft.title}
              onChange={(e) => change({ title: e.target.value })}
            />
          </Field>
          <Field label="Hypothesis" hint="Describe who benefits and what you expect them to do differently.">
            <textarea
              required
              rows={3}
              maxLength={2000}
              placeholder="If captions appear automatically, more first-time editors will finish their first export."
              value={draft.hypothesis}
              onChange={(e) => change({ hypothesis: e.target.value })}
            />
          </Field>
        </>
      )}
    </>
  );
}

function GoalPreview({ draft }: { draft: BuildDraft }) {
  const metric = measure(draft.metric);
  const result = goal(draft);
  if (!metric || result?.baseline === undefined) return null;
  const { baseline, target, checkpoint_days } = result;
  const meets = metric.lower ? baseline <= target : baseline >= target;
  const Trend = metric.lower ? TrendingDown : TrendingUp;
  const cap = metric.unit === "%" ? 100 : Math.max(baseline, target, 1);
  const format = (value: number, delta = false) => {
    const amount = value.toLocaleString("en-US", { maximumFractionDigits: 2 });
    if (metric.unit === "%") return amount + (delta ? " pp" : "%");
    if (metric.unit === "USD") return "$" + amount;
    const count = metric.unit === "users" || metric.unit === "signals";
    return amount + " " + (count && value === 1 ? metric.unit.slice(0, -1) : metric.unit);
  };
  return (
    <figure className="build-goal" aria-label="Goal comparison" data-met={meets}>
      <figcaption aria-live="polite" aria-atomic="true">
        {meets ? (
          <>
            <CircleCheck size={15} aria-hidden /> Current value meets this target
          </>
        ) : (
          <>
            <Trend size={17} aria-hidden="true" /> Change needed by day {checkpoint_days}
            <strong>
              {target > baseline ? "+" : "−"}
              {format(Math.abs(target - baseline), true)}
            </strong>
          </>
        )}
      </figcaption>
      {(
        [
          ["Now", baseline],
          ["Goal", target],
        ] as const
      ).map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <i aria-hidden>
            <b style={{ transform: "scaleX(" + value / cap + ")" }} />
          </i>
          <span>{format(value)}</span>
        </div>
      ))}
    </figure>
  );
}

function Outcome({ draft, change, bet }: Edit & { bet?: Bet }) {
  const metric = measure(draft.metric);
  const saved = bet?.success_criteria ?? [];
  if (saved.length)
    return (
      <>
        <p>
          <strong>{bet?.title}</strong> already has a success measure. These targets carry over to the launch.
        </p>
        <dl className="build-summary">
          {saved.map((item, i) => {
            const target = rec(item);
            const slug = str(target.metric_slug);
            const m = measure(slug);
            return (
              <div key={i}>
                <dt>{m?.label || human(slug.replaceAll("-", " "))}</dt>
                <dd>
                  {str(target.target)} {m?.unit}
                  {target.checkpoint_days ? " · Day " + str(target.checkpoint_days) : ""}
                </dd>
              </div>
            );
          })}
        </dl>
      </>
    );
  if (bet?.shipped_at)
    return (
      <p>This bet has shipped. Its targets are locked. Continue to plan a launch with the existing bet.</p>
    );
  return (
    <>
      <p>
        Choose one result for <strong>{bet?.title ?? draft.title.trim()}</strong>. The clock starts when the
        bet ships.
      </p>
      <div className="build-pair">
        <Field label="Success measure">
          <select
            required
            value={draft.metric}
            onChange={(e) => change({ metric: e.target.value, target: "", baseline: "" })}
          >
            <option value="" disabled>
              Choose a measure
            </option>
            {Object.entries(measures).map(([id, m]) => (
              <option key={id} value={id}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Checkpoint">
          <select value={draft.checkpoint} onChange={(e) => change({ checkpoint: e.target.value })}>
            {[7, 30, 90].map((d) => (
              <option key={d} value={d}>
                {d} days after shipping
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Target"
          hint={
            metric
              ? (metric.lower ? "At most " : "At least ") + (draft.target || "…") + " " + metric.unit
              : undefined
          }
        >
          <input
            required
            type="number"
            inputMode={metric?.step === 1 ? "numeric" : "decimal"}
            min={metric?.lower ? 0 : metric?.step}
            max={metric?.max}
            step={metric?.step}
            value={draft.target}
            disabled={!metric}
            onChange={(e) => change({ target: e.target.value })}
          />
        </Field>
        <Field label="Current value (optional)" hint="Leave blank to use activity before release.">
          <input
            type="number"
            inputMode={metric?.step === 1 ? "numeric" : "decimal"}
            min={0}
            max={metric?.max}
            step={metric?.step}
            value={draft.baseline}
            disabled={!metric}
            onChange={(e) => change({ baseline: e.target.value })}
          />
        </Field>
      </div>
      <GoalPreview draft={draft} />
      <p className="build-note">
        {bet
          ? "Continuing saves this target and keeps the bet’s current status."
          : "Continuing saves your bet as a draft."}{" "}
        Connect product signals before shipping to measure the result.
      </p>
    </>
  );
}

function Channel({ draft, change }: Edit) {
  const plan = useMemo(() => generateGtmLaunchBlueprint({ category: draft.category }), [draft.category]);
  const preview = plan.channel_plans_json.find((item) => item.motion === draft.channel);
  return (
    <>
      <p>Pick one channel for your first campaign. You can add others later.</p>
      <Field label="Launch name">
        <input
          required
          maxLength={240}
          pattern=".*\S.*"
          value={draft.launch}
          onChange={(e) => change({ launch: e.target.value })}
        />
      </Field>
      <div className="build-pair">
        <Field label="Product category">
          <select required value={draft.category} onChange={(e) => change({ category: e.target.value })}>
            <option value="" disabled>
              Choose a category
            </option>
            {Object.entries(categoryNames).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Primary channel">
          <select required value={draft.channel} onChange={(e) => change({ channel: e.target.value })}>
            <option value="" disabled>
              Choose a channel
            </option>
            {Object.entries(channelName).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Monthly budget (USD)" hint="Enter 0 for an unpaid launch.">
          <input
            required
            type="number"
            min={0}
            max={99999999999.99}
            step={0.01}
            inputMode="decimal"
            value={draft.budget}
            onChange={(e) => change({ budget: e.target.value })}
          />
        </Field>
        <Field label="Launch day (UTC, optional)" hint="Leave blank for a relative timeline.">
          <input
            type="date"
            min={today()}
            max="9998-12-31"
            value={draft.day}
            onChange={(e) => change({ day: e.target.value })}
          />
        </Field>
      </div>
      <p className="build-note" role="status">
        {preview?.cadenceDescription ||
          (draft.category
            ? "For this category, consider " + channelName[plan.primary_gtm_motion] + "."
            : "Choose a category to get a channel suggestion.")}
      </p>
    </>
  );
}

function Review({ draft }: { draft: BuildDraft }) {
  const input = launchRequest(draft);
  if (!input) return <p role="alert">Go back and check your launch day and budget before saving.</p>;
  const plan = generateGtmLaunchBlueprint(input);
  return (
    <>
      <div className="build-preview">
        <strong>{plan.title}</strong>
        <p>
          {channelName[plan.primary_gtm_motion]} · {usd(plan.monthly_gtm_budget_usd)} per month
        </p>
        <BuildVsDistSplitBar
          product={plan.product_weight_pct}
          rationaleTooltip="Suggested effort for this product category"
        />
      </div>
      <ol className="build-timeline" aria-label="Launch milestones">
        {plan.launch_timeline_json.map(({ title, offsetDays }) => {
          const label = plan.launch_target_date
            ? date(new Date(Date.parse(plan.launch_target_date) + offsetDays * 86400000).toISOString())
            : offsetDays === 0
              ? "Day 0"
              : "Day " + (offsetDays > 0 ? "+" : "") + offsetDays;
          return (
            <li key={offsetDays} data-launch={offsetDays === 0}>
              <span>{label}</span>
              <i aria-hidden="true" />
              {title}
            </li>
          );
        })}
      </ol>
      <details className="build-assumptions">
        <summary>
          <ChevronRight size={15} aria-hidden="true" />
          Forecast assumptions
        </summary>
        <p>
          Estimates start at {usd(defaultLaunchInputs.arpu_monthly_usd)} per user per month,{" "}
          {defaultLaunchInputs.gross_margin_pct}% gross margin and {defaultLaunchInputs.monthly_churn_pct}%
          monthly churn. Adjust them in Edit launch after saving.
        </p>
      </details>
      <p className="build-note">Saving creates a draft. Nothing is published and no money is spent.</p>
    </>
  );
}

function focusStep(element: HTMLElement | null) {
  if (!element) return;
  element.closest(".ps-scroll")?.scrollTo(0, 0);
  element.focus({ preventScroll: true });
}

function Setup({
  surfaces,
  storageKey,
  task,
  close,
}: {
  surfaces: Surface[];
  storageKey: string;
  task: ReturnType<typeof useTask>;
  close: () => void;
}) {
  const { params, setParams, theme } = useApp();
  const journey = useJourney();
  const reduced = useReducedMotion();
  const [draft, setDraft] = useState(() =>
    restoreBuild(storageKey, surfaceFilter(params, surfaces), surfaces),
  );
  const [saved, finish] = useState<LaunchSummary>();
  const sources = useData<Source[]>(pickerPath);
  const plans = useData<LaunchSummary[]>(plansPath);
  const betPath = draft.bet ? "/v1/bets/" + encodeURIComponent(draft.bet) : null;
  const detail = useData<Bet>(betPath);
  const bet = detail.data;
  const existing = relatedPlan(plans.data ?? [], draft.bet);
  const step = draft.step;
  const index = steps.indexOf(step);
  const primary = theme === "dark" ? "polished" : "smoked";
  const needsGoal = !bet?.shipped_at && !bet?.success_criteria?.length;
  const unavailable =
    draft.bet && (detail.error || (bet && (!canLaunch(bet) || bet.surface_id !== draft.surface)));
  const change = (patch: Partial<BuildDraft>) => {
    const next = { ...draft, ...patch };
    if (next.surface && next.surface !== draft.surface) setParams({ surfaceId: next.surface });
    rememberBuild(storageKey, next);
    setDraft(next);
  };
  function openPlan(plan: LaunchSummary, destination: "timeline" | "ops" | "campaign" = "timeline") {
    rememberBuild(storageKey);
    setParams({
      blueprintId: plan.id,
      surfaceId: null,
      drawer: null,
      setup: destination === "campaign" ? "campaign" : null,
      tab: destination === "campaign" ? null : destination,
    });
  }

  async function submit() {
    const surface = surfaces.find((s) => s.id === draft.surface);
    if (!surface) throw new Error("Choose a product surface to continue.");
    if (draft.bet && (!bet || unavailable)) throw new Error("Choose an available bet to continue.");
    if (journey.stage === "build" && journey.surface !== surface.slug)
      journey.update({ surface: surface.slug });
    if (existing) return openPlan(existing);
    if (step === "Product") {
      if (!bet && (!draft.title.trim() || !draft.hypothesis.trim()))
        throw new Error("Add a title and a hypothesis before continuing.");
      change({ step: "Target" });
      return;
    }
    if (step === "Target") {
      let chosen = bet;
      if (needsGoal) {
        const target = goal(draft);
        if (!target) throw new Error("Choose a measure and enter a valid target.");
        if (betPath) {
          const current = await api<Bet>(betPath);
          if (
            current.success_criteria?.length ||
            current.shipped_at ||
            !canLaunch(current) ||
            current.surface_id !== draft.surface
          ) {
            await mutate(betPath, current, false);
            throw new Error("This bet has changed. Review its latest target before continuing.");
          }
        }
        chosen = await api<Bet>(
          betPath || "/v1/bets",
          {
            ...(!bet && {
              surface_id: draft.surface,
              title: draft.title.trim(),
              hypothesis: { statement: draft.hypothesis.trim(), metric_slug: draft.metric },
            }),
            success_criteria: [target],
          },
          bet ? "PATCH" : "POST",
        );
        void mutate("/v1/bets/" + chosen.id, chosen, false);
        void mutate("/v1/bets");
        void mutate(pickerPath);
      }
      if (!chosen) throw new Error("Choose an available bet before setting up a launch.");
      const ship = chosen.target_ship_date?.slice(0, 10);
      change({
        step: "Channel",
        bet: chosen.id,
        title: "",
        hypothesis: "",
        launch: draft.launch || chosen.title,
        day: draft.day || (ship && ship >= today() ? ship : ""),
      });
      return;
    }
    const input = launchRequest(draft);
    if (!input) {
      change({ step: "Channel" });
      throw new Error("Check your budget and choose today or a future launch day.");
    }
    if (step === "Channel") {
      change({ step: "Review" });
      return;
    }
    // Re-read before saving. A retry after an interrupted POST or another tab
    // completing setup must open that draft instead of creating a second plan.
    if (!betPath) throw new Error("Choose a bet before saving this launch.");
    const [latest, current] = await Promise.all([api<LaunchSummary[]>(plansPath), api<Bet>(betPath)]);
    if (!canLaunch(current) || current.surface_id !== draft.surface) {
      await mutate(betPath, current, false);
      change({ step: "Product" });
      throw new Error("This bet has changed. Choose an available bet for this surface.");
    }
    if (!current.shipped_at && !current.success_criteria?.length) {
      await mutate(betPath, current, false);
      change({ step: "Target" });
      throw new Error("This bet no longer has a target. Review the measure before saving.");
    }
    const found = relatedPlan(latest, draft.bet);
    const plan = found ?? (await api<LaunchSummary>(plansPath, input));
    finish(plan);
    rememberBuild(storageKey);
    void mutate(plansPath);
  }

  if (saved)
    return (
      <div className="build-start">
        <motion.div
          className="build-done"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={{ duration: reduced ? 0.12 : 0.3, ease }}
        >
          <CircleCheck size={30} strokeWidth={1.7} aria-hidden="true" />
          <h3 tabIndex={-1} ref={focusStep}>
            {saved.title} is ready to review
          </h3>
          <p>
            Review the timeline or add a campaign to track results from{" "}
            {channelName[saved.primary_gtm_motion]}.
          </p>
          <button className="ps-link" onClick={() => openPlan(saved, "ops")}>
            Review {opsProgress(saved.non_code_ops_checklist_json).blockers} required checks
            <ChevronRight size={15} aria-hidden="true" />
          </button>
          <div className="build-actions">
            <Button finish="ghost" onClick={() => openPlan(saved)}>
              View timeline
            </Button>
            <Button
              finish={primary}
              trailingIcon={<ArrowRight />}
              onClick={() => openPlan(saved, "campaign")}
            >
              Add campaign
            </Button>
          </div>
        </motion.div>
      </div>
    );
  const label = existing
    ? "View timeline"
    : step === "Target" && needsGoal
      ? bet
        ? "Save target"
        : "Save draft bet"
      : step === "Channel"
        ? "Review launch"
        : step === "Review"
          ? "Save draft launch"
          : "Continue";
  const waiting = !!draft.bet && !bet && detail.loading;
  const edit = { draft, change };
  return (
    <Load query={sources.error || sources.loading ? sources : plans}>
      <div className="build-start">
        <Progress step={step} />
        <AnimatePresence initial={false} mode="wait">
          <motion.form
            key={step}
            initial={reduced ? false : { opacity: 0, y: 7 }}
            animate={{ opacity: 1, y: 0 }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : { opacity: 0, y: -5, transition: { duration: 0.1, ease } }
            }
            transition={{ duration: reduced ? 0 : 0.18, ease }}
            onSubmit={(e) => {
              e.preventDefault();
              void task.run(submit);
            }}
          >
            <fieldset disabled={task.busy}>
              <h3 ref={focusStep} tabIndex={-1}>
                {headings[step]}
              </h3>
              {step === "Product" && <Product {...edit} surfaces={surfaces} sources={sources.data ?? []} />}
              {unavailable ? (
                <div className="ps-stack">
                  <p role="alert">
                    {detail.error || "This bet is no longer available for the selected surface."}
                  </p>
                  <div className="ps-line">
                    {detail.error && <Button onClick={detail.reload}>Retry</Button>}
                    <Button onClick={() => change({ ...emptyBuild, surface: draft.surface })}>
                      Choose another bet
                    </Button>
                  </div>
                </div>
              ) : (
                <Load query={detail} rows={2}>
                  {existing ? (
                    <p>
                      This bet already has a launch. Open <strong>{existing.title}</strong> to review its
                      timeline.
                    </p>
                  ) : (
                    <>
                      {step === "Product" && bet && (
                        <div className="build-preview">
                          <div className="ps-line">
                            <strong>{bet.title}</strong>
                            <Status state={bet.status} />
                          </div>
                          {str(rec(bet.hypothesis).statement) && <p>{str(rec(bet.hypothesis).statement)}</p>}
                        </div>
                      )}
                      {step === "Target" && <Outcome {...edit} bet={bet} />}
                      {step === "Channel" && <Channel {...edit} />}
                      {step === "Review" && <Review draft={draft} />}
                    </>
                  )}
                </Load>
              )}
              {task.error && (
                <p className="ps-critical" role="alert">
                  {task.error}
                </p>
              )}
              <div className="build-actions">
                {index === 0 ? (
                  <Button finish="ghost" onClick={close}>
                    Finish later
                  </Button>
                ) : (
                  <Button
                    finish="ghost"
                    leadingIcon={<ArrowLeft />}
                    onClick={() => change({ step: steps[index - 1]! })}
                  >
                    Back
                  </Button>
                )}
                <Button
                  type="submit"
                  finish={primary}
                  trailingIcon={<ArrowRight />}
                  loading={task.busy}
                  disabled={!!unavailable || waiting || task.busy}
                >
                  {label}
                </Button>
              </div>
            </fieldset>
          </motion.form>
        </AnimatePresence>
      </div>
    </Load>
  );
}

export function BuildStart({ close }: { close: () => void }) {
  const { session, go } = useApp();
  const { writable, reason } = usePlanningAccess();
  const surfaces = useData<Surface[]>(writable ? "/v1/surfaces" : null);
  const task = useTask();
  const key = "prodspan.build.v1." + session.workspace_id + "." + session.user.id;
  return (
    <Dialog
      title="Plan a product launch"
      width={590}
      close={() => {
        if (!task.busy) close();
      }}
    >
      {!writable ? (
        <div className="build-start build-done">
          <h3>{reason}</h3>
          <p>Ask a workspace owner or product lead to set up the bet and launch plan.</p>
          <Button onClick={() => go("/get-started")}>Back to setup</Button>
        </div>
      ) : (
        <Load query={surfaces}>
          {surfaces.data?.length ? (
            <Setup key={key} storageKey={key} surfaces={surfaces.data} task={task} close={close} />
          ) : (
            <div className="build-start build-done">
              <h3>Add your first product surface</h3>
              <p>
                Give the feature or app you want to launch a name. Then return to setup to choose its first
                target.
              </p>
              <Button
                trailingIcon={<ArrowRight />}
                onClick={() => go("/sources", { setup: "surface", returnTo: "journey" })}
              >
                Add product surface
              </Button>
            </div>
          )}
        </Load>
      )}
    </Dialog>
  );
}
