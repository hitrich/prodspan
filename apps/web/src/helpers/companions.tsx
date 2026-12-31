"use client";

import { Button } from "@prodspan/ui";
import { ArrowUpRight, ChevronDown, Pause, Pin, PinOff, Play, X } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Dialog, useApp, useMedia } from "../shared";
import { crew, ids, suggested, type Id } from "./crew";
import { useReaction, type Mood } from "./reactions";
import { InsightBoundary } from "./insights";
import { useSuggestions } from "./use-suggestions";

type Helpers = {
  active: Id;
  chosen?: Id;
  setChosen: (id?: Id) => void;
  tips: ReturnType<typeof useSuggestions>;
  pinned?: Id;
  setPinned: (id?: Id) => void;
  togglePause: () => void;
  open: (id: Id) => void;
  still: boolean;
};
const HelpersContext = createContext<Helpers | null>(null);
export function useHelpers() {
  const value = useContext(HelpersContext);
  if (!value) throw new Error("Helpers require a workspace");
  return value;
}

// Each strip is thirteen pre-lit rotations. Only animate while a pointer is
// over this group and until it settles. Never subscribe to document movement.
export function useGaze<T extends HTMLElement>(still: boolean, composition = "") {
  const ref = useRef<T>(null);
  useEffect(() => {
    const group = ref.current;
    if (still || !group) return;
    let frame = 0;
    let release = 0;
    const actors = Array.from(group.querySelectorAll<HTMLElement>(".helper-body, .span-turn"), (el) => {
      const face = el.closest<HTMLElement>("[data-figure]");
      const id = face?.dataset.figure as Id | undefined;
      return {
        el,
        bounds: face ?? el,
        follow: id ? crew[id].follow : 0.32,
        range: id ? 22 : 29,
        x: 0,
        y: 0,
        tx: 0,
        ty: 0,
        pose: 6,
      };
    });
    const tick = () => {
      frame = 0;
      let next = false;
      for (const a of actors) {
        if (a.x === a.tx && a.y === a.ty) continue;
        const ease = (v: number, target: number) =>
          Math.abs(v - target) < 0.009 ? target : v + (target - v) * a.follow;
        a.x = ease(a.x, a.tx);
        a.y = ease(a.y, a.ty);
        const pose = Math.round(6 + a.x * 6);
        if (pose !== a.pose) {
          a.el.style.backgroundPosition = (pose * 100) / 12 + "% 50%";
          a.pose = pose;
        }
        a.el.style.setProperty("--look-x", (a.x * a.range).toFixed(2) + "%");
        a.el.style.setProperty("--look-y", (a.y * 15).toFixed(2) + "%");
        if (a.x !== a.tx || a.y !== a.ty) next = true;
      }
      if (next) frame = requestAnimationFrame(tick);
    };
    const aim = (event?: MouseEvent) => {
      for (const actor of actors) {
        if (!event) {
          actor.tx = actor.ty = 0;
          continue;
        }
        const box = actor.bounds.getBoundingClientRect();
        if (!box.width) continue;
        const scale = actors.length > 1 ? 1.25 : 0.6;
        actor.tx = Math.tanh((event.clientX - box.x - box.width / 2) / (box.width * scale));
        actor.ty = Math.tanh((event.clientY - box.y - box.height / 2) / (box.height * scale));
      }
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const point = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      window.clearTimeout(release);
      aim(e.type === "pointermove" ? e : undefined);
    };
    // On touch, the other helpers watch the chosen one for a moment.
    const watch = (e: MouseEvent) => {
      if (!(e instanceof PointerEvent) || e.pointerType !== "touch" || actors.length < 2) return;
      window.clearTimeout(release);
      aim(e);
      release = window.setTimeout(() => aim(), 760);
    };
    // Gesture strips end looking forward. Ease back to the current pointer
    // position rather than cutting straight to a profile view.
    const settle = (e: AnimationEvent) => {
      if (e.animationName !== "crew-sculpt") return;
      const actor = actors.find((a) => a.el === e.target);
      if (!actor) return;
      actor.x = actor.y = 0;
      actor.pose = 6;
      actor.el.style.backgroundPosition = "50% 50%";
      actor.el.style.removeProperty("--look-x");
      actor.el.style.removeProperty("--look-y");
      if (!frame) frame = requestAnimationFrame(tick);
    };
    group.addEventListener("pointermove", point);
    group.addEventListener("pointerleave", point);
    group.addEventListener("pointercancel", point);
    group.addEventListener("click", watch);
    group.addEventListener("animationend", settle);
    return () => {
      group.removeEventListener("animationend", settle);
      group.removeEventListener("click", watch);
      window.clearTimeout(release);
      cancelAnimationFrame(frame);
      for (const { el } of actors) {
        el.style.removeProperty("background-position");
        el.style.removeProperty("--look-x");
        el.style.removeProperty("--look-y");
      }
      group.removeEventListener("pointermove", point);
      group.removeEventListener("pointerleave", point);
      group.removeEventListener("pointercancel", point);
    };
  }, [still, composition]);
  return ref;
}
// Start warming the other poses on intent, keeping the initial page small.
let prepared = false;
function prepareHelpers() {
  if (prepared) return;
  prepared = true;
  for (const id of ids) {
    const asset = new Image();
    asset.decoding = "async";
    asset.src = "/helpers/" + id + ".webp";
  }
}
export function Mascot({
  id,
  still,
  featured = false,
  pinned = false,
  mood,
}: {
  id: Id;
  still?: boolean;
  featured?: boolean;
  pinned?: boolean;
  mood?: Mood;
}) {
  const workspace = useContext(HelpersContext);
  const animate = !(still ?? workspace?.still ?? true);
  const ref = useReaction(id, animate, featured, pinned, mood);
  return (
    <span
      ref={ref}
      className="helper-figure"
      data-figure={id}
      data-animate={animate}
      data-mood={mood}
      style={{ "--strip": "url(/helpers/" + id + ".webp)" } as CSSProperties}
      aria-hidden="true"
    >
      <span className="helper-move">
        <span className="helper-body">
          <span className="helper-gaze">
            <i />
            <i />
          </span>
        </span>
      </span>
    </span>
  );
}

