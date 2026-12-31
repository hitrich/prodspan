"use client";

import { useState, useEffect, useContext, createContext, useId, type ReactNode } from "react";
import { motion } from "motion/react";
import {
  ArrowRight,
  Compass,
  Hammer,
  MessagesSquare,
  Radar,
  Lightbulb,
  FileCheck,
  Layers,
  Megaphone,
  Rocket,
  ChartNoAxesColumn,
  Radio,
} from "lucide-react";
import { useApp, type Session } from "./shared";
import { crew, type Id } from "./helpers/crew";
import { useHelpers } from "./helpers/companions";

export const journeys = {
  idea: {
    name: "I have an idea",
    hint: "Test a customer problem. No integrations needed.",
    title: "Validate your idea",
    guide: "bloom",
    icon: Radar,
    preview: [
      ["Problem", Lightbulb],
      ["Evidence", Radar],
      ["Decision", FileCheck],
    ],
  },
  build: {
    name: "I’m building a product",
    hint: "Connect GitHub and plan your first launch.",
    title: "Plan your launch",
    guide: "forge",
    icon: Hammer,
    preview: [
      ["Surface", Layers],
      ["Launch", Rocket],
      ["Campaign", Megaphone],
    ],
  },
  customers: {
    name: "I already have customers",
    hint: "Bring usage, billing and feedback together.",
    title: "Understand your customers",
    guide: "val",
    icon: MessagesSquare,
    preview: [
      ["Usage", ChartNoAxesColumn],
      ["Feedback", MessagesSquare],
      ["Signals", Radio],
    ],
  },
} as const;
export type Journey = keyof typeof journeys;
export function canSetUp(session: Session) {
  return !session.read_only && ["owner", "product_lead"].includes(session.role);
}
const isJourney = (name: unknown): name is Journey =>
  typeof name === "string" && Object.hasOwn(journeys, name);
type Saved = {
  stage?: Journey;
  hidden?: boolean;
  surface?: string;
  later?: string[];
};
function read(key: string): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!isJourney(saved.stage)) return {};
    return {
      stage: saved.stage,
      hidden: saved.hidden === true,
      surface: typeof saved.surface === "string" ? saved.surface : undefined,
      later: Array.isArray(saved.later) ? saved.later.filter((v: unknown) => typeof v === "string") : [],
    };
  } catch {
    return {};
  }
}
type JourneyState = Saved & {
  update: (next: Partial<Saved>) => void;
  visit: (path: string) => void;
};
const State = createContext<JourneyState | null>(null);
export function useJourney() {
  const value = useContext(State);
  if (!value) throw Error("Missing setup state");
  return value;
}
export function JourneyProvider({ children }: { children: ReactNode }) {
  const { session, params, path, go } = useApp();
  const key = "prodspan.setup.v1." + session.workspace_id + "." + session.user.id;
  const [saved, setSaved] = useState(() => read(key));
  const requested = path === "/get-started" && canSetUp(session) ? params.get("journey") : null;
  const stage = isJourney(requested) ? requested : saved.stage;
  useEffect(() => {
    if (isJourney(requested)) setSaved((old) => ({ ...old, stage: requested, hidden: false }));
  }, [requested]);
  useEffect(() => {
    if (!saved.stage) return;
    try {
      // Only interface choices. Completion always comes from the workspace.
      localStorage.setItem(key, JSON.stringify(saved));
    } catch {
      // Keep working in memory if storage is unavailable.
    }
  }, [saved, key]);
  function visit(href: string) {
    if (path === "/get-started" && saved.hidden && href.includes("setup="))
      setSaved((old) => ({ ...old, hidden: false }));
    go(href, {
      pin: null,
      from: new URL(href, location.origin).searchParams.get("from"),
      to: null,
      live: null,
      compare: null,
      copilot: null,
      threadId: null,
      ctx: null,
      lens: null,
    });
  }
  return (
    <State.Provider
      value={{ ...saved, stage, visit, update: (next) => setSaved((old) => ({ ...old, ...next })) }}
    >
      {children}
    </State.Provider>
  );
}

export function JourneyChoices({
  preview,
  choose,
}: {
  preview: (id?: Id) => void;
  choose: (stage: Journey) => void;
}) {
  const { stage, hidden } = useJourney();
  const { still } = useHelpers();
  const highlight = useId();
  const [active, setActive] = useState<Journey>();
  function pointTo(key?: Journey) {
    setActive(key);
    preview(key && journeys[key].guide);
  }
  return (
    <div
      role="group"
      aria-label="Choose your starting point"
      className="journey-choices"
      data-still={still}
      onPointerLeave={(event) => {
        const focused = event.currentTarget.querySelector<HTMLButtonElement>("button:focus-visible");
        const key = focused?.dataset.journey;
        pointTo(isJourney(key) ? key : undefined);
      }}
      onKeyDown={(event) => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const at = buttons.findIndex((button) => button === event.target);
        if (at < 0) return;
        const positions: Record<string, number> = {
          ArrowUp: at - 1,
          ArrowDown: at + 1,
          Home: 0,
          End: buttons.length - 1,
        };
        const next = positions[event.key];
        if (next === undefined) return;
        event.preventDefault();
        buttons[(next + buttons.length) % buttons.length]?.focus();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) pointTo();
      }}
    >
      {(Object.keys(journeys) as Journey[]).map((key) => {
        const { name, icon: Icon, hint, guide, preview } = journeys[key];
        return (
          <button
            key={key}
            data-journey={key}
            data-preview={active === key}
            aria-description={
              crew[guide].name +
              " · " +
              crew[guide].specialty +
              ". " +
              preview.map(([label]) => label).join(", ")
            }
            type="button"
            onFocus={() => pointTo(key)}
            onPointerEnter={(e) => {
              if (e.pointerType !== "touch") pointTo(key);
            }}
            onClick={() => choose(key)}
          >
            {active === key && (
              <motion.span
                aria-hidden="true"
                className="journey-highlight"
                layoutId={still ? undefined : highlight}
                transition={{ type: "spring", stiffness: 490, damping: 36 }}
              />
            )}
            <Icon size={22} strokeWidth={1.6} />
            <span>
              <strong>
                {name}
                {key === stage && !hidden && <em>Resume</em>}
              </strong>
              <small>{hint}</small>
            </span>
            <ArrowRight size={17} strokeWidth={1.8} />
          </button>
        );
      })}
    </div>
  );
}
export function ResumeSetup() {
  const { stage, hidden, visit } = useJourney();
  const { session, path } = useApp();
  if (!stage || hidden || path === "/get-started" || !canSetUp(session)) return null;
  return (
    <button
      type="button"
      className="continue-setup"
      aria-label="Continue setup"
      title={"Continue setup · " + journeys[stage].title}
      onClick={() => visit("/get-started")}
    >
      <Compass size={18} />
      <span>Continue setup</span>
    </button>
  );
}
