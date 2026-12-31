"use client";
import { useState, type ReactNode } from "react";
import { ArrowRight, Check, Copy, Plus, type LucideIcon } from "lucide-react";
import { api, useApp } from "../shared";
import { desktop, TeamAccess } from "../desktop";
import {
  blueprintStates,
  campaignStates,
  categoryNames,
  channelName,
  computeBuildVsDistributionSplit,
  defaultLaunchInputs,
  generateGtmLaunchBlueprint,
  hookNames,
  opsProgress,
  type LaunchInput,
  type PrimaryGtmMotion,
  type TargetType,
  type TrackedBlueprint,
  type TrackedCampaign,
} from "@prodspan/idea-gtm/launch";
import { BuildVsDistSplitBar } from "./distribution-split";
import { Dialog, Field, Load, Select, Submit, useTask, type Surface } from "./ui";
import { useData } from "../shared";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const usd = (value?: number | null) =>
  value != null && Number.isFinite(value) ? currency.format(value) : "—";
export const count = (value?: number | null) =>
  value != null && Number.isFinite(value) ? value.toLocaleString("en-US") : "—";
export const pct = (value?: number | null) =>
  value != null && Number.isFinite(value) ? value.toFixed(1) + "%" : "—";
export const dec = (value?: number | null, suffix = "") =>
  value != null && Number.isFinite(value) ? value.toFixed(2) + suffix : "—";
export const nameOf = (key: string) => key[0]?.toUpperCase() + key.slice(1).replaceAll("_", " ");
export const named = (keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, nameOf(k)]));
export const plansPath = "/v1/gtm/blueprints",
  campaignsPath = "/v1/gtm/campaigns";
export const launchInputs = (plan: TrackedBlueprint) =>
  plan.channel_plans_json[0]?.inputs ?? defaultLaunchInputs;
export type Save = (id?: string) => Promise<void>;
type Source = {
  id: string;
  kind: TargetType;
  title: string;
  category: string | null;
  ship_date: string | null;
};
const labels = { strategic_bet: "Bet", market_opportunity: "Opportunity", pivot_analysis: "Pivot" };
export function Stat({ name, value, icon: Icon }: { name: string; value: ReactNode; icon?: LucideIcon }) {
  return (
    <div>
      <dt>
        {Icon && <Icon size={14} aria-hidden />}
        {name}
      </dt>
      <dd>{value}</dd>
    </div>
  );
}

export function Numeric({
  label,
  value,
  change,
  min = 0,
  max = 99999999999,
  step = 0.01,
  hint,
  name,
}: {
  label: string;
  value: number;
  change?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
  name?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <input
        name={name}
        required
        className="field"
        type="number"
        inputMode={step === 1 ? "numeric" : "decimal"}
        min={min}
        max={max}
        step={step}
        defaultValue={Number.isFinite(value) ? value : ""}
        onChange={(e) => change?.(e.currentTarget.valueAsNumber)}
      />
    </Field>
  );
}

