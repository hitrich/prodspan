"use client";

import { useEffect, useState } from "react";
import useSWRInfinite from "swr/infinite";
import { requestHeaders } from "../shared";

type Page<T> = { rows: T[]; cursor: string | null; headers: Headers };

export function useSearchTerm(input: string) {
  const [term, setTerm] = useState(input);
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(input), 180);
    return () => window.clearTimeout(timer);
  }, [input]);
  return input ? term.trim() : "";
}

// Cursors are opaque and scoped to the exact query. A filter change starts a
// different list, so an older response cannot replace the current results.
export function usePages<T extends { id: string }>(path: string | null) {
  const key = (index: number, previous: Page<T> | null) => {
    if (!path || (index && !previous?.cursor)) return null;
    if (!previous?.cursor) return path;
    return path + (path.includes("?") ? "&" : "?") + "cursor=" + encodeURIComponent(previous.cursor);
  };
  const pages = useSWRInfinite<Page<T>, Error, typeof key>(
    key,
    async (url: string) => {
      const response = await fetch(url, {
        headers: requestHeaders(),
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error("Could not load the requested records (" + response.status + ").");
      const rows: T[] = await response.json();
      return { rows, headers: response.headers, cursor: response.headers.get("X-Next-Cursor") };
    },
    { revalidateOnFocus: false, shouldRetryOnError: false, revalidateFirstPage: false },
  );
  const entries = new Map<string, T>();
  for (const page of pages.data ?? []) {
    for (const row of page.rows) if (!entries.has(row.id)) entries.set(row.id, row);
  }
  return {
    data: pages.data ? Array.from(entries.values()) : undefined,
    headers: pages.data?.[0]?.headers,
    loading: pages.isLoading,
    error: pages.error?.message ?? null,
    reload: () => {
      void pages.mutate();
    },
    more: !!pages.data?.at(-1)?.cursor,
    loadingMore: pages.isValidating,
    loadMore: () => void pages.setSize(pages.size + 1),
  };
}
