"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  FileText,
  House,
  Layers,
  Moon,
  Pause,
  Pin,
  Play,
  Plug,
  RadioTower,
  Radar,
  Sun,
  Terminal,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@prodspan/ui";
import { Mascot, useGaze, useHelpers } from "./helpers/companions";
import { crew, ids, type Id } from "./helpers/crew";
import { useApp, useMedia, type Session } from "./shared";
import { desktop } from "./desktop";
import { canSetUp, JourneyChoices, journeys, useJourney } from "./journey-choice";

type Step = 0 | 1 | 2;
type GuideMode = "first" | "replay" | "closed";
const guideKey = (session: Session) => "prodspan.start.v1." + session.workspace_id + "." + session.user.id;

function progress(session: Session) {
  try {
    return localStorage.getItem(guideKey(session));
  } catch {
    return null;
  }
}

export function useGuide(session: Session, path: string, params: URLSearchParams) {
  const [mode, setMode] = useState<GuideMode>(() => {
    if (params.get("welcome") === "1") return "first";
    // Preserve shared views, command links and the already populated public demo.
    if (path !== "/overview" || [...params.keys()].some((key) => key !== "density" && key !== "theme"))
      return "closed";
    const saved = progress(session);
    return saved === "done" || (!saved && session.demo) ? "closed" : "first";
  });
  useLayoutEffect(() => {
    if (params.get("welcome") !== "1") return;
    const url = new URL(location.href);
    url.searchParams.delete("welcome");
    history.replaceState(null, "", url);
    setMode((mode) => (mode === "closed" ? "replay" : mode));
  }, [params]);
  return {
    mode,
    show: () => setMode("replay"),
    close: () => {
      try {
        localStorage.setItem(guideKey(session), "done");
      } catch {
        /* usable without persistence */
      }
      setMode("closed");
    },
  };
}

const stages = ["Appearance", "AI helpers", "First steps"] as const;
const ease = [0.2, 0, 0, 1] as const;

// Fine orbital paths echo the ring on Orbit. This is an illustration, never data.
const grooves = Array.from({ length: 24 }, (_, i) => {
  const a = i / 23;
  return (
    <ellipse
      key={i}
      cx="300"
      cy="300"
      rx={268 - 98 * a}
      ry={114 + 45 * a}
      transform={"rotate(" + (-27 + 61 * a) + " 300 300)"}
      opacity={0.29 - 0.16 * a}
    />
  );
});
export function Portrait({
  id,
  still,
  trio = false,
  introduce = false,
}: {
  id: Id;
  still: boolean;
  trio?: boolean;
  introduce?: boolean;
}) {
  const gaze = useGaze<HTMLDivElement>(still, id + (trio ? "-trio" : ""));
  const stops = introduce && Object.values(journeys).find((journey) => journey.guide === id)?.preview;
  const [entering, setEntering] = useState(!still);
  useEffect(() => {
    if (still) setEntering(false);
  }, [still]);
  return (
    <div className="portrait" data-still={still} data-entering={entering} ref={gaze} aria-hidden="true">
      <svg
        className="portrait-tracks"
        viewBox="0 0 600 600"
        fill="none"
        stroke="currentColor"
        strokeWidth=".92"
        onAnimationEnd={() => setEntering(false)}
      >
        {grooves}
        {introduce && (
          <motion.ellipse
            key={id}
            cx="300"
            cy="300"
            rx="268"
            ry="114"
            transform="rotate(-27 300 300)"
            stroke={crew[id].accent}
            strokeWidth="2.6"
            strokeLinecap="round"
            initial={still ? false : { pathLength: 0 }}
            animate={{ pathLength: 0.42 }}
            transition={{ duration: still ? 0 : 0.45, ease }}
          />
        )}
        <g fill="currentColor" stroke="none">
          <circle cx="61" cy="421" r="4" />
          <circle cx="538" cy="180" r="3" />
          <circle cx="96" cy="197" r="2.5" />
        </g>
      </svg>
      {trio && (
        <>
          <div className="portrait-satellite left">
            <Mascot id="bloom" still={still} />
          </div>
          <div className="portrait-satellite right">
            <Mascot id="pico" still={still} />
          </div>
        </>
      )}
      <AnimatePresence initial={false}>
        <motion.div
          key={id}
          className="portrait-model"
          initial={
            still ? { opacity: 0 } : { opacity: 0, scale: 0.84, rotate: -12, y: 14, filter: "blur(4px)" }
          }
          animate={{ opacity: 1, scale: 1, rotate: 0, y: 0, filter: "blur(0px)" }}
          exit={
            still
              ? { opacity: 0 }
              : { opacity: 0, scale: 0.85, y: -12, filter: "blur(4px)", transition: { duration: 0.15 } }
          }
          transition={{ duration: still ? 0 : 0.3, ease }}
        >
          <Mascot id={id} still={still} featured={!trio} />
        </motion.div>
      </AnimatePresence>
      {stops && (
        <div className="portrait-stops" key={id}>
          {stops.map(([label, Icon], i) => (
            <motion.span
              key={label}
              initial={still ? false : { opacity: 0, y: 6, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: still ? 0 : 0.26, delay: still ? 0 : i * 0.055, ease }}
            >
              <Icon size={15} />
              <b>{label}</b>
            </motion.span>
          ))}
        </div>
      )}
      {introduce && (
        <motion.span
          className="portrait-signature"
          key={id}
          initial={still ? false : { y: -5, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: still ? 0 : 0.22, ease }}
        >
          <strong>{crew[id].name}</strong> · {crew[id].specialty}
        </motion.span>
      )}
    </div>
  );
}

