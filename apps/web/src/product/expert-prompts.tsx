import { Check, ChevronLeft, ChevronRight, CornerDownLeft, Undo2 } from "lucide-react";
import { type CSSProperties, useRef, useState } from "react";
import { Mascot, useGaze } from "../helpers/companions";
import { crew, ids, type Id } from "../helpers/crew";
import { ExpertIllustration } from "./expert-illustration";
import { stepReading } from "./step-reading";
import "./expert-prompts.css";

const questions: Record<Id | "launch", [string, string]> = {
  orbit: [
    "Who stopped coming back? Compare new and returning customers and flag gaps in the data.",
    "Where does the journey break? Find the first sign of trouble and show the reports behind it.",
  ],
  pico: [
    "What makes a run expensive? Compare typical customers with heavy users, including retries.",
    "Which saving is worth testing? Estimate the break-even point and the risk to quality.",
  ],
  forge: [
    "What should block this release? Turn a customer complaint into a repeatable pass or fail test.",
    "How would we catch a regression? Pick an early warning and a clear rollback condition.",
  ],
  bloom: [
    "What are customers doing instead? Look for workarounds and the cost of each extra step.",
    "What would change our minds? Find evidence against the strongest idea and a way to test it.",
  ],
  ember: [
    "Which fix can wait? Look for a reliable workaround and tell me who can use it.",
    "What would unblock two teams at once? Look for shared causes across the open issues.",
  ],
  wisp: [
    "What makes buyers stay? Separate reasons they gave us from our own assumptions.",
    "Where could a rival win the next deal? Find a switching risk and a quick way to check it.",
  ],
  scout: [
    "When did the first reports arrive? Check which changes came before them and which came later.",
    "Which reports belong together? Group them by symptom and show me one that does not fit.",
  ],
  regent: [
    "What did we learn from the last bet? Compare the original prediction with the evidence so far.",
    "Should we keep investing? Show the next milestone and what would make us stop.",
  ],
  val: [
    "What do customers call this problem? Pull their exact phrases and link to each report.",
    "Who has a different experience? Find two contrasting accounts and explain what differs.",
  ],
  volt: [
    "Which alerts are just noise? Check for repeats and suggest a way to group them.",
    "Who needs to act first? Draft a short alert with the symptom, impact and next check.",
  ],
  launch: [
    "Which channel brings customers back? Compare acquisition cost with repeat use.",
    "Where should the next test run? Pick one audience and explain what would justify more spend.",
  ],
};

// The selected button stays in its own five-person page. The dock animates
// inside each target so neighboring buttons never move under the pointer.
function revealSpecialist(button: HTMLButtonElement | null) {
  const rail = button?.parentElement;
  if (!button || !rail) return;
  const index = Array.from(rail.children).indexOf(button);
  rail.scrollTo({ left: rail.clientWidth * Math.floor(index / 5), behavior: "instant" });
}

export function SpecialistRail({
  current,
  still,
  pick,
}: {
  current: Id;
  still: boolean;
  pick: (id: Id) => void;
}) {
  const team = useGaze<HTMLDivElement>(still);
  const [second, showSecond] = useState(ids.indexOf(current) >= 5);
  const [tip, setTip] = useState<Id>();
  function clear() {
    setTip(undefined);
    team.current?.style.removeProperty("--dock-x");
  }
  return (
    <div className="ps-team">
      <button
        type="button"
        disabled={!second}
        aria-label="Previous specialists"
        onClick={() => team.current?.scrollBy({ left: -team.current.clientWidth })}
      >
        <ChevronLeft size={17} aria-hidden />
      </button>
      <div
        ref={team}
        onScroll={({ currentTarget }) => {
          showSecond(currentTarget.scrollLeft > currentTarget.clientWidth / 2);
          clear();
        }}
        role="group"
        aria-label="Choose a specialist"
        className="ps-prompt-crew"
        style={{ "--specialist-index": ids.indexOf(current) } as CSSProperties}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse" || still) return;
          const rail = e.currentTarget;
          const rect = rail.getBoundingClientRect();
          const center = (5 * (e.clientX - rect.left + rail.scrollLeft)) / rect.width;
          rail.style.setProperty("--dock-x", center.toFixed(2));
        }}
        onPointerLeave={clear}
        onBlur={clear}
        onKeyDown={(event) => {
          if (event.key === "Escape" && tip) {
            event.stopPropagation();
            clear();
            return;
          }
          stepReading(event, "horizontal", (index) => {
            const id = ids[index];
            if (id) pick(id);
          });
        }}
      >
        {ids.map((member, index) => (
          <button
            key={member}
            type="button"
            style={{ "--dock-center": index + 0.5 } as CSSProperties}
            aria-pressed={member === current}
            aria-label={"Ask " + crew[member].name + " about " + crew[member].specialty.toLowerCase()}
            ref={member === current ? revealSpecialist : undefined}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") setTip(member);
            }}
            onFocus={(e) => {
              if (e.currentTarget.matches(":focus-visible")) setTip(member);
            }}
            onClick={() => pick(member)}
          >
            <Mascot id={member} still />
            <span>{crew[member].name}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled={second}
        aria-label="More specialists"
        onClick={() => team.current?.scrollBy({ left: team.current.clientWidth })}
      >
        <ChevronRight size={17} aria-hidden />
      </button>
      <span
        aria-hidden="true"
        className="ps-expertise"
        data-visible={!!tip}
        style={{ "--dock-anchor": ((ids.indexOf(tip ?? current) % 5) + 0.5) * 20 + "%" } as CSSProperties}
      >
        {tip && crew[tip].specialty}
      </span>
    </div>
  );
}

