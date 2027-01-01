"use client";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
  useImperativeHandle,
  type CSSProperties,
  type ComponentProps,
  type ReactElement,
  type Ref,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import useSWR, { mutate } from "swr";
import type { WorkspaceActivationTier } from "@prodspan/domain";
import { useQueryState } from "nuqs";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { Avatar, Button, ChromeProvider, CommandPalette, KeyHint, Spinner } from "@prodspan/ui";
import { Tooltip } from "@loreanai/chrome-ui";
import {
  Activity,
  Bookmark,
  Compass,
  House,
  Check,
  ChevronDown,
  ChevronLeft,
  Clipboard,
  Database,
  Eye,
  EyeOff,
  FileText,
  Flag,
  Inbox,
  KeyRound,
  Keyboard,
  Layers,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelLeftDashed,
  Plug,
  RadioTower,
  Radar as RadarIcon,
  GitFork,
  Rocket,
  Search,
  Settings2,
  ShieldCheck,
  MessagesSquare,
  MessageCircle,
  Sun,
  Target,
  Text,
  X,
} from "lucide-react";
import {
  api,
  requestHeaders,
  AppContext,
  Dialog,
  useApp,
  useData,
  useMedia,
  type Patch,
  type Session,
} from "./shared";
import { absoluteRange, destination, patched, expandedIssue, viewPatch, allowLetters } from "./core/url";
import { Overview, Surfaces } from "./core/overview";
import { EvidenceDrawer, IssuePage } from "./core/evidence";
import { Signals } from "./core/signals";
import { Settings, Sources } from "./core/settings";
import { TimeRangePicker } from "./core/time";
import type { Connection, SavedView } from "./core/models";
import dynamic from "next/dynamic";
import { Brand, WorkspaceBrand } from "./brand";
import { HelpersProvider, HelpersTrigger, HelperSuggestion, WelcomeCrew } from "./helpers/companions";
import { WorkspaceGuide, Portrait, useGuide } from "./onboarding";
import { JourneyProvider, ResumeSetup, canSetUp } from "./journey-choice";
import { PageDirectory } from "./page-directory";
import { Shortcuts, LinkBuilder } from "./workspace-tools";
import { CommandPreview } from "./workspace-tools.preview";
import { Guidance } from "./guidance";
import { connectTeam, desktop } from "./desktop";
import "./product/product.css";

function OpeningPage(): ReactElement {
  const path = usePathname();
  const route = links.find((item) => item.path === (path.startsWith("/rules/") ? "/rules" : path));
  const title = route?.title ?? "Workspace";
  return (
    <div role="status" aria-label={"Opening " + title} className="route-opening">
      <CommandPreview id={route?.path ?? path} label={title} section="Opening" current={false} />
    </div>
  );
}

// Warm the same code used for navigation. No page is mounted and no data is requested here.
const destinations = {
  "/bets": () => import("./product/bets").then((m) => m.Bets),
  "/briefing": () => import("./product/briefing").then((m) => m.Briefing),
  "/competitors": () => import("./product/competitors").then((m) => m.Competitors),
  "/settings/ai": () => import("./product/connections").then((m) => m.Connections),
  "/ai/inbox": () => import("./product/inbox").then((m) => m.Inbox),
  "/radar": () => import("./product/radar").then((m) => m.Radar),
  "/pivot": () => import("./product/pivot").then((m) => m.Pivot),
  "/launch": () => import("./product/launch").then((m) => m.Launch),
  "/rules": () => import("./product/rules").then((m) => m.Rules),
  "/strategy": () => import("./product/strategy").then((m) => m.Strategy),
};
function prepareDestination(link: HTMLAnchorElement) {
  const path = link.pathname;
  if (!Object.hasOwn(destinations, path) || path === location.pathname) return;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;
  // Crossing the rail on the way to another control should not fetch all its pages.
  window.setTimeout(() => {
    if (link.isConnected && link.matches(":hover,:focus-visible")) {
      void destinations[path as keyof typeof destinations]().catch(() => {
        /* Navigation can retry. */
      });
    }
  }, 80);
}
const Bets = dynamic(destinations["/bets"], { loading: OpeningPage });
const Briefing = dynamic(destinations["/briefing"], { loading: OpeningPage });
const Competitors = dynamic(destinations["/competitors"], { loading: OpeningPage });
const Connections = dynamic(destinations["/settings/ai"], { loading: OpeningPage });
const AiInbox = dynamic(destinations["/ai/inbox"], { loading: OpeningPage });
const IdeaRadar = dynamic(destinations["/radar"], { loading: OpeningPage });
const Pivot = dynamic(destinations["/pivot"], { loading: OpeningPage });
const Launch = dynamic(destinations["/launch"], { loading: OpeningPage });
const Rules = dynamic(destinations["/rules"], { loading: OpeningPage });
const Strategy = dynamic(destinations["/strategy"], { loading: OpeningPage });
const Copilot = dynamic(() => import("./product/copilot").then((m) => m.Copilot), {
  loading: () => (
    <div role="status" aria-label="Opening expert" className="empty-state opening-page">
      <Spinner />
    </div>
  ),
});
const GetStarted = dynamic(() => import("./journey").then((m) => m.GetStarted), {
  loading: () => (
    <div className="empty-state" role="status">
      <Spinner />
      Opening setup…
    </div>
  ),
});
const BuildStart = dynamic(() => import("./product/build-start").then((m) => m.BuildStart));
const InstrumentationGuide = dynamic(() =>
  import("./core/instrumentation").then((m) => m.InstrumentationGuide),
);

const links = [
  { title: "Overview", path: "/overview", icon: House, key: "o", component: Overview },
  { title: "Surfaces", path: "/surfaces", icon: Layers, key: "u", component: Surfaces },
  { title: "Signals", path: "/signals", icon: Activity, key: "s", component: Signals },
  { title: "Strategy", path: "/strategy", icon: Target, key: "t", component: Strategy },
  { title: "Bets", path: "/bets", icon: Flag, key: "b", component: Bets },
  { title: "Competitors", path: "/competitors", icon: RadioTower, key: "c", component: Competitors },
  { title: "Check rules", path: "/rules", icon: ShieldCheck, key: "r", component: Rules },
  { title: "Briefing", path: "/briefing", icon: FileText, key: "e", component: Briefing },
  { title: "Idea Radar", path: "/radar", icon: RadarIcon, key: "i", component: IdeaRadar },
  { title: "Pivot Studio", path: "/pivot", icon: GitFork, key: "p", component: Pivot },
  { title: "Launch", path: "/launch", icon: Rocket, key: "l", component: Launch },
  { title: "AI inbox", path: "/ai/inbox", icon: Inbox, key: "a", component: AiInbox },
  { title: "AI connections", path: "/settings/ai", icon: Plug, key: ",", component: Connections },
  { title: "Data sources", path: "/sources", icon: Database, key: "", component: Sources },
  { title: "Settings", path: "/settings", icon: Settings2, key: "", component: Settings },
];
// Use product tasks in search, including the pages outside the current navigation.
const pagePurpose: Record<string, string> = {
  "/overview": "Find what needs attention",
  "/surfaces": "Compare product health",
  "/signals": "Investigate customer problems",
  "/strategy": "Map opportunities to outcomes",
  "/bets": "Track delivery and results",
  "/competitors": "Compare offers and pricing",
  "/rules": "Set up alerts",
  "/briefing": "Read and share reports",
  "/radar": "Test customer demand",
  "/pivot": "Decide what to change",
  "/launch": "Plan campaigns and clips",
  "/ai/inbox": "Review suggested changes",
  "/settings/ai": desktop ? "Connect your local CLI or model" : "Connect a model or agent",
  "/sources": "Import feedback and usage",
  "/settings": "Manage members and access",
};