function Finishes() {
  const { theme, toggleTheme } = useApp();
  const marker = useId();
  const { still } = useHelpers();
  return (
    <div className="start-finishes" role="group" aria-label="Workspace appearance">
      {(
        [
          ["dark", "Ink", Moon],
          ["light", "Satin", Sun],
        ] as const
      ).map(([key, title, Icon]) => (
        <button
          key={key}
          type="button"
          title={key === "dark" ? "Ink · Dark theme" : "Satin · Light theme"}
          aria-pressed={key === theme}
          onClick={() => {
            if (key !== theme) toggleTheme();
          }}
        >
          {key === theme && (
            <motion.span
              aria-hidden="true"
              className="finish-selection"
              layoutId={still ? undefined : marker}
              transition={{ type: "spring", stiffness: 500, damping: 36 }}
            />
          )}
          <Icon size={19} aria-hidden="true" />
          {title}
          <span className="finish-tick">
            <Check size={13} strokeWidth={2.6} />
          </span>
        </button>
      ))}
    </div>
  );
}

function Helpers({ id, select }: { id: Id; select: (value: Id) => void }) {
  const { pinned, setPinned, still } = useHelpers();
  const group = useGaze<HTMLDivElement>(still);
  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button");
    const cursor = ids.indexOf(id);
    const twoRows = buttons[0]?.offsetTop !== buttons[ids.length - 1]?.offsetTop;
    const vertical = twoRows ? ids.length / 2 : 1;
    const positions: Record<string, number> = {
      ArrowLeft: cursor - 1,
      ArrowRight: cursor + 1,
      ArrowUp: cursor - vertical,
      ArrowDown: cursor + vertical,
      Home: 0,
      End: ids.length - 1,
    };
    const next = positions[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const index = (next + ids.length) % ids.length;
    const key = ids[index];
    if (key) {
      select(key);
      buttons[index]?.focus();
    }
  }
  return (
    <>
      <div
        className="start-helpers"
        ref={group}
        role="group"
        aria-label="Preview a helper"
        aria-description="Use the arrow keys to preview other helpers."
        onKeyDown={move}
      >
        {ids.map((key) => (
          <button
            key={key}
            aria-label={crew[key].name + " · " + crew[key].specialty}
            title={crew[key].name + " · " + crew[key].specialty}
            aria-pressed={key === id}
            tabIndex={key === id ? 0 : -1}
            onClick={() => select(key)}
          >
            <Mascot id={key} pinned={key === pinned} />
          </button>
        ))}
      </div>
      <div className="start-question" aria-live="polite" aria-atomic="true">
        <div>
          <strong>{crew[id].name}</strong>
          <span>{crew[id].specialty}</span>
          <button
            className="start-pin"
            type="button"
            aria-pressed={pinned === id}
            onClick={() => setPinned(pinned === id ? undefined : id)}
          >
            <Pin size={14} fill={pinned === id ? "currentColor" : "none"} />
            {pinned === id ? "Unpin" : "Pin"} {crew[id].name}
          </button>
        </div>
        <p>“{crew[id].question}”</p>
      </div>
    </>
  );
}

