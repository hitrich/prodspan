"use client";

import type { PainSourceKind, MarketPainCitation } from "@prodspan/idea-gtm/radar";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  FileUp,
  Plus,
  Search,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { api, money, requestHeaders, useApp, useData } from "../shared";
import { CopyButton, Dialog, Field, Select, Submit, useTask, date } from "./ui";
import type { Dossier } from "./radar";
import { useReviewDraft } from "./radar-draft";

export const powers = {
  scale_economies: "Scale economies",
  network_economies: "Network economies",
  counter_positioning: "Counter-positioning",
  switching_costs: "Switching costs",
  branding: "Brand",
  cornered_resource: "Exclusive resource",
  process_power: "Process power",
};
export const sourceNames: Record<PainSourceKind, string> = {
  github_pain_issue: "GitHub issues",
  community_pain_thread: "Community discussions",
  incumbent_pricing_backlash: "Pricing changes",
  marketplace_low_star: "App Store reviews",
  human_ops_glue_job: "Job listings",
  platform_inflection_catalyst: "Platform releases",
  manual_pain_drop: "Manual report",
};
const barriers = {
  supply_side_cost_advantage: "Cost advantage",
  demand_side_captivity: "Customer lock-in",
  economies_of_scale: "Economies of scale",
  regulatory_or_platform_lock: "Regulation or platform access",
};
const sourceHints: Record<string, string> = {
  github_pain_issue:
    "Search for an unresolved problem or use repo:owner/name. Issues need 60 days of history and 50 reactions or 25 workarounds.",
  community_pain_thread:
    "Search Hacker News discussions with 20 points and evidence of buyer frustration. Upload authorized Reddit or community exports using File.",
  marketplace_low_star:
    "Enter the numeric App Store ID. Only detailed 1–2 star reviews of apps with at least 500 ratings qualify.",
  human_ops_glue_job: "Enter a public Lever board name. Finds repetitive manual work with a stated salary.",
  platform_inflection_catalyst:
    "Enter a GitHub owner/repository pair. Looks for new interfaces, retirements and price changes.",
  incumbent_pricing_backlash:
    "Review pricing or packaging changes from tracked competitors. Imports qualifying increases and newly restricted capabilities.",
};
const endpoint = "/v1/radar/mine";
type Result = { citations?: MarketPainCitation[]; job_id?: string; submitted?: number };

function evidenceStats(reports: MarketPainCitation[]) {
  const domains = new Set(reports.map((r) => r.sourceDomain.toLowerCase())).size;
  const now = Date.now();
  const ages = reports.map((r) => (now - Date.parse(r.observedAt)) / 86_400_000).sort((a, b) => a - b);
  const age = ages.length
    ? (ages[Math.floor(ages.length / 2)]! + ages[Math.ceil(ages.length / 2) - 1]!) / 2
    : null;
  const stale = age !== null && (age > 180 || ages[0]! < 0);
  return { domains, age, stale, ready: reports.length >= 5 && domains >= 2 && !stale };
}

function reportKeys(row: MarketPainCitation) {
  return [
    "id:" + row.citationId,
    "origin:" + row.canonicalOriginKey,
    "url:" + row.sourceUrl,
    "quote:" + row.excerptRedacted.trim().toLowerCase().replace(/\s+/g, " "),
  ];
}

function Reference({ row }: { row: MarketPainCitation }) {
  return (
    <div className="ps-grow">
      <small>
        <a href={row.sourceUrl} className="ps-link" target="_blank" rel="noreferrer noopener">
          {row.sourceDomain} <ArrowUpRight size={13} aria-hidden="true" />
        </a>{" "}
        · {date(row.observedAt)}
      </small>
      <p>{row.excerptRedacted}</p>
    </div>
  );
}

