import { formatWebsiteHost } from "./core/surface-website";
import type { Journey } from "./journey-choice";

type Source = {
  id: string;
  provider: string;
  name: string;
  status: string;
  surface_slug: string | null;
  last_synced_at: string | null;
  last_webhook_at: string | null;
  last_webhook_accepted: number | null;
  consecutive_failures: number;
  latest_sync: string | null;
};
type Surface = {
  id: string;
  slug: string;
  name: string;
  website_url?: string | null;
  website_crawled_at?: string | null;
};
export type SetupData = {
  surfaces: Surface[];
  sources: Source[];
  idea: null | {
    id: string;
    title: string;
    status: "rejected_generic" | "shortlisted" | "promoted_to_bet";
    promoted_bet_id: string | null;
    pain_evidence_count: number;
  };
  plans: { surface_id: string; id: string; title: string; campaigns: number }[];
  bets: { surface_id: string; title: string }[];
  signals: { surface_slug: string; total: number; tracked: number; imported: number }[] | null;
};
export type Action = { label: string; href: string };
export type Step = {
  key: string;
  title: string;
  summary: string;
  detail: string;
  done: boolean;
  primary: Action;
  options?: Action[];
  optional?: boolean;
  needs?: string;
};
export type IdeaDraft = { title: string; reports: number; step: number };
export type PlanOptions = { desktop?: boolean; aiConnected?: boolean; aiLabel?: string };
const action = (label: string, href: string) => ({ label, href });