export function PlanEditor({
  plan,
  close,
  saved,
  sourceId,
  sourceKind,
}: {
  plan?: TrackedBlueprint;
  close: () => void;
  saved: Save;
  sourceId?: string | null;
  sourceKind?: string | null;
}) {
  const { go } = useApp();
  const lookup = useData<Source[]>(plan ? null : plansPath + "?picker=1");
  const sources = lookup.data ?? [];
  const [selected, setSelected] = useState(sourceId ?? "");
  const target =
    sources.find(
      (s) => s.id === selected && (!sourceKind || selected !== sourceId || s.kind === sourceKind),
    ) ?? (!selected ? sources[0] : undefined);
  const initial: LaunchInput = plan ? launchInputs(plan) : defaultLaunchInputs;
  const [chosen, category] = useState(plan ? initial.category : undefined);
  const market = chosen || target?.category || "plg";
  const [crowding, saturate] = useState<LaunchInput["category_saturation_level"]>(
    initial.category_saturation_level,
  );
  const [visual, shareable] = useState(initial.shareable_output ?? false);
  const [motion, prefer] = useState<string>(plan?.primary_gtm_motion ?? "");
  const [name, title] = useState<string | undefined>(plan?.title);
  const [date, schedule] = useState<string | undefined>(plan?.launch_target_date ?? undefined);
  const [state, status] = useState<string>(plan?.status ?? "draft");
  const primary = generateGtmLaunchBlueprint({ category: market }).primary_gtm_motion;
  const split = computeBuildVsDistributionSplit({
    category: market,
    categorySaturationLevel: crowding,
    hasOrganicVisualOrShareableOutput: visual,
  });
  const task = useTask();
  const projection = opsProgress(plan?.non_code_ops_checklist_json ?? []);
  const blocked =
    state !== plan?.status &&
    ["ready_to_launch", "active_launch", "scaling"].includes(state) &&
    projection.blockers > 0;
  return (
    <Dialog
      width={624}
      title={plan ? "Edit launch" : "New launch"}
      close={() => {
        if (!task.busy) close();
      }}
    >
      <Load query={lookup}>
        {plan || sources.length ? (
          <form
            className="ps-stack launch-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const url = plan ? plansPath + "/" + plan.id : plansPath;
              void task.run(
                async () => {
                  const next = await api<{ id: string }>(
                    url,
                    {
                      ...(plan
                        ? { expected_updated_at: plan.updated_at, status: state }
                        : { target_entity_type: target?.kind, target_entity_id: target?.id }),
                      title: String(f.get("title")).trim(),
                      category: market,
                      launch_target_date: f.get("date") || null,
                      category_saturation_level: crowding,
                      shareable_output: visual,
                      preferred_motions: [motion || primary],
                      monthly_gtm_budget_usd: Number(f.get("budget")),
                      arpu_monthly_usd: Number(f.get("arpu")),
                      monthly_churn_pct: Number(f.get("churn")),
                      gross_margin_pct: Number(f.get("margin")),
                    },
                    plan ? "PATCH" : "POST",
                  );
                  await saved(next.id);
                  close();
                },
                plan ? "Launch updated" : "Launch created",
              );
            }}
          >
            {!plan && (
              <Field label="Launch source">
                <Select
                  label="Launch source"
                  value={target?.id ?? ""}
                  change={(id) => setSelected(id)}
                  items={{
                    ...(!target ? { "": "Choose an available source" } : {}),
                    ...Object.fromEntries(sources.map((s) => [s.id, labels[s.kind] + " · " + s.title])),
                  }}
                />
              </Field>
            )}
            {!plan && selected && !target && (
              <p role="alert">This source is unavailable. Select a shortlisted opportunity, bet or pivot.</p>
            )}
            <Field label="Launch name">
              <input
                className="field"
                name="title"
                value={name ?? target?.title ?? ""}
                onChange={(e) => title(e.target.value)}
                required
                maxLength={240}
                pattern={".*\\S.*"}
              />
            </Field>
            <div className="launch-fields">
              <Field label="Product category">
                <Select
                  label="Product category"
                  items={
                    Object.hasOwn(categoryNames, market)
                      ? categoryNames
                      : { [market]: market, ...categoryNames }
                  }
                  value={market}
                  change={(v) => {
                    category(v);
                    prefer("");
                  }}
                />
              </Field>
              <Field label="Primary channel">
                <Select
                  label="Primary channel"
                  items={channelName}
                  value={motion || primary}
                  change={prefer}
                />
              </Field>
              <Field label="Competition">
                <Select
                  label="Competition"
                  value={crowding ?? "fragmented_legacy"}
                  change={(v) => saturate(v as typeof crowding)}
                  items={{
                    blue_ocean: "Emerging market",
                    fragmented_legacy: "Fragmented market",
                    crowded_vc: "Many competitors",
                    hyper_commoditized: "Interchangeable products",
                  }}
                />
              </Field>
              <Field label="Launch day (UTC)">
                <input
                  type="date"
                  name="date"
                  className="field"
                  min="1900-01-01"
                  max="9998-12-31"
                  value={date ?? target?.ship_date ?? ""}
                  onChange={(e) => schedule(e.target.value)}
                />
              </Field>
            </div>
            <label className="ps-line">
              <input type="checkbox" checked={visual} onChange={(e) => shareable(e.target.checked)} />
              Customers can share a visual result
            </label>
            <div className="launch-preview" aria-live="polite">
              <b>Suggested effort split</b>
              <BuildVsDistSplitBar product={split.productWeightPct} />
            </div>
            <div className="launch-fields">
              <Numeric
                label="Monthly budget ($)"
                name="budget"
                value={initial.monthly_gtm_budget_usd ?? 0}
                min={initial.creator_retainer_usd ?? 0}
              />
              <Numeric
                label="Revenue per user ($/month)"
                name="arpu"
                value={initial.arpu_monthly_usd ?? 29}
              />
              <Numeric
                label="Gross margin (%)"
                name="margin"
                value={initial.gross_margin_pct ?? 72}
                max={100}
              />
              <Numeric
                label="Monthly churn (%)"
                name="churn"
                value={initial.monthly_churn_pct ?? 8}
                max={100}
              />
            </div>
            {plan && (
              <Field
                label="Launch status"
                hint={
                  blocked
                    ? "Resolve " + projection.blockers + " required checks in Readiness first."
                    : undefined
                }
              >
                <Select label="Launch status" value={state} change={status} items={named(blueprintStates)} />
              </Field>
            )}
            <p className="ps-muted">
              These assumptions guide forecasts. Saving a plan won’t publish content or spend money.
            </p>
            {task.error && (
              <p role="alert" className="ps-critical">
                {task.error}
              </p>
            )}
            <div className="ps-btns">
              <button type="button" className="btn ghost" disabled={task.busy} onClick={close}>
                Cancel
              </button>
              <Submit busy={task.busy} disabled={(!plan && !target) || blocked}>
                {plan ? "Save changes" : "Create launch"}
              </Submit>
            </div>
          </form>
        ) : (
          <div className="ps-stack">
            <h3>Choose a product to launch</h3>
            <p>Create a bet or shortlist an opportunity to connect distribution work to a decision.</p>
            <div className="ps-line">
              <button className="btn primary" onClick={() => go("/bets")}>
                Open bets <ArrowRight />
              </button>
              <button className="btn" onClick={() => go("/radar")}>
                Explore ideas
              </button>
            </div>
          </div>
        )}
      </Load>
    </Dialog>
  );
}

