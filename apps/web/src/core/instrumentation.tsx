"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clipboard,
  KeyRound,
  Layers,
  Plus,
  Radio,
} from "lucide-react";
import type { TrackedBlueprint } from "@prodspan/idea-gtm/launch";
import { Button, SegmentedControl, Spinner } from "@prodspan/ui";
import { api, ApiError, Dialog, refreshData, State, useApp, useData } from "../shared";
import { desktop, TeamAccess } from "../desktop";
import { canSetUp, useJourney } from "../journey-choice";
import { newId } from "../product/id";
import type { Signal, Surface } from "./models";
import {
  events,
  matchesSignal,
  trackingSnippet,
  type Example,
  type TrackingEvent,
} from "./instrumentation-snippets";
import "./connector-setup.css";
import "./instrumentation.css";

const steps = ["Surface", "API key", "Event", "Verify"] as const;
const trackingIcons = { Surface: Layers, "API key": KeyRound, Event: Radio, Verify: CheckCircle2 };
const followUp = {
  feature_adoption: ["aha_activated", "Track first value"],
  landing_visit: ["signup_completed", "Track signup"],
  signup_started: ["signup_completed", "Track signup"],
  signup_completed: ["aha_activated", "Track first value"],
  aha_activated: ["paid_converted", "Track a payment"],
  paywall_viewed: ["checkout_started", "Track checkout"],
  checkout_started: ["paid_converted", "Track a payment"],
  paid_converted: ["feature_adoption", "Track feature use"],
} as const;
type Key = {
  name: string;
  key_prefix: string;
  scopes: string[];
  surface_allowlist: string[] | null;
  expires_at: string | null;
};

function KeyStep({ surface, campaignId }: { surface: Surface; campaignId: string }) {
  const { go } = useApp();
  const keys = useData<Key[]>("/v1/api-keys");
  const active = keys.data?.find(
    (key) =>
      key.key_prefix.startsWith("ps_ing_") &&
      key.scopes.includes("ingest:write") &&
      (!key.expires_at || Date.parse(key.expires_at) > Date.now()) &&
      (!key.surface_allowlist?.length || key.surface_allowlist.includes(surface.id)),
  );
  return (
    <>
      <h3>Give your server access</h3>
      {keys.loading ? (
        <Spinner />
      ) : keys.error ? (
        <p role="alert">
          Couldn’t check your keys.{" "}
          <button className="text-link" onClick={keys.reload}>
            Try again
          </button>
        </p>
      ) : active ? (
        <p role="status">
          <strong>{active.name}</strong> can send events to {surface.name}. Use its existing secret or create
          a new key if you no longer have it.
        </p>
      ) : (
        <p>
          In API keys, create an <strong>Ingestion</strong> key. Choose <code>ingest:write</code> and restrict
          it to <strong>{surface.name}</strong>.
        </p>
      )}
      <Button
        leadingIcon={<KeyRound />}
        onClick={() =>
          go("/settings", { tab: "keys", returnTo: "tracking", surface: surface.slug, campaignId })
        }
      >
        Open API keys
      </Button>
      <p>
        Save the token as <code>PRODSPAN_INGEST_KEY</code> in your server’s environment. It’s shown once. Keep
        it out of browser code and source control.
      </p>
    </>
  );
}

function Code({ text }: { text: string }) {
  const [status, setStatus] = useState("");
  const code = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (status !== "copied") return;
    const timer = setTimeout(() => setStatus(""), 2100);
    return () => clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      if (!code.current) return;
      code.current.focus();
      const range = document.createRange();
      range.selectNodeContents(code.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setStatus("manual");
    }
  }
  return (
    <div className="ps-instrument-code">
      <pre ref={code} tabIndex={0} aria-label="Server code">
        <code>{text}</code>
      </pre>
      <div>
        <small role="status">
          {status === "manual"
            ? "Use your device’s Copy command."
            : "Use a fresh UUID for each new event. Keep it for retries."}
        </small>
        <button className="btn" onClick={copy}>
          <span className="state-icons" aria-hidden="true" data-alternate={status === "copied"}>
            <Clipboard />
            <Check />
          </span>
          {status === "copied" ? "Copied" : "Copy code"}
        </button>
      </div>
    </div>
  );
}