function desktopAiStep(options?: PlanOptions): Step {
  const connected = !!options?.aiConnected;
  return {
    key: "ai_cli",
    title: "Connect your local AI CLI",
    done: connected,
    optional: true,
    summary: connected
      ? options?.aiLabel
        ? options.aiLabel + " connected for Ask expert"
        : "Connected for Ask expert"
      : "Use Antigravity, Claude Code, Codex CLI, Gemini CLI, or Cursor.",
    detail:
      "ProdSpan Desktop uses your own installed AI CLI to power Ask expert and plan reviews on this computer. Connect Antigravity, Claude Code, Codex CLI, Gemini CLI, or Cursor — or add an API key or local Ollama server.",
    primary: connected
      ? action("Manage AI connections", "/settings/ai")
      : action("Connect local CLI", "/settings/ai?setup=agent"),
    options: [action("Use API key or Ollama", "/settings/ai?setup=assistant")],
  };
}
const providers = {
  github: "GitHub",
  posthog: "PostHog",
  stripe: "Stripe",
  linear: "Linear",
  intercom: "Intercom",
  slack: "Slack",
  zendesk: "Zendesk",
  custom_webhook: "Custom webhook",
};
type Provider = keyof typeof providers;
function verified(source: Source | undefined) {
  return (
    !!source &&
    ["active", "syncing"].includes(source.status) &&
    source.consecutive_failures === 0 &&
    !!((source.last_synced_at && source.latest_sync !== "partial") || source.last_webhook_at)
  );
}
export function sourceInfo(sources: Source[], provider: Provider, surface?: Surface) {
  const matches = sources.filter(
    (s) => s.provider === provider && (!surface || !s.surface_slug || s.surface_slug === surface.slug),
  );
  const row = matches.find(verified) ?? matches[0];
  const done = verified(row);
  let status = "Set up";
  if (row) {
    if (done)
      status =
        row.last_webhook_at &&
        (!row.last_synced_at ||
          row.latest_sync === "partial" ||
          Date.parse(row.last_webhook_at) > Date.parse(row.last_synced_at))
          ? "Webhook received"
          : "Sync verified";
    else if (["paused", "disconnected"].includes(row.status))
      status = row.status === "paused" ? "Paused" : "Disconnected";
    else if (row.status === "syncing" || row.latest_sync === "running") status = "Syncing";
    else if (row.latest_sync === "partial" && row.last_synced_at) status = "Some signals need review";
    else if (row.consecutive_failures > 0 || ["degraded", "error"].includes(row.status))
      status = "Needs attention";
    else status = "Awaiting first sync or delivery";
  }
  const href =
    "/sources?setup=connector&provider=" +
    provider +
    (surface ? "&surface=" + encodeURIComponent(surface.slug) : "") +
    (row ? "&connectorId=" + encodeURIComponent(row.id) : "");
  return {
    label: providers[provider],
    done,
    href,
    status,
    exists: !!row,
    summary: row ? row.name + " · " + status : "",
    open: action((row ? "Check " : "Connect ") + providers[provider], href),
  };
}
export const addSurface = action("Add a surface", "/sources?setup=surface&returnTo=journey");
function ideaPlan(idea: SetupData["idea"], draft?: IdeaDraft): Step[] {
  const promoted = !!idea?.promoted_bet_id && idea.status === "promoted_to_bet";
  const rejected = idea?.status === "rejected_generic";
  const reports = draft?.reports ?? idea?.pain_evidence_count ?? 0;
  const path = idea ? "/radar?opportunityId=" + idea.id + "&tab=" + idea.status : "/radar";
  const edit = action(draft ? "Resume draft" : "Describe my idea", "/radar?setup=idea");
  const revise = action("Revise idea", path + "&setup=idea");
  const review = action("See the results", path);
  const describe = !!idea || (!!draft?.title.trim() && !!draft.step);
  return [
    {
      key: "describe",
      title: "Describe the problem",
      done: describe,
      summary: draft?.title || idea?.title || "Start with one specific customer and a task.",
      detail:
        "Who runs into this problem? Describe how they deal with it today and what your idea would change. You can save a draft at any point.",
      primary: idea ? review : edit,
      options: idea ? [edit] : undefined,
    },
    {
      key: "evidence",
      title: "Check customer demand",
      done: !!idea,
      needs: "describe",
      summary: idea
        ? rejected
          ? "Review saved · Needs revision"
          : promoted
            ? "Added to your launch plan"
            : "Review saved · Shortlisted"
        : reports
          ? reports + (reports === 1 ? " report in your draft" : " reports in your draft")
          : "Add customer examples for Idea Radar to review.",
      detail:
        "Look for different customers describing the same problem. Paste their feedback, upload a file or search public discussions, then compare your expected price with what they pay today.",
      primary: idea ? review : edit,
      options: idea && !promoted ? [revise] : undefined,
    },
    {
      key: "promote",
      title: promoted ? "Review your launch" : rejected ? "Address the findings" : "Decide what to build",
      done: promoted,
      needs: "evidence",
      summary: promoted
        ? "Product bet and draft launch created."
        : rejected
          ? "Find out what’s missing before you decide."
          : "Turn a shortlisted idea into a product bet.",
      detail: promoted
        ? "Choose a channel and review the launch schedule with your team."
        : rejected
          ? "Check why the idea fell short. Add a customer example that addresses the concern or try a different problem."
          : "Compare customer examples and costs in Idea Radar. If the idea makes the shortlist, choose Promote to review the bet and launch plan.",
      primary: promoted
        ? action("View launch", "/launch?targetType=strategic_bet&targetId=" + idea?.promoted_bet_id)
        : rejected
          ? revise
          : idea
            ? action("Review shortlist", path)
            : edit,
      options: rejected || promoted ? [review, edit] : undefined,
    },
  ];
}
export function planFor(
  stage: Journey,
  data: SetupData,
  surface?: Surface,
  draft?: IdeaDraft,
  options?: PlanOptions,
): Step[] {
  const aiStep = options?.desktop ? [desktopAiStep(options)] : [];
  if (stage === "idea") return [...ideaPlan(draft ? null : data.idea, draft), ...aiStep];
  const signal = data.signals?.find((s) => s.surface_slug === surface?.slug);
  const tracked = !!signal?.tracked;
  const passed =
    data.signals === null ? "Waiting for live data" : tracked ? "Event received in the last 30 days" : "";
  const suffix = surface ? "&surface=" + encodeURIComponent(surface.slug) : "";
  const track = action(tracked ? "Send another event" : "Send an event", "/sources?setup=tracking" + suffix);
  const upload = action("Import feedback", "/sources?setup=import" + suffix);
  const signals = action(
    "View signals",
    "/signals?mode=raw_signals&from=now-30d" + (surface ? "&q=surface%3A" + surface.slug : ""),
  );
  const surfaceHost = formatWebsiteHost(surface?.website_url);
  const surfaceStep: Step = {
    key: "surface",
    title: "Choose a product surface",
    done: !!surface,
    summary: surface
      ? surfaceHost
        ? surface.name + " · " + surfaceHost
        : surface.name
      : "Name the feature or flow you want to understand.",
    detail:
      "A surface groups signals and your product website for one part of your product. For a video editor, you might start with the first export. You can add more surfaces later.",
    primary: addSurface,
    options: surface ? [action("Browse surfaces", "/surfaces")] : undefined,
  };
  const src = (provider: Provider) => sourceInfo(data.sources, provider, surface);
  if (stage === "build") {
    const github = src("github");
    const bet = data.bets.find((b) => b.surface_id === surface?.id);
    const plan = data.plans.find((p) => p.surface_id === surface?.id);
    const launch = "/launch?blueprintId=" + plan?.id;
    return [
      surfaceStep,
      ...aiStep,
      {
        key: "github",
        title: "Connect GitHub",
        done: github.done,
        optional: true,
        needs: "surface",
        summary: github.summary || "See which releases changed the product.",
        detail:
          "Grant read access to a repository and check the first sync. You can also draft a launch without GitHub.",
        primary: github.open,
      },
      {
        key: "launch",
        title: "Draft a launch plan",
        done: !!plan,
        needs: "surface",
        summary:
          plan?.title ||
          (bet ? "Bet available · " + bet.title : "Set a measurable goal and pick your first channel."),
        detail:
          "Choose a product bet or write a new hypothesis. Set a target, budget and timeline, then review the draft. Saving it won’t publish anything.",
        primary: plan
          ? action("Review timeline", launch + "&tab=timeline")
          : action(
              bet ? "Continue planning" : "Plan a launch",
              "/launch?setup=build&surfaceId=" + surface?.id,
            ),
        options: plan
          ? [
              action("Check readiness", launch + "&tab=ops"),
              action("Plan another launch", "/launch?setup=build&surfaceId=" + surface?.id),
            ]
          : undefined,
      },
      {
        key: "campaign",
        title: "Set up a campaign",
        done: !!plan?.campaigns,
        needs: "launch",
        summary: plan?.campaigns
          ? plan.campaigns + (plan.campaigns === 1 ? " campaign in this launch" : " campaigns in this launch")
          : "Give your launch a unique tracking code.",
        detail:
          "Name your campaign, choose the channel and save its UTM code. Use that code on launch links so signups can be traced back to the campaign.",
        primary: plan?.campaigns
          ? action("View campaigns", launch)
          : action("Create campaign", launch + "&setup=campaign"),
      },
      {
        key: "tracking",
        title: "Verify product events",
        done: tracked,
        optional: true,
        needs: "surface",
        summary: passed || "Measure adoption or connect campaign events.",
        detail:
          "Create an ingestion key and send a first event. Verify it by ID. To track a campaign, choose attribution and use the campaign’s UTM code.",
        primary: track,
        options: tracked ? [signals] : undefined,
      },
    ];
  }
  const analytics = src("posthog");
  const stripe = src("stripe");
  const channels = [src("intercom"), src("zendesk"), src("slack"), src("linear")];
  const feedback = channels.find((s) => s.done) ?? channels.find((s) => s.exists) ?? channels[0]!;
  const imported = signal?.imported ?? 0;
  return [
    surfaceStep,
    ...aiStep,
    {
      key: "analytics",
      title: "Connect product analytics",
      needs: "surface",
      optional: true,
      summary: tracked ? passed : analytics.summary || "Use PostHog or send events from your app.",
      detail:
        "Choose your PostHog project and verify its first sync. If your team sends events directly, use the SDK or cURL guide to send and verify one event.",
      done: analytics.done || tracked,
      primary: tracked && !analytics.done ? signals : analytics.open,
      options: tracked && !analytics.done ? [analytics.open, track] : [track],
    },
    {
      key: "billing",
      title: "Connect Stripe",
      needs: "surface",
      optional: true,
      done: stripe.done,
      summary: stripe.summary || "Bring subscription changes into the same view.",
      detail:
        "Connect Stripe and check that a billing event arrives. You can skip this until you start charging.",
      primary: stripe.open,
    },
    {
      key: "feedback",
      title: "Bring in feedback",
      needs: "surface",
      optional: true,
      done: feedback.done || imported > 0,
      summary: feedback.done
        ? feedback.summary
        : imported
          ? imported + (imported === 1 ? " imported signal" : " imported signals") + " in the last 30 days"
          : feedback.summary || "Connect a support inbox or import customer reports.",
      detail:
        "Pick the place where your team hears from customers. For a quick start, paste a report or upload a CSV and check the import receipt.",
      primary: imported && !feedback.exists ? signals : feedback.open,
      options: [
        upload,
        ...[...channels, src("custom_webhook")]
          .filter((s) => s !== feedback || (imported && !feedback.exists))
          .map((s) => action(s.label, s.href)),
      ],
    },
    {
      key: "signal",
      title: "Check the first signals",
      needs: "surface",
      done: !!signal?.total,
      summary:
        data.signals === null
          ? "Signal count unavailable"
          : signal?.total
            ? signal.total.toLocaleString() + " received in the last 30 days"
            : "Confirm that events reached this surface.",
      detail: signal?.total
        ? "Open the last 30 days of signals for this surface. Select a report to inspect its source, then open Overview to compare product health."
        : "An empty sync can be successful. Send a recent product event or import a report for this surface, then refresh this checklist.",
      primary: signal?.total ? signals : upload,
      options: signal?.total
        ? [action("Open overview", "/overview")]
        : [track, action("Review sources", "/sources")],
    },
  ];
}
export function progress(steps: Step[], later: string[]) {
  const pending = steps.filter((s) => !s.done && !(s.optional && later.includes(s.key)));
  const next = pending.find((s) => !s.needs || steps.some((p) => p.key === s.needs && p.done));
  const done = steps.filter((s) => s.done).length;
  return { done, deferred: steps.length - done - pending.length, next, finished: pending.length === 0 };
}
