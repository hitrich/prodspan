"use client";
import { useEffect, useLayoutEffect, useState } from "react";
import { Button, Select } from "@loreanai/chrome-ui";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronsUpDown,
  CircleAlert,
  Clock3,
  ChartNoAxesColumn,
  CreditCard,
  FileCheck,
  Github,
  Layers,
  Lightbulb,
  Megaphone,
  MessagesSquare,
  Radar,
  Radio,
  Rocket,
  Signal,
  Terminal,
  Pause,
  Play,
  RefreshCw,
  X,
} from "lucide-react";
import useSWR from "swr";
import { desktop } from "./desktop";
import { api, useApp, useData, useMedia } from "./shared";
import { Portrait } from "./onboarding";
import { Mascot, useHelpers, useGaze } from "./helpers/companions";
import type { Id } from "./helpers/crew";
import { JourneyChoices, canSetUp, journeys, useJourney, type Journey } from "./journey-choice";
import { addSurface, planFor, progress, sourceInfo, type Step, type SetupData } from "./journey-plan";
import { readDraft, draftKey } from "./product/radar-draft";
import {
  activeAssistantConnection,
  type Connection,
  connectionLabel,
  isLocalCliConnection,
  type Routing,
} from "./product/connection-forms";
import "./journey.css";

const ease = [0.2, 0, 0, 1] as const;
const introductions = {
  idea: "Find out whether a problem is worth solving before you start building. No accounts to connect.",
  build: "Link your releases to a goal, create a draft launch and measure what happens next.",
  customers: "Follow one part of your product from first use to payment and customer feedback.",
};
const destinations = {
  idea: ["Open Idea Radar", "/radar"] as const,
  build: ["View launch", "/launch"] as const,
  customers: ["Open overview", "/overview"] as const,
};

function headingFocus(el: HTMLHeadingElement | null) {
  el?.focus({ preventScroll: true });
}

export function GetStarted() {
  const { session, openGuide, go } = useApp();
  const { stage, visit, update } = useJourney();
  const { still } = useHelpers();
  const [choosing, choose] = useState(false);
  const [preview, setPreview] = useState<Id>();
  if (!canSetUp(session)) {
    return (
      <section className="journey-locked">
        <h1 ref={headingFocus} tabIndex={-1}>
          Explore your workspace
        </h1>
        <p>
          {session.read_only
            ? "This workspace is read only."
            : "An owner or product lead can set up integrations."}{" "}
          Open the tour to see what you can do with your access.
        </p>
        <Button onClick={openGuide}>Open tour</Button>
        <button className="btn" onClick={() => go("/overview")}>
          Open overview
        </button>
      </section>
    );
  }
  if (!stage || choosing)
    return (
      <section className="setup-picker">
        <div>
          <button className="setup-text" onClick={() => (stage ? choose(false) : visit("/overview"))}>
            <ArrowLeft size={15} />
            {stage ? "Back to setup" : "Back to overview"}
          </button>
          <h1 ref={headingFocus} tabIndex={-1}>
            Where are you with your product?
          </h1>
          <p>Switch paths anytime. Your work and connections stay in this workspace.</p>
          <JourneyChoices
            preview={setPreview}
            choose={(key) => {
              update({ stage: key, hidden: false });
              visit("/get-started?journey=" + key);
              choose(false);
            }}
          />
        </div>
        <Portrait
          id={preview ?? (stage ? journeys[stage].guide : "orbit")}
          still={still}
          trio={!preview && !stage}
          introduce={!!preview || !!stage}
        />
      </section>
    );
  return <Setup key={stage} stage={stage} change={() => choose(true)} />;
}

