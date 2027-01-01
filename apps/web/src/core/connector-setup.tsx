"use client";

import { Button, SegmentedControl, Spinner } from "@prodspan/ui";
import {
  ArrowRight,
  ChartNoAxesColumnIncreasing,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clipboard,
  Clock3,
  CreditCard,
  ExternalLink,
  Github,
  Headset,
  KeyRound,
  Lock,
  MessagesSquare,
  Plug,
  Radio,
  RefreshCw,
  Search,
  Slack,
  Webhook,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { SpanMascot } from "../brand";
import { desktop, TeamAccess } from "../desktop";
import { ApiError, api, Dialog, num, State, timeAgo, useApp } from "../shared";
import {
  type Connector,
  type ConnectorDetail,
  ConnectorInputError,
  connectorPayload,
  defaultConnectorName,
  getDesktopWorkspace,
  isProvider,
  isValidZendeskSubdomain,
  needsActivation,
  type OAuthDevicePollResponse,
  type OAuthDeviceStartResponse,
  type OAuthExchangeResult,
  type OAuthProviderCapability,
  type OAuthProvidersResponse,
  type OAuthResource,
  type OAuthResourcesResponse,
  type OAuthStartResponse,
  type Provider,
  parseOAuthPopupMessage,
  preferredOAuthFlow,
  providers,
  syncFailureSummary,
} from "./connector-model";
import { type SurfaceList, SurfacePicker } from "./source-import";
import { formatWebsiteHost, safeExternalHttpsUrl } from "./surface-website";
import "./connector-setup.css";

export type ConnectorEntry = { provider?: Provider; surface?: string; connectorId?: string };
type Stage = "Source" | "Delivery" | "Status";
const stages: Stage[] = ["Source", "Delivery", "Status"];

export const sourceMarks = {
  github: Github,
  posthog: ChartNoAxesColumnIncreasing,
  linear: CircleDashed,
  stripe: CreditCard,
  intercom: MessagesSquare,
  slack: Slack,
  zendesk: Headset,
  custom_webhook: Webhook,
};
const stepMarks = { Source: Plug, Delivery: Radio, Status: CircleCheck };

function ConnectionRoute({ provider }: { provider: Provider }) {
  const Mark = sourceMarks[provider];
  return (
    <div className="source-route" aria-hidden="true">
      <div>
        <Mark />
      </div>
      <svg viewBox="0 0 92 52" fill="none" className="source-path">
        <path
          stroke="currentColor"
          strokeDasharray="2 3"
          d="M0 26 H92M0 12 H16 C32 12 30 26 46 26S60 40 76 40H92M0 40 H16 C32 40 30 26 46 26S60 12 76 12H92"
        />
        <path stroke="currentColor" strokeWidth="2" d="M40 21 L46 26 40 31 M48 21 L54 26 48 31" />
        <path
          className="source-packet"
          stroke="var(--accent-graphic)"
          pathLength="100"
          strokeDasharray="10 111"
          strokeDashoffset="11"
          strokeWidth="3"
          strokeLinecap="round"
          d="M0 12 H16 C32 12 30 26 46 26S60 40 76 40H92"
        />
      </svg>
      <div>
        <SpanMascot />
      </div>
    </div>
  );
}

type OAuthState =
  | { phase: "idle" }
  | { phase: "starting" }
  | {
      phase: "waiting_browser";
      sessionId?: string;
      state: string;
      authorizeUrl: string;
      popupBlocked?: boolean;
    }
  | {
      phase: "waiting_device";
      deviceSessionId: string;
      userCode: string;
      verificationUri: string;
      intervalSec: number;
      expiresAt: string;
    }
  | {
      phase: "authorized";
      result: OAuthExchangeResult;
    }
  | {
      phase: "error";
      message: string;
    };

type OAuthFormStatus = {
  grantId?: string;
  connected: boolean;
  waiting: boolean;
  requireAuthBeforeSubmit: boolean;
};

function ResourceChecklist({
  label,
  name,
  max,
  prefix,
  placeholder,
  manualLabel,
  manualPlaceholder,
  manualHint,
  resources,
  selected,
  manualMode,
  manualValue,
  loading,
  error,
  onChangeSelected,
  onChangeManualValue,
  onToggleManual,
  onRefresh,
}: {
  label: string;
  name: string;
  max: number;
  prefix?: string;
  placeholder: string;
  manualLabel: string;
  manualPlaceholder: string;
  manualHint: string;
  resources: OAuthResource[];
  selected: string[];
  manualMode: boolean;
  manualValue: string;
  loading: boolean;
  error: string | null;
  onChangeSelected: (next: string[]) => void;
  onChangeManualValue: (next: string) => void;
  onToggleManual: () => void;
  onRefresh?: () => void;
}) {
  const [query, setQuery] = useState("");
  const knownIds = new Set(resources.map((item) => item.id));
  const extraSelected = selected
    .filter((id) => !knownIds.has(id))
    .map<OAuthResource>((id) => ({ id, name: id }));
  const allOptions = [...extraSelected, ...resources];
  const term = query.trim().toLowerCase();
  const visible = term
    ? allOptions.filter((item) =>
        `${item.name} ${item.id} ${item.description ?? ""}`.toLowerCase().includes(term),
      )
    : allOptions;

  if (manualMode || !allOptions.length) {
    return (
      <div className="ps-connection-section ps-resource-block">
        <div className="ps-resource-head">
          <span>{manualLabel}</span>
          <div className="ps-resource-tools">
            {onRefresh && (
              <button type="button" className="text-link" disabled={loading} onClick={onRefresh}>
                <RefreshCw className={loading ? "spinning" : ""} /> Refresh list
              </button>
            )}
            {allOptions.length > 0 && (
              <button type="button" className="text-link" onClick={onToggleManual}>
                Pick from list
              </button>
            )}
          </div>
        </div>
        {error && <small className="loss">{error}</small>}
        <input
          className="field"
          name={name}
          aria-label={manualLabel}
          placeholder={manualPlaceholder}
          value={manualValue}
          onChange={(e) => onChangeManualValue(e.currentTarget.value)}
          required
        />
        <small>{manualHint}</small>
      </div>
    );
  }

  return (
    <div className="ps-connection-section ps-resource-block">
      <div className="ps-resource-head">
        <span>
          {label}{" "}
          <small className="ps-resource-count">
            ({selected.length} of {max} selected)
          </small>
        </span>
        <div className="ps-resource-tools">
          {onRefresh && (
            <button type="button" className="text-link" disabled={loading} onClick={onRefresh}>
              <RefreshCw className={loading ? "spinning" : ""} /> Refresh
            </button>
          )}
          <button type="button" className="text-link" onClick={onToggleManual}>
            Enter manually
          </button>
        </div>
      </div>
      {error && <small className="loss">{error}</small>}
      <input type="hidden" name={name} value={selected.join(", ")} />
      {allOptions.length > 6 && (
        <div className="ps-resource-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            className="field"
            aria-label={"Filter " + label.toLowerCase()}
            placeholder={placeholder}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          {query && (
            <button type="button" className="icon-btn" aria-label="Clear filter" onClick={() => setQuery("")}>
              <X size={14} />
            </button>
          )}
        </div>
      )}
      <div className="ps-resource-list" role="group" aria-label={label}>
        {visible.length === 0 ? (
          <p className="ps-resource-empty">No matches for “{query}”.</p>
        ) : (
          visible.map((item) => {
            const checked = selected.includes(item.id);
            const atLimit = !checked && selected.length >= max;
            return (
              <label key={item.id} className="ps-resource-option" data-checked={checked}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={atLimit}
                  onChange={(e) => {
                    const next = e.currentTarget.checked
                      ? [...selected, item.id]
                      : selected.filter((id) => id !== item.id);
                    onChangeSelected(next);
                  }}
                />
                <span className="ps-resource-meta">
                  <strong>
                    {prefix ?? ""}
                    {item.name}
                    {item.private && (
                      <span className="ps-resource-pill">
                        <Lock size={11} aria-hidden="true" /> Private
                      </span>
                    )}
                  </strong>
                  {item.description ? (
                    <small>{item.description}</small>
                  ) : item.name !== item.id ? (
                    <small>{item.id}</small>
                  ) : null}
                </span>
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}

function SourceFields({
  provider,
  source,
  oauthCap,
  oauthLoading,
  busy,
  onSuggestName,
  onOAuthChange,
  onReconnected,
}: {
  provider: Provider;
  source?: Connector;
  oauthCap?: OAuthProviderCapability;
  oauthLoading: boolean;
  busy: boolean;
  onSuggestName: (suggested: string) => void;
  onOAuthChange: (status: OAuthFormStatus) => void;
  onReconnected?: () => void;
}) {
  const info = providers[provider];
  const config = source?.config;
  const oauthFlow = preferredOAuthFlow(oauthCap);
  const supportsOAuth = !!info.token && !!oauthFlow;
  const Mark = sourceMarks[provider];

  const [manualOverride, setManualOverride] = useState<boolean | null>(null);
  const useOAuth =
    manualOverride !== null
      ? !manualOverride && supportsOAuth
      : supportsOAuth && (!source || source.auth_method === "oauth" || !source.has_credentials);

  const [region, setRegion] = useState<"us" | "eu">(config?.region ?? "us");
  const [subdomain, setSubdomain] = useState(config?.subdomain ?? "");
  const [projectId, setProjectId] = useState(config?.project_id ?? "");
  const [posthogEvents, setPosthogEvents] = useState(config?.events?.join(", ") ?? "");
  const [includePageviews, setIncludePageviews] = useState(config?.include_pageviews !== false);
  const [selectedRepos, setSelectedRepos] = useState<string[]>(config?.repos ?? []);
  const [manualRepos, setManualRepos] = useState(config?.repos?.join(", ") ?? "");
  const [selectedChannels, setSelectedChannels] = useState<string[]>(config?.channels ?? []);
  const [manualChannels, setManualChannels] = useState(config?.channels?.join(", ") ?? "");
  const [manualResourceEntry, setManualResourceEntry] = useState(false);

  const [oauthState, setOAuthState] = useState<OAuthState>({ phase: "idle" });
  const [resources, setResources] = useState<OAuthResource[]>([]);
  const [resourcesError, setResourcesError] = useState<string | null>(null);
  const [loadingResources, setLoadingResources] = useState(false);

  const [hasTokenInput, setHasTokenInput] = useState(false);
  const [manualSchedule, setManualSchedule] = useState(
    !!source?.has_credentials && !config?.poll_interval_sec,
  );

  const flowTokenRef = useRef(0);
  const activeSessionRef = useRef<string | undefined>(undefined);
  const popupRef = useRef<Window | null>(null);

  const isAuthorized = oauthState.phase === "authorized";
  const isWaiting =
    oauthState.phase === "starting" ||
    oauthState.phase === "waiting_browser" ||
    oauthState.phase === "waiting_device";
  const hasSavedOAuth = !!source && source.auth_method === "oauth" && source.has_credentials;
  const connectedViaOAuth = useOAuth && (isAuthorized || hasSavedOAuth);
  const showPollingSchedule =
    !!info.token && (connectedViaOAuth || hasTokenInput || !!source?.has_credentials);
  const showResourceStep =
    (!oauthLoading || !!source || !info.token) &&
    (!useOAuth || isAuthorized || !!source?.has_credentials || !info.token);

  const cancelActiveFlow = useCallback((resetState = true) => {
    flowTokenRef.current += 1;
    const sessionId = activeSessionRef.current;
    activeSessionRef.current = undefined;
    if (sessionId) {
      void getDesktopWorkspace()
        ?.oauth?.cancel(sessionId)
        .catch(() => undefined);
    }
    if (popupRef.current && !popupRef.current.closed) {
      try {
        popupRef.current.close();
      } catch {
        // Ignore cross-origin window close errors.
      }
    }
    popupRef.current = null;
    if (resetState) setOAuthState({ phase: "idle" });
  }, []);

  useEffect(() => {
    return () => cancelActiveFlow(false);
  }, [cancelActiveFlow]);

  useEffect(() => {
    const grantId =
      useOAuth && oauthState.phase === "authorized" && !oauthState.result.connector_updated
        ? (oauthState.result.grant_id ?? undefined)
        : undefined;
    onOAuthChange({
      grantId,
      connected: connectedViaOAuth,
      waiting: isWaiting,
      requireAuthBeforeSubmit: !source && useOAuth && !isAuthorized,
    });
  }, [useOAuth, oauthState, connectedViaOAuth, isWaiting, source, isAuthorized, onOAuthChange]);

  const applyAuthorizedResult = useCallback(
    (result: OAuthExchangeResult) => {
      activeSessionRef.current = undefined;
      popupRef.current = null;
      setOAuthState({ phase: "authorized", result });
      const fetched = result.resources ?? [];
      setResources(fetched);
      setResourcesError(result.resources_error ?? null);
      setManualResourceEntry(fetched.length === 0);

      if (provider === "posthog") {
        if (fetched.length === 1 && !projectId) {
          setProjectId(fetched[0]!.id);
          onSuggestName(defaultConnectorName(provider, result.account_label, fetched[0]!.name));
        } else {
          onSuggestName(defaultConnectorName(provider, result.account_label));
        }
      } else {
        onSuggestName(defaultConnectorName(provider, result.account_label));
      }
      if (result.connector_updated) onReconnected?.();
    },
    [provider, projectId, onSuggestName, onReconnected],
  );

  // When editing an existing connector with credentials, load selectable resources best-effort.
  useEffect(() => {
    if (
      !source?.id ||
      !source.has_credentials ||
      (provider !== "posthog" && provider !== "github" && provider !== "slack")
    )
      return;
    let cancelled = false;
    setLoadingResources(true);
    api<OAuthResourcesResponse>("/v1/connectors/" + source.id + "/resources")
      .then((res) => {
        if (cancelled) return;
        setResources(res.resources ?? []);
        setResourcesError(null);
      })
      .catch(() => {
        // Keep manual inputs available silently when editing without fresh resource list.
      })
      .finally(() => {
        if (!cancelled) setLoadingResources(false);
      });
    return () => {
      cancelled = true;
    };
  }, [source?.id, source?.has_credentials, provider]);

  // Web popup postMessage listener + popup close detection.
  useEffect(() => {
    if (desktop || oauthState.phase !== "waiting_browser") return;
    const expectedState = oauthState.state;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const parsed = parseOAuthPopupMessage(event.data, expectedState, provider);
      if (!parsed) return;
      if (parsed.ok) {
        applyAuthorizedResult(parsed.result);
      } else {
        popupRef.current = null;
        setOAuthState({ phase: "error", message: parsed.error });
      }
    };
    window.addEventListener("message", onMessage);

    let closedAt: number | null = null;
    const timer = window.setInterval(() => {
      const popup = popupRef.current;
      if (!popup || oauthState.popupBlocked) return;
      if (popup.closed) {
        if (closedAt === null) {
          closedAt = Date.now();
        } else if (Date.now() - closedAt >= 600) {
          popupRef.current = null;
          setOAuthState({
            phase: "error",
            message: "The authorization window was closed before completing.",
          });
        }
      }
    }, 450);

    return () => {
      window.removeEventListener("message", onMessage);
      window.clearInterval(timer);
    };
  }, [oauthState, provider, applyAuthorizedResult]);

  // GitHub Device Flow poller.
  useEffect(() => {
    if (oauthState.phase !== "waiting_device") return;
    let cancelled = false;
    let timer: number | undefined;
    let delayMs = Math.max(oauthState.intervalSec, 2) * 1000;
    const sessionId = oauthState.deviceSessionId;

    const poll = async () => {
      if (cancelled) return;
      try {
        const res = await api<OAuthDevicePollResponse>("/v1/connectors/oauth/github/device/poll", {
          device_session_id: sessionId,
        });
        if (cancelled) return;
        if (res.status === "authorized") {
          applyAuthorizedResult(res);
          return;
        }
        if (res.status === "expired" || res.status === "denied") {
          setOAuthState({
            phase: "error",
            message:
              res.error ||
              (res.status === "expired"
                ? "The verification code expired. Try connecting again."
                : "Authorization was declined on GitHub."),
          });
          return;
        }
        delayMs = Math.max(res.interval_sec ?? (res.status === "slow_down" ? 10 : 5), 2) * 1000;
        timer = window.setTimeout(poll, delayMs);
      } catch (e) {
        if (!cancelled) {
          setOAuthState({
            phase: "error",
            message: e instanceof Error ? e.message : "Could not check GitHub authorization status.",
          });
        }
      }
    };

    timer = window.setTimeout(poll, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [oauthState, applyAuthorizedResult]);

  async function refreshResources() {
    const grantId =
      oauthState.phase === "authorized" && !oauthState.result.connector_updated
        ? oauthState.result.grant_id
        : null;
    const endpoint = grantId
      ? "/v1/connectors/oauth/grants/" + grantId + "/resources"
      : source?.id
        ? "/v1/connectors/" + source.id + "/resources"
        : null;
    if (!endpoint) return;
    setLoadingResources(true);
    setResourcesError(null);
    try {
      const res = await api<OAuthResourcesResponse>(endpoint);
      setResources(res.resources ?? []);
      if (res.resources?.length) setManualResourceEntry(false);
    } catch (e) {
      setResourcesError(e instanceof Error ? e.message : "Could not load available items.");
    } finally {
      setLoadingResources(false);
    }
  }

  async function startOAuth() {
    if (!oauthFlow || busy) return;
    if (provider === "zendesk" && !isValidZendeskSubdomain(subdomain)) {
      setOAuthState({
        phase: "error",
        message: "Enter your Zendesk subdomain (the part before .zendesk.com) before connecting.",
      });
      return;
    }

    cancelActiveFlow(false);
    const token = flowTokenRef.current;
    setOAuthState({ phase: "starting" });
    setResourcesError(null);

    if (oauthFlow === "device_code" && provider === "github") {
      try {
        const started = await api<OAuthDeviceStartResponse>(
          "/v1/connectors/oauth/github/device/start",
          source ? { connector_id: source.id } : {},
        );
        if (flowTokenRef.current !== token) return;
        setOAuthState({
          phase: "waiting_device",
          deviceSessionId: started.device_session_id,
          userCode: started.user_code,
          verificationUri: started.verification_uri,
          intervalSec: started.interval_sec,
          expiresAt: started.expires_at,
        });
      } catch (e) {
        if (flowTokenRef.current !== token) return;
        setOAuthState({
          phase: "error",
          message: e instanceof Error ? e.message : "Could not start GitHub authorization.",
        });
      }
      return;
    }

    const startBody: Record<string, string> = {};
    if (provider === "posthog") startBody.region = region;
    if (provider === "zendesk") startBody.subdomain = subdomain.trim().toLowerCase();
    if (source) startBody.connector_id = source.id;

    if (desktop) {
      const bridge = getDesktopWorkspace()?.oauth;
      if (!bridge) {
        setOAuthState({
          phase: "error",
          message:
            "Desktop browser authorization isn’t available in this window. Restart ProdSpan Desktop or use an API key manually.",
        });
        return;
      }
      try {
        const session = await bridge.begin();
        if (flowTokenRef.current !== token) {
          void bridge.cancel(session.sessionId).catch(() => undefined);
          return;
        }
        activeSessionRef.current = session.sessionId;
        const started = await api<OAuthStartResponse>("/v1/connectors/oauth/" + provider + "/start", {
          ...startBody,
          redirect_uri: session.redirectUri,
        });
        if (flowTokenRef.current !== token) {
          void bridge.cancel(session.sessionId).catch(() => undefined);
          return;
        }
        setOAuthState({
          phase: "waiting_browser",
          sessionId: session.sessionId,
          state: started.state,
          authorizeUrl: started.authorize_url,
        });
        const outcome = await bridge.open({
          sessionId: session.sessionId,
          authorizeUrl: started.authorize_url,
          state: started.state,
        });
        if (flowTokenRef.current !== token) return;
        activeSessionRef.current = undefined;
        if (outcome.ok) {
          applyAuthorizedResult(outcome.result);
        } else if (outcome.canceled) {
          setOAuthState({ phase: "idle" });
        } else {
          setOAuthState({
            phase: "error",
            message: outcome.error || "Authorization did not complete.",
          });
        }
      } catch (e) {
        if (flowTokenRef.current !== token) return;
        cancelActiveFlow(false);
        setOAuthState({
          phase: "error",
          message: e instanceof Error ? e.message : "Could not start browser authorization.",
        });
      }
      return;
    }

    // Web flow: open popup synchronously before awaiting /start so browsers do not block it.
    const popup = window.open("about:blank", "prodspan-oauth", "popup=yes,width=620,height=740");
    popupRef.current = popup;
    try {
      const started = await api<OAuthStartResponse>("/v1/connectors/oauth/" + provider + "/start", startBody);
      if (flowTokenRef.current !== token) {
        popup?.close();
        return;
      }
      if (popup && !popup.closed) {
        popup.location.href = started.authorize_url;
        popup.focus();
        setOAuthState({
          phase: "waiting_browser",
          state: started.state,
          authorizeUrl: started.authorize_url,
          popupBlocked: false,
        });
      } else {
        popupRef.current = null;
        setOAuthState({
          phase: "waiting_browser",
          state: started.state,
          authorizeUrl: started.authorize_url,
          popupBlocked: true,
        });
      }
    } catch (e) {
      popup?.close();
      popupRef.current = null;
      if (flowTokenRef.current !== token) return;
      setOAuthState({
        phase: "error",
        message: e instanceof Error ? e.message : "Could not start authorization.",
      });
    }
  }

  async function openVerificationLink(verificationUri: string) {
    if (desktop) {
      const openFn = getDesktopWorkspace()?.oauth?.openVerificationUrl;
      if (openFn) {
        const res = await openFn(verificationUri);
        if (!res.ok) {
          setOAuthState({ phase: "error", message: res.error || "Could not open verification page." });
        }
        return;
      }
    }
    window.open(verificationUri, "_blank", "noopener,noreferrer");
  }

  const canRefreshResources =
    (oauthState.phase === "authorized" &&
      (!!oauthState.result.grant_id || !!oauthState.result.connector_updated)) ||
    (!!source?.id && source.has_credentials);

  return (
    <div className="ps-connection-section">
      {/* Region / subdomain come first when required before OAuth authorization. */}
      {provider === "posthog" && (
        <label>
          PostHog cloud region
          <select
            className="field"
            name="region"
            value={region}
            disabled={isWaiting}
            onChange={(e) => {
              const next = e.currentTarget.value === "eu" ? "eu" : "us";
              setRegion(next);
              if (oauthState.phase !== "idle") {
                cancelActiveFlow(true);
                setResources([]);
                setProjectId("");
              }
            }}
          >
            <option value="us">United States (us.posthog.com)</option>
            <option value="eu">European Union (eu.posthog.com)</option>
          </select>
        </label>
      )}
      {provider === "zendesk" && (
        <label>
          Zendesk subdomain
          <input
            className="field"
            name="subdomain"
            placeholder="support"
            value={subdomain}
            disabled={isWaiting}
            onChange={(e) => {
              setSubdomain(e.currentTarget.value);
              if (oauthState.phase === "authorized" || oauthState.phase === "error") {
                cancelActiveFlow(true);
              }
            }}
            required
          />
          <small>For support.zendesk.com, enter support.</small>
        </label>
      )}

      {/* Brief loading indicator while checking OAuth availability on new connectors. */}
      {info.token && oauthLoading && !source && (
        <div className="ps-oauth-waiting" role="status">
          <div className="ps-oauth-waiting-head">
            <Spinner />
            <div>
              <strong>Checking connection options…</strong>
              <small>Looking up browser OAuth availability for {info.name}.</small>
            </div>
          </div>
        </div>
      )}

      {/* Primary one-click OAuth flow when supported and enabled. */}
      {info.token && useOAuth && (
        <div className="ps-oauth-panel">
          {oauthState.phase === "idle" && (
            <>
              {hasSavedOAuth ? (
                <div className="ps-oauth-connected" role="status">
                  <CircleCheck className="win" size={18} aria-hidden="true" />
                  <div>
                    <strong>
                      Connected to {info.name}
                      {source?.oauth_account ? " · " + source.oauth_account : ""}
                    </strong>
                    <small>Credentials refresh automatically when needed.</small>
                  </div>
                  <button type="button" className="btn" disabled={busy} onClick={() => void startOAuth()}>
                    Reconnect
                  </button>
                </div>
              ) : (
                <div className="ps-oauth-cta">
                  <div>
                    <strong>Connect your {info.name} account</strong>
                    <small>
                      Authorize read-only access in your browser
                      {oauthCap?.resource_kind === "project"
                        ? ", then pick your project from a list."
                        : oauthCap?.resource_kind === "repos"
                          ? ", then pick your repositories from a list."
                          : oauthCap?.resource_kind === "channels"
                            ? ", then pick your channels from a list."
                            : " — no manual token copying needed."}
                    </small>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    finish="smoked"
                    disabled={busy || (provider === "zendesk" && !isValidZendeskSubdomain(subdomain))}
                    onClick={() => void startOAuth()}
                  >
                    <Mark size={16} aria-hidden="true" />
                    Connect with {info.name}
                    <ExternalLink size={14} aria-hidden="true" />
                  </Button>
                </div>
              )}
              <button
                type="button"
                className="text-link ps-oauth-toggle"
                onClick={() => {
                  cancelActiveFlow(true);
                  setManualOverride(true);
                }}
              >
                <KeyRound size={14} aria-hidden="true" /> Use API key manually
              </button>
            </>
          )}

          {(oauthState.phase === "starting" || oauthState.phase === "waiting_browser") && (
            <div className="ps-oauth-waiting" role="status" aria-live="polite">
              <div className="ps-oauth-waiting-head">
                <Spinner />
                <div>
                  <strong>Waiting for authorization in browser…</strong>
                  <small>
                    {oauthState.phase === "waiting_browser" && oauthState.popupBlocked
                      ? "Your browser blocked the popup window. Open the authorization page below to continue."
                      : `Approve access to ${info.name} in your browser, then return to ProdSpan.`}
                  </small>
                </div>
              </div>
              <div className="ps-oauth-actions">
                {oauthState.phase === "waiting_browser" && oauthState.popupBlocked && (
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => {
                      const reopened = window.open(
                        oauthState.authorizeUrl,
                        "prodspan-oauth",
                        "popup=yes,width=620,height=740",
                      );
                      if (reopened) {
                        popupRef.current = reopened;
                        setOAuthState({ ...oauthState, popupBlocked: false });
                      }
                    }}
                  >
                    <ExternalLink size={14} aria-hidden="true" /> Open authorization page
                  </button>
                )}
                <button type="button" className="btn" onClick={() => cancelActiveFlow(true)}>
                  Cancel
                </button>
                <button type="button" className="btn" onClick={() => void startOAuth()}>
                  <RefreshCw size={14} aria-hidden="true" /> Retry
                </button>
              </div>
            </div>
          )}

          {oauthState.phase === "waiting_device" && (
            <div className="ps-oauth-waiting" role="status" aria-live="polite">
              <div className="ps-oauth-waiting-head">
                <Spinner />
                <div>
                  <strong>Enter this code on GitHub</strong>
                  <small>Open GitHub in your browser, paste the code below, and click Authorize.</small>
                </div>
              </div>
              <Secret value={oauthState.userCode} label="GitHub verification code" />
              <div className="ps-oauth-actions">
                <Button
                  type="button"
                  size="sm"
                  finish="smoked"
                  onClick={() => void openVerificationLink(oauthState.verificationUri)}
                >
                  Open GitHub <ExternalLink size={14} aria-hidden="true" />
                </Button>
                <button type="button" className="btn" onClick={() => cancelActiveFlow(true)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {oauthState.phase === "authorized" && (
            <div className="ps-oauth-connected" role="status">
              <CircleCheck className="win" size={18} aria-hidden="true" />
              <div>
                <strong>
                  Authorized with {info.name}
                  {oauthState.result.account_label ? " · " + oauthState.result.account_label : ""}
                </strong>
                <small>
                  {oauthState.result.connector_updated
                    ? "Credentials updated on this connector."
                    : oauthCap?.resource_kind
                      ? "Choose what to import below, then click Connect."
                      : "Confirm settings below, then click Connect."}
                </small>
              </div>
              <button type="button" className="text-link" disabled={busy} onClick={() => void startOAuth()}>
                Reconnect
              </button>
            </div>
          )}

          {oauthState.phase === "error" && (
            <div className="ps-oauth-error" role="alert">
              <div className="ps-oauth-waiting-head">
                <CircleAlert className="loss" size={18} aria-hidden="true" />
                <div>
                  <strong>Couldn’t finish {info.name} authorization</strong>
                  <small className="loss">{oauthState.message}</small>
                </div>
              </div>
              <div className="ps-oauth-actions">
                <button type="button" className="btn" onClick={() => void startOAuth()}>
                  <RefreshCw size={14} aria-hidden="true" /> Retry
                </button>
                <button
                  type="button"
                  className="text-link"
                  onClick={() => {
                    cancelActiveFlow(true);
                    setManualOverride(true);
                  }}
                >
                  <KeyRound size={14} aria-hidden="true" /> Use API key manually
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Subtle note when OAuth is supported by the provider but needs operator client config, or toggle back to OAuth. */}
      {info.token && !useOAuth && !oauthLoading && (
        <>
          {supportsOAuth ? (
            <button
              type="button"
              className="text-link ps-oauth-toggle"
              onClick={() => {
                setHasTokenInput(false);
                setManualOverride(false);
              }}
            >
              <ExternalLink size={14} aria-hidden="true" /> Connect with {info.name} in browser instead
            </button>
          ) : oauthCap?.needs_client_config ? (
            <p className="ps-oauth-hint">
              One-click browser OAuth isn’t configured for {info.name} on this instance. Connect with an API
              key below.
            </p>
          ) : null}
        </>
      )}

      {/* Resource selection (dropdown / checklist after OAuth, or manual inputs). */}
      {showResourceStep && provider === "posthog" && (
        <div className="ps-connection-section ps-resource-block">
          {resources.length > 0 && !manualResourceEntry ? (
            <>
              <div className="ps-resource-head">
                <label htmlFor="posthog-project-select">PostHog project</label>
                <div className="ps-resource-tools">
                  {canRefreshResources && (
                    <button
                      type="button"
                      className="text-link"
                      disabled={loadingResources}
                      onClick={() => void refreshResources()}
                    >
                      <RefreshCw className={loadingResources ? "spinning" : ""} /> Refresh
                    </button>
                  )}
                  <button type="button" className="text-link" onClick={() => setManualResourceEntry(true)}>
                    Enter ID manually
                  </button>
                </div>
              </div>
              {resourcesError && <small className="loss">{resourcesError}</small>}
              <select
                id="posthog-project-select"
                className="field"
                name="project_id"
                value={projectId}
                required
                onChange={(e) => {
                  const nextId = e.currentTarget.value;
                  setProjectId(nextId);
                  const picked = resources.find((item) => item.id === nextId);
                  if (picked && !source) {
                    const accountLabel =
                      oauthState.phase === "authorized" ? oauthState.result.account_label : null;
                    onSuggestName(defaultConnectorName("posthog", accountLabel, picked.name));
                  }
                }}
              >
                <option value="">Select a PostHog project…</option>
                {projectId && !resources.some((item) => item.id === projectId) && (
                  <option value={projectId}>Current project (ID {projectId})</option>
                )}
                {resources.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} (ID {item.id})
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              <div className="ps-resource-head">
                <label htmlFor="posthog-project-input">Project ID</label>
                <div className="ps-resource-tools">
                  {canRefreshResources && (
                    <button
                      type="button"
                      className="text-link"
                      disabled={loadingResources}
                      onClick={() => void refreshResources()}
                    >
                      <RefreshCw className={loadingResources ? "spinning" : ""} /> Load projects
                    </button>
                  )}
                  {resources.length > 0 && (
                    <button type="button" className="text-link" onClick={() => setManualResourceEntry(false)}>
                      Pick from list
                    </button>
                  )}
                </div>
              </div>
              {resourcesError && <small className="loss">{resourcesError}</small>}
              <input
                id="posthog-project-input"
                className="field"
                name="project_id"
                inputMode="numeric"
                value={projectId}
                onChange={(e) => setProjectId(e.currentTarget.value)}
                placeholder="From project settings"
                required
              />
            </>
          )}
          <details
            className="ps-posthog-advanced"
            open={!!(config?.events?.length || config?.include_pageviews === false)}
          >
            <summary>Event filter &amp; page activity (optional)</summary>
            <div className="ps-connection-section ps-posthog-advanced-body">
              <small>
                By default, ProdSpan syncs the last 30 days of $exception, custom product events, UX friction
                ($rageclick, $deadclick, $web_vitals, funnel_dropoff), $survey sent, and sampled page
                activity.
              </small>
              <input type="hidden" name="include_pageviews" value={includePageviews ? "true" : "false"} />
              <label className="ps-posthog-checkbox">
                <input
                  type="checkbox"
                  checked={includePageviews}
                  onChange={(e) => setIncludePageviews(e.currentTarget.checked)}
                />
                <span>Include page activity ($pageview, capped per sync)</span>
              </label>
              <label>
                Specific event names <span>(optional)</span>
                <textarea
                  className="field"
                  name="posthog_events"
                  rows={2}
                  placeholder="signup_completed, checkout_started, $exception"
                  value={posthogEvents}
                  onChange={(e) => setPosthogEvents(e.currentTarget.value)}
                />
                <small>
                  Leave blank to sync all default and custom product events. Separate up to 25 names with
                  commas or new lines.
                </small>
              </label>
            </div>
          </details>
        </div>
      )}

      {showResourceStep && provider === "github" && (
        <ResourceChecklist
          label="Repositories"
          name="repos"
          max={10}
          placeholder="Filter repositories…"
          manualLabel="Repositories"
          manualPlaceholder="owner/repository"
          manualHint={`Separate up to 10 repositories with commas.${!desktop ? " Set up a webhook in each." : ""}`}
          resources={resources}
          selected={selectedRepos}
          manualMode={manualResourceEntry}
          manualValue={manualRepos}
          loading={loadingResources}
          error={resourcesError}
          onChangeSelected={(next) => {
            setSelectedRepos(next);
            setManualRepos(next.join(", "));
          }}
          onChangeManualValue={(next) => {
            setManualRepos(next);
            setSelectedRepos(
              next
                .split(/[,\s]+/)
                .map((item) => item.trim())
                .filter(Boolean),
            );
          }}
          onToggleManual={() => setManualResourceEntry((prev) => !prev)}
          onRefresh={canRefreshResources ? () => void refreshResources() : undefined}
        />
      )}

      {showResourceStep && provider === "slack" && (
        <ResourceChecklist
          label="Channels"
          name="channels"
          max={25}
          prefix="#"
          placeholder="Filter channels…"
          manualLabel="Channel IDs"
          manualPlaceholder="C04EXAMPLE, C05EXAMPLE"
          manualHint="Copy up to 25 IDs from Slack channel details and separate them with commas."
          resources={resources}
          selected={selectedChannels}
          manualMode={manualResourceEntry}
          manualValue={manualChannels}
          loading={loadingResources}
          error={resourcesError}
          onChangeSelected={(next) => {
            setSelectedChannels(next);
            setManualChannels(next.join(", "));
          }}
          onChangeManualValue={(next) => {
            setManualChannels(next);
            setSelectedChannels(
              next
                .split(/[,\s]+/)
                .map((item) => item.trim())
                .filter(Boolean),
            );
          }}
          onToggleManual={() => setManualResourceEntry((prev) => !prev)}
          onRefresh={canRefreshResources ? () => void refreshResources() : undefined}
        />
      )}

      {/* Manual token entry (hidden when OAuth mode is active or still checking availability). */}
      {info.token && !useOAuth && (!oauthLoading || !!source) && (
        <label>
          {source?.has_credentials ? "Replace polling token" : "Access token for polling"}{" "}
          {(!desktop || source?.has_credentials) && <span>(optional)</span>}
          <input
            className="field"
            name="credentials"
            required={desktop && !source?.has_credentials}
            type="password"
            autoComplete="new-password"
            maxLength={4096}
            placeholder={source?.has_credentials ? "Keep saved token" : "Paste a read-only token"}
            onChange={(e) => setHasTokenInput(!!e.currentTarget.value.trim())}
          />
          <small>{info.token}</small>
        </label>
      )}

      {/* Polling schedule (shown once OAuth is authorized, token is entered, or credentials already saved). */}
      {showPollingSchedule && (
        <div className="ps-connection-pair">
          <label>
            Import schedule
            <select
              className="field"
              value={manualSchedule ? "manual" : "poll"}
              onChange={(e) => setManualSchedule(e.currentTarget.value === "manual")}
            >
              <option value="poll">Automatic</option>
              <option value="manual">Manual only</option>
            </select>
          </label>
          {manualSchedule ? (
            <input name="minutes" type="hidden" value="manual" />
          ) : (
            <label>
              Polling interval in minutes
              <input
                className="field"
                name="minutes"
                type="number"
                min={5}
                max={1440}
                required
                defaultValue={(config?.poll_interval_sec ?? 900) / 60}
              />
            </label>
          )}
        </div>
      )}

      {!desktop && showResourceStep && (
        <label>
          {source ? "Replace webhook signing secret" : "Webhook signing secret"} <span>(optional)</span>
          <input
            className="field"
            type="password"
            autoComplete="new-password"
            name="secret"
            minLength={16}
            maxLength={2048}
            placeholder={source ? "Keep saved secret" : "At least 16 characters"}
          />
          <small>
            {source
              ? "Replacing this secret stops deliveries signed with the old one."
              : info.signing === "shared"
                ? "Leave blank to generate a secret. You’ll see it once in the next step."
                : "You can add the provider’s signing secret after you get the webhook URL."}
          </small>
        </label>
      )}
    </div>
  );
}

function SourceForm({
  entry,
  source,
  sources,
  list,
  oauthProviders,
  oauthLoading,
  busy,
  save,
  onReconnected,
  inspect,
  back,
}: {
  entry: ConnectorEntry;
  source?: Connector;
  sources?: Connector[];
  list: SurfaceList;
  oauthProviders?: OAuthProvidersResponse;
  oauthLoading: boolean;
  busy: boolean;
  save: (payload: ReturnType<typeof connectorPayload>) => Promise<void>;
  onReconnected?: () => void;
  inspect: (id: string) => void;
  back: () => void;
}) {
  const [provider, setProvider] = useState<Provider>(
    isProvider(source?.provider) ? source.provider : (entry.provider ?? "github"),
  );
  const [surface, setSurface] = useState(source?.config?.surface_slug ?? entry.surface ?? "");
  const [name, setName] = useState(source?.name ?? "");
  const [nameTouched, setNameTouched] = useState(!!source?.name);
  const [oauthStatus, setOAuthStatus] = useState<OAuthFormStatus>({
    connected: false,
    waiting: false,
    requireAuthBeforeSubmit: false,
  });
  const [error, setError] = useState("");
  const existing = sources?.filter((c) => c.provider === provider && c.id !== source?.id);
  const alert = useRef<HTMLParagraphElement>(null);
  const destination = list.options.find((item) => item.slug === surface);
  const webhookOnly = desktop && !providers[provider].token;
  const oauthCap = oauthProviders?.providers?.[provider];
  const oauthEnabled = !!preferredOAuthFlow(oauthCap);
  const unavailable = webhookOnly || (!!surface && !destination);

  const suggestName = useCallback(
    (suggested: string) => {
      if (!nameTouched && !source) setName(suggested);
    },
    [nameTouched, source],
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || unavailable || oauthStatus.waiting || oauthStatus.requireAuthBeforeSubmit) return;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    values.name = name;
    try {
      const payload = connectorPayload(provider, values, source, {
        oauthGrantId: oauthStatus.grantId,
        oauthConnected: oauthStatus.connected,
      });
      if (existing?.some((item) => item.name === payload.name))
        throw new ConnectorInputError(
          "name",
          "A source with this name already exists. Choose a different name.",
        );
      await save(payload);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409
          ? "That name is already in use. Choose a different name."
          : (e as Error).message,
      );
      requestAnimationFrame(() => {
        const field = e instanceof ConnectorInputError ? form.elements.namedItem(e.field) : null;
        if (field instanceof HTMLElement) field.focus();
        else alert.current?.focus();
      });
    }
  }

  return (
    <form className="ps-connection-section" onSubmit={submit} onChange={() => setError("")} noValidate>
      <fieldset disabled={busy} className="ps-setup-fields source-configuration">
        <div className="source-context">
          <ConnectionRoute key={provider + surface} provider={provider} />
          <label>
            Provider
            <select
              className="field"
              data-initial-focus
              disabled={!!source || oauthStatus.waiting}
              value={provider}
              onChange={(e) => {
                setProvider(e.currentTarget.value as Provider);
                if (!nameTouched) setName("");
                setError("");
              }}
            >
              {Object.entries(providers).map(([key, info]) => (
                <option key={key} value={key}>
                  {info.name}
                </option>
              ))}
            </select>
          </label>
          <div key={"context-" + provider} className="ps-connection-caption" aria-live="polite">
            <h3>{providers[provider].events}</h3>
            {destination && (
              <div className="source-target" key={destination.id}>
                <ArrowRight size={15} aria-hidden="true" /> {destination.name}
              </div>
            )}
            <p>
              {desktop ? (
                webhookOnly ? (
                  <TeamAccess>
                    Custom webhooks need a team address where your service can send events.
                  </TeamAccess>
                ) : source?.auth_method === "oauth" ? (
                  "Connected with OAuth. Reconnect anytime or switch to an API key."
                ) : source?.has_credentials ? (
                  "Leave the token blank to keep your saved credentials."
                ) : oauthEnabled ? (
                  "Connect in your browser with OAuth, or switch to a manual read-only API key."
                ) : (
                  "Use a read-only token to import data while ProdSpan is open."
                )
              ) : source?.has_credentials ? (
                "Leave token and secret fields blank to keep your saved credentials."
              ) : oauthEnabled ? (
                "Authorize in your browser for scheduled imports, or use a manual token or webhook."
              ) : providers[provider].token ? (
                "Use a read-only token for scheduled imports, or leave it blank for webhook delivery."
              ) : (
                "Send a signed JSON request from your server."
              )}
            </p>
          </div>
          {!source && !!existing?.length && (
            <div className="ps-connection-existing">
              <span>Already added</span>
              {existing.map((c) => (
                <button key={c.id} type="button" className="text-link" onClick={() => inspect(c.id)}>
                  {c.name} <ArrowRight />
                </button>
              ))}
            </div>
          )}
        </div>
        {!webhookOnly && (
          <div className="ps-connection-section source-settings">
            <div className="ps-connection-pair">
              <label>
                Name
                <input
                  className="field"
                  name="name"
                  required
                  maxLength={120}
                  placeholder="Production events"
                  value={name}
                  onChange={(e) => {
                    setName(e.currentTarget.value);
                    setNameTouched(!!e.currentTarget.value.trim());
                  }}
                />
              </label>

              <SurfacePicker list={list} selected={surface} onSelect={setSurface} />
            </div>
            {/* Remount all provider & OAuth state whenever the provider changes. */}
            <SourceFields
              key={provider + ":" + (source?.id ?? "new")}
              provider={provider}
              source={source}
              oauthCap={oauthCap}
              oauthLoading={oauthLoading}
              busy={busy}
              onSuggestName={suggestName}
              onOAuthChange={setOAuthStatus}
              onReconnected={onReconnected}
            />
          </div>
        )}
      </fieldset>
      {error && (
        <p tabIndex={-1} ref={alert} role="alert" className="loss">
          {error}
        </p>
      )}
      <div className="ps-connection-actions">
        <button type="button" className="btn" disabled={busy} onClick={back}>
          Cancel
        </button>
        <Button
          type="submit"
          size="sm"
          finish="smoked"
          disabled={busy || unavailable || oauthStatus.waiting || oauthStatus.requireAuthBeforeSubmit}
          loading={busy}
        >
          {source ? "Save changes" : "Connect"}
        </Button>
      </div>
    </form>
  );
}

export function Secret({ value, label, onCopy }: { value: string; label: string; onCopy?: () => void }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  function copiedValue() {
    setManual(false);
    setCopied(true);
    onCopy?.();
  }
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <>
      <div className="copy-field">
        <input
          ref={input}
          className="field"
          readOnly
          autoFocus={label === "API key"}
          onCopy={copiedValue}
          value={value}
          aria-label={label}
          onFocus={(e) => e.target.select()}
        />
        <button
          title={copied ? "Copied" : "Copy"}
          className="btn square"
          aria-label={copied ? "Copied" : "Copy " + label}
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              copiedValue();
            } catch {
              input.current?.focus();
              input.current?.select();
              setManual(true);
            }
          }}
        >
          <span className="state-icons" aria-hidden="true" data-alternate={copied}>
            <Clipboard />
            <Check />
          </span>
        </button>
      </div>
      {manual && <small role="status">Value selected. Use your device’s Copy command.</small>}
    </>
  );
}
function WebhookSetup({
  provider,
  url,
  secret,
  onCopy,
  prompt,
  saveSecret,
  busy,
}: {
  provider: Provider;
  url: string;
  secret?: string;
  onCopy: () => void;
  prompt: "required" | "optional" | null;
  saveSecret: (secret: string) => void;
  busy: boolean;
}) {
  const info = providers[provider];
  if (desktop)
    return (
      <TeamAccess>Webhooks need a team address. Use polling to import data on this computer.</TeamAccess>
    );
  const local =
    location.protocol !== "https:" ||
    /^(?:localhost|\[::1\]|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(location.hostname);
  return (
    <div className="ps-connection-section">
      <p>{info.webhook}</p>
      <div>
        <b>Webhook URL</b>
        <Secret value={url} label="webhook URL" />
        {local && (
          <small>
            External providers need a public HTTPS address. Use your server’s public origin and keep the full
            path and workspace ID.
          </small>
        )}
      </div>
      {secret ? (
        <div>
          <b>Signing secret</b>
          <Secret value={secret} label="signing secret" onCopy={onCopy} />
          <small>Copy this secret into the sender and store it securely. You can replace it later.</small>
        </div>
      ) : prompt ? (
        <form
          className="ps-connection-section"
          onSubmit={(e) => {
            e.preventDefault();
            const value = new FormData(e.currentTarget).get("secret");
            if (typeof value === "string") saveSecret(value.trim());
          }}
        >
          <label>
            {info.name} signing secret
            <input
              className="field"
              type="password"
              autoComplete="new-password"
              name="secret"
              minLength={16}
              maxLength={2048}
              required
              disabled={busy}
            />
            {prompt === "optional" && (
              <small>
                If you already saved it, check status. Saving a new secret replaces the current one.
              </small>
            )}
          </label>
          <button className="btn" type="submit" disabled={busy}>
            Save signing secret
          </button>
        </form>
      ) : (
        <small>Use the saved signing secret at both ends. To replace it, edit the source.</small>
      )}
      <p>{info.test}</p>
      {provider === "custom_webhook" && (
        <details>
          <summary>Required signal fields</summary>
          <p>
            Include schema_version “ops/v1”, a unique UUID in signal_id, an ISO timestamp with time zone and a
            title.
          </p>
          <p>
            For a support ticket, use source “webhook_custom”, signal_category “qualitative”, facet_type
            “feedback” and signal_type “support_ticket”.
          </p>
        </details>
      )}
    </div>
  );
}

function Status({
  record,
  queued,
  viewFailures,
  onInspectSurface,
}: {
  record: ConnectorDetail;
  queued: boolean;
  viewFailures?: () => void;
  onInspectSurface?: (slug: string) => void;
}) {
  const detectedOrigin = safeExternalHttpsUrl(record.config?.detected_origin);
  const latest = record.runs[0];
  const failureDetail = syncFailureSummary(record);
  const running = latest?.status === "running" || record.status === "syncing" || queued;
  const failed =
    latest?.status === "failed" ||
    (latest?.status === "partial" && !!record.last_synced_at) ||
    !!failureDetail;
  const paused = needsActivation(record.status);
  const count = record.last_webhook_accepted;
  const webhook = !!record.last_webhook_at;
  const latestIsWebhook =
    record.last_webhook_at &&
    (!record.last_synced_at || Date.parse(record.last_webhook_at) > Date.parse(record.last_synced_at));
  const title = paused
    ? record.status === "paused"
      ? "Source paused"
      : "Source disabled"
    : queued
      ? "Sync queued"
      : running
        ? "Sync in progress"
        : failed
          ? latest?.status === "partial"
            ? "Some signals need review"
            : "Sync needs attention"
          : latestIsWebhook
            ? "Webhook received"
            : record.last_synced_at
              ? "Sync complete"
              : record.has_credentials
                ? "Ready for the first sync"
                : "Waiting for a signed event";
  return (
    <div className="ps-connection-section">
      <div className="ps-connection-state" role={failed ? "alert" : "status"}>
        {paused ? (
          <Clock3 />
        ) : running ? (
          <Spinner />
        ) : failed ? (
          <CircleAlert className="loss" />
        ) : webhook || !!record.last_synced_at ? (
          <CircleCheck className="win" />
        ) : (
          <Clock3 />
        )}
        <div>
          <h3>{title}</h3>
          {paused ? (
            <p>Enable this source to resume incoming deliveries and scheduled imports.</p>
          ) : running ? (
            <p>Check back for the result. You can close this window while the import runs.</p>
          ) : failed ? (
            <p className={failureDetail ? "loss ps-sync-error-detail" : undefined}>
              {failureDetail ||
                (latest?.status === "partial"
                  ? "Review failed imports to see which signals were rejected."
                  : "Check the token, access permissions and provider limits before trying again.")}
            </p>
          ) : !record.last_synced_at && !webhook ? (
            <p>
              {record.has_credentials
                ? "Start an import to check the credentials and provider permissions."
                : "Send a supported event from your provider. A test ping or duplicate won’t count as a delivery."}
            </p>
          ) : latest?.status === "succeeded" && !latest.signals_ingested && !webhook ? (
            <p>No new signals matched. Check the source settings or import the last 30 days.</p>
          ) : (
            <p>New signals appear in Signals as processing finishes.</p>
          )}
        </div>
      </div>
      <dl className="ps-connection-facts">
        {record.has_credentials && (
          <div>
            <dt>Authentication</dt>
            <dd>
              {record.auth_method === "oauth"
                ? "OAuth" + (record.oauth_account ? " · " + record.oauth_account : "")
                : "API key"}
            </dd>
          </div>
        )}
        <div>
          <dt>Webhook</dt>
          <dd>
            {record.last_webhook_at ? (
              <time
                title={new Date(record.last_webhook_at).toLocaleString()}
                dateTime={record.last_webhook_at}
              >
                {count !== null ? num(count) + " queued · " : ""}
                {timeAgo(record.last_webhook_at)}
              </time>
            ) : (
              "No delivery recorded"
            )}
          </dd>
        </div>
        {record.has_credentials && (
          <div>
            <dt>Polling</dt>
            <dd>
              {record.config.poll_interval_sec
                ? "Every " + num(record.config.poll_interval_sec / 60) + " min"
                : "Manual only"}
            </dd>
          </div>
        )}
        {detectedOrigin && (
          <div>
            <dt>Detected app URL</dt>
            <dd className="ps-detected-origin-dd">
              <a
                className="text-link"
                href={detectedOrigin}
                target="_blank"
                rel="noopener noreferrer nofollow"
              >
                {formatWebsiteHost(detectedOrigin)}
                <ExternalLink size={13} aria-hidden="true" />
              </a>
              {record.config.surface_slug && onInspectSurface && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => onInspectSurface(record.config.surface_slug!)}
                >
                  Scan surface <ArrowRight size={13} aria-hidden="true" />
                </button>
              )}
            </dd>
          </div>
        )}
        {record.runs.slice(0, 3).map((run) => (
          <div key={run.id} className={run.error_summary ? "ps-run-with-error" : undefined}>
            <dt>
              <time dateTime={run.started_at} title={new Date(run.started_at).toLocaleString()}>
                {timeAgo(run.started_at)}
              </time>
              {" · "}
              {run.status}
            </dt>
            <dd>
              {run.status === "running" ? (
                "Importing…"
              ) : (
                <>
                  {num(run.signals_ingested)} queued · {num(run.signals_deduped)} skipped ·{" "}
                  {num(run.signals_dlq)} rejected
                </>
              )}
            </dd>
            {run.error_summary && <small className="loss ps-run-error">{run.error_summary}</small>}
          </div>
        ))}
      </dl>
      {viewFailures && !!latest?.signals_dlq && (
        <button className="text-link" type="button" onClick={viewFailures}>
          Review failed imports <ArrowRight />
        </button>
      )}
    </div>
  );
}

export function ConnectorSetup({
  entry,
  list,
  sources,
  close,
  reload,
  viewFailures,
}: {
  entry: ConnectorEntry;
  list: SurfaceList;
  sources?: Connector[];
  close: () => void;
  reload: () => void;
  viewFailures: () => void;
}) {
  const { session, go, setParams } = useApp();
  const canManage = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const [stage, setStage] = useState<Stage>(entry.connectorId ? "Status" : "Source");
  const [id, setId] = useState(entry.connectorId);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [method, setMethod] = useState(desktop ? "poll" : "webhook");
  const [backfill, setBackfill] = useState(false);
  const [oneTime, setOneTime] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [needsSecret, setNeedsSecret] = useState(false);
  const [providedSecret, setProvidedSecret] = useState(false);
  const [queued, setQueued] = useState<{ previous?: string; until: number }>();
  const [saved, setSaved] = useState<Connector>();
  const content = useRef<HTMLDivElement>(null);
  const [watch, setWatch] = useState(true);
  const { data: oauthProviders, isLoading: oauthLoading } = useSWR<OAuthProvidersResponse>(
    canManage ? "/v1/connectors/oauth/providers" : null,
    (path: string) => api<OAuthProvidersResponse>(path),
    { shouldRetryOnError: false, revalidateOnFocus: false },
  );
  const { data, error, isValidating, mutate } = useSWR<ConnectorDetail, ApiError>(
    id ? "/v1/connectors/" + id : null,
    (path: string) => api<ConnectorDetail>(path),
    {
      fallbackData: saved && saved.id === id ? { ...saved, runs: [] } : undefined,
      shouldRetryOnError: false,
      refreshInterval: (value) => {
        if (!watch || stage === "Source" || (value && needsActivation(value.status))) return 0;
        if (queued || value?.runs[0]?.status === "running") return 3000;
        return value?.last_webhook_at && (!value.has_credentials || value.last_synced_at) ? 0 : 7000;
      },
    },
  );
  const source = data ?? saved;
  const provider = source?.provider;
  const valid = isProvider(provider) ? provider : undefined;
  const polling = !!source?.has_credentials && valid && !!providers[valid].token;
  const paused = !!source && needsActivation(source.status);
  const currentRun = data?.runs[0];
  const waiting = !!queued && queued.previous === currentRun?.id;
  const syncing = waiting || currentRun?.status === "running" || source?.status === "syncing";
  const url =
    source && !desktop
      ? location.origin +
        "/v1/ingest/webhooks/" +
        source.provider +
        "/" +
        source.id +
        "?workspace_id=" +
        session.workspace_id
      : "";
  const alert = useRef<HTMLParagraphElement>(null);
  const needsCopy = !!oneTime && !copied && method === "webhook";
  // A provider can issue the signing secret only after its endpoint exists.
  // On a later visit, offer direct entry without ever reading an old secret.
  const offerSecret =
    canManage &&
    valid &&
    providers[valid].signing === "provider" &&
    !providedSecret &&
    !source?.last_webhook_at;

  useEffect(() => {
    if (!queued) return;
    if (currentRun?.id !== queued.previous) {
      setQueued(undefined);
      return;
    }
    const timer = setTimeout(
      () => {
        setQueued(undefined);
        setMessage("The queue has not started this import yet. Check the worker, then refresh the status.");
      },
      Math.max(0, queued.until - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [queued, currentRun?.id]);
  useEffect(() => {
    if (!id || stage === "Source") return;
    setWatch(true);
    const timer = setTimeout(() => setWatch(false), 180000);
    return () => clearTimeout(timer);
  }, [id, stage, queued]);
  useEffect(() => {
    if (!id) return;
    const dialog = content.current?.closest("dialog");
    if (dialog) dialog.scrollTop = 0;
    content.current?.focus({ preventScroll: true });
  }, [stage, id]);
  useEffect(() => {
    if (message) alert.current?.focus();
  }, [message]);

  function change(next: Stage) {
    setMessage("");
    setStage(next);
  }
  function dismiss() {
    if (needsCopy) {
      setMessage("Copy the signing secret before closing, or confirm that you’ve saved it.");
      return;
    }
    if (id) reload();
    close();
  }
  async function save(payload: ReturnType<typeof connectorPayload>) {
    setBusy(true);
    try {
      const result = await api<Connector & { webhook_secret?: string; webhook_url?: string }>(
        id ? "/v1/connectors/" + id : "/v1/connectors",
        payload,
        id ? "PATCH" : "POST",
      );
      // The one-time signing secret stays outside SWR and the shared source list.
      const { webhook_secret, webhook_url: _path, ...stored } = result;
      const shared = providers[payload.provider].signing === "shared";
      setOneTime(shared && !desktop ? webhook_secret : undefined);
      setCopied(false);
      setNeedsSecret(!desktop && !shared && !id && !payload.webhook_secret);
      if (payload.webhook_secret) setProvidedSecret(true);
      setMethod(stored.has_credentials && !payload.webhook_secret ? "poll" : "webhook");
      setSaved(stored);
      setId(stored.id);
      if (id) void mutate({ ...stored, runs: data?.runs ?? [] });
      reload();
      change("Delivery");
    } finally {
      setBusy(false);
    }
  }
  async function act(callback: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await callback();
      void mutate();
      reload();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function sync() {
    if (syncing) return;
    void act(async () => {
      await api("/v1/connectors/" + id + "/sync", { full_backfill: stage === "Delivery" && backfill });
      setQueued({ previous: currentRun?.id, until: Date.now() + 90000 });
      setBackfill(false);
      change("Status");
    });
  }
  function saveSecret(secret: string) {
    if (secret.length < 16) {
      setMessage("Use at least 16 characters for the signing secret.");
      return;
    }
    void act(async () => {
      await api("/v1/connectors/" + id, { webhook_secret: secret }, "PATCH");
      setNeedsSecret(false);
      setProvidedSecret(true);
    });
  }
  function openDelivery() {
    setMethod(polling ? "poll" : "webhook");
    change("Delivery");
  }
  function openSignals() {
    reload();
    go("/signals", {
      mode: "raw_signals",
      from: "now-30d",
      to: "now",
      live: 1,
      pin: null,
      compare: null,
      q: "attr.provenance.connector_id:" + id,
    });
  }

  return (
    <Dialog
      className="ps-connector-dialog"
      title={id ? (source?.name ?? "Source details") : "Add connector"}
      busy={busy}
      close={dismiss}
    >
      <div
        ref={content}
        tabIndex={-1}
        role="group"
        aria-label={"Step " + (stages.indexOf(stage) + 1) + " of 3, " + stage}
        className="ps-setup-form ps-connection-section"
      >
        <ol className="ps-connection-trail" aria-label="Connector setup">
          {stages.map((name) => {
            const Step = stages.indexOf(name) < stages.indexOf(stage) ? Check : stepMarks[name];
            return (
              <li
                key={name}
                aria-current={stage === name ? "step" : undefined}
                data-passed={stages.indexOf(name) < stages.indexOf(stage)}
              >
                <span>
                  <Step aria-hidden="true" />
                </span>
                {name}
              </li>
            );
          })}
        </ol>
        {error && (
          <State
            error={
              error.status === 404 ? "This connector is unavailable in the current workspace." : error.message
            }
            retry={() => void mutate()}
          />
        )}
        {id && !data && !error && <State />}
        {source && !valid && <p role="alert">This provider does not support guided setup.</p>}
        <div className="ps-connection-section ps-connection-step" key={stage}>
          {stage === "Source" && canManage && (!id || valid) && (
            <SourceForm
              entry={entry}
              source={source}
              sources={sources}
              list={list}
              oauthProviders={oauthProviders}
              oauthLoading={oauthLoading}
              busy={busy}
              save={save}
              onReconnected={() => {
                void mutate();
                reload();
              }}
              back={() => (id ? change("Status") : dismiss())}
              inspect={(value) => {
                setId(value);
                change("Status");
              }}
            />
          )}
          {stage === "Delivery" && valid && source && (
            <>
              {polling && (
                <SegmentedControl
                  aria-label="Delivery method"
                  items={[
                    { label: "Polling", value: "poll" },
                    { label: "Webhook", value: "webhook" },
                  ]}
                  value={method}
                  onValueChange={(next) => {
                    if (busy) return;
                    setMethod(next);
                    setMessage("");
                  }}
                />
              )}
              {method === "poll" && polling ? (
                <div className="ps-connection-section">
                  <div>
                    <h3>
                      {source.config.poll_interval_sec
                        ? "Every " + num(source.config.poll_interval_sec / 60) + " minutes"
                        : "Manual imports"}
                    </h3>
                    <p>{providers[valid].poll}</p>
                  </div>
                  {canManage && !paused && (
                    <div>
                      <label>
                        <input
                          type="checkbox"
                          checked={backfill}
                          disabled={busy || syncing}
                          onChange={(e) => setBackfill(e.currentTarget.checked)}
                        />
                        Import the last 30 days
                      </label>
                      <small>
                        {valid === "posthog"
                          ? "First PostHog sync imports the last 30 days automatically. Check this box to force a full 30-day re-import."
                          : "By default, sync from the last checkpoint or the past 24 hours for a new source."}
                      </small>
                    </div>
                  )}
                </div>
              ) : (
                <WebhookSetup
                  provider={valid}
                  url={url}
                  secret={oneTime}
                  onCopy={() => {
                    setCopied(true);
                    setMessage("");
                  }}
                  prompt={needsSecret ? "required" : offerSecret ? "optional" : null}
                  saveSecret={saveSecret}
                  busy={busy}
                />
              )}
              {oneTime && method === "webhook" && (
                <label>
                  <input
                    type="checkbox"
                    checked={copied}
                    onChange={(e) => {
                      setCopied(e.currentTarget.checked);
                      setMessage("");
                    }}
                  />
                  I’ve saved this one-time secret
                </label>
              )}
              <div className="ps-connection-actions">
                {canManage && (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || needsCopy}
                    onClick={() => change("Source")}
                  >
                    Edit source
                  </button>
                )}
                {method === "poll" && polling && canManage && !paused && !syncing ? (
                  <>
                    <button className="btn" disabled={busy} onClick={() => change("Status")}>
                      Check status
                    </button>
                    <Button finish="smoked" size="sm" disabled={busy} loading={busy} onClick={sync}>
                      Sync now
                    </Button>
                  </>
                ) : (
                  <Button
                    finish="smoked"
                    size="sm"
                    disabled={busy || needsCopy || (method === "webhook" && needsSecret)}
                    onClick={() => {
                      change("Status");
                      void mutate();
                    }}
                  >
                    Check status
                  </Button>
                )}
              </div>
            </>
          )}
          {stage === "Status" && data && valid && (
            <>
              <div className="ps-connection-actions">
                <span>
                  {providers[valid].name}
                  {data.config.surface_slug ? " · " + data.config.surface_slug : ""}
                </span>
                <button
                  type="button"
                  className="text-link"
                  disabled={busy || isValidating}
                  onClick={() => {
                    setMessage("");
                    void mutate();
                  }}
                >
                  <RefreshCw className={isValidating ? "spinning" : ""} /> Refresh
                </button>
              </div>
              <Status
                record={data}
                queued={waiting}
                viewFailures={session.role !== "viewer" ? viewFailures : undefined}
                onInspectSurface={(slug) => {
                  reload();
                  close();
                  setParams({ drawer: "surface:" + slug, tab: null });
                }}
              />
              <div className="ps-connection-actions">
                <button className="btn" disabled={busy} onClick={openDelivery}>
                  {polling ? "Delivery settings" : "Webhook"}
                </button>
                {canManage && (
                  <button className="btn" disabled={busy} onClick={() => change("Source")}>
                    Edit source
                  </button>
                )}
                {paused && canManage ? (
                  <Button
                    size="sm"
                    finish="smoked"
                    disabled={busy}
                    loading={busy}
                    onClick={() =>
                      void act(async () => {
                        await api("/v1/connectors/" + id, { status: "active" }, "PATCH");
                      })
                    }
                  >
                    Enable
                  </Button>
                ) : (
                  polling &&
                  canManage && (
                    <Button
                      size="sm"
                      finish="smoked"
                      disabled={busy || syncing}
                      loading={busy}
                      onClick={sync}
                    >
                      {currentRun?.status === "failed" ? "Retry sync" : "Sync now"}
                    </Button>
                  )
                )}
              </div>
              <div className="ps-connection-actions ps-connection-footer">
                {canManage && (
                  <button
                    className="text-link"
                    disabled={busy}
                    onClick={() => {
                      reload();
                      go("/get-started");
                    }}
                  >
                    Setup checklist <ArrowRight />
                  </button>
                )}
                <button className="text-link" disabled={busy} onClick={openSignals}>
                  View signals <ArrowRight />
                </button>
                <button className="btn" disabled={busy} onClick={dismiss}>
                  Done
                </button>
              </div>
            </>
          )}
          {message && (
            <p ref={alert} tabIndex={-1} role="alert" className="loss">
              {message}
            </p>
          )}
          {message && needsCopy && (
            <button className="text-link" type="button" onClick={close}>
              Close without saving the secret
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