function Reports({
  active,
  reports,
  update,
  busy,
  pending,
}: {
  active: boolean;
  reports: MarketPainCitation[];
  update: (next: MarketPainCitation[]) => void;
  busy: (v: boolean) => void;
  pending: (v: boolean) => void;
}) {
  const [source, choose] = useState("manual_pain_drop");
  const [url, setUrl] = useState("");
  const [quote, write] = useState("");
  const [when, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [query, search] = useState("");
  const [community, setCommunity] = useState("hn");
  const sources = useData<{ reddit: boolean }>(
    source === "community_pain_thread" ? "/v1/radar/sources" : null,
  );
  const reddit = source === "community_pain_thread" && sources.data?.reddit;
  const [found, show] = useState<MarketPainCitation[]>([]);
  const [notice, say] = useState("");
  const [working, wait] = useState(false);
  const [error, warn] = useState("");
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const manual = source === "manual_pain_drop",
    local = source === "file",
    internal = source === "incumbent_pricing_backlash";
  const draft = manual && !!(url.trim() || quote.trim());
  useEffect(() => pending(draft), [draft, pending]);
  const reportIndex = useMemo(() => new Set(reports.flatMap(reportKeys)), [reports]);
  if (!active) return null;
  const included = (row: MarketPainCitation) => reportKeys(row).some((key) => reportIndex.has(key));
  const limit = reports.length >= 100;
  const today = new Date().toISOString().slice(0, 10);
  const hint = manual
    ? url.trim() && !/^https:\/\/[^\s/@]+(?:[/?#]|$)/i.test(url.trim())
      ? "Use a public HTTPS link without credentials."
      : !when || when > today
        ? "Choose a date through today."
        : ""
    : "";
  const ready = manual
    ? url.trim().length > 0 && quote.trim().length >= 12 && !hint
    : internal || query.trim().length >= 2;
  const add = (row: MarketPainCitation) => {
    if (included(row)) {
      say("This source or quote is already included.");
      return;
    }
    update([...reports, row]);
    say("Added one report.");
    setUrl("");
    write("");
  };
  async function run(file?: File) {
    if (working || limit || (!file && !ready)) return;
    busy(true);
    wait(true);
    show([]);
    warn("");
    say("");
    try {
      let result: Result;
      if (file) {
        const form = new FormData();
        form.set("file", file);
        const response = await fetch(endpoint, {
          method: "POST",
          body: form,
          credentials: "same-origin",
          headers: requestHeaders(),
          signal: AbortSignal.timeout(60000),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data)
          throw Error(data?.detail ?? "Check the file format, column names and row limit.");
        result = data;
      } else {
        result = await api<Result>(
          endpoint,
          manual
            ? { sourceKind: source, text: quote, sourceUrl: url, observedAt: new Date(when).toISOString() }
            : { sourceKind: source, query, community: reddit ? community : undefined },
        );
        const job = result.job_id;
        if (job) {
          for (let attempt = 0; attempt < 55 && !result.citations; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, attempt < 5 ? 600 : 1500));
            if (!live.current) return;
            result = await api<Result>(endpoint + "/" + job);
          }
        }
      }
      if (!live.current) return;
      if (!result.citations)
        throw Error("This search is taking longer than expected. Retry to check the source cache.");
      if (!result.citations.length) {
        if (manual)
          throw Error(
            "Use a public HTTPS link and a dated quote without credentials or embedded instructions.",
          );
        say(
          internal
            ? "No qualifying price changes yet. Track a competitor first or try another source."
            : "No reports met the source requirements. Try another source or add a report by hand.",
        );
      } else if (manual) add(result.citations[0]!);
      else {
        show(result.citations);
        say(
          result.citations.length +
            " eligible" +
            (result.submitted ? " of " + result.submitted : "") +
            ". Add the ones that describe this problem.",
        );
      }
    } catch (e) {
      if (live.current) warn(e instanceof Error ? e.message : "Could not check these reports.");
    } finally {
      if (live.current) {
        busy(false);
        wait(false);
      }
    }
  }
  const { domains, age, stale } = evidenceStats(reports);
  return (
    <div
      className="ps-stack"
      onChange={() => {
        warn("");
        say("");
      }}
    >
      <div className="radar-evidence" aria-live="polite" aria-atomic="true">
        <div className="radar-floor">
          <strong>{reports.length >= 5 ? reports.length : reports.length + " of 5"} reports</strong>
          <span aria-hidden="true">
            {[1, 2, 3, 4, 5].map((mark) => (
              <i key={mark} data-filled={reports.length >= mark} />
            ))}
          </span>
          <strong>{domains >= 2 ? domains : domains + " of 2"} sites</strong>
        </div>
        <p className={stale || limit ? "ps-critical" : ""}>
          {limit
            ? "Review limit reached. Remove a report before adding another."
            : stale
              ? "Add newer reports. The median age must be 180 days or less."
              : reports.length >= 5 && domains < 2
                ? "Add a report from a different site to confirm demand."
                : "Duplicate quotes count once."}{" "}
          {age === null
            ? "Aim for a median age of 180 days or less."
            : "Median age " + (age < 1 ? "under one day." : Math.ceil(age) + " days.")}
        </p>
      </div>
      <Field label="Source">
        <Select
          label="Report source"
          disabled={working || draft}
          value={source}
          items={{
            manual_pain_drop: "Paste a report",
            file: "File · CSV or JSON",
            ...Object.fromEntries(Object.entries(sourceNames).filter(([key]) => key !== "manual_pain_drop")),
          }}
          change={(s) => {
            choose(s);
            setCommunity("hn");
            show([]);
            search("");
            say("");
            warn("");
          }}
        />
      </Field>
      {manual ? (
        <div className="ps-stack">
          <p className="radar-hint">Link to the public source and quote the buyer directly.</p>
          <div className="radar-pair">
            <Field label="Source URL">
              <input
                type="url"
                value={url}
                placeholder="https://"
                maxLength={2048}
                disabled={working || limit}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (ready) void run();
                  }
                }}
              />
            </Field>
            <Field label="Observed on">
              <input
                type="date"
                value={when}
                max={today}
                disabled={working || limit}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
          </div>
          <Field
            label="Exact quote"
            hint={`Remove names and private details. ${quote.trim().length < 12 ? quote.trim().length + " of 12 required characters." : quote.length + " / 400 characters."}`}
          >
            <textarea
              value={quote}
              rows={3}
              maxLength={400}
              disabled={working || limit}
              onChange={(e) => write(e.target.value)}
            />
          </Field>
        </div>
      ) : local ? (
        <div className="ps-stack tight">
          <p className="radar-hint">
            Use up to 100 rows with a public HTTPS <code>sourceUrl</code>, <code>text</code> and an optional{" "}
            <code>observedAt</code> date (YYYY-MM-DD). Omitted dates default to today.
          </p>
          <div className="ps-split radar-template">
            <code>sourceUrl,text,observedAt</code>
            <CopyButton text="sourceUrl,text,observedAt" label="Copy CSV header" />
          </div>
          <Field
            label="Authorized reports"
            hint="Choosing a file uploads it for review. Only reports you add will go into your idea. JSON arrays and authorized Reddit post listings also work."
          >
            <input
              type="file"
              accept=".csv,.json"
              disabled={working || limit}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.currentTarget.value = "";
                if (file) void run(file);
              }}
            />
          </Field>
        </div>
      ) : (
        <>
          {reddit && (
            <Field label="Community">
              <Select
                label="Community"
                disabled={working}
                value={community}
                items={{ hn: "Hacker News", reddit: "Reddit" }}
                change={(s) => {
                  setCommunity(s);
                  show([]);
                  say("");
                  warn("");
                }}
              />
            </Field>
          )}
          {!internal && (
            <Field label="Public search">
              <input
                value={query}
                maxLength={90}
                disabled={working}
                placeholder={
                  source === "platform_inflection_catalyst"
                    ? "owner/repository"
                    : source === "marketplace_low_star"
                      ? "Numeric app ID"
                      : source === "human_ops_glue_job"
                        ? "Lever board name"
                        : "A task or problem buyers describe"
                }
                onChange={(e) => {
                  search(e.target.value);
                  show([]);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (ready && reports.length < 100) void run();
                }}
              />
            </Field>
          )}
          <p className="radar-hint">
            {reddit && community === "reddit"
              ? "Search public Reddit posts with at least 20 points and a specific buyer complaint."
              : sourceHints[source]}
          </p>
          {!internal && <small>Use public terms only. Search sends your query to the selected source.</small>}
        </>
      )}
      {(!local || working || notice || error) && (
        <div className="ps-split">
          {!local && (
            <button
              type="button"
              className="btn"
              disabled={working || !ready || limit}
              aria-busy={working}
              onClick={() => void run()}
            >
              {manual ? <Plus /> : <Search />}
              {working ? "Checking…" : manual ? "Add report" : "Search source"}
            </button>
          )}
          {local && working && (
            <span className="ps-row">
              <FileUp /> Checking file…
            </span>
          )}
          {error ? (
            <span role="alert" className="ps-critical">
              {error}
            </span>
          ) : (
            <small role="status">{hint || notice}</small>
          )}
        </div>
      )}
      {draft && (
        <div className="ps-split">
          <small>Add or clear the report to continue. Unadded quotes stay out of the draft.</small>
          <button
            type="button"
            className="btn ghost"
            disabled={working}
            onClick={() => {
              setUrl("");
              write("");
              warn("");
              say("");
            }}
          >
            Clear report
          </button>
        </div>
      )}
      {found.length > 0 && (
        <div className="radar-hits" aria-label="Eligible reports" role="region" tabIndex={0}>
          {found.map((row) => {
            const present = included(row);
            return (
              <div key={row.citationId} className="ps-row">
                <Reference row={row} />
                <button
                  type="button"
                  className="btn"
                  onClick={() => add(row)}
                  disabled={present || reports.length >= 100}
                >
                  {present ? (
                    <>
                      <Check /> Added
                    </>
                  ) : (
                    "Add"
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {reports.length > 0 && (
        <div>
          <h3>Included reports</h3>
          {reports.map((row, i) => (
            <div className="ps-row radar-chosen" key={row.citationId}>
              <Reference row={row} />
              <button
                type="button"
                disabled={working}
                className="icon-btn"
                aria-label={"Remove report " + (i + 1)}
                onClick={() => {
                  update(reports.filter((v) => v !== row));
                  say("Removed one report.");
                }}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function RadarEditor({
  initial,
  close,
  saved,
}: {
  initial?: Dossier;
  close: () => void;
  saved: (result: { id: string; status: string }) => void;
}) {
  const { session, toast } = useApp();
  const { step, fields, reports, change, dirty, storageError, clear } = useReviewDraft(session, initial);
  const [confirm, discard] = useState(false);
  const [working, busy] = useState(false);
  const [draftReport, setDraftReport] = useState(false);
  const [direction, slide] = useState<"forward" | "back">();
  const task = useTask();
  const form = useRef<HTMLFormElement>(null);
  const textField = (key: keyof typeof fields) => ({
    name: key,
    value: String(fields[key]),
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      change({ fields: { ...fields, [key]: e.currentTarget.value } }),
  });
  const {
    title,
    category,
    helmerPowerType: power,
    greenwaldBarrier: barrier,
    categorySaturationLevel: saturation,
  } = fields;
  const canContinue = !!(title.trim() && category.trim()) && !working && !task.busy && !draftReport;
  const savedLocally = dirty && !storageError;
  const leave = () => {
    if (!task.busy) {
      if (dirty || draftReport || working) discard(true);
      else close();
    }
  };
  const next = (v: number) => {
    slide(v > step ? "forward" : "back");
    change({ step: v });
    requestAnimationFrame(() => {
      form.current?.closest(".ps-scroll")?.scrollTo({ top: 0 });
      form.current?.querySelector<HTMLElement>("fieldset:not([hidden]) h3")?.focus({ preventScroll: true });
    });
  };
  const today = new Date().toISOString().slice(0, 10);
  const earliest = new Date();
  earliest.setUTCFullYear(earliest.getUTCFullYear() - 2);
  const dateOk = fields.catalystDate >= earliest.toISOString().slice(0, 10) && fields.catalystDate <= today;
  const timingReady = dateOk && fields.whyNowCatalyst.trim().length >= 25;
  const evidence = useMemo(() => evidenceStats(reports), [reports, step]);
  const acv = Number(fields.estimatedAcvUsd);
  const accounts = Number(fields.addressableAccountsCount);
  const showMarket =
    !!(fields.estimatedAcvUsd && fields.addressableAccountsCount) &&
    acv >= 0 &&
    acv <= 1e9 &&
    Number.isInteger(accounts) &&
    accounts >= 0 &&
    accounts <= 1e10;
  const needsProof =
    saturation === "hyper_commoditized" &&
    (power !== "counter_positioning" || fields.incumbentCannibalizationProof.trim().length < 40);
  const gaps = [
    !timingReady && { step: 0, label: "Describe a change in the last two years and include its date." },
    !evidence.ready && {
      step: 1,
      label: evidence.stale
        ? "Add newer reports so their median age is at most 180 days."
        : "Include five independent reports from at least two sites.",
    },
    (!power || barrier === "none") && {
      step: 2,
      label: "Select an advantage and the barrier that protects it.",
    },
    ...(needsProof
      ? [{ step: 2, label: "A commoditized market needs counter-positioning and a clear revenue tradeoff." }]
      : []),
    (fields.asymmetricWedge.trim().length < 30 || fields.buyerBudgetLine.trim().length < 15) && {
      step: 2,
      label: "Describe a specific advantage and the buyer’s existing budget.",
    },
  ].filter((gap) => !!gap);
  const numeric = [
    ["estimatedAcvUsd", "Annual contract per buyer ($)", 0, 1e9, "0.01"],
    ["addressableAccountsCount", "Reachable accounts", 0, 1e10, "1"],
    ["grossMarginEstimatePct", "Gross margin (%)", -100, 100, "0.1"],
    ["expansionMultiplierNrr", "Net retention (×)", 0, 100, "0.01"],
    ["estimatedCacPaybackMonths", "Acquisition payback (months)", 0, 1200, "0.1"],
  ] as const;
  const checks = [
    ["hasReachableNicheCommunities", "We can reach a specific community."],
    ["hasOrganicVisualOrShareableOutput", "Customers can share the output."],
    ["requiresEnterpriseFieldSalesForFirst100", "Our first 100 accounts require field sales."],
    ["singlePlatformDependencyRisk", "The idea depends on one platform."],
  ] as const;
  const parts = ["Opportunity", "Reports", "Economics"];
  return (
    <Dialog title={initial ? "Revise idea" : "Review idea"} width={680} close={leave}>
      <form
        className="ps-stack radar-editor"
        data-direction={direction}
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          if (!canContinue) return;
          if (step < 2) {
            next(step + 1);
            return;
          }
          const payload = {
            ...fields,
            helmerPowerType: power || null,
            incumbentCannibalizationProof:
              power === "counter_positioning" ? fields.incumbentCannibalizationProof : "",
            painCitations: reports,
            catalystDate: fields.catalystDate || undefined,
            ...Object.fromEntries(numeric.map(([key]) => [key, Number(fields[key])])),
          };
          void task.run(async () => {
            const result = await api<{ id: string; status: string }>("/v1/radar/opportunities", payload);
            if (!clear()) toast("Review saved. The local draft could not be removed.");
            saved(result);
          });
        }}
      >
        <ol className="radar-steps" aria-label="Review progress">
          {parts.map((part, i) => (
            <li key={part} aria-current={i === step ? "step" : undefined}>
              <button
                type="button"
                disabled={
                  i === step ||
                  i > step + 1 ||
                  working ||
                  task.busy ||
                  draftReport ||
                  (i > step && !canContinue)
                }
                onClick={() => {
                  if (i < step || form.current?.reportValidity()) next(i);
                }}
              >
                <span aria-hidden="true">
                  {i < step && !gaps.some((gap) => gap.step === i) ? <Check size={14} /> : i + 1}
                </span>
                {part}
              </button>
            </li>
          ))}
        </ol>
        {storageError && (
          <p className="ps-critical" role="alert">
            This browser couldn’t save the draft. Keep the editor open until you submit.
          </p>
        )}
        <fieldset hidden={step !== 0} disabled={step !== 0}>
          <div className="radar-intro">
            <h3 tabIndex={-1}>What would change for the buyer?</h3>
            <p>
              {initial
                ? "Submitting a revision adds a new review. The previous decision stays in the workspace."
                : "For the shortlist, gather five buyer reports from at least two sites."}
            </p>
          </div>
          <Field label="Idea name">
            <input
              required
              disabled={task.busy}
              maxLength={240}
              {...textField("title")}
              placeholder="A short, recognizable name"
            />
          </Field>
          <div className="radar-pair">
            <Field label="Category">
              <input required maxLength={120} {...textField("category")} placeholder="Video editing" />
            </Field>
            <Field label="Buyer">
              <input {...textField("persona")} maxLength={160} placeholder="Who makes the purchase?" />
            </Field>
          </div>
          <Field label="Company size">
            <input {...textField("companySize")} maxLength={100} placeholder="50–200 employees" />
          </Field>
          <Field label="Current problem">
            <textarea
              rows={2}
              maxLength={2400}
              {...textField("problemStatement")}
              placeholder="Which task takes too long, costs too much or fails?"
            />
          </Field>
          <Field label="Proposed solution">
            <textarea
              rows={2}
              maxLength={2400}
              {...textField("proposedSolution")}
              placeholder="How would the buyer do it differently?"
            />
          </Field>
          <Field
            label="What changed?"
            hint="Name a specific technical, pricing or regulatory change in at least 25 characters."
          >
            <textarea {...textField("whyNowCatalyst")} rows={2} maxLength={2400} />
          </Field>
          <Field label="Date of change" hint="Shortlisting requires a change within the last two years.">
            <input type="date" {...textField("catalystDate")} max={today} />
          </Field>
        </fieldset>
        <fieldset hidden={step !== 1} disabled={step !== 1}>
          <h3 tabIndex={-1}>Where do buyers describe the problem?</h3>
          {initial?.icp_profile_json.synthetic && (
            <small>Demo reports stay in the original review. Add your own sources here.</small>
          )}
          <Reports
            active={step === 1}
            reports={reports}
            update={(rows) => change({ reports: rows })}
            busy={busy}
            pending={setDraftReport}
          />
        </fieldset>
        <fieldset hidden={step !== 2} disabled={step !== 2 || task.busy}>
          <div className="radar-intro">
            <h3 tabIndex={-1}>What protects the opportunity?</h3>
            <p>Pick the advantage you can sustain and what would stop a competitor from copying it.</p>
          </div>
          <div className="radar-pair">
            <Field label="Competitive advantage">
              <Select
                label="Competitive advantage"
                items={{ "": "Undetermined", ...powers }}
                value={power}
                change={(helmerPowerType) => change({ fields: { ...fields, helmerPowerType } })}
              />
            </Field>
            <Field label="Barrier to entry">
              <Select
                label="Barrier to entry"
                items={{ none: "Undetermined", ...barriers }}
                value={barrier}
                change={(greenwaldBarrier) => change({ fields: { ...fields, greenwaldBarrier } })}
              />
            </Field>
          </div>
          <Field
            label="Specific advantage"
            hint={`Describe the workflow improvement. ${Math.min(fields.asymmetricWedge.trim().length, 30)} of 30 required characters.`}
          >
            <textarea rows={2} {...textField("asymmetricWedge")} maxLength={2400} />
          </Field>
          <Field
            label="Existing buyer budget"
            hint={`Name the expense this replaces. ${Math.min(fields.buyerBudgetLine.trim().length, 15)} of 15 required characters.`}
          >
            <input {...textField("buyerBudgetLine")} maxLength={2400} />
          </Field>
          <Field label="Market saturation">
            <Select
              label="Market saturation"
              value={saturation}
              items={{
                fragmented_legacy: "Fragmented",
                blue_ocean: "Emerging",
                crowded_vc: "Crowded",
                hyper_commoditized: "Commoditized",
              }}
              change={(categorySaturationLevel) => change({ fields: { ...fields, categorySaturationLevel } })}
            />
          </Field>
          {power === "counter_positioning" && (
            <Field
              label="What would an incumbent lose by copying you?"
              hint="Describe the revenue tradeoff in at least 40 characters."
            >
              <textarea rows={2} {...textField("incumbentCannibalizationProof")} maxLength={2400} />
            </Field>
          )}
          <div className="radar-intro">
            <h3>Market estimates</h3>
            <p>
              Use your best estimates for a year. A retention of 1× means existing buyers spend the same
              amount next year.
            </p>
          </div>
          <div className="radar-pair">
            {numeric.map(([key, label, min, max, increment]) => (
              <Field label={label} key={key}>
                <input
                  type="number"
                  id={"radar-" + key}
                  {...textField(key)}
                  min={min}
                  max={max}
                  step={increment}
                  required
                />
              </Field>
            ))}
            <div className="radar-market">
              <small>Potential annual market</small>
              <output
                htmlFor="radar-estimatedAcvUsd radar-addressableAccountsCount"
                aria-label="Potential annual market"
              >
                {showMarket ? money(acv * accounts) : "Pending"}
              </output>
              <small>Annual contract × reachable accounts</small>
            </div>
          </div>
          <div>
            {checks.map(([key, label]) => (
              <label key={key} className="ps-line">
                <input
                  type="checkbox"
                  name={key}
                  checked={fields[key]}
                  onChange={(e) => change({ fields: { ...fields, [key]: e.currentTarget.checked } })}
                />
                {label}
              </label>
            ))}
          </div>
          <section className="radar-notice" aria-label="Shortlist requirements">
            <h3>{gaps.length ? "Before you submit" : "Ready for review"}</h3>
            {!!gaps.length && (
              <ul>
                {gaps.map((gap) => (
                  <li key={gap.label}>
                    {gap.step < step ? (
                      <button type="button" className="ps-link" onClick={() => next(gap.step)}>
                        {gap.label} <ArrowRight size={14} />
                      </button>
                    ) : (
                      gap.label
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p>
              {gaps.length
                ? "Saving now puts your idea in Needs revision. You can revise it later or keep working on this device."
                : "Saving shares this review with your workspace. If an idea is too broad or easy to copy, you’ll see why and can revise it."}
            </p>
          </section>
        </fieldset>
        {task.error && (
          <div role="alert" className="ps-row ps-critical">
            <CircleAlert size={16} />
            {task.error}
          </div>
        )}
        <div className="radar-footer">
          <div className="ps-split radar-save-state">
            <small>
              {storageError
                ? "Draft unavailable"
                : savedLocally
                  ? "Draft on this device"
                  : "Drafts save on this device"}
            </small>
            {savedLocally && (
              <button
                className="ps-link"
                type="button"
                disabled={working || task.busy || draftReport}
                onClick={() => {
                  close();
                  toast("Draft saved. Resume it in Idea Radar.");
                }}
              >
                Save for later
              </button>
            )}
          </div>
          <div className="ps-split">
            <button
              type="button"
              className="btn ghost"
              disabled={task.busy || working || draftReport}
              onClick={() => (step ? next(step - 1) : leave())}
            >
              {step ? (
                <>
                  <ArrowLeft />
                  Back
                </>
              ) : (
                "Cancel"
              )}
            </button>
            <Submit busy={task.busy} disabled={!canContinue}>
              {step < 2 ? (
                <>
                  Continue <ArrowRight />
                </>
              ) : (
                "Save review"
              )}
            </Submit>
          </div>
        </div>
      </form>
      {confirm && (
        <Dialog title="Leave this review?" close={() => discard(false)}>
          <p>
            {draftReport ? "The unfinished report will be lost. " : ""}
            {working ? "Pending results will be left out. " : ""}
            {savedLocally
              ? "The draft and added reports are saved on this device. You can resume them in Idea Radar."
              : "Discarding removes your changes. Existing reviews stay in the workspace."}
          </p>
          <div className="ps-btns">
            <button
              className="btn ghost"
              onClick={() => {
                if (!clear()) toast("Could not remove the local draft.");
                close();
              }}
            >
              Discard draft
            </button>
            <button className="btn" onClick={() => discard(false)}>
              Keep editing
            </button>
            {savedLocally && (
              <button className="btn primary" onClick={close}>
                Keep draft
              </button>
            )}
          </div>
        </Dialog>
      )}
    </Dialog>
  );
}