function Login({ refresh, theme }: { refresh: () => void; theme: string }) {
  const still =
    useMedia("(prefers-reduced-motion: reduce)") || localStorage.getItem("prodspan.helpers.still") === "true";
  const options = useData<{ signup: boolean; oidc: boolean }>("/v1/auth/options");
  const [visible, show] = useState(false);
  const [signup, setSignup] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      sessionStorage.removeItem("prodspan.workspace");
      await api("/v1/auth/" + (signup ? "register" : "login"), data);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="auth">
      <div className="auth-layout">
        <aside className="auth-art" aria-hidden="true">
          <Portrait id={signup ? "bloom" : "orbit"} still={still} />
        </aside>
        <form onSubmit={submit} className="stack" aria-busy={busy}>
          <Brand still={still} />
          <div className="auth-title" key={signup ? "register" : "login"}>
            <h1>{signup ? "Create workspace" : "Sign in"}</h1>
            <p>
              {signup ? "You’ll be the owner of this workspace." : "Use your workspace email to continue."}
            </p>
          </div>
          {signup && (
            <>
              <label>
                Your name
                <input
                  name="name"
                  className="field"
                  required
                  maxLength={160}
                  pattern=".*\S.*"
                  title="Enter your name"
                  autoComplete="name"
                />
              </label>
              <label>
                Workspace name
                <input
                  name="workspace_name"
                  className="field"
                  required
                  maxLength={120}
                  pattern=".*\S.*"
                  title="Enter a workspace name"
                  autoComplete="organization"
                />
              </label>
            </>
          )}
          <label>
            Email
            <input
              name="email"
              type="email"
              className="field"
              autoComplete="username"
              spellCheck={false}
              autoCapitalize="none"
              required
            />
          </label>
          <div>
            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input
                className="field"
                id="password"
                name="password"
                type={visible ? "text" : "password"}
                minLength={signup ? 12 : 1}
                maxLength={512}
                spellCheck={false}
                autoCapitalize="none"
                autoComplete={signup ? "new-password" : "current-password"}
                required
                aria-describedby={signup ? "password-hint" : undefined}
              />
              <button
                className="icon-btn"
                type="button"
                aria-label={visible ? "Hide password" : "Show password"}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => show(!visible)}
              >
                <span className="state-icons" aria-hidden="true" data-alternate={visible}>
                  <Eye />
                  <EyeOff />
                </span>
              </button>
            </div>
            {signup && (
              <small id="password-hint" className="muted">
                Use at least 12 characters.
                <Check size={14} aria-hidden="true" />
              </small>
            )}
          </div>
          {error && (
            <p className="loss" role="alert">
              {error}
            </p>
          )}
          <Button
            className="auth-submit"
            type="submit"
            loading={busy}
            finish={theme === "dark" ? "polished" : "smoked"}
          >
            {signup ? "Create workspace" : "Sign in"}
          </Button>
          {options.data?.oidc && (
            <a className="btn" href="/v1/auth/oidc">
              <KeyRound size={16} aria-hidden="true" />
              Continue with SSO
            </a>
          )}
          {(options.data?.signup || signup) && (
            <button
              className="btn ghost"
              disabled={busy}
              type="button"
              onClick={(e) => {
                const form = e.currentTarget.form;
                show(false);
                const password = form?.querySelector<HTMLInputElement>("#password");
                if (password) password.value = "";
                setError("");
                setSignup(!signup);
                requestAnimationFrame(() => form?.querySelector<HTMLInputElement>("input")?.focus());
              }}
            >
              {signup ? "Back to sign in" : "Create workspace"}
            </button>
          )}
          {options.error && (
            <button type="button" className="btn ghost" onClick={options.reload}>
              Retry sign-in options
            </button>
          )}
        </form>
      </div>
    </main>
  );
}
export default function Workspace() {
  const auth = useData<Session>("/v1/auth/me");
  const sample = useSearchParams().get("sample");
  const demoChoice =
    auth.data?.demo && sample ? auth.data.workspaces.find((w) => w.slug === sample) : undefined;
  const switching = demoChoice && demoChoice.workspace_id !== auth.data?.workspace_id;
  useEffect(() => {
    if (!switching) return;
    // Mount a fresh data cache before rendering any tenant-bound content.
    sessionStorage.setItem("prodspan.workspace", demoChoice.workspace_id);
    location.reload();
  }, [switching, demoChoice]);
  const [theme, setTheme] = useState("dark");
  useEffect(() => setTheme(document.documentElement.dataset.theme || "dark"), []);
  const thaw = useRef(0);
  useEffect(
    () => () => {
      cancelAnimationFrame(thaw.current);
      delete document.documentElement.dataset.switching;
    },
    [],
  );
  function toggleTheme() {
    // Suppress color interpolation for a single paint, including portaled menus.
    const root = document.documentElement;
    cancelAnimationFrame(thaw.current);
    root.dataset.switching = "";
    void root.offsetHeight;
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("prodspan.theme", next);
    setTheme(next);
    thaw.current = requestAnimationFrame(() => {
      void root.offsetHeight;
      thaw.current = requestAnimationFrame(() => delete root.dataset.switching);
    });
    const url = new URL(location.href);
    if (url.searchParams.has("theme")) {
      url.searchParams.set("theme", next);
      history.replaceState(null, "", url);
    }
  }
  return (
    <MotionConfig reducedMotion="user">
      <ChromeProvider theme={theme === "dark" ? "ink" : "satin"} className="prodspan">
        {!desktop && (auth.status === 401 || auth.status === 403) ? (
          <Login refresh={auth.reload} theme={theme} />
        ) : auth.data && !switching ? (
          <Tooltip.Provider delayDuration={220} skipDelayDuration={280}>
            <Shell session={auth.data} theme={theme} toggleTheme={toggleTheme} />
          </Tooltip.Provider>
        ) : auth.error ? (
          <main className="boot auth-error">
            <Brand still />
            <WelcomeCrew />
            <h1>Can’t open your workspace</h1>
            <p role="alert">
              {desktop
                ? "Try opening your workspace again. If the problem continues, quit ProdSpan and reopen it."
                : auth.status
                  ? auth.error
                  : "Check your connection and make sure the ProdSpan server is running."}
            </p>
            <button className="btn primary" disabled={auth.refreshing} onClick={auth.reload}>
              {auth.refreshing ? (desktop ? "Opening…" : "Connecting…") : "Try again"}
            </button>
          </main>
        ) : (
          <div className="boot" aria-label="Loading workspace">
            <Brand still />
            <Spinner />
            <a href="" className="btn boot-retry">
              Reload workspace
            </a>
          </div>
        )}
      </ChromeProvider>
    </MotionConfig>
  );
}
type PaletteController = { open: boolean; setOpen: (value: boolean) => void };
/** Keep rapid typing, opening and closing the palette independent of the workspace and its charts. */
function WorkspacePalette({
  ref,
  ...props
}: Omit<ComponentProps<typeof CommandPalette>, "ref" | "open" | "onOpenChange"> & {
  ref: Ref<PaletteController>;
}) {
  const [open, setOpen] = useState(false);
  useImperativeHandle(ref, () => ({ open, setOpen }), [open]);
  return <CommandPalette {...props} open={open} onOpenChange={setOpen} />;
}
const tiers = [
  { id: "core_pulse", label: "Core pulse", paths: ["/overview", "/signals", "/ai/inbox", "/briefing"] },
  {
    id: "growth_strategy",
    label: "Growth strategy",
    paths: ["/surfaces", "/strategy", "/competitors", "/rules"],
  },
  { id: "full_lifecycle", label: "Full lifecycle", paths: ["/radar", "/pivot", "/launch", "/settings/ai"] },
] as const;
function Shell({
  session,
  theme,
  toggleTheme,
}: {
  session: Session;
  theme: string;
  toggleTheme: () => void;
}) {
  const path = usePathname(),
    query = useSearchParams();
  const params = useMemo(() => new URLSearchParams(query.toString()), [query]);
  const guide = useGuide(session, path, params);
  const [density, writeDensity] = useQueryState("density");
  const palette = useRef<PaletteController>(null);
  const betOrder = useRef<readonly string[]>([]);
  const [browsing, setBrowsing] = useState(false),
    [help, setHelp] = useState(false),
    [menu, setMenu] = useState(""),
    [toastMessage, toast] = useState(""),
    [prompt, setPrompt] = useState(""),
    [promptRequest, setPromptRequest] = useState<{ id: number; draft: boolean }>(),
    [builder, setBuilder] = useState(false),
    [letters, setLetters] = useState(allowLetters),
    [manualLink, setManualLink] = useState("");
  const [mobileNav, setMobileNav] = useState(false),
    [rail, setRail] = useState<boolean | null>(() => {
      if (typeof window === "undefined") return null;
      const cached = localStorage.getItem("prodspan.rail");
      return cached === null ? null : cached === "true";
    });
  const narrow = useMedia("(max-width: 1199px)"),
    phone = useMedia("(max-width: 760px)"),
    dual = useMedia("(min-width: 1600px)");
  const main = useRef<HTMLElement>(null);
  const railButton = useRef<HTMLButtonElement>(null);
  const expertReturn = useRef<HTMLElement | null>(null);
  const modalPanel = useMedia("(max-width: 1023px)");
  const route = links.find((l) => l.path === (path.startsWith("/rules/") ? "/rules" : path));
  const issue = path.startsWith("/issues/");
  const setupPage = path === "/get-started";
  const Page = setupPage ? GetStarted : issue ? IssuePage : route?.component;
  const name = setupPage ? "Product setup" : issue ? "Issue details" : (route?.title ?? "Page not found");
  const workspace =
    session.workspaces.find((w) => w.workspace_id === session.workspace_id) ?? session.workspaces[0];
  const drawer = params.get("drawer") ?? "",
    evidence = /^(issue|surface|signal|trace|calibration):/.test(drawer);
  const showExpert = ["1", "open"].includes(params.get("copilot") ?? ""),
    showEvidence = evidence && (dual || !showExpert);
  const docked = useMedia("(min-width: 1440px)") && showExpert;
  const preferred = params.get("cw");
  const expertWidth =
    dual && evidence ? 440 : preferred === "compact" ? 400 : preferred === "wide" ? 600 : 440;
  const compact =
    !phone && ((dual && showExpert && evidence) || (rail ?? (narrow || showEvidence || docked)));
  const [time, setTime] = useState(false);
  const views = useData<SavedView[]>("/v1/views");
  const connections = useData<Connection[]>(menu === "workspace" ? "/v1/ai/connections" : null);
  const { data: pending = 0 } = useSWR(
    "/v1/ai/mutations?status=proposed&limit=1",
    async (path: string) => {
      const response = await fetch(path, {
        headers: requestHeaders(),
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw Error("Could not read the review count");
      await response.json();
      return Number(response.headers.get("X-Total-Count") || 0);
    },
    { shouldRetryOnError: false, revalidateOnFocus: false },
  );
  const online = connections.data?.find((c) => c.status === "connected");
  const reduced = useReducedMotion();
  // A drill-down leaves the scrolled main pane, while the rail and document stay put.
  // Browser Back can restore the relevant row without writing workspace data to storage.
  const returnPoint = useRef<{ url: string; offset: number } | null>(null);
  const lastPath = useRef(path);
  useLayoutEffect(() => {
    const pane = main.current;
    if (lastPath.current === path || !pane) return;
    lastPath.current = path;
    const origin = returnPoint.current;
    const returning = origin?.url === location.pathname + location.search;
    const page = pane.querySelector<HTMLElement>(".page");
    if (!page) return;
    page.dataset.arrival = returning ? "return" : "open";
    if (!returning) {
      pane.scrollTop = 0;
      return;
    }
    returnPoint.current = null;
    const offset = origin.offset;
    pane.scrollTop = offset;
    if (pane.scrollTop >= offset - 1) return;
    // Restore once deferred rows have filled the pane. Yield to any manual navigation.
    const size = new ResizeObserver(() => {
      pane.scrollTop = offset;
      if (pane.scrollTop >= offset - 1) stop();
    });
    const interactions = ["wheel", "pointerdown", "keydown"] as const;
    const timeout = window.setTimeout(stop, 1400);
    function stop() {
      size.disconnect();
      window.clearTimeout(timeout);
      for (const type of interactions) window.removeEventListener(type, stop, true);
    }
    for (const type of interactions) window.addEventListener(type, stop, true);
    size.observe(page);
    return stop;
  }, [path]);
  const go = useCallback((href: string, patch: Patch = {}) => {
    const target = destination(href, new URLSearchParams(location.search), patch);
    if (href !== location.pathname) {
      returnPoint.current = {
        url: location.pathname + location.search,
        offset: main.current?.scrollTop ?? 0,
      };
    }
    window.history.pushState(null, "", target);
    setBrowsing(false);
    setMenu("");
    setTime(false);
    palette.current?.setOpen(false);
    setMobileNav(false);
    main.current?.scrollTo(0, 0);
  }, []);
  const setParams = useCallback((patch: Patch) => {
    const next = patched(new URLSearchParams(location.search), patch);
    if (typeof patch.drawer === "string" && patch.copilot === undefined && window.innerWidth < 1600)
      next.delete("copilot");
    const url = location.pathname + (next.size ? "?" + next : "");
    if (url === location.pathname + location.search) return;
    if (patch.drawer && !new URLSearchParams(location.search).has("drawer"))
      window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }, []);
  const ask = useCallback(
    (q = "", options?: { draft?: boolean; lens?: string }) => {
      if (!new URLSearchParams(location.search).has("copilot")) {
        const source = document.activeElement;
        expertReturn.current = source?.closest(".helper-dialog")
          ? document.querySelector<HTMLElement>(".helpers-trigger")
          : source instanceof HTMLElement
            ? source
            : null;
      }
      setMobileNav(false);
      setPrompt(q);
      setPromptRequest(q || options?.draft ? { id: Date.now(), draft: options?.draft ?? false } : undefined);
      setParams({ copilot: 1, ...(options?.lens ? { lens: options.lens } : {}) });
    },
    [setParams],
  );
  useEffect(() => {
    if (!showExpert) {
      setPrompt("");
      setPromptRequest(undefined);
    }
    if (!showExpert && expertReturn.current) {
      const previous = expertReturn.current;
      expertReturn.current = null;
      if (previous.isConnected) previous.focus({ preventScroll: true });
    }
  }, [showExpert]);
  useEffect(() => {
    if (!phone && mobileNav) setMobileNav(false);
    if (!mobileNav || !phone) return;
    document.querySelector<HTMLButtonElement>(".rail-logo button")?.focus();
    const trigger = railButton.current;
    return () => trigger?.focus({ preventScroll: true });
  }, [mobileNav, phone]);
  // The rail can outgrow short windows. Keep the selected page in the scroll
  // region after a keyboard jump as well as when the phone drawer reopens.
  useEffect(() => {
    if (phone && !mobileNav) return;
    const nav = document.querySelector<HTMLElement>(".rail nav");
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !current) return;
    const active = current.getBoundingClientRect(),
      box = nav.getBoundingClientRect();
    if (active.bottom > box.bottom) nav.scrollTop += active.bottom - box.bottom + 4;
    else if (active.top < box.top) nav.scrollTop -= box.top - active.top + 34;
  }, [phone, mobileNav, path, compact]);
  const pinsKey = "prodspan.pins." + session.workspace_id;
  const initialized = useRef(false);
  useEffect(() => {
    const pin = params.get("pin");
    if (!initialized.current && !params.size && !pin) {
      const stored = sessionStorage.getItem(pinsKey);
      if (stored) setParams({ pin: stored });
    } else if (pin) sessionStorage.setItem(pinsKey, pin);
    else sessionStorage.removeItem(pinsKey);
    initialized.current = true;
  }, [params, pinsKey, setParams]);
  const restored = useRef("");
  useEffect(() => {
    const id = params.get("view");
    if (!id) {
      restored.current = "";
      return;
    }
    if (!["/signals", "/surfaces"].includes(path) || !views.data || restored.current === id) return;
    const saved = views.data.find((v) => v.route === path && (v.id === id || v.name === id));
    restored.current = id;
    if (!saved) {
      toast("This saved view is unavailable.");
      return;
    }
    if (!params.has("q") && !params.has("mode") && !params.has("sort"))
      setParams({ ...viewPatch(saved), ...Object.fromEntries(params) });
  }, [path, params, setParams, views.data]);
  const toggleExpert = () => (showExpert ? setParams({ copilot: null }) : ask());
  const toggleDensity = () => {
    const next = document.documentElement.dataset.density === "brief" ? "compact" : "brief";
    document.documentElement.dataset.density = next;
    localStorage.setItem("prodspan.density", next);
    void writeDensity(next);
  };
  function toggleRail() {
    if (phone) setMobileNav((v) => !v);
    else {
      localStorage.setItem("prodspan.rail", String(!compact));
      const switchFocus =
        document.activeElement === railButton.current ||
        !!document.activeElement?.closest(".rail-logo button");
      setRail(!compact);
      if (switchFocus)
        requestAnimationFrame(() => {
          const trigger = compact
            ? document.querySelector<HTMLButtonElement>(".rail-logo button")
            : railButton.current;
          trigger?.focus({ preventScroll: true });
        });
    }
  }
  async function share() {
    if (desktop) return setBuilder(true);
    const url = new URL(location.href);
    const frozen = patched(url.searchParams, {
      ...absoluteRange(url.searchParams),
      live: 0,
      density: document.documentElement.dataset.density ?? "compact",
    });
    url.search = frozen.toString();
    try {
      await navigator.clipboard.writeText(url.href);
      toast("Link copied with exact dates");
    } catch {
      setManualLink(url.href);
    }
  }
  useEffect(() => {
    document.documentElement.dataset.density =
      density === "brief" || (!density && localStorage.getItem("prodspan.density") === "brief")
        ? "brief"
        : "compact";
  }, [density]);
  useEffect(() => {
    document.title = name + " · ProdSpan";
  }, [name]);
  useEffect(() => {
    if (!toastMessage) return;
    const id = setTimeout(() => toast(""), 3600);
    return () => clearTimeout(id);
  }, [toastMessage]);
  useEffect(() => {
    if (!menu) return;
    const root = document.querySelector('[data-menu="' + menu + '"]');
    const click = (event: PointerEvent | FocusEvent) => {
      if (!root?.contains(event.target as Node)) setMenu("");
    };
    window.addEventListener("pointerdown", click);
    window.addEventListener("focusin", click);
    return () => {
      window.removeEventListener("pointerdown", click);
      window.removeEventListener("focusin", click);
    };
  }, [menu]);
  const chord = useRef<{ key: string; timer: number; scope: HTMLElement | null }>({
    key: "",
    timer: 0,
    scope: null,
  });
  // Key hints belong to the rail or open directory. Leave the charts and page
  // context alone while a two-key shortcut is waiting for its second key.
  const cancelChord = useCallback(() => {
    if (!chord.current.key) return;
    window.clearTimeout(chord.current.timer);
    chord.current.scope?.removeAttribute("data-routing");
    chord.current = { key: "", timer: 0, scope: null };
  }, []);
  useEffect(() => {
    window.addEventListener("pointerdown", cancelChord);
    window.addEventListener("blur", cancelChord);
    return () => {
      window.removeEventListener("pointerdown", cancelChord);
      window.removeEventListener("blur", cancelChord);
      cancelChord();
    };
  }, [cancelChord]);
  useEffect(() => {
    const hotkeys = (e: KeyboardEvent) => {
      const last = chord.current.key;
      if (!e.repeat) cancelChord();
      if (e.defaultPrevented || e.isComposing) return;
      const k = e.key.toLowerCase(),
        cmd = e.ctrlKey || e.metaKey;
      const target = e.target as HTMLElement;
      const typing = target?.closest("input,textarea,select,[contenteditable=true],[role=combobox]");
      const directory = target.closest<HTMLElement>(".page-browser");
      if (directory) {
        if (e.repeat || !letters || cmd || e.altKey || !/^[a-z,]$/.test(k) || (k !== "g" && last !== "g"))
          return;
      } else if (document.querySelector("dialog:modal")) return;
      if (k === "escape") {
        if (typing && CSS.supports("selector(select:open)") && target.closest("select:open")) return;
        if (
          palette.current?.open ||
          document.querySelector("dialog:modal, [role=dialog][aria-modal=true]:not(.expert-panel)")
        )
          return;
        if (menu) dismissMenu();
        else if (time) setTime(false);
        else if (mobileNav) setMobileNav(false);
        else if (typing) target.blur();
        else if (showEvidence) setParams({ drawer: null, tab: null });
        else if (showExpert) setParams({ copilot: null });
        else return;
        e.preventDefault();
        return;
      }
      if (cmd && k === "k") {
        if (menu) dismissMenu();
        e.preventDefault();
        palette.current?.setOpen(!palette.current.open);
        return;
      }
      if (palette.current?.open || help) return;
      if (cmd && k === "j") {
        e.preventDefault();
        toggleExpert();
        return;
      }
      if (cmd && e.shiftKey && k === "d") {
        e.preventDefault();
        setBuilder(true);
        return;
      }
      if (cmd && e.shiftKey && k === "c") {
        e.preventDefault();
        void share();
        return;
      }
      if (e.ctrlKey && e.shiftKey && k === "f") {
        e.preventDefault();
        setParams({ q: null });
        return;
      }
      if (
        (!directory && (menu || mobileNav)) ||
        typing ||
        cmd ||
        e.altKey ||
        e.repeat ||
        (!letters && k !== "?")
      )
        return;
      if (last === "g") {
        const next = links.find((l) => l.key === k);
        if (next) {
          go(next.path);
          e.preventDefault();
        }
        return;
      }
      if (last === "d" && k === "t") {
        toggleDensity();
        return;
      }
      if (k === "g" || k === "d") {
        const scope = k === "g" ? (directory ?? document.getElementById("workspace-navigation")) : null;
        scope?.setAttribute("data-routing", "");
        chord.current = { key: k, timer: window.setTimeout(cancelChord, scope ? 1500 : 800), scope };
        return;
      }
      if (k === "?") setHelp(true);
      else if (k === "<" || k === ">") {
        const { from, to } = absoluteRange(params),
          a = Date.parse(from),
          b = Date.parse(to),
          offset = (k === "<" ? -1 : 1) * (b - a);
        if (b > a && Math.abs(b + offset) < 8640000000000000 && Math.abs(a + offset) < 8640000000000000)
          setParams({
            from: new Date(a + offset).toISOString(),
            to: new Date(b + offset).toISOString(),
            live: 0,
          });
      } else if (k === "[") toggleRail();
      else if (k === "t") setTime((v) => !v);
      else if (k === "/" || (k === "f" && e.shiftKey)) {
        if (path !== "/signals") go("/signals");
        setTimeout(() => document.querySelector<HTMLInputElement>("#signal-query")?.focus(), 90);
      } else if (k === "f" && drawer.startsWith("issue:"))
        go("/issues/" + drawer.slice(6), expandedIssue(params, path));
      else if (k === "c") void share();
      else if (k === "e" && path !== "/signals" && !target.closest(".drawer,.feed-row,.full-issue")) ask();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", hotkeys);
    return () => window.removeEventListener("keydown", hotkeys);
  });
  const toggleMenu = (id: string) => setMenu((prev) => (prev === id ? "" : id));
  function dismissMenu() {
    document
      .querySelector<HTMLButtonElement>('[data-menu="' + menu + '"] > button')
      ?.focus({ preventScroll: true });
    setMenu("");
  }
  function navigateMenu(e: ReactKeyboardEvent<HTMLDivElement>) {
    const element = e.currentTarget;
    if (e.altKey || e.metaKey || e.ctrlKey || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key))
      return;
    if (!menu && ["Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const key = e.key;
    const move = () => {
      const items = Array.from(element.querySelectorAll<HTMLButtonElement>(".popup button:enabled"));
      const index = items.findIndex((item) => item === document.activeElement);
      const next =
        key === "Home"
          ? 0
          : key === "End" || (index === -1 && key === "ArrowUp")
            ? items.length - 1
            : (index + (key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    };
    if (menu !== element.dataset.menu) {
      setMenu(element.dataset.menu || "");
      requestAnimationFrame(move);
    } else move();
  }
  useEffect(() => {
    setMenu("");
  }, [phone, compact]);
  const workspaceMenu = (
    <div className="rail-menu" data-menu="workspace" onKeyDown={navigateMenu}>
      <button
        className="workspace-switch"
        aria-label={compact ? "Select workspace" : undefined}
        title="Select workspace"
        aria-expanded={menu === "workspace"}
        aria-controls={menu === "workspace" ? "workspace-list" : undefined}
        onClick={() => toggleMenu("workspace")}
      >
        <span className="workspace-logo" aria-hidden="true">
          {workspace?.name.charAt(0)}
        </span>
        <b>{workspace?.name}</b>
        <ChevronDown />
      </button>
      {menu === "workspace" && (
        <div className="popup" id="workspace-list" role="group" aria-label="Workspaces">
          <strong>Workspaces</strong>
          {session.workspaces.map((w) => (
            <button
              key={w.workspace_id}
              aria-current={w.workspace_id === session.workspace_id ? "true" : undefined}
              onClick={() => {
                if (w.workspace_id === session.workspace_id) dismissMenu();
                else {
                  sessionStorage.setItem("prodspan.workspace", w.workspace_id);
                  location.assign(
                    session.demo ? "/overview?sample=" + encodeURIComponent(w.slug) : "/overview",
                  );
                }
              }}
            >
              <span className="workspace-logo" aria-hidden="true">
                {w.name.charAt(0)}
              </span>
              <span className="workspace-name">
                <b>{w.name}</b>
                <small>{session.demo ? "Sample workspace" : w.role.replaceAll("_", " ")}</small>
              </span>
              {w.workspace_id === session.workspace_id && <Check />}
            </button>
          ))}
          <button className="workspace-ai" onClick={() => go("/settings/ai")}>
            <Plug />
            AI connections
            {online && <small className="win">Connected</small>}
          </button>
          <button onClick={() => go("/settings")}>
            <Settings2 />
            Workspace settings
          </button>
        </div>
      )}
    </div>
  );
  const personalKey = "prodspan.tier." + session.workspace_id + "." + session.user.id;
  const shared = session.role === "owner" && !session.read_only;
  const [personalTier, setPersonalTier] = useState(() =>
    typeof window !== "undefined" ? sessionStorage.getItem(personalKey) : null,
  );
  const [savingTier, saveTier] = useState(false);
  const tier =
    (!shared && tiers.find((t) => t.id === personalTier)?.id) || session.activation_tier || "core_pulse";
  const level = tiers.findIndex((t) => t.id === tier);
  const currentSection = route?.path === "/bets" ? "/strategy" : route?.path;
  const hidden = tiers.findIndex((t) => t.paths.some((p) => p === currentSection));
  async function activate(id: WorkspaceActivationTier) {
    if (savingTier || tier === id) return;
    saveTier(true);
    try {
      if (shared) {
        await api("/v1/workspaces/" + session.workspace_id, { activation_tier: id }, "PATCH");
        await mutate("/v1/auth/me", { ...session, activation_tier: id }, { revalidate: false });
      } else {
        sessionStorage.setItem(personalKey, id);
        setPersonalTier(id);
      }
      toast(shared ? "Workspace navigation updated" : "Navigation updated for this session");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      saveTier(false);
    }
  }
  const tierPin = hidden > level && (
    <div className="tier-pin">
      <button
        className={phone ? "btn" : "btn ghost"}
        aria-label="Show in navigation"
        title={
          "Show " +
          (hidden + 1) * 4 +
          " pages " +
          (shared ? "for everyone" : "for this session") +
          " · " +
          tiers[hidden]!.label
        }
        disabled={savingTier}
        onClick={() => void activate(tiers[hidden]!.id)}
      >
        <PanelLeftDashed size={15} />
        <span>Show in navigation</span>
      </button>
    </div>
  );
  function routeLink(href: string) {
    const link = links.find((l) => l.path === href)!;
    const { icon: Icon, key } = link;
    const title = href === "/strategy" ? "Strategy & Bets" : href === "/signals" ? "Signals" : link.title;
    const active = currentSection === href || (issue && href === "/signals");
    const row = (
      <a
        key={href}
        className="rail-link"
        href={destination(href, params)}
        onFocus={(event) => prepareDestination(event.currentTarget)}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") prepareDestination(event.currentTarget);
        }}
        aria-current={active ? "page" : undefined}
        title={compact ? undefined : title + (letters && key ? " (g " + key + ")" : "")}
        aria-label={compact ? title : undefined}
        aria-description={
          compact && href === "/ai/inbox" && pending ? pending + " waiting for review" : undefined
        }
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          go(href);
        }}
      >
        {active && (
          <motion.span
            aria-hidden="true"
            className="rail-active"
            layoutId={reduced ? undefined : "workspace-page"}
            transition={{ type: "spring", stiffness: 560, damping: 43 }}
          />
        )}
        <Icon size={18} />
        <span>{title}</span>
        {letters && key && (
          <kbd className="route-keys" aria-hidden="true">
            <span>G </span>
            {key.toUpperCase()}
          </kbd>
        )}
        {href === "/ai/inbox" && pending > 0 && <small>{pending}</small>}
      </a>
    );
    return (
      <Tooltip.Root key={href}>
        <Tooltip.Trigger asChild>{row}</Tooltip.Trigger>
        {compact && (
          <Tooltip.Content side="right" sideOffset={10} className="rail-hint" aria-label={pagePurpose[href]}>
            <CommandPreview id={href} label={title} detail={pagePurpose[href]} current={active} />
            {letters && key && <kbd>G {key.toUpperCase()}</kbd>}
          </Tooltip.Content>
        )}
      </Tooltip.Root>
    );
  }
  function openGuide() {
    setMenu("");
    setMobileNav(false);
    palette.current?.setOpen(false);
    guide.show();
  }
  const apple = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const modifier = apple ? "⌘" : "Ctrl";
  const shortcut = (keys: string) => (apple ? keys : keys.replace("⌘", "Ctrl").replace("⇧", "Shift"));
  const search = (
    <button
      className="search-command"
      onClick={() => palette.current?.setOpen(true)}
      title="Find pages and actions"
      aria-keyshortcuts="Meta+K Control+K"
      aria-haspopup="dialog"
    >
      <Search size={16} />
      <span>Find pages and actions</span>
      <KeyHint keys={[modifier, "K"]} aria-hidden="true" />
    </button>
  );
  const menuActions = [
    {
      id: "theme",
      label: "Switch to " + (theme === "dark" ? "light" : "dark") + " theme",
      detail: "Change the look of this workspace on this device.",
      icon: theme === "dark" ? <Sun /> : <Moon />,
      run: toggleTheme,
    },
    {
      id: "density",
      label: "Change display spacing",
      detail: "Switch between compact and brief views.",
      icon: <Text />,
      run: toggleDensity,
      shortcut: letters ? "d t" : undefined,
    },
    {
      id: "diffs",
      label: (params.get("aiDiffs") === "0" ? "Show" : "Hide") + " AI changes",
      detail: "Toggle suggested changes in this view.",
      icon: <Check />,
      run: () => setParams({ aiDiffs: params.get("aiDiffs") === "0" ? 1 : 0 }),
    },
    {
      id: "expert",
      label: showExpert ? "Close Ask expert" : "Ask expert",
      keywords: ["toggle product expert", "copilot", "assistant", "ai chat"],
      detail: showExpert ? "Return to the full workspace." : "Ask a question about " + name + ".",
      icon: <MessagesSquare />,
      run: toggleExpert,
      shortcut: shortcut("⌘ J"),
    },
    {
      id: "builder",
      detail: desktop
        ? "Export a report or open a team workspace."
        : "Choose the time window and filters to share.",
      keywords: ["share", "link", "url", "dates", "utc"],
      label: desktop ? "Share this view" : "Build a shareable URL",
      icon: <Clipboard />,
      run: () => setBuilder(true),
      shortcut: shortcut("⌘ ⇧ D"),
    },
    {
      id: "link",
      detail: desktop
        ? "Choose a briefing or a list of signals."
        : "Freeze this time window and copy the link.",
      label: desktop ? "Export a report" : "Copy link with exact dates",
      icon: <Clipboard />,
      run: share,
      shortcut: shortcut("⌘ ⇧ C"),
    },
    {
      id: "guide",
      detail: "Replay the workspace tour.",
      label: "Getting started",
      icon: <Compass />,
      keywords: ["onboarding", "tutorial", "guide", "welcome"],
      run: openGuide,
    },
    ...(canSetUp(session)
      ? [
          {
            id: "setup",
            detail: "Choose where to begin with your product.",
            label: "Product setup",
            icon: <Layers />,
            keywords: ["onboarding", "idea", "launch", "customers", "integrations"],
            run: () => go("/get-started", { copilot: null, threadId: null, ctx: null, lens: null }),
          },
        ]
      : []),
    {
      id: "help",
      label: "Keyboard shortcuts",
      detail: "Find shortcuts and turn letter keys on or off.",
      icon: <Keyboard />,
      run: () => setHelp(true),
      shortcut: "?",
    },
  ];
  return (
    <AppContext.Provider
      value={{
        session: { ...session, activation_tier: tier },
        path,
        params,
        go,
        setParams,
        toast,
        ask,
        prompt,
        promptRequest,
        betOrder,
        share,
        openGuide,
        theme,
        toggleTheme,
        toggleDensity,
      }}
    >
      <HelpersProvider
        quiet={guide.mode !== "closed" || mobileNav || !!menu || time || help || builder || !!manualLink}
      >
        <JourneyProvider key={session.workspace_id + session.user.id}>
          {guide.mode !== "closed" && (
            <WorkspaceGuide logo={<WorkspaceBrand />} close={guide.close} replay={guide.mode === "replay"} />
          )}
          {guide.mode !== "first" && (
            <>
              <a
                href="#workspace-content"
                className="skip"
                inert={(mobileNav && phone) || (modalPanel && showExpert)}
              >
                Skip to content
              </a>
              <div
                data-docked={docked}
                style={{ "--expert-w": expertWidth + "px" } as CSSProperties}
                className={"shell" + (compact ? " compact-rail" : "") + (mobileNav ? " nav-open" : "")}
              >
                {mobileNav && phone && (
                  <button className="veil" tabIndex={-1} aria-label="Close navigation" onClick={toggleRail} />
                )}
                <aside
                  className="rail"
                  id="workspace-navigation"
                  aria-label="Sidebar"
                  inert={modalPanel && showExpert}
                >
                  <div className="rail-logo">
                    <a
                      href="/overview"
                      aria-label="ProdSpan overview"
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                        e.preventDefault();
                        go("/overview");
                      }}
                    >
                      <WorkspaceBrand />
                    </a>
                    <button
                      className="icon-btn"
                      aria-label={phone ? "Dismiss navigation" : "Collapse navigation"}
                      onClick={toggleRail}
                    >
                      {phone ? <X /> : <PanelLeftClose />}
                    </button>
                  </div>
                  {workspaceMenu}
                  {phone && search}
                  <label
                    className="tier-switch"
                    title={shared ? "Workspace navigation" : "Navigation for this session"}
                  >
                    <Layers size={15} aria-hidden />
                    <span>{tiers[level]?.label}</span>
                    <ChevronDown size={14} aria-hidden />
                    <select
                      aria-label={shared ? "Workspace navigation" : "Navigation for this session"}
                      value={tier}
                      disabled={savingTier}
                      onChange={(e) => void activate(e.target.value as WorkspaceActivationTier)}
                    >
                      {tiers.map((t, i) => (
                        <option key={t.id} value={t.id}>
                          {t.label} · {4 * (i + 1)} pages{shared ? " for everyone" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  {mobileNav && phone && hidden > level && currentSection && (
                    <div>
                      {routeLink(currentSection)}
                      {tierPin}
                    </div>
                  )}
                  <nav aria-label="Workspace">
                    {tiers.slice(0, level + 1).map((t, i) => (
                      <div key={t.id}>
                        {i > 0 && <div className="rail-label">{i === 1 ? "Plan" : "Launch & learn"}</div>}
                        {t.paths.map(routeLink)}
                      </div>
                    ))}
                    <button
                      type="button"
                      className="rail-link browse-pages"
                      data-browsing={hidden > level && !phone}
                      aria-expanded={browsing}
                      title="Browse pages"
                      aria-label="Browse pages"
                      aria-haspopup="dialog"
                      onClick={() => setBrowsing(true)}
                    >
                      {hidden > level && !phone && (
                        <motion.span
                          aria-hidden
                          className="rail-active"
                          layoutId={reduced ? undefined : "workspace-page"}
                          transition={{ type: "spring", stiffness: 560, damping: 43 }}
                        />
                      )}
                      <LayoutGrid size={18} />
                      <span>Browse pages</span>
                    </button>
                  </nav>
                  <div className="rail-bottom">
                    {routeLink("/sources")}
                    {routeLink("/settings")}
                    <div className="rail-menu" data-menu="user" onKeyDown={navigateMenu}>
                      <button
                        className="identity"
                        title="Account menu"
                        aria-expanded={menu === "user"}
                        aria-controls={menu === "user" ? "account-options" : undefined}
                        aria-label={
                          compact
                            ? (session.user.full_name || session.user.email)
                                .trim()
                                .split(/\s+/)
                                .map((x) => x.charAt(0))
                                .join("") + " · Account menu"
                            : undefined
                        }
                        onClick={() => toggleMenu("user")}
                      >
                        <Avatar aria-hidden="true" name={session.user.full_name || session.user.email} />
                        <span>
                          <b>{session.user.full_name}</b>
                          <small>
                            {desktop
                              ? "On this computer"
                              : session.demo && workspace?.slug === "cutroom"
                                ? "Sample workspace"
                                : session.user.email}
                          </small>
                        </span>
                        <ChevronDown />
                      </button>
                      {menu === "user" && (
                        <div
                          className="popup upward"
                          id="account-options"
                          role="group"
                          aria-label="Account options"
                        >
                          <div className="popup-profile">
                            <b>{session.user.full_name || session.user.email}</b>
                            {session.user.full_name && (
                              <span>{desktop ? "On this computer" : session.user.email}</span>
                            )}
                            <span>
                              {session.demo ? "Demo workspace" : workspace?.name} ·{" "}
                              {session.role.replaceAll("_", " ")}
                            </span>
                          </div>
                          {menuActions
                            .filter((x) => ["theme", "density", "guide", "setup", "help"].includes(x.id))
                            .map((x) => (
                              <button
                                key={x.id}
                                onClick={() => {
                                  dismissMenu();
                                  x.run();
                                }}
                              >
                                {x.icon}
                                {x.label}
                                {x.shortcut && <KeyHint keys={x.shortcut.split(" ")} aria-hidden="true" />}
                              </button>
                            ))}
                          {desktop && (
                            <button
                              onClick={() => {
                                dismissMenu();
                                connectTeam();
                              }}
                            >
                              <Plug />
                              Connect to a team…
                            </button>
                          )}
                          {!desktop && !session.demo && (
                            <button
                              onClick={async () => {
                                try {
                                  await api("/v1/auth/logout", {});
                                  sessionStorage.removeItem("prodspan.workspace");
                                  location.replace("/");
                                } catch (err) {
                                  toast((err as Error).message);
                                }
                              }}
                            >
                              <LogOut />
                              Sign out
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </aside>
                <div
                  className="stage"
                  inert={(mobileNav && phone) || (modalPanel && showExpert)}
                  data-split={showEvidence && path === "/signals"}
                  data-dual={dual && showExpert && showEvidence}
                >
                  <header className="topbar">
                    {(phone || compact) && (
                      <button
                        ref={railButton}
                        className="icon-btn"
                        aria-label="Open navigation"
                        aria-controls="workspace-navigation"
                        aria-expanded={phone ? mobileNav : !compact}
                        onClick={toggleRail}
                      >
                        {phone ? <Menu /> : <PanelLeftOpen />}
                      </button>
                    )}
                    {phone ? (
                      <a
                        className="mobile-brand"
                        href="/overview"
                        aria-label="ProdSpan overview"
                        onClick={(event) => {
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                          event.preventDefault();
                          go("/overview");
                        }}
                      >
                        <WorkspaceBrand />
                      </a>
                    ) : (
                      <div className="workspace-heading">
                        {search}
                        {tierPin}
                        <HelperSuggestion />
                      </div>
                    )}
                    <ResumeSetup />
                    <button
                      className="icon-btn theme-switch"
                      onClick={toggleTheme}
                      title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                    >
                      <Sun aria-hidden="true" />
                      <Moon aria-hidden="true" />
                    </button>
                    <span className="divider" aria-hidden="true" />
                    <HelpersTrigger />
                    <Button
                      size="sm"
                      className="expert-btn"
                      finish={theme === "light" ? "smoked" : "polished"}
                      leadingIcon={
                        <span className="expert-mode" aria-hidden="true">
                          <MessageCircle size={16} />
                          <X size={16} />
                        </span>
                      }
                      aria-controls={showExpert ? "product-expert" : undefined}
                      aria-keyshortcuts="Meta+J Control+J"
                      onPointerEnter={() => void import("./product/copilot")}
                      onFocus={() => void import("./product/copilot")}
                      onClick={toggleExpert}
                      aria-expanded={showExpert}
                    >
                      Ask expert <kbd>{apple ? "⌘J" : "Ctrl J"}</kbd>
                    </Button>
                  </header>
                  <main id="workspace-content" ref={main} tabIndex={-1}>
                    <div key={path} className="page">
                      {Page ? (
                        <Page />
                      ) : (
                        <>
                          <h1>Page not found</h1>
                          <Guidance
                            title="This link doesn’t lead to a workspace page"
                            description="Check the address or choose a page from the navigation."
                            helper="scout"
                            action={
                              <button className="btn primary" onClick={() => go("/overview")}>
                                Back to overview
                              </button>
                            }
                          />
                        </>
                      )}
                    </div>
                  </main>
                </div>
                <AnimatePresence initial={false}>
                  {showExpert && modalPanel && (
                    <motion.div
                      key="expert-shade"
                      aria-hidden="true"
                      className="expert-shade"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.12 }}
                      onClick={() => setParams({ copilot: null })}
                    />
                  )}
                  {showEvidence && (
                    <EvidenceDrawer key="evidence" drawer={drawer} dual={dual && showExpert} />
                  )}
                  {showExpert && (
                    <motion.aside
                      key="expert"
                      className="expert-panel"
                      id="product-expert"
                      role={modalPanel ? "dialog" : undefined}
                      aria-modal={modalPanel || undefined}
                      aria-label="Product expert"
                      initial={{ x: reduced || phone ? 0 : 24, y: !reduced && phone ? 16 : 0, opacity: 0 }}
                      animate={{ x: 0, y: 0, opacity: 1 }}
                      exit={{
                        x: reduced || phone ? 0 : 12,
                        y: !reduced && phone ? 12 : 0,
                        opacity: 0,
                        transition: { duration: 0.15, ease: "easeOut" },
                      }}
                      transition={{ duration: reduced ? 0.12 : 0.22, ease: [0.2, 0, 0, 1] }}
                    >
                      {evidence && !dual && (
                        <button className="btn return-evidence" onClick={() => setParams({ copilot: null })}>
                          <ChevronLeft />
                          Return to details
                        </button>
                      )}
                      <Copilot />
                    </motion.aside>
                  )}
                </AnimatePresence>
              </div>
              <WorkspacePalette
                ref={palette}
                className="workspace-search"
                label="Search or run a command"
                placeholder="Find a page, action or saved view"
                emptyMessage="No matching commands. Try a page name or action."
                footer
                groups={[
                  {
                    label: "All pages",
                    items: links.map((l) => ({
                      id: l.path,
                      label: l.title,
                      icon: <l.icon size={16} />,
                      meta: <span className="page-purpose">{pagePurpose[l.path]}</span>,
                      keywords: [
                        pagePurpose[l.path]!,
                        ...(l.path === "/radar"
                          ? ["market", "pain", "opportunity", "demand"]
                          : l.path === "/pivot"
                            ? ["traction", "retention", "autopsy", "smoke"]
                            : l.path === "/launch"
                              ? ["campaign", "clips", "marketing", "gtm", "acquisition", "distribution"]
                              : []),
                      ],
                      shortcut: letters && l.key ? ["g", l.key] : undefined,
                    })),
                  },
                  {
                    label: shared ? "Navigation for everyone" : "Navigation for this session",
                    items: tiers.map((t, index) => ({
                      id: t.id,
                      label: "Show " + t.label,
                      meta: (index + 1) * 4 + " pages",
                      icon: tier === t.id ? <Check size={16} /> : <Layers size={16} />,
                      keywords: ["tier", "workspace", "navigation"],
                    })),
                  },
                  { label: "Actions", items: menuActions },
                  {
                    label: "Saved views",
                    items: (views.data ?? []).map((v) => ({
                      id: v.id,
                      label: v.name,
                      icon: <Bookmark size={16} />,
                    })),
                  },
                ]}
                renderPreview={({ id, label, icon }) => {
                  const view = views.data?.find((view) => view.id === id);
                  const layout = tiers.findIndex((t) => t.id === id);
                  const page = links.find((link) => link.path === (view?.route ?? id));
                  const action = menuActions.find((m) => m.id === id);
                  if (layout >= 0)
                    return (
                      <CommandPreview
                        id={id}
                        label={tiers[layout]!.label}
                        section="Navigation"
                        current={tier === id}
                        detail={(layout + 1) * 4 + " pages " + (shared ? "for everyone" : "for this session")}
                      >
                        <div className="command-tier">
                          {tiers.map((tier, index) =>
                            tier.paths.map((path) => {
                              const Icon = links.find((link) => link.path === path)!.icon;
                              return <Icon key={path} size={18} data-enabled={index <= layout} />;
                            }),
                          )}
                        </div>
                      </CommandPreview>
                    );
                  return (
                    <CommandPreview
                      id={id}
                      label={label}
                      icon={icon}
                      section={view ? "Saved view" : undefined}
                      route={view?.route}
                      current={id === path}
                      detail={view ? page?.title : (action?.detail ?? pagePurpose[id])}
                    />
                  );
                }}
                onSelect={({ id }) => {
                  const v = views.data?.find((view) => view.id === id);
                  const layout = tiers.find((t) => t.id === id);
                  if (layout) void activate(layout.id);
                  else if (v) go(v.route, viewPatch(v));
                  else if (id.startsWith("/")) go(id);
                  else menuActions.find((m) => m.id === id)?.run();
                }}
              />
              {builder && <LinkBuilder close={() => setBuilder(false)} />}
              {path === "/launch" && params.get("setup") === "build" && (
                <BuildStart close={() => setParams({ setup: null, surfaceId: null })} />
              )}
              {path === "/sources" && params.get("setup") === "tracking" && (
                <InstrumentationGuide
                  close={() => setParams({ setup: null, surface: null, campaignId: null, returnTo: null })}
                />
              )}
              {help && (
                <Shortcuts
                  routes={links}
                  letters={letters}
                  shortcut={shortcut}
                  close={() => setHelp(false)}
                  toggle={(enabled) => {
                    setLetters(enabled);
                    localStorage.setItem("prodspan.shortcuts", enabled ? "on" : "off");
                    cancelChord();
                  }}
                />
              )}
              {time && <TimeRangePicker onClose={() => setTime(false)} />}
              {browsing && (
                <PageDirectory
                  close={() => setBrowsing(false)}
                  letters={letters}
                  go={go}
                  pages={links.map((link) => ({
                    ...link,
                    current: path === link.path || (!!issue && link.path === "/signals"),
                    href: destination(link.path, params),
                    purpose: pagePurpose[link.path]!,
                    prepare: prepareDestination,
                  }))}
                />
              )}
              {manualLink && (
                <Dialog title="Share this view" close={() => setManualLink("")}>
                  <p>Copy this link to share the current time window. The dates stay fixed.</p>
                  <input
                    className="field"
                    data-initial-focus=""
                    aria-label="Shareable link"
                    value={manualLink}
                    readOnly
                    onFocus={(e) => e.target.select()}
                  />
                </Dialog>
              )}
              <AnimatePresence>
                {toastMessage && (
                  <motion.div
                    role="status"
                    className="toast"
                    key={toastMessage}
                    initial={{ opacity: 0, y: reduced ? 0 : 8 }}
                    transition={{ duration: reduced ? 0.1 : 0.16, ease: [0.2, 0, 0, 1] }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{
                      opacity: 0,
                      y: reduced ? 0 : -12,
                      transition: { duration: reduced ? 0.1 : 0.15, ease: "easeOut" },
                    }}
                  >
                    {toastMessage}
                    <button aria-label="Dismiss" className="icon-btn" onClick={() => toast("")}>
                      <X />
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
        </JourneyProvider>
      </HelpersProvider>
    </AppContext.Provider>
  );
}
