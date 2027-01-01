import { array, type Row, rec, str } from "./safe-path";

export type GroundingBasis = "workspace_evidence" | "product_and_site_context" | "general_advisory";
export type ContextSource =
  "customer_reports" | "posthog_analytics" | "product_website" | "local_codebase" | "workspace_plan";

const validBases = new Set<GroundingBasis>([
  "workspace_evidence",
  "product_and_site_context",
  "general_advisory",
]);

const validSources = new Set<ContextSource>([
  "customer_reports",
  "posthog_analytics",
  "product_website",
  "local_codebase",
  "workspace_plan",
]);

function parseBasis(value: unknown): GroundingBasis | undefined {
  return typeof value === "string" && validBases.has(value as GroundingBasis)
    ? (value as GroundingBasis)
    : undefined;
}

function parseSources(value: unknown): ContextSource[] {
  if (!Array.isArray(value)) return [];
  const out: ContextSource[] = [];
  for (const item of value) {
    if (
      typeof item === "string" &&
      validSources.has(item as ContextSource) &&
      !out.includes(item as ContextSource)
    ) {
      out.push(item as ContextSource);
    }
  }
  return out;
}

function inferSourcesFromRefs(refs: Row | undefined): ContextSource[] {
  if (!refs) return [];
  const found = new Set<ContextSource>();
  for (const raw of Object.values(refs)) {
    const entry = rec(raw);
    const status = entry.verificationStatus ?? entry.verification_status;
    if (status === "unverified_stripped") continue;
    const kind = str(entry.sourceKind ?? entry.source_kind);
    if (kind === "product_signal" || kind === "clustered_issue") found.add("customer_reports");
    else if (kind === "clickhouse_query") found.add("posthog_analytics");
    else if (kind === "product_website") found.add("product_website");
    else if (kind === "repo_code_span") found.add("local_codebase");
    else if (
      kind === "decision_log" ||
      kind === "spec_document" ||
      kind === "market_opportunity" ||
      kind === "gtm_launch_blueprint"
    ) {
      found.add("workspace_plan");
    }
  }
  return [...found];
}

export function isRenderableCard(card: Row): boolean {
  const payload = rec(card.payload);
  return Boolean(str(card.cardType ?? payload.cardType));
}

export function resolveAnswerContext({
  meta,
  audit,
  done,
  cards,
  row,
  refs,
}: {
  meta?: Row;
  audit?: Row;
  done?: Row;
  cards?: Row[];
  row?: Row;
  refs?: Row;
}): {
  groundingBasis?: GroundingBasis;
  contextSources: ContextSource[];
  renderableCards: Row[];
} {
  const rawCards = cards ?? [];
  const firstCard = rawCards[0];
  const firstPayload = firstCard ? rec(firstCard.payload) : undefined;
  const groundingBasis =
    parseBasis(done?.groundingBasis ?? done?.grounding_basis) ??
    parseBasis(audit?.groundingBasis ?? audit?.grounding_basis) ??
    parseBasis(row?.groundingBasis ?? row?.grounding_basis) ??
    parseBasis(firstCard?.groundingBasis ?? firstCard?.grounding_basis) ??
    parseBasis(firstPayload?.groundingBasis ?? firstPayload?.grounding_basis) ??
    parseBasis(meta?.groundingBasis ?? meta?.grounding_basis);

  const explicitSources = [
    ...parseSources(done?.contextSources ?? done?.context_sources),
    ...parseSources(audit?.contextSources ?? audit?.context_sources),
    ...parseSources(row?.contextSources ?? row?.context_sources),
    ...parseSources(firstCard?.contextSources ?? firstCard?.context_sources),
    ...parseSources(firstPayload?.contextSources ?? firstPayload?.context_sources),
    ...parseSources(meta?.contextSources ?? meta?.context_sources),
  ];

  const merged: ContextSource[] = [];
  for (const s of explicitSources) {
    if (!merged.includes(s)) merged.push(s);
  }
  if (!merged.length) {
    for (const s of inferSourcesFromRefs(refs)) {
      if (!merged.includes(s)) merged.push(s);
    }
  }

  return {
    groundingBasis,
    contextSources: merged,
    renderableCards: rawCards.filter(isRenderableCard),
  };
}