export function CampaignEditor({
  plan,
  existing,
  initialMotion,
  close,
  saved,
}: {
  plan: TrackedBlueprint;
  existing?: TrackedCampaign;
  initialMotion?: PrimaryGtmMotion;
  close: () => void;
  saved: Save;
}) {
  const task = useTask();
  const [channel, pick] = useState<string>(
    existing?.channel_type ?? initialMotion ?? plan.primary_gtm_motion,
  );
  const [slug, code] = useState<string | undefined>(existing?.utm_campaign);
  const [name, title] = useState(existing?.campaign_name ?? "");
  const [status, mark] = useState<string>(existing?.status ?? "planned");
  const meta = existing?.metadata_json;
  const [hook, format] = useState<string>(meta?.top_hook_archetype ?? "visual_before_after_shock");
  const auto = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120);
  const clip = channel === "clip_farming_ugc";
  return (
    <Dialog
      title={existing ? "Edit campaign" : "New campaign"}
      close={() => {
        if (!task.busy) close();
      }}
      width={564}
    >
      <form
        className="ps-stack launch-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void task.run(
            async () => {
              await api(
                campaignsPath + (existing ? "/" + existing.id : ""),
                {
                  ...(existing
                    ? { expected_updated_at: existing.updated_at }
                    : { blueprint_id: plan.id, channel_type: channel, utm_campaign: slug ?? auto }),
                  campaign_name: name.trim(),
                  budget_usd: Number(f.get("budget")),
                  status,
                  ...(!existing?.last_synced_at
                    ? { spend_usd: Number(f.get("spend")), clips_or_assets_shipped: Number(f.get("assets")) }
                    : {}),
                  ...(clip
                    ? {
                        metadata_json: {
                          clipper_bounty_cpm_usd: Number(f.get("rate")),
                          active_clippers_count: Number(f.get("creators")),
                          top_hook_archetype: hook,
                          account_warmup_days: Number(f.get("days")),
                          clip_cap_usd: Number(f.get("cap")),
                          pending_bounties_usd: f.get("pending") ? Number(f.get("pending")) : null,
                        },
                      }
                    : {}),
                },
                existing ? "PATCH" : "POST",
              );
              await saved();
              close();
            },
            existing ? "Campaign updated" : "Campaign created",
          );
        }}
      >
        {!existing && (
          <p>
            Give this campaign for <strong>{plan.title}</strong> a name. We’ll suggest a tracking code from
            it. Review the code before saving, then use it on your launch links.
          </p>
        )}
        <Field label="Campaign name">
          <input
            className="field"
            value={name}
            onChange={(e) => title(e.target.value)}
            required
            pattern={".*\\S.*"}
            maxLength={160}
          />
        </Field>
        <Field
          label="Campaign code"
          hint="Use this code in your campaign links to match signups to this campaign. You can’t change the code later."
        >
          <input
            className="field"
            required
            readOnly={!!existing}
            value={slug ?? auto}
            maxLength={120}
            pattern={"[a-zA-Z0-9._\\-]+"}
            onChange={(e) => code(e.target.value)}
          />
        </Field>
        <div className="launch-fields">
          <Field label="Channel">
            <Select label="Channel" value={channel} items={channelName} change={pick} disabled={!!existing} />
          </Field>
          <Field label="Status">
            <Select label="Status" value={status} items={named(campaignStates)} change={mark} />
          </Field>
          <Numeric label="Budget ($)" name="budget" value={Number(existing?.budget_usd ?? 0)} />
          {!existing?.last_synced_at && (
            <>
              <Numeric label="Spend to date ($)" name="spend" value={Number(existing?.spend_usd ?? 0)} />
              <Numeric
                label="Assets shipped"
                name="assets"
                value={existing?.clips_or_assets_shipped ?? 0}
                step={1}
                max={2147483647}
              />
            </>
          )}
        </div>
        {clip && (
          <>
            <h3>Creator terms</h3>
            <Field
              label="Pending payouts ($)"
              hint="Total approved by your team and still unpaid. Leave blank if unknown."
            >
              <input
                className="field"
                name="pending"
                type="number"
                inputMode="decimal"
                step={0.01}
                min={0}
                max={99999999999}
                defaultValue={meta?.pending_bounties_usd ?? ""}
              />
            </Field>
            <Field label="Primary hook">
              <Select label="Primary hook" value={hook} items={hookNames} change={format} />
            </Field>
            <div className="launch-fields">
              <Numeric
                label="Rate ($/1,000 views)"
                name="rate"
                value={meta?.clipper_bounty_cpm_usd ?? 2}
                min={1}
                max={3}
              />
              <Numeric
                label="Cap per clip ($)"
                name="cap"
                value={meta?.clip_cap_usd ?? 750}
                min={500}
                max={1500}
              />
              <Numeric
                label="Active creators"
                name="creators"
                value={meta?.active_clippers_count ?? 0}
                step={1}
                max={50000}
              />
              <Numeric
                label="Warm-up (days)"
                name="days"
                value={meta?.account_warmup_days ?? 0}
                step={1}
                max={10000}
              />
            </div>
          </>
        )}
        <p className="ps-muted">
          This updates tracking in ProdSpan only. Pause or resume delivery at the source.
        </p>
        {task.error && (
          <p className="ps-critical" role="alert">
            {task.error}
          </p>
        )}
        <div className="ps-btns">
          <button type="button" className="btn ghost" onClick={close} disabled={task.busy}>
            Cancel
          </button>
          <Submit disabled={!name.trim()} busy={task.busy}>
            {existing ? "Save campaign" : "Create campaign"}
          </Submit>
        </div>
      </form>
    </Dialog>
  );
}