const marks: Record<string, typeof Lightbulb> = {
  describe: Lightbulb,
  evidence: Radar,
  promote: FileCheck,
  surface: Layers,
  ai_cli: Terminal,
  github: Github,
  launch: Rocket,
  campaign: Megaphone,
  tracking: Radio,
  analytics: ChartNoAxesColumn,
  billing: CreditCard,
  feedback: MessagesSquare,
  signal: Signal,
};
function Dial({
  stage,
  steps,
  later,
  active,
  jump,
}: {
  stage: Journey;
  steps: Step[];
  later: string[];
  active?: string | null;
  jump: (key: string) => void;
}) {
  const { still } = useHelpers();
  const gaze = useGaze<HTMLDivElement>(still, stage);
  const count = steps.length;
  const [pointed, point] = useState<string>();
  const selected = steps.findIndex((step) => step.key === (pointed ?? active));
  const radius = 103;
  const circumference = 2 * Math.PI * radius;
  const ticks = Array.from({ length: 60 }, (_, i) => (
    <path
      key={i}
      stroke="currentColor"
      strokeWidth={i % 5 === 0 ? 1.4 : 1}
      d={i % 5 === 0 ? "M120 4v7" : "M120 7v4"}
      transform={"rotate(" + i * 6 + " 120 120)"}
    />
  ));
  return (
    <div className="setup-dial" ref={gaze} data-still={still}>
      <svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
        <g opacity=".54">{ticks}</g>
        {steps.map((s, i) => {
          const length = circumference / count - 10;
          const turn = "rotate(" + (-90 + (360 * i) / count + 2.7) + " 120 120)";
          return (
            <g key={s.key} transform={turn}>
              <circle
                cx="120"
                cy="120"
                r={radius}
                stroke="var(--dial-rail)"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray={length + " " + circumference}
              />
              {s.done && (
                <motion.circle
                  cx="120"
                  cy="120"
                  r={radius}
                  stroke="var(--text-primary)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  initial={still ? false : { strokeDasharray: "0 " + circumference }}
                  animate={{ strokeDasharray: length + " " + circumference }}
                  transition={{ duration: 0.48, ease, delay: 0.06 * i }}
                />
              )}
              {!s.done && later.includes(s.key) && (
                <circle
                  cx="120"
                  cy="120"
                  r={radius}
                  stroke="var(--text-tertiary)"
                  strokeWidth="2"
                  strokeDasharray={length + " " + circumference}
                />
              )}
            </g>
          );
        })}
        {selected >= 0 && (
          <g
            className="setup-pointer"
            style={{ transform: "rotate(" + (360 * (selected + 0.5)) / count + "deg)" }}
          >
            <circle
              cx="120"
              cy="17"
              r="8"
              fill="var(--accent-graphic)"
              stroke="var(--paper)"
              strokeWidth="3"
            />
          </g>
        )}
      </svg>
      <Mascot id={journeys[stage].guide} />
      {steps.length > 0 && (
        <div className="setup-jumps" role="group" aria-label="Jump to a setup step">
          {steps.map(({ key, done, title }, i) => {
            const turn = (2 * Math.PI * (i + 0.5)) / count;
            const Mark = done ? Check : later.includes(key) ? Clock3 : (marks[key] ?? Layers);
            return (
              <button
                key={key}
                type="button"
                aria-label={"Jump to step " + (i + 1)}
                aria-description={
                  title + (done ? ". Complete" : later.includes(key) ? ". Saved for later" : "")
                }
                aria-current={active === key ? "step" : undefined}
                data-highlight={i === selected}
                data-done={done}
                style={{ top: 50 - 43 * Math.cos(turn) + "%", left: 50 + 43 * Math.sin(turn) + "%" }}
                onFocus={() => point(key)}
                onBlur={() => point(undefined)}
                onPointerEnter={(e) => {
                  if (e.pointerType !== "touch") point(key);
                }}
                onPointerLeave={(e) => {
                  if (!e.currentTarget.matches(":focus-visible")) point(undefined);
                }}
                onClick={() => jump(key)}
              >
                <Mark size={17} aria-hidden="true" />
              </button>
            );
          })}
          {steps[selected] && (
            <span key={selected} aria-hidden="true">
              {selected + 1}. {steps[selected].title}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function usePlan(stage: Journey, slug?: string | null) {
  const journey = useJourney();
  const { session, path } = useApp();
  const selected = slug || journey.surface;
  const [watch, setWatch] = useState(path === "/get-started");
  useEffect(() => {
    if (!watch) return;
    const timer = setTimeout(() => setWatch(false), 90000);
    return () => clearTimeout(timer);
  }, [watch]);
  const { data, error, mutate, isValidating } = useSWR<SetupData, Error>("/v1/onboarding", api, {
    shouldRetryOnError: false,
    dedupingInterval: 0,
    revalidateOnFocus: true,
    refreshInterval: (snapshot) => {
      if (!watch || !snapshot || stage === "idea") return 0;
      const current = snapshot.surfaces.find((s) => s.slug === selected) ?? snapshot.surfaces[0];
      const pending = snapshot.sources.some(
        (s) =>
          s.status === "syncing" ||
          s.latest_sync === "running" ||
          (s.status === "active" && !s.last_synced_at && !s.last_webhook_at),
      );
      return pending || (current && !snapshot.signals?.some((s) => s.surface_slug === current.slug))
        ? 8000
        : 0;
    },
  });
  const connections = useData<Connection[]>(desktop ? "/v1/ai/connections" : null);
  const activeAi = activeAssistantConnection(connections.data, desktop);
  const [draft] = useState(() => (stage === "idea" ? readDraft(draftKey(session)) : null));
  const surface = data?.surfaces.find((s) => s.slug === selected) ?? data?.surfaces[0];
  const steps = data
    ? planFor(
        stage,
        data,
        surface,
        draft ? { title: draft.fields.title, step: draft.step, reports: draft.reports.length } : undefined,
        desktop
          ? {
              desktop: true,
              aiConnected: !!activeAi,
              aiLabel: activeAi ? connectionLabel(activeAi) : undefined,
            }
          : undefined,
      )
    : [];
  const prefix = stage + "." + (surface?.slug ?? "") + ".";
  const later = (journey.later ?? []).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  return { data, error, mutate, isValidating, steps, surface, prefix, later, ...progress(steps, later) };
}

export function OverviewSetup({ stage }: { stage: Journey }) {
  const { visit, update } = useJourney();
  const { still } = useHelpers();
  const gaze = useGaze<HTMLDivElement>(still, stage);
  const { data, next, steps, done, surface, deferred } = usePlan(stage);
  const info = journeys[stage];
  const area = stage !== "idea" && surface ? surface.name + " · " : "";
  return (
    <div className="overview-setup" ref={gaze}>
      <Mascot id={info.guide} />
      <div>
        <strong>{next?.title ?? info.title}</strong>
        <small>
          {data
            ? area +
              done +
              " of " +
              steps.length +
              " complete" +
              (deferred ? " · " + deferred + " saved for later" : "")
            : "Your setup checklist"}
        </small>
      </div>
      <button className="setup-text" onClick={() => visit(next?.primary.href ?? "/get-started")}>
        {next?.primary.label ?? "Review setup"} <ArrowRight size={15} />
      </button>
      <button
        className="icon-btn"
        aria-label="Hide setup reminder"
        title="Hide setup reminder"
        onClick={() => {
          update({ hidden: true });
        }}
      >
        <X size={16} />
      </button>
    </div>
  );
}

function Setup({ stage, change }: { stage: Journey; change: () => void }) {
  const journey = useJourney();
  const { visit, update, hidden } = journey;
  const { session, params, setParams, toast } = useApp();
  const { still, togglePause } = useHelpers();
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const slug = params.get("surface");
  const { data, error, mutate, isValidating, steps, surface, prefix, later, done, next, deferred, finished } =
    usePlan(stage, slug);
  const [opened, open] = useState<string | null>();
  function jump(key: string) {
    open(key);
    document.getElementById("setup-toggle-" + key)?.focus();
  }
  const active = opened === undefined ? next?.key : opened;
  const progressText =
    done + " of " + steps.length + " complete" + (deferred ? " · " + deferred + " saved for later" : "");
  const plan = data?.plans.find((p) => p.surface_id === surface?.id);
  const [label, destination] = destinations[stage];
  const outcome =
    stage === "build" && plan
      ? "/launch?blueprintId=" + plan.id + "&tab=ops"
      : stage === "idea" && data?.idea
        ? "/radar?opportunityId=" + data.idea.id
        : destination;
  useLayoutEffect(() => {
    if (!slug || !data || (isValidating && surface?.slug !== slug)) return;
    if (surface?.slug === slug) update({ surface: slug });
    setParams({ surface: null });
  }, [slug, surface?.slug, data, setParams, isValidating]);
  const [extras, showExtras] = useState(false);
  function finish() {
    update({ hidden: true });
    visit(outcome);
    toast(deferred ? "Setup closed. Revisit saved steps in Product setup." : "Setup complete");
  }
  function postpone(step: Step) {
    const restoring = later.includes(step.key);
    const id = prefix + step.key;
    const saved = journey.later ?? [];
    update({ later: restoring ? saved.filter((key) => key !== id) : [...saved, id] });
    open(restoring ? step.key : undefined);
    const future = progress(steps, [...later, step.key]).next;
    const target = restoring ? step.key : future?.key;
    requestAnimationFrame(() => document.getElementById("setup-toggle-" + (target ?? "finish"))?.focus());
  }
  return (
    <section className="product-setup">
      <div className="setup-tools">
        <button className="setup-text" onClick={change}>
          <ChevronsUpDown size={16} /> Change path
        </button>
        <div>
          {!reduced && (
            <button
              className="setup-text"
              title={still ? "Play helper motion" : "Pause helper motion"}
              aria-label={still ? "Play helper motion" : "Pause helper motion"}
              onClick={togglePause}
            >
              {still ? <Play size={15} /> : <Pause size={15} />}
            </button>
          )}
          <button
            className="setup-text"
            aria-label="Refresh progress"
            title="Refresh progress"
            onClick={() => void mutate()}
            disabled={isValidating}
          >
            <RefreshCw size={15} className={isValidating && !still ? "spinning" : ""} />
          </button>
          <button
            className="setup-text"
            onClick={() => {
              update({ hidden: false });
              visit("/overview");
            }}
          >
            {data && finished ? "Open overview" : "Finish later"} <ArrowUpRight size={15} />
          </button>
        </div>
      </div>
      <div className="setup-layout">
        <section className="setup-intro">
          <h1 tabIndex={-1} ref={headingFocus}>
            {journeys[stage].title}
          </h1>
          <p>{introductions[stage]}</p>
          <Dial stage={stage} steps={steps} later={later} active={active} jump={jump} />
          <div className="setup-meter" role="status" aria-live="polite">
            {data && <span>{progressText}</span>}
          </div>
        </section>
        <div className="setup-guide">
          {error && (
            <p role="alert" className="setup-notice">
              <CircleAlert size={16} />
              {data ? "Showing the last saved progress." : "Couldn’t check this workspace."}{" "}
              <button className="setup-text" onClick={() => void mutate()}>
                Try again
              </button>
            </p>
          )}
          {!data && !error && (
            <div role="status" className="setup-loading">
              Checking your workspace…
            </div>
          )}
          {data && (
            <>
              {session.demo && stage !== "idea" && (
                <p className="setup-demo">Demo workspace · Use a private workspace for real credentials.</p>
              )}
              {stage !== "idea" && surface && (
                <div className="setup-selection">
                  <span>Product surface</span>
                  <Select.Root
                    value={surface.slug}
                    onValueChange={(value) => {
                      if (value === ":new") visit(addSurface.href);
                      else {
                        update({ surface: value });
                        open(undefined);
                      }
                    }}
                  >
                    <Select.Trigger aria-label="Product surface">
                      <Select.Value />
                    </Select.Trigger>
                    <Select.Content align="end" className="setup-surfaces">
                      {data.surfaces.map((s) => (
                        <Select.Item key={s.id} value={s.slug}>
                          {s.name}
                        </Select.Item>
                      ))}
                      <Select.Separator />
                      <Select.Item value=":new">Add another surface</Select.Item>
                    </Select.Content>
                  </Select.Root>
                </div>
              )}
              {stage !== "idea" && data.signals === null && (
                <p className="setup-notice" role="status">
                  <CircleAlert size={16} /> Event counts are unavailable. Refresh to check again.
                </p>
              )}
              {finished && (
                <div className="setup-finish" role="status">
                  <h2>{deferred ? "You can start now" : "You’re set"}</h2>
                  <p>
                    {deferred
                      ? "Your remaining connections are saved for later. Open Product setup from your account menu to revisit them."
                      : stage === "idea"
                        ? "Your review and product bet are ready to share with your team."
                        : stage === "build"
                          ? "Review your launch timeline and readiness checks."
                          : "Look for the first signs of friction in Overview."}
                  </p>
                  <Button id="setup-toggle-finish" onClick={finish}>
                    {label} <ArrowRight size={16} />
                  </Button>
                </div>
              )}
              <ol className="setup-steps" aria-label="Setup steps">
                {steps.map((step, i) => (
                  <SetupRow
                    key={step.key}
                    step={step}
                    index={i}
                    expanded={active === step.key}
                    paused={!step.done && later.includes(step.key)}
                    toggle={() => open(active === step.key ? null : step.key)}
                    prerequisite={steps.find((s) => s.key === step.needs && !s.done)}
                    goTo={jump}
                    postpone={() => postpone(step)}
                  />
                ))}
              </ol>
              <div className="setup-extras">
                <button className="setup-text" aria-expanded={extras} onClick={() => showExtras(!extras)}>
                  More integrations <ChevronDown size={15} />
                </button>
                {extras && <Integrations data={data} surface={surface} />}
              </div>
              <button
                className="setup-text setup-hide"
                onClick={() => {
                  update({ hidden: !hidden });
                  if (!hidden) {
                    visit("/overview");
                    toast("Reopen Product setup from your account menu.");
                  } else toast("Continue setup is back in your toolbar.");
                }}
              >
                {hidden ? "Show setup in toolbar" : "Hide setup from toolbar"}
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function SetupRow({
  step,
  index,
  expanded,
  paused,
  prerequisite,
  toggle,
  postpone,
  goTo,
}: {
  step: Step;
  index: number;
  expanded: boolean;
  paused: boolean;
  prerequisite?: Step;
  toggle: () => void;
  postpone: () => void;
  goTo: (key: string) => void;
}) {
  const { visit } = useJourney();
  const { theme } = useApp();
  const { still } = useHelpers();
  const id = "setup-step-" + step.key;
  return (
    <li data-done={step.done} data-open={expanded} data-paused={paused}>
      <h2>
        <button
          className="setup-toggle"
          id={"setup-toggle-" + step.key}
          aria-expanded={expanded}
          aria-controls={expanded ? id : undefined}
          onClick={toggle}
        >
          <span
            className="setup-number"
            role="img"
            aria-label={step.done ? "Complete" : paused ? "Saved for later" : "Step " + (index + 1)}
          >
            {step.done ? <Check size={16} strokeWidth={2.5} /> : paused ? <Clock3 size={15} /> : index + 1}
          </span>
          <span>
            <strong>{step.title}</strong>
            <small>
              {paused ? "Saved for later · " : ""}
              {step.summary}
            </small>
          </span>
          <ChevronDown size={17} />
        </button>
      </h2>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id={id}
            className="setup-body"
            key={step.key}
            initial={still ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: still ? 0 : 0.245, ease }}
          >
            <div>
              {prerequisite ? (
                <>
                  <p>Complete “{prerequisite.title}” first so we can link this step to your work.</p>
                  <button className="setup-text" onClick={() => goTo(prerequisite.key)}>
                    Go to that step <ArrowRight size={15} />
                  </button>
                </>
              ) : (
                <>
                  <p>{step.detail}</p>
                  <div className="setup-actions">
                    <Button
                      finish={theme === "dark" ? "polished" : "smoked"}
                      onClick={() => visit(step.primary.href)}
                    >
                      {step.primary.label}
                      <ArrowRight size={16} />
                    </Button>
                    {step.optional && !step.done && (
                      <button className="setup-text" onClick={postpone}>
                        {paused ? "Restore step" : "Do this later"}
                      </button>
                    )}
                  </div>
                  {!!step.options?.length && (
                    <div className="setup-alternatives">
                      {step.options.map((o) => (
                        <button key={o.href} className="setup-text" onClick={() => visit(o.href)}>
                          {o.label}
                          <ArrowUpRight size={13} />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

function Integrations({ data, surface }: { data: SetupData; surface?: SetupData["surfaces"][number] }) {
  const { visit } = useJourney();
  const { session } = useApp();
  const connections = useData<Connection[]>("/v1/ai/connections");
  const routing = useData<Routing>("/v1/ai/routing");
  const ready = connections.data?.filter(
    (c) => c.status === "connected" && c.enabled !== false && c.model_priced !== false,
  );
  const agent = ready?.some(
    (c) =>
      c.connection_kind === "cli_agent_bridge" &&
      (session.role === "owner" || c.created_by === session.user.id),
  );
  const localCli = ready?.some(
    (c) => isLocalCliConnection(c, desktop) && (session.role === "owner" || c.created_by === session.user.id),
  );
  const route = routing.data?.capability_routes.deep_product_strategy;
  const assistant = desktop
    ? !!activeAssistantConnection(connections.data, true)
    : ready?.some(
        (c) =>
          ["local_openai_compat", "byok_api"].includes(c.connection_kind) &&
          (route?.primary_connection_id === c.id || route?.fallback_connection_ids?.includes(c.id)),
      );
  const providers = (
    ["github", "linear", "posthog", "stripe", "intercom", "zendesk", "slack", "custom_webhook"] as const
  ).map((p) => sourceInfo(data.sources, p, surface));
  const unavailable = connections.error || routing.error ? "Status unavailable" : "Set up";
  const suffix = surface ? "&surface=" + surface.slug : "";
  const aiItems = desktop
    ? [
        {
          label: "Local AI CLI (Ask expert)",
          href: "/settings/ai?setup=agent",
          status: localCli ? "Connected" : unavailable,
        },
        {
          label: "API key or local model server",
          href: "/settings/ai?setup=assistant",
          status: assistant ? "Ready" : unavailable,
        },
      ]
    : [
        {
          label: "AI model for Ask expert",
          href: "/settings/ai?setup=assistant",
          status: assistant ? "Ready" : unavailable,
        },
        {
          label: "Coding agent",
          href: "/settings/ai?setup=agent",
          status: agent ? "Connected" : unavailable,
        },
      ];
  return (
    <div className="setup-catalog">
      {[
        ...aiItems,
        { label: "SDK and campaign events", href: "/sources?setup=tracking" + suffix, status: "View guide" },
        { label: "CSV or pasted reports", href: "/sources?setup=import" + suffix, status: "Import" },
        ...providers,
      ].map((item) => (
        <button key={item.href} onClick={() => visit(item.href)}>
          <strong>{item.label}</strong>
          <small>{item.status}</small>
          <ArrowUpRight size={14} />
        </button>
      ))}
    </div>
  );
}
