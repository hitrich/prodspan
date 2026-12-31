"use client";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import useSWR, { mutate } from "swr";
import { CircleAlert, X } from "lucide-react";
import { Spinner } from "@loreanai/chrome-ui";

export type Patch = Record<string, string | number | null>;
export type Session = {
  user: { id: string; email: string; full_name: string };
  activation_tier?: import("@prodspan/domain").WorkspaceActivationTier;
  workspaces: { workspace_id: string; name: string; slug: string; role: string }[];
  workspace_id: string;
  role: string;
  demo: boolean;
  read_only?: boolean;
  preferences?: { sprint_length_days: number | null; attention_arr_threshold_cents: number | null };
};
export type App = {
  path: string;
  params: URLSearchParams;
  go: (path: string, patch?: Patch) => void;
  setParams: (patch: Patch) => void;
  toast: (message: string) => void;
  ask: (prompt?: string, options?: { draft?: boolean; lens?: string }) => void;
  promptRequest?: { id: number; draft: boolean };
  prompt: string;
  betOrder: { current: readonly string[] };
  session: Session;
  share: () => void;
  openGuide: () => void;
  theme: string;
  toggleTheme: () => void;
  toggleDensity: () => void;
};
export const AppContext = createContext<App | null>(null);
export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error("Workspace missing");
  return value;
}
export function requestHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const headers: Record<string, string> = {};
  const csrf = document.cookie
    .split("; ")
    .find((c) => c.startsWith("prodspan_csrf="))
    ?.slice(14);
  if (csrf) headers["X-ProdSpan-CSRF"] = decodeURIComponent(csrf);
  const workspace = sessionStorage.getItem("prodspan.workspace");
  if (workspace) headers["X-ProdSpan-Workspace-Id"] = workspace;
  return headers;
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
  if (!path.startsWith("/v1/") || path.includes("\\")) throw new Error("Invalid API path");
  const verb = method ?? (body === undefined ? "GET" : "POST");
  const request = (timeout: number) =>
    fetch(path, {
      method: verb,
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
      headers: { ...requestHeaders(), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  // A stalled session check must not strand the user on the splash screen.
  // Retry only the idempotent profile read on network or timeout failures.
  const res =
    path === "/v1/auth/me" && verb === "GET"
      ? await request(4500).catch(() => request(4500))
      : await request(120000);
  const value = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/v1/auth/")) void mutate("/v1/auth/me");
    const msg = value?.detail ?? value?.message ?? value?.error?.message ?? value?.error;
    throw new ApiError(
      typeof msg === "string" ? msg : "Request failed (" + res.status + ")",
      res.status,
      value,
    );
  }
  return value as T;
}
export function useData<T>(path: string | null, keepPreviousData = false) {
  const {
    data,
    error,
    isLoading,
    isValidating,
    mutate: revalidate,
  } = useSWR<T, ApiError>(path, (key: string) => api<T>(key), {
    keepPreviousData,
    shouldRetryOnError: false,
    revalidateOnFocus: false,
    dedupingInterval: 1500,
  });
  const reload = useCallback(() => {
    void revalidate();
  }, [revalidate]);
  return {
    data,
    refreshing: isValidating,
    loading: isLoading,
    error: error?.message ?? null,
    status: error?.status,
    reload,
  };
}
export function refreshData() {
  return mutate((key) => typeof key === "string" && key.startsWith("/v1/") && !key.startsWith("/v1/auth/"));
}
const dollars = (compact: boolean) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 2,
    minimumFractionDigits: 0,
  });
const shortUSD = dollars(true),
  fullUSD = dollars(false),
  decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
export const money = (n: number) =>
  n != null && Number.isFinite(Number(n))
    ? (Math.abs(n) >= 1000 ? shortUSD : fullUSD).format(n).replace("K", "k")
    : "—";
export const num = (n: number) => (n != null && Number.isFinite(Number(n)) ? decimal.format(n) : "—");
export function timeAgo(date: string) {
  const sec = (Date.now() - new Date(date).getTime()) / 1000;
  if (!Number.isFinite(sec)) return "—";
  const abs = Math.abs(sec);
  if (abs < 60) return "Just now";
  const [n, unit] =
    abs < 3600 ? ([60, "m"] as const) : abs < 86400 ? ([3600, "h"] as const) : ([86400, "d"] as const);
  const t = Math.floor(abs / n) + unit;
  return sec < 0 ? "in " + t : t + " ago";
}
export function useMedia(query: string) {
  const [matches, set] = useState(() => typeof window !== "undefined" && matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const on = () => set(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return matches;
}
export function State({
  error,
  retry,
  children,
}: {
  error?: string | null;
  retry?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state" role={error ? "alert" : "status"}>
      {error ? (
        <>
          <CircleAlert />
          {error}
          {retry && (
            <button className="btn" onClick={retry}>
              Try again
            </button>
          )}
        </>
      ) : (
        (children ?? <Spinner />)
      )}
    </div>
  );
}
export function Dialog({
  title,
  titleActions,
  className,
  busy = false,
  close,
  children,
}: {
  title: string;
  titleActions?: ReactNode;
  className?: string;
  busy?: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const outside = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    const focus = dialog.querySelector<HTMLElement>(
      '[data-initial-focus], [role="radio"][aria-checked="true"]',
    );
    focus?.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-modal="true"
      aria-busy={busy || undefined}
      aria-label={title}
      className={"ps-dialog" + (className ? " " + className : "")}
      onPointerDown={(e) => {
        outside.current =
          e.target === e.currentTarget &&
          !(CSS.supports("selector(select:open)") && e.currentTarget.querySelector("select:open"));
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (!busy && outside.current && e.target === e.currentTarget) close();
        outside.current = false;
      }}
    >
      <div>
        <div className="between">
          <h2>{title}</h2>
          {titleActions}
          <button
            type="button"
            className="icon-btn"
            aria-label="Close dialog"
            disabled={busy}
            onClick={close}
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