function Snippet({ example }: { example: Example }) {
  const [method, setMethod] = useState("curl");
  const secure =
    location.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const sdk = method === "sdk" && secure;
  const text = trackingSnippet(example, desktop ? "https://prodspan.example.com" : location.origin, sdk);
  return (
    <>
      {secure && (
        <SegmentedControl
          size="sm"
          aria-label="Code example"
          value={method}
          onValueChange={setMethod}
          items={[
            { value: "curl", label: "cURL" },
            { value: "sdk", label: "Node SDK" },
          ]}
        />
      )}
      {!secure && (
        <p role="alert">This server uses HTTP. Use an HTTPS address before sending a production key.</p>
      )}
      {desktop ? (
        <p>
          <TeamAccess>
            The address below is a placeholder. For live events, use the address and key from a team
            workspace.
          </TeamAccess>
        </p>
      ) : (
        <p>
          {sdk ? (
            <>
              Install <code>@prodspan/sdk</code> in your backend and run this as a Node.js module with{" "}
              <code>PRODSPAN_INGEST_KEY</code> set.
            </>
          ) : (
            <>
              Run this on your server in Bash or Zsh with <code>PRODSPAN_INGEST_KEY</code> set.
            </>
          )}{" "}
          This records a real event. Look for <code>accepted</code> in the response, then verify it here.
        </p>
      )}
      <Code key={text} text={text} />
    </>
  );
}

const attempts = 5;
function Verification({ example, next }: { example: Example; next: (event: TrackingEvent) => void }) {
  const { go } = useApp();
  const [nextEvent, action] = followUp[example.event];
  const [retry, setRetry] = useState(0);
  const [checking, setChecking] = useState(1);
  const [signal, setSignal] = useState<Signal>();
  const [error, setError] = useState("");
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check(attempt: number) {
      setChecking(attempt + 1);
      try {
        const row = await api<Signal>("/v1/signals/" + example.id);
        if (stopped) return;
        if (!matchesSignal(row, example)) {
          setError("This ID belongs to a different event. Go back and choose the correct surface and event.");
          return;
        }
        setSignal(row);
        void refreshData();
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && e.status === 404) {
          if (attempt + 1 < attempts) timer = setTimeout(() => void check(attempt + 1), 1800);
          else
            setError(
              "Still waiting. Check the server receipt for an accepted event and confirm the key belongs to this workspace.",
            );
        } else setError(e instanceof Error ? e.message : "Couldn’t check for the event.");
      }
    }
    void check(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [example.id, retry]);

  if (!signal)
    return (
      <>
        <h3>{error ? "Event unverified" : "Looking for your event"}</h3>
        <p role="status">
          {error || "It can take a few seconds for an accepted event to appear in Signals."}
        </p>
        {error ? (
          <>
            <Button
              onClick={() => {
                setError("");
                setRetry(retry + 1);
              }}
            >
              Check again
            </Button>
            <details>
              <summary>Check the server response</summary>
              <p>
                For a 401 response, check the key and its expiry. For a 403, check surface and network access.
              </p>
              <p>Use Back to retry with the same event ID.</p>
              <code>{example.id}</code>
            </details>
          </>
        ) : (
          <div className="ps-event-probes">
            <span>
              Check {checking} of {attempts}
            </span>
            <div aria-hidden="true">
              {Array.from({ length: attempts }, (_, i) => (
                <i key={i} data-state={i + 1 === checking ? "checking" : i < checking ? "past" : "future"} />
              ))}
            </div>
          </div>
        )}
      </>
    );
  return (
    <>
      <h3 className="ps-instrument-win">
        <CheckCircle2 aria-hidden="true" /> Event received
      </h3>
      <p role="status">
        <strong>{signal.title}</strong> arrived on {example.surface.name ?? signal.surface_slug}
        {example.campaign ? (
          <>
            {" "}
            for <code>{example.campaign.utm_campaign}</code>
          </>
        ) : null}
        .
      </p>
      <button
        className="text-link"
        onClick={() =>
          go("/signals", {
            mode: "raw_signals",
            drawer: "signal:" + signal.signal_id,
            q: "surface:" + signal.surface_slug,
            pin: null,
            live: null,
            from: "now-24h",
            to: "now",
          })
        }
      >
        View signal <ArrowRight size={15} aria-hidden="true" />
      </button>
      <p>
        For ongoing tracking, send a fresh <code>signal_id</code> for each action. Keep the ID for retries.
        {example.event === "feature_adoption"
          ? " Add a first value event to measure activation."
          : " Reuse the same user hash from first visit through payment."}
      </p>
      <Button onClick={() => next(nextEvent)}>{action}</Button>
    </>
  );
}

