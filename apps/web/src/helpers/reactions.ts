import { useEffect, useRef } from "react";
import type { Id } from "./crew";

export type Mood = "thinking" | "answered" | "trouble";
type Cue = "play" | "pin" | "answer";

// The neutral strip is always visible. Fetch a second strip only for a helper
// someone actually meets. A failed decode leaves the normal face and gaze intact.
const gestures = new Map<Id, Promise<string>>();
function warm(id: Id) {
  const cached = gestures.get(id);
  if (cached) return cached;
  const image = new Image();
  image.src = "/helpers/" + id + "-act.webp";
  const ready = image
    .decode()
    .then(() => image.src)
    .catch(() => {
      gestures.delete(id);
      return "";
    });
  gestures.set(id, ready);
  return ready;
}

export function useReaction(id: Id, animate: boolean, featured: boolean, pinned: boolean, mood?: Mood) {
  const ref = useRef<HTMLSpanElement>(null);
  const perform = useRef<((cue: Cue) => void) | undefined>(undefined);
  const previous = useRef({ id, pinned, mood });
  useEffect(() => {
    const actor = ref.current;
    if (!actor || !animate || mood === "thinking" || mood === "trouble") return;
    // In the header, only the lead reacts to the whole button. Its friends
    // have their own hit areas and stay quiet when hidden on a phone.
    const hit = actor.matches(".helper-trio > :not(:nth-child(2))")
      ? actor
      : (actor.closest<HTMLElement>("button,[role=option]") ?? actor);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let disposed = false;
    let delay = 0;
    let request = 0;
    const play = async (cue: Cue) => {
      const ticket = ++request;
      const url = await warm(id);
      if (disposed || ticket !== request || !url || media.matches || !actor.isConnected) return;
      actor.style.setProperty("--gesture", 'url("' + url + '")');
      const replay = !!actor.dataset.reaction;
      actor.dataset.reaction = cue;
      if (replay) {
        // A second tap can replay the trick, even during its final frames.
        for (const animation of actor.getAnimations({ subtree: true })) {
          if (
            animation instanceof CSSAnimation &&
            animation.animationName.startsWith("crew-") &&
            animation.effect?.getComputedTiming().iterations === 1
          )
            animation.currentTime = 0;
        }
      }
    };
    perform.current = play;
    const cancel = () => window.clearTimeout(delay);
    const enter = (e: PointerEvent) => {
      if (e.pointerType === "touch" || actor.dataset.reaction || !actor.clientWidth) return;
      cancel();
      delay = window.setTimeout(() => void play("play"), 170);
    };
    const tap = () => {
      cancel();
      void play("play");
    };
    const finish = (event: AnimationEvent) => {
      if (event.animationName === "crew-sculpt") delete actor.dataset.reaction;
    };
    hit.addEventListener("pointerenter", enter);
    hit.addEventListener("pointerleave", cancel);
    hit.addEventListener("pointercancel", cancel);
    hit.addEventListener("click", tap);
    actor.addEventListener("animationend", finish);
    if (featured) void play("play");
    return () => {
      disposed = true;
      cancel();
      perform.current = undefined;
      delete actor.dataset.reaction;
      actor.style.removeProperty("--gesture");
      hit.removeEventListener("pointerenter", enter);
      hit.removeEventListener("pointerleave", cancel);
      hit.removeEventListener("pointercancel", cancel);
      hit.removeEventListener("click", tap);
      actor.removeEventListener("animationend", finish);
    };
  }, [id, animate, featured, mood]);
  useEffect(() => {
    const prior = previous.current;
    previous.current = { id, pinned, mood };
    if (prior.id !== id) return;
    if (pinned && !prior.pinned) perform.current?.("pin");
    else if (mood === "answered" && prior.mood === "thinking") perform.current?.("answer");
  }, [id, pinned, mood]);
  return ref;
}