export type ContextChip = {
  key: ContextSource | "advisory";
  label: string;
  tone: "source" | "advisory";
};

const SOURCE_LABELS: Record<ContextSource, string> = {
  product_website: "Product website",
  posthog_analytics: "PostHog analytics",
  local_codebase: "Local repo",
  customer_reports: "Customer reports",
  workspace_plan: "Workspace plan",
};

const SOURCE_ORDER: ContextSource[] = [
  "customer_reports",
  "posthog_analytics",
  "product_website",
  "local_codebase",
  "workspace_plan",
];

export function buildContextChips(
  groundingBasis: GroundingBasis | undefined,
  contextSources: ContextSource[],
): ContextChip[] {
  const chips: ContextChip[] = [];
  for (const source of SOURCE_ORDER) {
    if (contextSources.includes(source)) {
      chips.push({ key: source, label: SOURCE_LABELS[source], tone: "source" });
    }
  }
  const hasReports = contextSources.includes("customer_reports");
  if (groundingBasis === "general_advisory") {
    chips.push({
      key: "advisory",
      label: "Discovery advice — no customer reports yet",
      tone: "advisory",
    });
  } else if (groundingBasis === "product_and_site_context" && !hasReports) {
    chips.push({
      key: "advisory",
      label: "Hypotheses — no customer reports yet",
      tone: "advisory",
    });
  }
  return chips;
}

export function hasStructuredMarkdown(text: string): boolean {
  return /(?:^|\n)(?:#{1,6}\s+|[-*•]\s+|\d{1,3}[.)]\s+|```|> )/.test(text) || text.includes("\n\n");
}

export function extractSavedCards(row: Row): Row[] {
  return array(row.structured_cards).map(rec);
}

export type ZeroEvidenceAction = {
  id: "website" | "posthog" | "ai_cli" | "import";
  label: string;
  path: string;
  patch: Record<string, string | null>;
  primary?: boolean;
};

export type ZeroEvidenceView = {
  title: string;
  description: string;
  actions: ZeroEvidenceAction[];
};

export function zeroEvidenceGuidance(
  payload: Row,
  reason: string,
  isDesktop: boolean,
): ZeroEvidenceView | null {
  const isZero =
    reason === "No matching evidence is available." &&
    (payload.emptyWorkspace === true || payload.sampleSize == null || Number(payload.sampleSize) === 0);
  if (!isZero) return null;
  const hasWebsite = payload.hasWebsite === true;
  const actions: ZeroEvidenceAction[] = [];
  if (!hasWebsite) {
    actions.push({
      id: "website",
      label: "Add website URL",
      path: "/sources",
      patch: { setup: "surface", copilot: null },
      primary: true,
    });
  }
  actions.push(
    {
      id: "posthog",
      label: "Connect PostHog (30-day sync)",
      path: "/sources",
      patch: { setup: "connector", provider: "posthog", copilot: null },
      primary: hasWebsite,
    },
    {
      id: "ai_cli",
      label: isDesktop ? "Connect your Local CLI" : "Connect AI model",
      path: "/settings/ai",
      patch: { setup: "assistant", returnTo: "connections", copilot: null },
    },
    {
      id: "import",
      label: "Import feedback",
      path: "/sources",
      patch: { setup: "import", copilot: null },
    },
  );
  return {
    title: hasWebsite
      ? "Connect AI or product signals to analyze this surface"
      : "Add product context to get tailored advice",
    description: hasWebsite
      ? "No customer reports have been synced yet. Connect your AI CLI or model to analyze your scanned website, or connect PostHog to pull the last 30 days of product activity."
      : "No signals are connected yet. Add your website URL, connect PostHog (30-day sync), connect an AI CLI, or import feedback so Ask expert can analyze your actual product.",
    actions,
  };
}
