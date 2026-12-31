import { assistants, assistantIds, type AssistantId } from "@prodspan/domain/helpers";

// Presentation stays here. Expert and the picker share one source for each identity.
export const crew = {
  forge: {
    ...assistants.forge,
    gesture: "Tip Forge’s hard hat",
    follow: 0.29,
    accent: "#409bff",
  },
  bloom: {
    ...assistants.bloom,
    gesture: "Open Bloom’s petals",
    follow: 0.25,
    accent: "#f359b6",
  },
  pico: {
    ...assistants.pico,
    gesture: "Wiggle Pico’s ears",
    follow: 0.4,
    accent: "#8fcf28",
  },
  orbit: {
    ...assistants.orbit,
    gesture: "Swing Orbit’s moon",
    follow: 0.24,
    accent: "#aa76fc",
  },
  ember: {
    ...assistants.ember,
    gesture: "Fan Ember’s flame",
    follow: 0.35,
    accent: "#ff673c",
  },
  wisp: {
    ...assistants.wisp,
    gesture: "Make Wisp float",
    follow: 0.18,
    accent: "#23c5b8",
  },
  scout: {
    ...assistants.scout,
    gesture: "Perk up Scout’s ears",
    follow: 0.43,
    accent: "#ff8164",
  },
  regent: {
    ...assistants.regent,
    gesture: "Tip Regent’s crown",
    follow: 0.23,
    accent: "#527aff",
  },
  val: {
    ...assistants.val,
    gesture: "Make Val’s heart beat",
    follow: 0.28,
    accent: "#fb4b79",
  },
  volt: {
    ...assistants.volt,
    gesture: "Charge Volt’s bolt",
    follow: 0.52,
    accent: "#499efc",
  },
} as const;
export type Id = AssistantId;
export const ids = [...assistantIds];
export function suggested(path: string, drawer: string | null): Id {
  if (drawer?.startsWith("signal:") || path.startsWith("/issues/")) return "scout";
  if (drawer?.startsWith("issue:")) return "ember";
  if (drawer?.startsWith("surface:")) return "pico";
  const routes: Record<string, Id> = {
    "/signals": "scout",
    "/surfaces": "pico",
    "/strategy": "bloom",
    "/bets": "regent",
    "/competitors": "wisp",
    "/radar": "scout",
    "/pivot": "bloom",
    "/launch": "regent",
    "/briefing": "ember",
    "/ai/inbox": "val",
    "/sources": "forge",
    "/settings/ai": "forge",
    "/settings": "volt",
  };
  return path.startsWith("/rules") ? "volt" : (routes[path] ?? "orbit");
}