type PromptProps = {
  id: Id;
  launch: boolean;
  first: string;
  input: string;
  insert: (text: string) => string | undefined;
  restore: (text: string) => void;
  still: boolean;
};
export function QuestionDeck({ id, launch, first, input, insert, restore, still }: PromptProps) {
  const prompts = [first, ...questions[launch ? "launch" : id]];
  const [position, go] = useState({ index: 0, direction: 1 });
  const [last, remember] = useState<{ text: string; before: string; after: string }>();
  const gesture = useRef<{ x: number; y: number; id: number } | undefined>(undefined);
  const swiped = useRef(false);
  const { index, direction } = position;
  const question = prompts[index] ?? first;
  const added = input.includes(question);
  const undo = last?.text === question && input === last.after;
  function turn(delta: number) {
    go((prev) => ({ index: (prev.index + delta + prompts.length) % prompts.length, direction: delta }));
  }
  function draft() {
    if (undo && last) {
      restore(last.before);
      remember(undefined);
    } else if (!added) {
      const after = insert(question);
      if (after) remember({ text: question, before: input, after });
    }
  }
  function release(button: HTMLButtonElement) {
    gesture.current = undefined;
    button.style.removeProperty("--pull");
    delete button.dataset.drag;
  }
  return (
    <div
      className="ps-questions"
      role="group"
      aria-label={crew[id].name + " questions"}
      style={{ "--direction": direction } as CSSProperties}
    >
      <button
        type="button"
        className="ps-helper-question"
        aria-disabled={added && !undo}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            event.stopPropagation();
            turn(event.key === "ArrowLeft" ? -1 : 1);
          }
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          swiped.current = false;
          gesture.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const start = gesture.current;
          if (!start || start.id !== e.pointerId) return;
          const dx = e.clientX - start.x;
          if (Math.abs(dx) < 7 && !swiped.current) return;
          swiped.current = true;
          if (still) return;
          e.currentTarget.dataset.drag = "true";
          e.currentTarget.style.setProperty("--pull", String(Math.max(-1, Math.min(1, dx / 110))));
        }}
        onPointerUp={(e) => {
          const start = gesture.current;
          if (!start || start.id !== e.pointerId) return;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          if (Math.abs(dx) > Math.max(36, Math.abs(dy))) {
            swiped.current = true;
            turn(dx < 0 ? 1 : -1);
          } else if (Math.abs(dy) > 12) swiped.current = true;
          release(e.currentTarget);
        }}
        onLostPointerCapture={(e) => release(e.currentTarget)}
        onClick={(e) => {
          if (e.detail === 0 || !swiped.current) draft();
        }}
      >
        <span className="ps-print-copy" aria-live="polite" aria-atomic="true">
          {prompts.map((text, i) => {
            const [title, detail] = text.split(/(?<=[?.]) /, 2);
            return (
              <span key={text} aria-hidden={i !== index}>
                <span className="ps-visually-hidden">
                  {i + 1} of {prompts.length}.{" "}
                </span>
                <strong>{title}</strong>
                <span>{detail}</span>
              </span>
            );
          })}
        </span>
        <ExpertIllustration id={id} key={index} />
        <span className="ps-row">
          {undo ? (
            <>
              <Check size={15} aria-hidden />
              In draft<span>Undo</span>
              <Undo2 size={14} aria-hidden />
            </>
          ) : added ? (
            <>
              <Check size={15} aria-hidden />
              In draft
            </>
          ) : (
            <>
              Draft question
              <CornerDownLeft size={15} aria-hidden />
            </>
          )}
        </span>
      </button>
      <div className="ps-flip">
        <button type="button" aria-label="Previous question" onClick={() => turn(-1)}>
          <ChevronLeft size={16} aria-hidden />
        </button>
        <span aria-hidden="true" style={{ "--sheet": index } as CSSProperties}>
          <i />
          <i />
          <i />
        </span>
        <button type="button" aria-label="Next question" onClick={() => turn(1)}>
          <ChevronRight size={16} aria-hidden />
        </button>
      </div>
    </div>
  );
}