export function InstrumentationGuide({ close }: { close: () => void }) {
  const { go, params, session } = useApp();
  const journey = useJourney();
  const requested = params.get("surface") ?? "";
  const linked = params.get("campaignId") ?? "";
  const launchCampaign = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(linked)
    ? linked.toLowerCase()
    : "";
  const [slug, setSlug] = useState(requested);
  const [page, setPage] = useState(requested ? 1 : 0);
  const [event, setEvent] = useState<TrackingEvent>(launchCampaign ? "landing_visit" : "feature_adoption");
  const [campaignId, setCampaignId] = useState(launchCampaign);
  const [id, setId] = useState(newId);
  const section = useRef<HTMLDivElement>(null);
  const surfaces = useData<Surface[]>("/v1/surfaces");
  const options = surfaces.data ?? [];
  const surface =
    options.find((s) => s.slug === slug) ?? (!slug && options.length === 1 ? options[0] : undefined);
  const readOnly = session.read_only || session.role === "viewer";
  const canManage = canSetUp(session);
  const step = surface && !readOnly ? page : 0;
  const attribution = event !== "feature_adoption";
  const plans = useData<TrackedBlueprint[]>(step >= 2 && attribution ? "/v1/gtm/blueprints" : null);
  const campaigns =
    plans.data
      ?.filter((plan) => plan.surface_id === surface?.id && plan.status !== "archived")
      .flatMap((plan) => plan.campaigns.filter((c) => c.status !== "killed")) ?? [];
  const campaign = attribution ? campaigns.find((c) => c.id === campaignId) : undefined;
  const example = surface && { surface, id, event, campaign };
  const valid = !!example && (!attribution || !campaignId || !!campaign);
  function changeEvent(next: TrackingEvent) {
    setId(newId());
    setEvent(next);
    setPage(2);
  }
  useEffect(() => {
    section.current?.focus({ preventScroll: true });
    section.current?.closest("dialog")?.scrollTo(0, 0);
  }, [step]);
  useEffect(() => {
    if (journey.stage && surface && !readOnly && surface.slug !== journey.surface && (slug || step > 0)) {
      journey.update({ surface: surface.slug });
    }
  }, [journey, surface, readOnly, slug, step]);

  return (
    <Dialog title="Track product events" className="ps-connector-dialog ps-instrument" close={close}>
      <ol className="ps-connection-trail" aria-label="Tracking setup">
        {steps.map((label, i) => {
          const Icon = i < step ? Check : trackingIcons[label];
          return (
            <li key={label} aria-current={i === step ? "step" : undefined} data-passed={i < step}>
              <span aria-hidden="true">
                <Icon />
              </span>
              {label}
            </li>
          );
        })}
      </ol>
      <div
        key={step}
        className="ps-connection-section ps-connection-step ps-instrument-body"
        ref={section}
        tabIndex={-1}
        data-initial-focus
        role="group"
        aria-label={`Step ${step + 1} of ${steps.length}, ${steps[step]}`}
      >
        {readOnly ? (
          <p>
            {session.read_only
              ? "This workspace is read only."
              : "Ask an engineer, product lead or owner to set up event tracking."}
          </p>
        ) : step === 0 ? (
          <>
            <h3>Where does the action happen?</h3>
            {surfaces.loading || surfaces.error ? (
              <State error={surfaces.error} retry={surfaces.reload} />
            ) : options.length ? (
              <>
                <p>Choose where the event happens, like Checkout for a completed payment.</p>
                <label>
                  Product surface
                  <select
                    className="field"
                    value={surface?.slug ?? ""}
                    onChange={(e) => {
                      setSlug(e.target.value);
                      if (surface) setCampaignId("");
                      setId(newId());
                    }}
                  >
                    <option value="" disabled>
                      Choose a surface
                    </option>
                    {options.map((item) => (
                      <option value={item.slug} key={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                {slug && !surface && (
                  <p role="alert">
                    This surface is unavailable.{" "}
                    <button className="text-link" onClick={surfaces.reload}>
                      Refresh surfaces
                    </button>{" "}
                    or choose another one.
                  </p>
                )}
              </>
            ) : (
              <p>
                {canManage
                  ? "Add a surface such as Export or Checkout to group incoming events."
                  : "Ask a product lead or owner to add a product surface first."}
                {slug && (
                  <>
                    {" "}
                    <button className="text-link" onClick={surfaces.reload}>
                      Refresh surfaces
                    </button>
                  </>
                )}
              </p>
            )}
            {canManage && (
              <button
                className="text-link"
                onClick={() => go("/sources", { setup: "surface", returnTo: "tracking" })}
              >
                <Plus size={15} aria-hidden="true" /> Create surface
              </button>
            )}
          </>
        ) : step === 1 && surface ? (
          <KeyStep surface={surface} campaignId={attribution ? campaignId : ""} />
        ) : step === 2 && example ? (
          <>
            <h3>Send an event from your server</h3>
            <div className="ps-instrument-fields">
              <label>
                Event on {surface?.name}
                <select
                  className="field"
                  value={event}
                  onChange={(e) => changeEvent(e.target.value as TrackingEvent)}
                >
                  <option value={events[0][0]}>{events[0][1]}</option>
                  <optgroup label="Attribution">
                    {events.slice(1).map(([value, name]) => (
                      <option key={value} value={value}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
              {attribution && (!!campaignId || campaigns.length > 0) && (
                <label>
                  Campaign
                  <select
                    className="field"
                    value={campaignId}
                    onChange={(e) => {
                      setCampaignId(e.target.value);
                      setId(newId());
                    }}
                  >
                    <option value="">No campaign</option>
                    {campaignId && !campaign && (
                      <option value={campaignId} disabled>
                        Campaign unavailable
                      </option>
                    )}
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.campaign_name} · {c.utm_campaign}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <p>
              {events.find(([value]) => value === event)?.[2]}{" "}
              {attribution && (
                <>
                  Set <code>PRODSPAN_USER_HASH</code> to a stable pseudonym, <code>usr_</code> followed by
                  32–64 lowercase hexadecimal digits. Keep it across steps.
                </>
              )}
            </p>
            {attribution && (
              <details>
                <summary>How do I identify the same person?</summary>
                <p>
                  Assign a private ID once, for example{" "}
                  <code>"usr_" + crypto.randomUUID().replaceAll("-", "")</code>. Save it with the visitor’s
                  session and carry it over to their account at signup. Keep names and email addresses out of
                  event data.
                </p>
              </details>
            )}
            {attribution && plans.data && !campaignId && !campaigns.length && (
              <p>No campaigns on this surface yet. This event will be recorded without a campaign.</p>
            )}
            {attribution && plans.error && (
              <p role="alert">
                Couldn’t load campaigns.{" "}
                <button className="text-link" onClick={plans.reload}>
                  Try again
                </button>
              </p>
            )}
            {attribution && plans.loading && <p role="status">Loading campaigns…</p>}
            {!valid && !plans.error && !plans.loading && (
              <p role="alert">
                This campaign isn’t available on this surface. Choose a different campaign or select No
                campaign.
              </p>
            )}
            {valid && <Snippet example={example} />}
          </>
        ) : example ? (
          <Verification example={example} next={changeEvent} />
        ) : null}
      </div>
      <div className="ps-connection-actions ps-connection-footer ps-instrument-nav">
        {step > 0 ? (
          <Button finish="ghost" leadingIcon={<ArrowLeft />} onClick={() => setPage(step - 1)}>
            Back
          </Button>
        ) : (
          <Button finish="ghost" onClick={close}>
            Close
          </Button>
        )}
        {step === 3 || readOnly ? (
          <Button
            finish="smoked"
            onClick={journey.stage && canManage ? () => journey.visit("/get-started") : close}
          >
            {journey.stage && canManage ? "Back to setup" : "Done"}
          </Button>
        ) : (
          <Button
            finish="smoked"
            trailingIcon={<ArrowRight />}
            disabled={!surface || (step === 2 && !valid)}
            onClick={() => setPage(step + 1)}
          >
            {step === 0 ? "Continue" : step === 1 ? "I have a key" : "Verify event"}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
