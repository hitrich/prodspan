"use client";
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import type { Id } from "./crew";

export type Insight = {
  /** Stable topic only. Never include a record ID, a query or user-entered text. */
  id: string;
  helper: Id;
  message: string;
  question: string;
  priority?: number;
  lens?: string;
  drawer?: boolean;
};

// A mounted screen contributes only while its condition holds. Keep the
// registry local to one workspace tree, including children rendered in portals.
function createRegistry() {
  const current = new Set<Insight>();
  const listeners = new Set<() => void>();
  let snapshot: Insight[] = [];
  function notify() {
    snapshot = [...current].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    for (const listener of listeners) listener();
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => snapshot,
    register(item: Insight) {
      current.add(item);
      notify();
      return () => {
        current.delete(item);
        notify();
      };
    },
  };
}

const Registry = createContext<ReturnType<typeof createRegistry> | null>(null);

export function InsightBoundary({ children }: { children: ReactNode }) {
  const [registry] = useState(createRegistry);
  return createElement(Registry.Provider, { value: registry }, children);
}

export function useInsight(insight: Insight | null) {
  const registry = useContext(Registry);
  const { id, helper, message, question, priority, lens, drawer } = insight ?? {};
  // Screen components pass literals. Depend only on their values so an
  // unrelated render or a live refresh cannot restart the suggestion timer.
  useEffect(() => {
    if (!registry || !id || !helper || !message || !question) return;
    return registry.register({ id, helper, message, question, priority, lens, drawer });
  }, [registry, id, helper, message, question, priority, lens, drawer]);
}

export function useInsights(): Insight[] {
  const registry = useContext(Registry);
  if (!registry) throw new Error("useInsights requires an InsightBoundary");
  return useSyncExternalStore(registry.subscribe, registry.snapshot, registry.snapshot);
}