function Trio({ id, still }: { id: Id; still: boolean }) {
  return (
    <span className="helper-trio" aria-hidden="true">
      <Mascot id={id === "scout" ? "bloom" : "scout"} still={still} />
      <Mascot id={id} still={still} />
      <Mascot id={id === "forge" ? "pico" : "forge"} still={still} />
    </span>
  );
}
export function WelcomeCrew() {
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const still =
    reduced || (typeof window !== "undefined" && localStorage.getItem("prodspan.helpers.still") === "true");
  const ref = useGaze<HTMLDivElement>(still);
  return (
    <div className="helper-welcome" data-still={still} ref={ref}>
      <Trio id="orbit" still={still} />
    </div>
  );
}

export function HelperSuggestion() {
  const {
    tips: { tip, dismiss },
    open,
    still,
  } = useHelpers();
  if (!tip) return null;
  const speaker = crew[tip.helper];
  return (
    <div
      className="helper-note-slot"
      data-still={still}
      style={{ "--tint": speaker.accent } as CSSProperties}
    >
      <div className="helper-note" role="group" aria-label={"Suggestion from " + speaker.name}>
        <button
          type="button"
          className="helper-note-open"
          aria-haspopup="dialog"
          title={tip.message}
          onClick={() => {
            // This temporary button disappears when the picker closes.
            document.querySelector<HTMLElement>(".helpers-trigger")?.focus({ preventScroll: true });
            open(tip.helper);
          }}
        >
          <Mascot id={tip.helper} />
          <span>{tip.message}</span>
        </button>
        <button
          type="button"
          className="helper-note-hide"
          title="Hide suggestions for today"
          aria-label="Hide suggestions for today"
          onClick={(e) => {
            if (e.detail === 0) document.querySelector<HTMLElement>(".helpers-trigger")?.focus();
            dismiss();
          }}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

export function HelpersTrigger() {
  const {
    active,
    open,
    still,
    tips: { tip },
  } = useHelpers();
  const featured = tip?.helper ?? active;
  const ref = useGaze<HTMLButtonElement>(still, featured);
  return (
    <button
      ref={ref}
      type="button"
      className="helpers-trigger"
      aria-label="AI helpers"
      aria-haspopup="dialog"
      onPointerEnter={prepareHelpers}
      onFocus={prepareHelpers}
      title={"AI helpers · " + crew[featured].name + " · " + (tip?.message ?? crew[featured].specialty)}
      aria-description={tip ? "Suggestion from " + crew[tip.helper].name + ". " + tip.message : undefined}
      onClick={() => open(featured)}
      data-still={still}
    >
      <Trio id={featured} still={still} />
      {tip && (
        <span
          className="helper-note-dot"
          style={{ "--tint": crew[tip.helper].accent } as CSSProperties}
          aria-hidden="true"
        />
      )}
      <span className="helpers-label">AI helpers</span>
      <ChevronDown size={13} />
    </button>
  );
}

export function useExpertHelper(lens?: string): Id {
  const { active, chosen } = useHelpers();
  const { path } = useApp();
  if (!lens || lens === "auto") return chosen ?? active;
  if (lens === "gtm_launch_director") return chosen ?? suggested(path, null);
  return [chosen, active, ...ids].find((key): key is Id => !!key && crew[key].lens === lens) ?? active;
}

export function useExpertProfile(lens?: string) {
  const id = useExpertHelper(lens);
  const { path } = useApp();
  return suggestion(id, path);
}

export function ExpertCompanion({ lens, compact, mood }: { lens?: string; compact?: boolean; mood?: Mood }) {
  const { open, still } = useHelpers();
  const id = useExpertHelper(lens);
  const ref = useGaze<HTMLButtonElement>(still, id);
  const member = suggestion(id, useApp().path);
  return (
    <button
      type="button"
      ref={ref}
      className={"expert-helper" + (compact ? " compact" : "")}
      aria-label={member.name + " · " + member.specialty + " · Choose AI helper"}
      aria-haspopup="dialog"
      onPointerEnter={prepareHelpers}
      onFocus={prepareHelpers}
      data-still={still}
      data-working={mood === "thinking"}
      title={member.name + " · Choose AI helper"}
      onClick={() => open(id)}
    >
      <Mascot id={id} mood={mood} />
      {!compact && (
        <span>
          <b>
            {member.name}
            <ChevronDown size={14} />
          </b>
          <small>{member.specialty}</small>
        </span>
      )}
    </button>
  );
}

function suggestion(id: Id, path: string) {
  const prompt = (
    {
      "/launch": [
        "Launch strategy",
        "Where does this campaign lose customers? Compare acquisition with activation and retention before recommending a change in spend.",
      ],
      "/radar": [
        "Buyer feedback",
        "Which customer problems have independent sources, a real budget and a reason to act now? Show which ideas failed the review.",
      ],
      "/pivot": [
        "Traction review",
        "Do our smaller cohorts retain better? Compare the three pivot paths and give me a measurable 14-day test.",
      ],
    } as Record<string, [string, string]>
  )[path];
  if (prompt && id === suggested(path, null))
    return { ...crew[id], specialty: prompt[0], question: prompt[1], lens: "gtm_launch_director" };
  return crew[id];
}

type ProviderProps = { children: ReactNode; quiet?: boolean };
export function HelpersProvider({ children, quiet }: ProviderProps) {
  const { session } = useApp();
  return (
    <InsightBoundary key={session.workspace_id + "." + session.user.id}>
      <WorkspaceHelpers quiet={quiet}>{children}</WorkspaceHelpers>
    </InsightBoundary>
  );
}

function WorkspaceHelpers({ children, quiet }: ProviderProps) {
  const { session, path, params, ask } = useApp();
  const key = "prodspan.helper." + session.workspace_id + "." + session.user.id;
  const [pinned, pin] = useState<Id>();
  const [pick, open] = useState<Id>();
  const [chosen, choose] = useState<Id>();
  const tips = useSuggestions(key + ".suggestions", !!quiet || !!pick);
  const [paused, pause] = useState(
    () => typeof window !== "undefined" && localStorage.getItem("prodspan.helpers.still") === "true",
  );
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const still = reduced || paused;
  useEffect(() => {
    const last = localStorage.getItem(key);
    pin(ids.find((id) => id === last));
    pause(localStorage.getItem("prodspan.helpers.still") === "true");
  }, [key]);
  useEffect(() => {
    if (!params.has("copilot")) choose(undefined);
  }, [params]);
  const active = pinned ?? suggested(path, params.get("drawer"));
  function setPinned(next?: Id) {
    if (next) localStorage.setItem(key, next);
    else localStorage.removeItem(key);
    pin(next);
  }
  function togglePause() {
    localStorage.setItem("prodspan.helpers.still", String(!paused));
    pause(!paused);
  }
  return (
    <HelpersContext.Provider
      value={{ active, chosen, setChosen: choose, open, still, pinned, setPinned, togglePause, tips }}
    >
      {children}
      {pick && (
        <HelperPicker
          selected={pick}
          select={open}
          close={() => {
            if (tips.tip) tips.consume();
            open(undefined);
          }}
          pinned={pinned}
          togglePin={() => setPinned(pinned === pick ? undefined : pick)}
          reduced={reduced}
          togglePause={togglePause}
          start={(blank) => {
            open(undefined);
            choose(pick);
            const helper = suggestion(pick, path);
            const tip = tips.tip?.helper === pick ? tips.tip : undefined;
            if (tips.tip) tips.consume();
            ask(session.read_only || blank ? "" : (tip?.question ?? helper.question), {
              draft: true,
              lens: tip?.lens ?? (tip ? crew[pick].lens : helper.lens),
            });
          }}
        />
      )}
    </HelpersContext.Provider>
  );
}

function HelperPicker({
  selected,
  select,
  pinned,
  togglePin,
  reduced,
  togglePause,
  close,
  start,
}: {
  selected: Id;
  select: (id: Id) => void;
  pinned?: Id;
  togglePin: () => void;
  reduced: boolean;
  togglePause: () => void;
  close: () => void;
  start: (blank?: boolean) => void;
}) {
  const { theme, session, path } = useApp();
  const { still, tips } = useHelpers();
  const tip = tips.tip?.helper === selected ? tips.tip : undefined;
  const grid = useGaze<HTMLDivElement>(still);
  const portrait = useGaze<HTMLDivElement>(still, selected);
  const replay = useRef<HTMLButtonElement>(null);
  const member = suggestion(selected, path);
  const locked = pinned === selected;
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const cursor = ids.indexOf(selected);
    const next: Record<string, number> = {
      Home: 0,
      End: ids.length - 1,
      ArrowLeft: cursor - 1,
      ArrowRight: cursor + 1,
      ArrowUp: cursor - 5,
      ArrowDown: cursor + 5,
    };
    const index = next[event.key];
    if (event.altKey || event.metaKey || event.ctrlKey || index === undefined) return;
    event.preventDefault();
    const pos = (index + ids.length) % ids.length;
    const id = ids[pos];
    if (id) select(id);
    grid.current?.querySelectorAll<HTMLButtonElement>("button")[pos]?.focus();
  };
  return (
    <Dialog
      title="AI helpers"
      close={close}
      className="helper-dialog"
      titleActions={
        !session.read_only && (
          <button
            type="button"
            role="switch"
            aria-label="Suggestions"
            aria-checked={tips.enabled}
            className="helper-suggestions-toggle"
            aria-description="Show occasional tips in the toolbar for this workspace on this device. Nothing is sent to a model."
            title={
              tips.enabled
                ? "Turn off toolbar suggestions for this workspace"
                : "Show occasional suggestions in the toolbar"
            }
            onClick={tips.toggle}
          >
            <span className="helper-toggle-text">Suggestions</span>
            <span className="helper-toggle-track" aria-hidden="true" />
          </button>
        )
      }
    >
      <div className="helper-stage" data-still={still} style={{ "--tint": member.accent } as CSSProperties}>
        <div
          className="helper-grid"
          style={
            {
              "--picked-column": ids.indexOf(selected) % 5,
              "--picked-row": Math.floor(ids.indexOf(selected) / 5),
            } as CSSProperties
          }
          ref={grid}
          role="radiogroup"
          aria-label="Choose a helper"
          onKeyDown={move}
        >
          {ids.map((id, i) => (
            <button
              type="button"
              role="radio"
              aria-checked={id === selected}
              key={id}
              tabIndex={id === selected ? 0 : -1}
              aria-label={crew[id].name + " · " + suggestion(id, path).specialty}
              aria-description={id === pinned ? "Pinned for this workspace" : undefined}
              onClick={() => {
                // Re-selecting the current helper should replay its gesture, even once it has settled.
                if (id === selected) replay.current?.click();
                else select(id);
              }}
              style={{ "--index": i, "--tint": crew[id].accent } as CSSProperties}
            >
              <Mascot id={id} />
              <span className="helper-name">{crew[id].name}</span>
              <span aria-hidden className="helper-skill" data-specialty={suggestion(id, path).specialty} />
              {id === pinned && <Pin size={13} className="helper-pin" aria-label="Pinned" />}
            </button>
          ))}
        </div>
        <div className="helper-details" aria-live="polite" aria-atomic="true">
          <div className="helper-portrait" ref={portrait}>
            {still ? (
              <Mascot id={selected} />
            ) : (
              <button
                type="button"
                aria-label={member.gesture}
                title={member.gesture}
                ref={replay}
                className="helper-replay"
              >
                <Mascot id={selected} featured pinned={locked} />
                <span className="helper-replay-icon" aria-hidden="true">
                  <Play size={11} fill="currentColor" />
                </span>
              </button>
            )}
          </div>
          <div>
            <div className="helper-role">
              <h3>{member.name}</h3>
              <span>{member.specialty}</span>
            </div>
            <div className="helper-voice" key={selected}>
              {tip?.message ?? member.opening}
            </div>
            <p>
              {session.read_only
                ? "This workspace is read-only. Open the sample conversation for this lens."
                : (tip?.question ?? member.question)}
            </p>
            {tip && (
              <button
                type="button"
                className="helper-today"
                onClick={(e) => {
                  if (!e.detail) grid.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
                  tips.dismiss();
                }}
              >
                Hide suggestions for today
              </button>
            )}
          </div>
        </div>
        <div className="helper-actions">
          <button
            type="button"
            className="btn ghost"
            data-active={locked}
            onClick={togglePin}
            title={
              locked
                ? "Return to suggestions for each page"
                : "Always suggest " + member.name + " first in this workspace"
            }
            aria-label={(locked ? "Unpin " : "Pin ") + member.name}
          >
            <span className="state-icons" data-alternate={locked} aria-hidden="true">
              <Pin />
              <PinOff />
            </span>
            {locked ? "Unpin" : "Pin"}
            <span className="helper-pin-name"> {member.name}</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Pause character motion"
            title={
              reduced
                ? "Motion reduced by system"
                : still
                  ? "Resume character motion"
                  : "Pause character motion"
            }
            disabled={reduced}
            aria-description={reduced ? "Motion reduced by system" : undefined}
            aria-pressed={still}
            onClick={togglePause}
          >
            <span className="state-icons" data-alternate={still} aria-hidden="true">
              <Pause />
              <Play />
            </span>
          </button>
          {!session.read_only && (
            <button
              type="button"
              className="btn helper-chat"
              aria-label={"Chat with " + member.name}
              title={"Chat with " + member.name}
              onClick={(e) => {
                e.currentTarget.closest("dialog")?.close();
                start(true);
              }}
            >
              Chat<span> with {member.name}</span>
            </button>
          )}
          <Button
            size="sm"
            finish={theme === "light" ? "smoked" : "polished"}
            className="expert-btn"
            onClick={(e) => {
              e.currentTarget.closest("dialog")?.close();
              start();
            }}
          >
            {session.read_only ? "View sample" : "Draft question"}
            <ArrowUpRight size={15} />
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
