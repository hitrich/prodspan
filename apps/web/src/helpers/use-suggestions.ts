"use client";

import { useEffect, useState } from "react";
import { useApp } from "../shared";
import { useInsights } from "./insights";
import {
  dismissForDay,
  dwellMs,
  maySuggest,
  offered,
  preferences,
  settleMs,
  type Preferences,
} from "./timing";

function read(key: string, fallback?: Preferences) {
  try {
    return preferences(localStorage.getItem(key), Date.now());
  } catch {
    return fallback ?? preferences(null, Date.now());
  }
}

function write(key: string, next: Preferences) {
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // The current tab still honors the preference when storage is unavailable.
  }
}

function occupied() {
  return (
    document.hidden ||
    !document.hasFocus() ||
    document.activeElement?.closest(
      "input,textarea,select,[contenteditable=true],[role=textbox],[role=combobox]",
    ) ||
    document.querySelector(
      'dialog:modal,[role=dialog][aria-modal=true],[role=menu]:not([hidden]),[role=listbox]:not([hidden]),[aria-expanded="true"][aria-haspopup="menu"]',
    )
  );
}

export function useSuggestions(key: string, quiet: boolean) {
  const { path, params, session } = useApp();
  const insights = useInsights();
  const [policy, update] = useState(() => read(key));
  const [offer, reveal] = useState<{ view: string; id: string }>();
  // View and message data stay in memory. A switch of entity, filter or page
  // must retire the previous offer even if the same rule is true on both.
  const view = path + "?" + params.toString();
  const blocked =
    !!session.read_only || params.has("copilot") || params.has("setup") || params.has("welcome");
  const relevant = insights.filter((item) => !!item.drawer === !!params.get("drawer"));
  const current =
    !blocked && !policy.muted && offer?.view === view
      ? relevant.find((item) => item.id === offer.id)
      : undefined;
  const target = relevant.find((item) => maySuggest(policy, item.id, Date.now()))?.id;

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== null && event.key !== key) return;
      update(read(key));
      reveal(undefined);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);

  useEffect(() => {
    if (offer && !current) reveal(undefined);
  }, [current, offer]);

  useEffect(() => {
    if (quiet || blocked || !target || current) return;
    let timer = 0;
    const eligibleAt = Date.now() + dwellMs;
    const tryShow = () => {
      if (occupied()) return;
      // Another tab may have shown a tip or changed the setting in the interim.
      const latest = read(key, policy);
      const now = Date.now();
      if (!maySuggest(latest, target, now)) return;
      const next = offered(latest, target, now);
      write(key, next);
      update(next);
      reveal({ view, id: target });
    };
    const schedule = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(tryShow, Math.max(settleMs, eligibleAt - Date.now()));
    };
    // React to quiet time, never the content of keystrokes or form fields.
    const events = ["focusin", "focusout", "keydown", "pointerdown", "scroll", "visibilitychange"];
    for (const event of events) document.addEventListener(event, schedule, { capture: true, passive: true });
    window.addEventListener("focus", schedule);
    schedule();
    return () => {
      window.clearTimeout(timer);
      for (const event of events) document.removeEventListener(event, schedule, true);
      window.removeEventListener("focus", schedule);
    };
  }, [quiet, blocked, key, policy, view, target, current]);

  function save(next: Preferences) {
    write(key, next);
    update(next);
    reveal(undefined);
  }
  return {
    tip: current,
    enabled: !policy.muted,
    toggle: () => save({ ...read(key, policy), muted: !policy.muted, quietUntil: 0 }),
    dismiss: () => save(dismissForDay(read(key, policy), Date.now())),
    consume: () => reveal(undefined),
  };
}