type PathOption = [string, string, LucideIcon, string, string?];
function startPaths(session: Session): PathOption[] {
  const readOnly = session.read_only || session.role === "viewer";
  const manager = session.role === "product_lead" || session.role === "owner";
  const paths: PathOption[] = [];
  if (session.demo || readOnly)
    paths.push(["Explore signals", "Trace an issue back to customer reports.", RadioTower, "/signals"]);
  if (readOnly)
    paths.push(
      ["Browse surfaces", "Compare the areas your team tracks.", Layers, "/surfaces"],
      ["Read a briefing", "Catch up on product changes.", FileText, "/briefing"],
    );
  else {
    if (manager)
      paths.push([
        "Choose a setup path",
        "Validate an idea, plan a launch or understand customers.",
        Radar,
        "/get-started",
      ]);
    if (desktop)
      paths.push([
        "Connect your local AI CLI",
        "Use Antigravity, Claude Code, Codex CLI, Gemini CLI, or Cursor for Ask expert.",
        Terminal,
        "/settings/ai",
        "agent",
      ]);
    if (manager)
      paths.push([
        "Add a product surface",
        "Name the feature or service you want to track.",
        Layers,
        "/sources",
        "surface",
      ]);
    paths.push(["Import signals", "Upload a file or paste customer feedback.", Upload, "/sources", "import"]);
    if (manager)
      paths.push([
        "Connect a source",
        "Bring in events from the tools your team uses.",
        Plug,
        "/sources",
        "connector",
      ]);
    if (!session.demo)
      paths.push([
        "Try an example",
        "Review two sample reports before importing.",
        FileText,
        "/sources",
        "sample",
      ]);
  }
  if (manager || session.demo)
    paths.push(["Explore Idea Radar", "See which problems customers report most often.", Radar, "/radar"]);
  return paths;
}

