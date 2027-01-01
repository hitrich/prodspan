import { z } from "zod";
import type { Rates } from "./budget.js";

export type CloudModelProvider = "openai" | "anthropic" | "google_gemini" | "openrouter";
export type ModelTier = "flagship" | "fast" | "reasoning";

export type CatalogModel = {
  id: string;
  label: string;
  tier: ModelTier;
  rates: Rates;
  recommended?: boolean;
};

export type ModelCatalogResponse = {
  updated_at: string;
  providers: Record<CloudModelProvider, CatalogModel[]>;
};

export type RawProviderModel = {
  id: string;
  created: number | null;
  supportedGenerationMethods?: string[];
  outputModalities?: string[];
  endpoints?: string[];
};

export type ListedModel = {
  id: string;
  created?: number | null;
};

export type ModelListResult = {
  models: ListedModel[];
  total: number;
  allIds: Set<string>;
};

export const MODEL_CATALOG_UPDATED_AT = "2027-01-01";

// Curated production API models verified against official provider documentation
// and live https://openrouter.ai/api/v1/models (USD per 1M [input, cachedInput, output]).
export const MODEL_CATALOG: Record<CloudModelProvider, readonly CatalogModel[]> = {
  openai: [
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", tier: "flagship", rates: [2, 0.1, 10], recommended: true },
    { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", tier: "reasoning", rates: [8, 0.4, 40] },
    { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", tier: "fast", rates: [1, 0.05, 5] },
    { id: "gpt-6-luna", label: "GPT-6 Luna", tier: "fast", rates: [0.1, 0.01, 0.5] },
  ],
  anthropic: [
    {
      id: "claude-sonnet-5-6",
      label: "Claude Sonnet 5.6",
      tier: "flagship",
      rates: [2, 0.1, 10],
      recommended: true,
    },
    { id: "claude-opus-5-6", label: "Claude Opus 5.6", tier: "reasoning", rates: [4, 0.2, 20] },
    { id: "claude-fable-5-2", label: "Claude Fable 5.2", tier: "reasoning", rates: [8, 0.2, 40] },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", tier: "fast", rates: [0.1, 0.01, 0.5] },
  ],
  google_gemini: [
    {
      id: "gemini-helium",
      label: "Gemini Helium",
      tier: "flagship",
      rates: [1.5, 0.075, 7.5],
      recommended: true,
    },
    { id: "gemini-4-neon", label: "Gemini 4 Neon", tier: "flagship", rates: [3, 0.15, 15] },
    { id: "gemini-4-carbon", label: "Gemini 4 Carbon", tier: "reasoning", rates: [4, 0.2, 20] },
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", tier: "fast", rates: [0.3, 0.03, 2.5] },
  ],
  openrouter: [
    {
      id: "anthropic/claude-sonnet-5.6",
      label: "Claude Sonnet 5.6",
      tier: "flagship",
      rates: [2, 0.1, 10],
      recommended: true,
    },
    { id: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol", tier: "flagship", rates: [2, 0.1, 10] },
    { id: "google/gemini-helium", label: "Gemini Helium", tier: "flagship", rates: [1.5, 0.075, 7.5] },
    { id: "anthropic/claude-opus-5.6", label: "Claude Opus 5.6", tier: "reasoning", rates: [4, 0.2, 20] },
    { id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra", tier: "reasoning", rates: [8, 0.4, 40] },
    { id: "google/gemini-4-carbon", label: "Gemini 4 Carbon", tier: "reasoning", rates: [4, 0.2, 20] },
    { id: "openai/gpt-6-luna", label: "GPT-6 Luna", tier: "fast", rates: [0.1, 0.01, 0.5] },
    { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5", tier: "fast", rates: [0.1, 0.01, 0.5] },
    {
      id: "deepseek/deepseek-v4.1-flash-1214",
      label: "DeepSeek V4.1 Flash",
      tier: "fast",
      rates: [0.15, 0.003, 0.6],
    },
  ],
};

export function getModelCatalog(): ModelCatalogResponse {
  return {
    updated_at: MODEL_CATALOG_UPDATED_AT,
    providers: {
      openai: MODEL_CATALOG.openai.map((m) => ({ ...m, rates: [...m.rates] as Rates })),
      anthropic: MODEL_CATALOG.anthropic.map((m) => ({ ...m, rates: [...m.rates] as Rates })),
      google_gemini: MODEL_CATALOG.google_gemini.map((m) => ({ ...m, rates: [...m.rates] as Rates })),
      openrouter: MODEL_CATALOG.openrouter.map((m) => ({ ...m, rates: [...m.rates] as Rates })),
    },
  };
}

const LOCAL_PROVIDERS = new Set(["ollama", "vllm", "lm_studio"]);
const CLOUD_PROVIDERS = new Set<string>(["openai", "anthropic", "google_gemini", "openrouter"]);

export function isLocalProvider(provider: string): boolean {
  return LOCAL_PROVIDERS.has(provider);
}

export function normalizeModelId(provider: string, rawId: string): string {
  const trimmed = rawId.trim();
  if (provider === "google_gemini") {
    return trimmed.replace(/^models\//, "");
  }
  return trimmed;
}

export function parseCreatedSeconds(item: { created?: unknown; created_at?: unknown }): number | null {
  if (typeof item.created === "number" && Number.isFinite(item.created) && item.created > 0) {
    return item.created > 1e12 ? Math.floor(item.created / 1000) : Math.floor(item.created);
  }
  if (typeof item.created_at === "string" && item.created_at.trim().length > 0) {
    const parsed = Date.parse(item.created_at);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed / 1000);
    }
  }
  return null;
}

const RawModelItemSchema = z
  .object({
    id: z.string().optional(),
    name: z.string().optional(),
    created: z.unknown().optional(),
    created_at: z.unknown().optional(),
    supportedGenerationMethods: z.array(z.string()).optional(),
    endpoints: z.array(z.string()).optional(),
    architecture: z
      .object({
        output_modalities: z.array(z.string()).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export function parseRawProviderModels(
  provider: string,
  payload: Record<string, unknown>,
): RawProviderModel[] {
  const list = z.array(RawModelItemSchema).parse(payload.models ?? payload.data);
  const parsed: RawProviderModel[] = [];
  for (const item of list) {
    const rawId = item.id ?? item.name ?? "";
    const id = normalizeModelId(provider, rawId);
    if (!id) continue;
    parsed.push({
      id,
      created: parseCreatedSeconds(item),
      supportedGenerationMethods: item.supportedGenerationMethods,
      outputModalities: item.architecture?.output_modalities,
      endpoints: item.endpoints,
    });
  }
  return parsed;
}

const LOCAL_EMBEDDING_RE =
  /(?:^|[-_/:])(?:embed|embedding|embeddings)(?:$|[-_/:.])|^(?:bge|e5|gte|all-minilm|mxbai-embed|nomic-embed|snowflake-arctic-embed)(?:[-_/:]|$)/i;

const NON_CHAT_MODALITY_RE =
  /(?:^|[-_/:])(?:text-)?embed(?:ding)?s?(?:$|[-_/:.])|(?:^|[-_/:])(?:whisper|tts|audio|realtime|transcribe|speech|lyria|music|voice)(?:$|[-_/:.])|(?:^|[-_/:])(?:dall-e|imagen|veo|sora|nano-banana|gpt-image|image-gen|image-preview|vision-preview)(?:$|[-_/:.])|(?:^|[-_/:])image(?:-\d+(?:\.\d+)?)?(?:$|[-_/:])|(?:^|[-_/:])moderation(?:$|[-_/:.])/i;

const LEGACY_MODEL_RE =
  /^(?:(?:openai|google|anthropic)\/)?(?:babbage|davinci|curie|ada|text-|code-|gpt-3\.5|gpt-35|ft:(?:babbage|davinci|curie|ada|gpt-3\.5)|aqa(?:$|[-_])|chat-bison|text-bison|code-bison|codechat-bison|palm|gecko|learnlm|gemini-1\.0|gemini-pro-vision|claude-instant|claude-1(?:[.-]|$)|claude-2(?:[.-]|$))/i;

const BATCH_SUFFIX_RE = /:batch(?::|$)/i;

export function isUsableChatModel(provider: string, item: RawProviderModel): boolean {
  const id = item.id;
  if (!id) return false;

  if (isLocalProvider(provider)) {
    return !LOCAL_EMBEDDING_RE.test(id);
  }

  if (provider === "google_gemini" && item.supportedGenerationMethods) {
    if (!item.supportedGenerationMethods.includes("generateContent")) {
      return false;
    }
  }

  if (item.endpoints && item.endpoints.length > 0) {
    if (!item.endpoints.includes("/api/v1/chat/completions")) {
      return false;
    }
  }

  if (item.outputModalities && item.outputModalities.length > 0) {
    const out = item.outputModalities.map((m) => m.toLowerCase());
    if (!out.includes("text")) return false;
    if (out.includes("audio") || out.includes("video")) return false;
    if (out.includes("image") && !id.toLowerCase().startsWith("openrouter/")) return false;
  }

  if (provider === "openrouter") {
    if (BATCH_SUFFIX_RE.test(id)) return false;
    if (id.startsWith("~")) return false;
  }

  if (NON_CHAT_MODALITY_RE.test(id)) return false;
  if (LEGACY_MODEL_RE.test(id)) return false;

  return true;
}

const DATED_SNAPSHOT_RE = /(?:-|\.)(?:20\d{2}-?(?:0[1-9]|1[0-2])-?(?:0[1-9]|[12]\d|3[01]))$/;
const NUMERIC_REVISION_RE = /-\d{3}$/;
const VARIANT_SUFFIX_RE =
  /(?::(?:free|tee|extended|nitro|floor)|-(?:preview|exp|beta|alpha|latest)(?:-[\w.-]+)?|-customtools)$/i;

function baseModelId(id: string): string {
  return id
    .replace(/^~/, "")
    .replace(/:(?:free|tee|extended|nitro|floor|batch)$/i, "")
    .replace(DATED_SNAPSHOT_RE, "")
    .replace(NUMERIC_REVISION_RE, "")
    .replace(/-(?:preview|exp|beta|alpha|latest)(?:-[\w.-]+)?$/i, "")
    .toLowerCase();
}

function isDatedOrVariant(id: string): boolean {
  return (
    id.startsWith("~") ||
    DATED_SNAPSHOT_RE.test(id) ||
    NUMERIC_REVISION_RE.test(id) ||
    VARIANT_SUFFIX_RE.test(id)
  );
}

function extractEmbeddedDateSeconds(id: string): number {
  const iso = id.match(/(?:^|[-_.])(20[2-3]\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:$|[-_.:])/);
  if (iso) {
    const ms = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  const compact = id.match(/(?:^|[-_.])(20[2-3]\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:$|[-_.:])/);
  if (compact) {
    const ms = Date.UTC(Number(compact[1]), Number(compact[2]) - 1, Number(compact[3]));
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return 0;
}

const NAMED_GENERATION_VERSIONS: ReadonlyArray<[RegExp, [number, number]]> = [
  [/^gemini-helium(?:$|[-_])/, [4, 2]],
  [/^gemini-4-neon(?:$|[-_])/, [4, 1]],
  [/^gemini-4-carbon(?:$|[-_])/, [4, 1]],
  [/^gemini-4-hydrogen(?:$|[-_])/, [4, 0]],
  [/^gemini-4-argon(?:$|[-_])/, [4, 0]],
];

export function extractModelVersion(id: string): [number, number] {
  const slug = id
    .toLowerCase()
    .replace(/^~/, "")
    .replace(/^[^/]+\//, "")
    .replace(DATED_SNAPSHOT_RE, "")
    .replace(NUMERIC_REVISION_RE, "");

  for (const [pattern, version] of NAMED_GENERATION_VERSIONS) {
    if (pattern.test(slug)) return version;
  }

  const gpt = slug.match(/^gpt-(\d+)(?:\.(\d+))?/);
  if (gpt) return [Number(gpt[1]), Number(gpt[2] ?? 0)];

  const claude = slug.match(/^claude-(?:[a-z]+-)?(\d+)(?:[.-](\d+))?/);
  if (claude) return [Number(claude[1]), Number(claude[2] ?? 0)];

  const gemini = slug.match(/^gemini-(\d+)(?:\.(\d+))?/);
  if (gemini) return [Number(gemini[1]), Number(gemini[2] ?? 0)];

  const oSeries = slug.match(/^o(\d+)(?:$|[-.])/);
  if (oSeries) return [Number(oSeries[1]), 0];

  const family = slug.match(/(?:^|[-/])(?:v|k|grok-|qwen|mistral-|llama-|gemma-)(\d+)(?:\.(\d+))?/);
  if (family) return [Number(family[1]), Number(family[2] ?? 0)];

  return [0, 0];
}

type SortEntry = {
  item: RawProviderModel;
  originalIndex: number;
  base: string;
  canonical: boolean;
  curatedRank: number;
  version: [number, number];
  embeddedDate: number;
  effectiveCreated: number;
};

const SAME_BASE_WINDOW_SECONDS = 7 * 86400;

export function filterAndSortProviderModels(
  provider: string,
  rawModels: readonly RawProviderModel[],
  limit = 100,
): ModelListResult {
  const allIds = new Set<string>();
  const deduped = new Map<string, { item: RawProviderModel; originalIndex: number }>();

  for (let i = 0; i < rawModels.length; i++) {
    const item = rawModels[i]!;
    if (!item.id) continue;
    allIds.add(item.id);
    if (!isUsableChatModel(provider, item)) continue;
    const prev = deduped.get(item.id);
    if (!prev || (item.created ?? -1) > (prev.item.created ?? -1)) {
      deduped.set(item.id, { item, originalIndex: prev ? prev.originalIndex : i });
    }
  }

  const catalogList = CLOUD_PROVIDERS.has(provider)
    ? MODEL_CATALOG[provider as CloudModelProvider]
    : undefined;
  const curatedRanks = new Map<string, number>();
  catalogList?.forEach((m, index) => curatedRanks.set(m.id.toLowerCase(), index));

  const entries: SortEntry[] = [...deduped.values()].map(({ item, originalIndex }) => ({
    item,
    originalIndex,
    base: baseModelId(item.id),
    canonical: !isDatedOrVariant(item.id),
    curatedRank: curatedRanks.get(item.id.toLowerCase()) ?? Number.POSITIVE_INFINITY,
    version: extractModelVersion(item.id),
    embeddedDate: extractEmbeddedDateSeconds(item.id),
    effectiveCreated: item.created ?? 0,
  }));

  if (isLocalProvider(provider)) {
    entries.sort((a, b) => {
      const aHas = a.item.created !== null ? 1 : 0;
      const bHas = b.item.created !== null ? 1 : 0;
      if (aHas !== bHas) return bHas - aHas;
      if (a.effectiveCreated !== b.effectiveCreated) return b.effectiveCreated - a.effectiveCreated;
      return a.originalIndex - b.originalIndex;
    });
  } else {
    const hasTimestamps = entries.some((e) => e.item.created !== null);
    if (hasTimestamps) {
      // Promote each canonical alias to at least the newest snapshot timestamp of the same base
      // within 7 days so canonical IDs stay ahead of dated snapshots while keeping the comparator
      // strictly transitive.
      const snapshotsByBase = new Map<string, number[]>();
      for (const e of entries) {
        if (!e.canonical && e.item.created !== null) {
          const list = snapshotsByBase.get(e.base) ?? [];
          list.push(e.item.created);
          snapshotsByBase.set(e.base, list);
        }
      }
      for (const e of entries) {
        if (e.canonical && e.item.created !== null) {
          const snaps = snapshotsByBase.get(e.base);
          if (snaps) {
            for (const snapTs of snaps) {
              if (snapTs > e.effectiveCreated && snapTs - e.item.created <= SAME_BASE_WINDOW_SECONDS) {
                e.effectiveCreated = snapTs;
              }
            }
          }
        }
      }
      entries.sort((a, b) => {
        const aHas = a.item.created !== null ? 1 : 0;
        const bHas = b.item.created !== null ? 1 : 0;
        if (aHas !== bHas) return bHas - aHas;
        if (a.effectiveCreated !== b.effectiveCreated) return b.effectiveCreated - a.effectiveCreated;
        if (a.curatedRank !== b.curatedRank) return a.curatedRank - b.curatedRank;
        if (a.canonical !== b.canonical) return a.canonical ? -1 : 1;
        if (a.version[0] !== b.version[0]) return b.version[0] - a.version[0];
        if (a.version[1] !== b.version[1]) return b.version[1] - a.version[1];
        return a.item.id.localeCompare(b.item.id);
      });
    } else {
      entries.sort((a, b) => {
        if (a.version[0] !== b.version[0]) return b.version[0] - a.version[0];
        if (a.version[1] !== b.version[1]) return b.version[1] - a.version[1];
        if (a.curatedRank !== b.curatedRank) return a.curatedRank - b.curatedRank;
        if (a.canonical !== b.canonical) return a.canonical ? -1 : 1;
        if (a.embeddedDate !== b.embeddedDate) return b.embeddedDate - a.embeddedDate;
        return a.item.id.localeCompare(b.item.id);
      });
    }
  }

  const total = entries.length;
  const models: ListedModel[] = entries.slice(0, limit).map((e) => ({
    id: e.item.id,
    created: e.item.created,
  }));

  return { models, total, allIds };
}