export function ChannelGuide({
  plan,
  close,
  start,
}: {
  plan: TrackedBlueprint;
  close: () => void;
  start?: (key: PrimaryGtmMotion) => void;
}) {
  const [selection, pick] = useState<string>(plan.primary_gtm_motion);
  const selected = plan.channel_plans_json.find((c) => c.motion === selection);
  return (
    <Dialog title="Channel plans" close={close} width={550}>
      <div className="ps-stack launch-form">
        <Field label="Channel">
          <Select label="Channel" items={channelName} value={selection} change={pick} />
        </Field>
        {selected && (
          <>
            <p>{selected.cadenceDescription}</p>
            <div className="launch-tasks">
              {selected.hookOrClipFormats.map((task) => (
                <p key={task}>{task}</p>
              ))}
            </div>
            <dl className="launch-stats">
              <Stat name="Owner" value={selected.requiredNonCodeRoles.join(", ")} />
              <Stat name="Target cost per customer" value={usd(selected.targetCacUsd)} />
              <Stat name="Payback limit" value={selected.paybackCeilingMonths + " months"} />
            </dl>
            <p className="ps-muted">
              The target uses the lower of one third of lifetime gross profit and the payback limit.
            </p>
            {start && (
              <div className="ps-btns">
                <button className="btn primary" onClick={() => start(selected.motion)}>
                  <Plus /> New campaign
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

export function AttributionHelp({
  close,
  campaign,
  surfaceId,
}: {
  close: () => void;
  campaign?: TrackedCampaign;
  surfaceId?: string | null;
}) {
  const { go, session } = useApp();
  const canTrack = !session.read_only && session.role !== "viewer";
  const surfaces = useData<Surface[]>(canTrack && surfaceId ? "/v1/surfaces" : null);
  const surface = surfaces.data?.find((s) => s.id === surfaceId);
  const [copied, mark] = useState(false);
  const [manual, setManual] = useState(false);
  const endpoint = (desktop ? "" : location.origin) + "/v1/gtm/ingest/attribution";
  return (
    <Dialog title="Connect campaign events" close={close} width={510}>
      <div className="ps-stack launch-form">
        <p>
          {desktop ? (
            <TeamAccess>
              To track visits and signups as they happen, send events to a team workspace.
            </TeamAccess>
          ) : (
            "Connect your website or app to see how many people visit, sign up and become customers for each campaign."
          )}
        </p>
        {canTrack && (
          <div className="ps-line">
            <button
              className="btn primary"
              disabled={surfaces.loading}
              onClick={() =>
                go("/sources", {
                  setup: "tracking",
                  surface: surface?.slug ?? null,
                  campaignId: campaign?.status === "killed" ? null : (campaign?.id ?? null),
                })
              }
            >
              {desktop ? "View tracking examples" : "Set up tracking"} <ArrowRight />
            </button>
            <span className="ps-muted">Confirm the first visit arrives before promoting your campaign.</span>
          </div>
        )}
        {!canTrack && <p>Ask someone with editing access to set up tracking for this workspace.</p>}
        <h3>Measure word of mouth</h3>
        <p>After signup, ask “How did you hear about us?” Let people skip the question.</p>
        <details className="launch-more">
          <summary>Technical setup</summary>
          <div className="ps-stack">
            <Field label={desktop ? "Example endpoint path" : "Attribution endpoint"}>
              <input className="field" readOnly value={endpoint} onFocus={(e) => e.target.select()} />
            </Field>
            <div className="ps-line">
              <button
                className="btn"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(endpoint);
                    mark(true);
                  } catch {
                    setManual(true);
                  }
                }}
              >
                {copied ? <Check /> : <Copy />}
                {copied ? "Copied" : desktop ? "Copy path" : "Copy endpoint"}
              </button>
              <button className="btn" onClick={() => go("/settings", { tab: "keys" })}>
                Manage keys <ArrowRight />
              </button>
            </div>
            {manual && <p role="status">Select the address and use your device’s Copy command.</p>}
            {campaign && (
              <div className="launch-preview">
                <b>Campaign code</b>
                <code>{campaign.utm_campaign}</code>
                <b>Campaign ID</b>
                <code>{campaign.id}</code>
              </div>
            )}
            <p>
              Send the selected source in <code>attributes.hdyhau_source</code> with{" "}
              <code>signup_completed</code>.
            </p>
            <p className="ps-muted">
              Use server-side POST requests. Keep ingestion keys out of browser scripts.
            </p>
          </div>
        </details>
      </div>
    </Dialog>
  );
}