export function WorkspaceGuide({
  close,
  logo,
  replay,
}: {
  close: () => void;
  logo: ReactNode;
  replay: boolean;
}) {
  const { session, theme, go } = useApp();
  const { active, still, togglePause } = useHelpers();
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const [selection, select] = useState<Id>();
  const [preview, setPreview] = useState<Id>();
  const canChoose = canSetUp(session);
  const { visit } = useJourney();
  const id = selection ?? active;
  const [step, setStep] = useState<Step>(() => {
    const saved = replay ? null : progress(session);
    return saved === "1" ? 1 : saved === "2" ? 2 : 0;
  });
  const dialog = useRef<HTMLDialogElement>(null);
  const workspace = session.workspaces.find((w) => w.workspace_id === session.workspace_id);
  const [direction, setDirection] = useState(1);
  const name = (session.user.full_name ?? "").trim().split(/\s+/)[0] || "";
  const viewOnly = session.read_only || session.role === "viewer";
  const headings = [
    !desktop && name && name.length < 23 ? "Welcome, " + name : "Welcome to ProdSpan",
    "Meet your helpers",
    viewOnly ? "Explore your workspace" : "Where to start?",
  ];
  const descriptions = [
    canChoose
      ? "Which stage best describes your product?"
      : "See releases alongside customer feedback. Choose a look for this device. You can change it anytime.",
    "Pick a helper to preview a question. Pin a favorite or let each page suggest one.",
    viewOnly
      ? "You have read access. Explore your team’s reports or ask an owner to connect a source."
      : session.demo
        ? "Explore the demo’s reports and ideas, or add signals of your own."
        : "Start with customer feedback or an event from your product. You can add more in Data sources.",
  ];
  function advance(next: Step) {
    setDirection(next > step ? 1 : -1);
    setStep(next);
  }
  function start(path: string, setup?: string) {
    close();
    go(path, {
      setup: setup ?? null,
      copilot: null,
      threadId: null,
      lens: null,
      pin: null,
      from: null,
      to: null,
      live: null,
      compare: null,
    });
  }
  const focusTitle = useCallback((el: HTMLHeadingElement | null) => {
    if (el) {
      dialog.current?.scrollTo(0, 0);
      el.focus({ preventScroll: true });
    }
  }, []);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    el.querySelector("h1")?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!replay) {
      try {
        localStorage.setItem(guideKey(session), String(step));
      } catch {
        /* optional resume */
      }
    }
  }, [session, step, replay]);
  return (
    <dialog
      className="start-guide"
      ref={dialog}
      aria-label="Getting started"
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        if (step === 0) close();
        else advance(step === 2 ? 1 : 0);
      }}
    >
      <div className="start-shell" data-step={step} data-still={still} data-choose={canChoose && step === 0}>
        <header className="start-head">
          {logo}
          {workspace && (
            <span className="start-workspace" title={workspace.name}>
              {workspace.name}
            </span>
          )}
          {!reduced && (
            <button
              onClick={togglePause}
              className="start-motion"
              aria-label={still ? "Play helper motion" : "Pause helper motion"}
              title={still ? "Play helper motion" : "Pause helper motion"}
            >
              <span className="state-icons" data-alternate={still} aria-hidden="true">
                <Pause size={16} fill="currentColor" strokeWidth={1.5} />
                <Play size={16} fill="currentColor" strokeWidth={1.5} />
              </span>
            </button>
          )}
          <button className="start-skip" onClick={close}>
            Skip guide
          </button>
        </header>
        <main className="start-main">
          <div className="start-art">
            <Portrait
              id={step === 0 ? (preview ?? "orbit") : step === 1 ? id : "scout"}
              still={still}
              trio={step === 0 && !preview}
              introduce={step === 0 && !!preview}
            />
          </div>
          <div className="start-content">
            <div className="start-progress" aria-label={`Step ${step + 1} of 3`} role="group">
              {stages.map((label, i) => (
                <span key={label} data-passed={i <= step} />
              ))}
              <span>{step + 1} of 3</span>
            </div>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                className="start-step"
                key={step}
                initial={reduced ? { opacity: 0 } : { opacity: 0, x: direction * 14, filter: "blur(4px)" }}
                animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                exit={
                  reduced
                    ? { opacity: 0 }
                    : { opacity: 0, y: -12, filter: "blur(4px)", transition: { duration: 0.15 } }
                }
                transition={{ duration: reduced ? 0.1 : 0.3, ease }}
              >
                <h1 tabIndex={-1} ref={focusTitle}>
                  {headings[step]}
                </h1>
                <p className="start-lede">{descriptions[step]}</p>
                {step === 0 ? (
                  canChoose ? (
                    <JourneyChoices
                      preview={setPreview}
                      choose={(key) => {
                        close();
                        visit("/get-started?journey=" + key);
                      }}
                    />
                  ) : (
                    <Finishes />
                  )
                ) : step === 1 ? (
                  <Helpers id={id} select={select} />
                ) : (
                  <div className="start-paths">
                    {startPaths(session).map(([title, description, Icon, path, setup]) => (
                      <button key={title} onClick={() => start(path, setup)}>
                        <Icon size={20} strokeWidth={1.65} />
                        <span>
                          <strong>{title}</strong>
                          <small>{description}</small>
                        </span>
                        <ChevronRight size={16} />
                      </button>
                    ))}
                  </div>
                )}
                <div className="start-actions">
                  {step === 0 && canChoose && <Finishes />}
                  {step !== 0 && (
                    <button className="start-back" type="button" onClick={() => advance(step === 2 ? 1 : 0)}>
                      <ArrowLeft size={16} />
                      Back
                    </button>
                  )}
                  {step !== 2 ? (
                    <Button
                      className="start-continue"
                      title={step === 0 && canChoose ? "Continue the workspace tour" : undefined}
                      finish={theme === "dark" ? "polished" : "smoked"}
                      onClick={() => advance(step === 0 ? 1 : 2)}
                    >
                      Continue <ArrowRight size={17} />
                    </Button>
                  ) : (
                    <button className="start-overview" onClick={() => start("/overview")}>
                      <House size={16} />
                      Open overview
                    </button>
                  )}
                </div>
                {step === 0 && canChoose && (
                  <p className="tour-hint">Pick a stage to start, or continue for a quick tour.</p>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>
    </dialog>
  );
}
