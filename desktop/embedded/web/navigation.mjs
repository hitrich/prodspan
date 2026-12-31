import { useMemo, useSyncExternalStore } from "react";

// Chromium fires currententrychange for pushState, replaceState and back/forward.
// The same URL remains the source of truth for navigation, drawers and Copilot.
function subscribe(update) {
  window.navigation.addEventListener("currententrychange", update);
  return () => window.navigation.removeEventListener("currententrychange", update);
}

export function usePathname() {
  return useSyncExternalStore(subscribe, () => location.pathname);
}

export function useSearchParams() {
  const search = useSyncExternalStore(subscribe, () => location.search);
  return useMemo(() => new URLSearchParams(search), [search]);
}
