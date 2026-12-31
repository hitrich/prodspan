"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Github,
  ChartNoAxesColumnIncreasing,
  CircleDashed,
  CreditCard,
  MessagesSquare,
  Slack,
  Headset,
  Webhook,
  Plug,
  Radio,
  Check,
  CircleAlert,
  CircleCheck,
  Clipboard,
  Clock3,
  RefreshCw,
} from "lucide-react";
import { Button, SegmentedControl, Spinner } from "@prodspan/ui";
import useSWR from "swr";
import { api, ApiError, Dialog, num, State, timeAgo, useApp } from "../shared";
import { desktop, TeamAccess } from "../desktop";
import { SpanMascot } from "../brand";
import { SurfacePicker, type SurfaceList } from "./source-import";
import {
  type Connector,
  type ConnectorDetail,
  type Provider,
  ConnectorInputError,
  connectorPayload,
  isProvider,
  needsActivation,
  providers,
} from "./connector-model";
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

function SourceFields({ provider, source }: { provider: Provider; source?: Connector }) {
  const info = providers[provider];
  const config = source?.config;
  const [polling, setPolling] = useState(!!source?.has_credentials);
  const [manual, setManual] = useState(!!source?.has_credentials && !config?.poll_interval_sec);
  return (
    <div className="ps-connection-section">
      {provider === "github" && (
        <label>
          Repositories
          <input
            className="field"
            name="repos"
            placeholder="owner/repository"
            defaultValue={config?.repos?.join(", ")}
            required
          />
          <small>Separate up to 10 repositories with commas.{!desktop && " Set up a webhook in each."}</small>
        </label>
      )}
      {provider === "slack" && (
        <label>
          Channel IDs
          <input
            className="field"
            name="channels"
            placeholder="C04EXAMPLE, C05EXAMPLE"
            defaultValue={config?.channels?.join(", ")}
            required
          />
          <small>Copy up to 25 IDs from Slack channel details and separate them with commas.</small>
        </label>
      )}
      {provider === "zendesk" && (
        <label>
          Zendesk subdomain
          <input
            className="field"
            name="subdomain"
            placeholder="support"
            defaultValue={config?.subdomain}
            required
          />
          <small>For support.zendesk.com, enter support.</small>
        </label>
      )}
      {provider === "posthog" && (
        <div className="ps-connection-pair">
          <label>
            Project ID
            <input
              className="field"
              name="project_id"
              inputMode="numeric"
              defaultValue={config?.project_id}
              placeholder="From project settings"
              required
            />
          </label>
          <label>
            Region
            <select className="field" name="region" defaultValue={config?.region ?? "us"}>
              <option value="us">United States</option>
              <option value="eu">European Union</option>
            </select>
          </label>
        </div>
      )}
      {info.token && (
        <div className="ps-connection-section">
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
              onChange={(e) => setPolling(!!e.currentTarget.value.trim() || !!source?.has_credentials)}
            />
            <small>{info.token}</small>
          </label>
          {polling && (
            <div className="ps-connection-pair">
              <label>
                Import schedule
                <select
                  className="field"
                  value={manual ? "manual" : "poll"}
                  onChange={(e) => setManual(e.currentTarget.value === "manual")}
                >
                  <option value="poll">Automatic</option>
                  <option value="manual">Manual only</option>
                </select>
              </label>
              {manual ? (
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
        </div>
      )}
      {!desktop && (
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
  busy,
  save,
  inspect,
  back,
}: {
  entry: ConnectorEntry;
  source?: Connector;
  sources?: Connector[];
  list: SurfaceList;
  busy: boolean;
  save: (payload: ReturnType<typeof connectorPayload>) => Promise<void>;
  inspect: (id: string) => void;
  back: () => void;
}) {
  const [provider, setProvider] = useState<Provider>(
    isProvider(source?.provider) ? source.provider : (entry.provider ?? "github"),
  );
  const [surface, setSurface] = useState(source?.config?.surface_slug ?? entry.surface ?? "");
  const [error, setError] = useState("");
  const existing = sources?.filter((c) => c.provider === provider && c.id !== source?.id);
  const alert = useRef<HTMLParagraphElement>(null);
  const destination = list.options.find((item) => item.slug === surface);
  const webhookOnly = desktop && !providers[provider].token;
  const unavailable = webhookOnly || (!!surface && !destination);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || unavailable) return;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    try {
      const payload = connectorPayload(provider, values, source);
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
              disabled={!!source}
              value={provider}
              onChange={(e) => setProvider(e.currentTarget.value as Provider)}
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
                ) : source?.has_credentials ? (
                  "Leave the token blank to keep your saved credentials."
                ) : (
                  "Use a read-only token to import data while ProdSpan is open."
                )
              ) : source?.has_credentials ? (
                "Leave token and secret fields blank to keep your saved credentials."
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
                  defaultValue={source?.name}
                />
              </label>

              <SurfacePicker list={list} selected={surface} onSelect={setSurface} />
            </div>
            {/* Remount all credential inputs whenever the provider changes. */}
            <SourceFields key={provider} provider={provider} source={source} />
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
        <Button type="submit" size="sm" finish="smoked" disabled={busy || unavailable} loading={busy}>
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
}: {
  record: ConnectorDetail;
  queued: boolean;
  viewFailures?: () => void;
}) {
  const latest = record.runs[0];
  const running = latest?.status === "running" || record.status === "syncing" || queued;
  const failed = (latest?.status === "partial" && !!record.last_synced_at) || !!record.last_error;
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
      <div className="ps-connection-state" role="status">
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
            <p>
              {record.last_error ||
                (latest?.status === "partial"
                  ? "Review failed imports to see which signals were rejected."
                  : "Check the token, access permissions and provider limits before trying again.")}
            </p>
          ) : !record.last_synced_at && !webhook ? (
            <p>
              {record.has_credentials
                ? "Start an import to check the token and provider permissions."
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
        {record.runs.slice(0, 3).map((run) => (
          <div key={run.id}>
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
  const { session, go } = useApp();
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
              busy={busy}
              save={save}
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
                        By default, sync from the last checkpoint or the past 24 hours for a new source.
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
