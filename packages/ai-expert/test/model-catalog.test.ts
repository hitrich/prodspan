import { randomUUID } from "node:crypto";
import type { ApiHooks, Principal } from "@prodspan/domain";
import Fastify from "fastify";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ZodError } from "zod";
import { Bridge } from "../src/runtime/bridge.js";
import { registerConnections } from "../src/runtime/connections.js";
import {
  filterAndSortProviderModels,
  getModelCatalog,
  MODEL_CATALOG,
  parseRawProviderModels,
} from "../src/runtime/model-catalog.js";
import {
  extractAnthropicText,
  extractGeminiText,
  Router,
  usesMaxCompletionTokens,
} from "../src/runtime/providers.js";
import type { Connection, Row } from "../src/runtime/store.js";

const query = vi.hoisted(() => vi.fn<(sql: string, args?: unknown[]) => { rows: Row[]; rowCount: number }>());
vi.mock("@prodspan/db", async (original) => ({
  ...(await original<typeof import("@prodspan/db")>()),
  withWorkspace: (_ws: string, run: (db: { query: typeof query }) => unknown) => run({ query }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createRouteHarness(principalOverride: Partial<Principal> = {}) {
  const workspace = randomUUID();
  const user = randomUUID();
  const principal: Principal = {
    workspace_id: workspace,
    user_id: user,
    role: "owner",
    ...principalOverride,
  };
  const connections = new Map<string, Connection>();
  const authCalls: Array<{ scope: string; write: boolean }> = [];
  const dbWrites: string[] = [];

  query.mockImplementation((sql: string, args: unknown[] = []) => {
    if (sql.includes("INSERT INTO ai_connections")) {
      dbWrites.push(sql);
      const id = randomUUID();
      const row: Connection = {
        id,
        workspace_id: String(args[0]),
        created_by: String(args[1]),
        name: String(args[2]),
        connection_kind: String(args[3]),
        provider_or_agent: args[4] as Connection["provider_or_agent"],
        endpoint_url: (args[5] as string | null) ?? null,
        default_model_id: (args[6] as string | null) ?? null,
        encrypted_credentials: (args[7] as Buffer | null) ?? null,
        credentials_key_id: (args[8] as string | null) ?? null,
        allowed_entity_scopes: (args[9] as string[]) ?? [],
        status: String(args[10] ?? "disconnected"),
        last_error: (args[11] as string | null) ?? null,
        bridge_client_metadata: JSON.parse(String(args[12] ?? "{}")),
        estimated_prices: args[13] ? JSON.parse(String(args[13])) : null,
        bridge_token_hash: null,
        token_expires_at: null,
        last_heartbeat_at: null,
        revoked_at: null,
        deleted_at: null,
        mcp_quarantined_at: null,
      };
      connections.set(id, row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (sql.includes("FROM ai_connections") && sql.includes("AND id=$1")) {
      const found = connections.get(String(args[0]));
      return { rows: found && !found.deleted_at ? [{ ...found }] : [], rowCount: found ? 1 : 0 };
    }
    if (sql.includes("FROM ai_connections")) {
      const rows = [...connections.values()].filter((c) => !c.deleted_at).map((c) => ({ ...c }));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes("UPDATE ai_connections SET status=$2,last_error=$3")) {
      dbWrites.push(sql);
      const c = connections.get(String(args[0]));
      if (c && !c.revoked_at) {
        c.status = String(args[1]);
        c.last_error = (args[2] as string | null) ?? null;
      }
      return { rows: [], rowCount: c ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  });

  const hooks: ApiHooks = {
    auth: (_req, scope, write = false) => {
      authCalls.push({ scope, write });
      return principal;
    },
    audit: vi.fn(async () => {}),
    propose: vi.fn(async () => ({})),
    encrypt: (plaintext: string) => Buffer.from("enc:" + plaintext, "utf8"),
    decrypt: (ciphertext: Buffer) => ciphertext.toString("utf8").replace(/^enc:/, ""),
  };

  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    const e = err as Error & { statusCode?: number; code?: string };
    const status = err instanceof ZodError ? 400 : (e.statusCode ?? 500);
    const code = err instanceof ZodError ? "VALIDATION_ERROR" : (e.code ?? "INTERNAL_ERROR");
    reply.code(status).send({
      code,
      message: status >= 500 ? "The service is currently unavailable." : e.message,
    });
  });

  const bridge = new Bridge(hooks);
  const router = new Router(hooks, bridge);
  registerConnections(app, router);
  onTestFinished(() => app.close());

  return { app, router, hooks, principal, connections, authCalls, dbWrites, workspace, user };
}

describe("curated model catalog", () => {
  it("exposes verified latest models per cloud provider with defensive copies", () => {
    const catalog = getModelCatalog();
    expect(catalog.updated_at).toBe("2027-01-01");
    expect(Object.keys(catalog.providers).sort()).toEqual([
      "anthropic",
      "google_gemini",
      "openai",
      "openrouter",
    ]);

    for (const [provider, models] of Object.entries(catalog.providers)) {
      expect(models.length, provider).toBeGreaterThanOrEqual(4);
      const recommended = models.filter((m) => m.recommended);
      expect(recommended, provider).toHaveLength(1);
      expect(models[0]?.recommended, provider).toBe(true);
      for (const m of models) {
        expect(m.id.trim().length).toBeGreaterThan(0);
        expect(m.label.trim().length).toBeGreaterThan(0);
        expect(["flagship", "fast", "reasoning"]).toContain(m.tier);
        expect(m.rates).toHaveLength(3);
        for (const r of m.rates) {
          expect(Number.isFinite(r) && r >= 0).toBe(true);
        }
      }
    }

    // Mutating returned catalog must not mutate the source constant.
    catalog.providers.openai[0]!.rates[0] = 999;
    expect(MODEL_CATALOG.openai[0]!.rates[0]).toBe(2);
  });
});

describe("provider model filtering and newest-first sorting", () => {
  it("filters OpenAI non-chat/legacy models and sorts newest-first with canonical preference", () => {
    const raw = parseRawProviderModels("openai", {
      data: [
        { id: "babbage-002", created: 1692634615 },
        { id: "davinci-002", created: 1692634301 },
        { id: "curie-001", created: 1649364043 },
        { id: "ada-001", created: 1649364043 },
        { id: "text-davinci-003", created: 1669599635 },
        { id: "text-embedding-3-large", created: 1705953180 },
        { id: "whisper-1", created: 1677532384 },
        { id: "tts-1-hd", created: 1699053533 },
        { id: "dall-e-3", created: 1698785189 },
        { id: "gpt-image-1", created: 1745366400 },
        { id: "sora-2", created: 1759276800 },
        { id: "omni-moderation-latest", created: 1731689265 },
        { id: "gpt-4o-realtime-preview", created: 1727659998 },
        { id: "gpt-4o-audio-preview", created: 1727460443 },
        { id: "gpt-3.5-turbo", created: 1677610602 },
        { id: "gpt-3.5-turbo-instruct", created: 1692901427 },
        { id: "gpt-4o", created: 1715367049 },
        { id: "gpt-5.4-mini", created: 1773705600 },
        { id: "gpt-6-luna", created: 1790035200 },
        { id: "gpt-6.1-terra", created: 1792972800 },
        { id: "gpt-6.2-sol", created: 1794873600 },
        // Snapshot slightly newer (same release window) should still sort after canonical alias.
        { id: "gpt-6.2-sol-2026-11-17", created: 1794873660 },
        { id: "gpt-6.3-astra", created: 1796947200 },
      ],
    });

    const result = filterAndSortProviderModels("openai", raw);
    expect(result.models.map((m) => m.id)).toEqual([
      "gpt-6.3-astra",
      "gpt-6.2-sol",
      "gpt-6.2-sol-2026-11-17",
      "gpt-6.1-terra",
      "gpt-6-luna",
      "gpt-5.4-mini",
      "gpt-4o",
    ]);
    expect(result.total).toBe(7);
    // Full raw list retains filtered models for accurate model_found checks.
    expect(result.allIds.has("gpt-3.5-turbo")).toBe(true);
    expect(result.allIds.has("babbage-002")).toBe(true);
    expect(result.allIds.has("gpt-6.2-sol-2026-11-17")).toBe(true);
  });

  it("filters Anthropic legacy models and sorts newest-first via RFC 3339 created_at", () => {
    const raw = parseRawProviderModels("anthropic", {
      data: [
        { id: "claude-instant-1.2", created_at: "2023-08-09T00:00:00Z" },
        { id: "claude-2.1", created_at: "2023-11-21T00:00:00Z" },
        { id: "claude-sonnet-4-5-20250929", created_at: "2025-09-29T00:00:00Z" },
        { id: "claude-haiku-5-5", created_at: "2026-10-07T00:00:00Z" },
        { id: "claude-fable-5-2", created_at: "2026-11-09T00:00:00Z" },
        { id: "claude-sonnet-5-6-20261221", created_at: "2026-12-21T00:00:00Z" },
        { id: "claude-opus-5-6", created_at: "2026-12-21T00:00:00Z" },
        { id: "claude-sonnet-5-6", created_at: "2026-12-21T00:00:00Z" },
      ],
    });

    const result = filterAndSortProviderModels("anthropic", raw);
    expect(result.models.map((m) => m.id)).toEqual([
      "claude-sonnet-5-6",
      "claude-opus-5-6",
      "claude-sonnet-5-6-20261221",
      "claude-fable-5-2",
      "claude-haiku-5-5",
      "claude-sonnet-4-5-20250929",
    ]);
    expect(result.models[0]?.created).toBe(Math.floor(Date.parse("2026-12-21T00:00:00Z") / 1000));
    expect(result.allIds.has("claude-2.1")).toBe(true);
  });

  it("filters Google Gemini non-generateContent/legacy models and sorts newest-first without timestamps", () => {
    const raw = parseRawProviderModels("google_gemini", {
      models: [
        { name: "models/aqa", supportedGenerationMethods: ["generateAnswer"] },
        { name: "models/embedding-001", supportedGenerationMethods: ["embedContent"] },
        { name: "models/imagen-3.0-generate-002", supportedGenerationMethods: ["predict"] },
        { name: "models/veo-2.0-generate-001", supportedGenerationMethods: ["predictLongRunning"] },
        { name: "models/lyria-4", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-nano-banana-3", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-1.0-pro", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-2.0-flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-2.5-pro", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-3.5-flash-lite", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-4-carbon-001", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-4-carbon", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-4-neon", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-helium", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-5-pro", supportedGenerationMethods: ["generateContent"] },
      ],
    });

    const result = filterAndSortProviderModels("google_gemini", raw);
    expect(result.models.map((m) => m.id)).toEqual([
      "gemini-5-pro",
      "gemini-helium",
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-4-carbon-001",
      "gemini-3.5-flash-lite",
      "gemini-2.5-pro",
      "gemini-2.0-flash",
    ]);
    expect(result.allIds.has("aqa")).toBe(true);
    expect(result.allIds.has("gemini-helium")).toBe(true);
  });

  it("filters OpenRouter batch, rolling aliases, and media outputs while capping at 100 and keeping full allIds", () => {
    const bulkOlder = Array.from({ length: 110 }, (_, idx) => ({
      id: `vendor/chat-model-${idx}`,
      created: 1700000000 + idx,
      architecture: { output_modalities: ["text"] },
      endpoints: ["/api/v1/chat/completions"],
    }));
    const raw = parseRawProviderModels("openrouter", {
      data: [
        ...bulkOlder,
        {
          id: "openai/gpt-6.2-sol:batch",
          created: 1794938371,
          architecture: { output_modalities: ["text"] },
          endpoints: ["/api/v1/batches"],
        },
        {
          id: "~google/gemini-helium-latest",
          created: 1797600000,
          architecture: { output_modalities: ["text"] },
          endpoints: ["/api/v1/chat/completions"],
        },
        {
          id: "google/lyria-4",
          created: 1797300000,
          architecture: { output_modalities: ["text", "audio"] },
          endpoints: ["/api/v1/chat/completions"],
        },
        {
          id: "google/gemini-omni-1.2-flash",
          created: 1793800000,
          architecture: { output_modalities: ["text", "video"] },
          endpoints: ["/api/v1/chat/completions"],
        },
        {
          id: "google/gemini-nano-banana-3",
          created: 1796700000,
          architecture: { output_modalities: ["image", "text"] },
          endpoints: ["/api/v1/chat/completions"],
        },
        {
          id: "anthropic/claude-sonnet-5.6",
          created: 1797897600,
          architecture: { output_modalities: ["text"] },
          endpoints: ["/api/v1/chat/completions"],
        },
        {
          id: "openai/gpt-6.3-astra",
          created: 1796947200,
          architecture: { output_modalities: ["text"] },
          endpoints: ["/api/v1/chat/completions"],
        },
      ],
    });

    const result = filterAndSortProviderModels("openrouter", raw, 100);
    expect(result.models).toHaveLength(100);
    expect(result.total).toBe(112);
    expect(result.models[0]?.id).toBe("anthropic/claude-sonnet-5.6");
    expect(result.models[1]?.id).toBe("openai/gpt-6.3-astra");
    expect(result.models.some((m) => m.id.includes(":batch"))).toBe(false);
    expect(result.models.some((m) => m.id.startsWith("~"))).toBe(false);
    expect(result.models.some((m) => m.id.includes("lyria") || m.id.includes("nano-banana"))).toBe(false);
    // Oldest model (beyond top 100) is still tracked in allIds for model_found.
    expect(result.allIds.has("vendor/chat-model-0")).toBe(true);
    expect(result.allIds.has("~google/gemini-helium-latest")).toBe(true);
  });

  it("keeps custom local server models unfiltered except obvious embedding models", () => {
    const raw = parseRawProviderModels("ollama", {
      data: [
        { id: "nomic-embed-text:latest", created: 1790000000 },
        { id: "bge-large:latest", created: 1790000010 },
        { id: "llama3.3:70b", created: 1780000000 },
        { id: "qwen3:8b", created: 1795000000 },
        { id: "my-custom-finetune", created: 1796000000 },
      ],
    });
    const result = filterAndSortProviderModels("ollama", raw);
    expect(result.models.map((m) => m.id)).toEqual(["my-custom-finetune", "qwen3:8b", "llama3.3:70b"]);
    expect(result.allIds.has("nomic-embed-text:latest")).toBe(true);
  });
});

describe("provider runtime compatibility and pagination", () => {
  it("selects max_completion_tokens for OpenAI GPT-5+, GPT-6+, and o-series models", () => {
    expect(usesMaxCompletionTokens("openai", "gpt-6.3-astra")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "gpt-6.2-sol")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "gpt-6.1-terra")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "gpt-6-luna")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "gpt-5.4-mini")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "o3")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "o4-mini")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "gpt-4o")).toBe(false);
    expect(usesMaxCompletionTokens("openrouter", "openai/gpt-6.2-sol")).toBe(false);
    expect(usesMaxCompletionTokens("ollama", "gpt-6")).toBe(false);
  });

  it("extracts answer text while ignoring Anthropic thinking blocks and Gemini thought parts", () => {
    expect(
      extractAnthropicText([
        { type: "thinking", thinking: "hidden chain", signature: "sig_1" },
        { type: "redacted_thinking", data: "opaque" },
        { type: "text", text: '{"answer":"ok"}' },
      ]),
    ).toBe('{"answer":"ok"}');

    expect(
      extractGeminiText([
        {
          content: {
            parts: [{ thought: true, text: "internal deliberation" }, { text: '{"answer":"gemini-ok"}' }],
          },
        },
      ]),
    ).toBe('{"answer":"gemini-ok"}');
  });

  it("paginates Anthropic (?limit=100) and Gemini (?pageSize=1000) and supports >1MB OpenRouter payloads", async () => {
    const { router } = createRouteHarness();
    const seenUrls: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        seenUrls.push(u);
        if (u === "https://api.anthropic.com/v1/models?limit=100") {
          return Response.json({
            data: [{ id: "claude-haiku-5-5", created_at: "2026-10-07T00:00:00Z" }],
            has_more: true,
            last_id: "claude-haiku-5-5",
          });
        }
        if (u === "https://api.anthropic.com/v1/models?limit=100&after_id=claude-haiku-5-5") {
          return Response.json({
            data: [{ id: "claude-sonnet-5-6", created_at: "2026-12-21T00:00:00Z" }],
            has_more: false,
            last_id: "claude-sonnet-5-6",
          });
        }
        if (u === "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000") {
          return Response.json({
            models: [{ name: "models/gemini-2.5-pro", supportedGenerationMethods: ["generateContent"] }],
            nextPageToken: "page-2",
          });
        }
        if (u === "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=page-2") {
          return Response.json({
            models: [{ name: "models/gemini-helium", supportedGenerationMethods: ["generateContent"] }],
          });
        }
        if (u === "https://openrouter.ai/api/v1/models") {
          const padding = "x".repeat(1_200_000);
          return Response.json({
            data: [
              {
                id: "anthropic/claude-sonnet-5.6",
                created: 1797897600,
                description: padding,
                architecture: { output_modalities: ["text"] },
                endpoints: ["/api/v1/chat/completions"],
              },
            ],
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    const anthropic = await router.listModels({
      connection_kind: "byok_api",
      provider_or_agent: "anthropic",
      api_key: "sk-ant-test",
    });
    expect(anthropic.models.map((m) => m.id)).toEqual(["claude-sonnet-5-6", "claude-haiku-5-5"]);

    const gemini = await router.listModels({
      connection_kind: "byok_api",
      provider_or_agent: "google_gemini",
      api_key: "AIza-test",
    });
    expect(gemini.models.map((m) => m.id)).toEqual(["gemini-helium", "gemini-2.5-pro"]);

    const openrouter = await router.listModels({
      connection_kind: "byok_api",
      provider_or_agent: "openrouter",
      api_key: "sk-or-test",
    });
    expect(openrouter.models.map((m) => m.id)).toEqual(["anthropic/claude-sonnet-5.6"]);

    expect(seenUrls).toEqual([
      "https://api.anthropic.com/v1/models?limit=100",
      "https://api.anthropic.com/v1/models?limit=100&after_id=claude-haiku-5-5",
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=page-2",
      "https://openrouter.ai/api/v1/models",
    ]);
  });

  it("sends compatible completion payloads and parses responses for latest OpenAI, Anthropic, and Gemini models", async () => {
    vi.stubEnv(
      "PRODSPAN_MODEL_PRICES",
      JSON.stringify({
        "gpt-6.2-sol": [2, 0.1, 10],
        "claude-sonnet-5-6": [2, 0.1, 10],
        "models/gemini-helium": [1.5, 0.075, 7.5],
      }),
    );
    const { router, connections, workspace, user } = createRouteHarness();

    const openaiId = randomUUID();
    const anthropicId = randomUUID();
    const geminiId = randomUUID();
    const routingMap: Record<
      string,
      { primary_connection_id: string | null; fallback_connection_ids: string[] }
    > = {
      fast_extraction: {
        primary_connection_id: openaiId,
        fallback_connection_ids: [anthropicId, geminiId],
      },
    };

    const mkConn = (
      id: string,
      provider: Connection["provider_or_agent"],
      model: string,
      endpointUrl: string,
    ): Connection => ({
      id,
      workspace_id: workspace,
      created_by: user,
      name: provider,
      connection_kind: "byok_api",
      provider_or_agent: provider,
      status: "connected",
      default_model_id: model,
      endpoint_url: endpointUrl,
      encrypted_credentials: Buffer.from("enc:sk-test", "utf8"),
      allowed_entity_scopes: [],
      bridge_token_hash: null,
      token_expires_at: null,
      last_heartbeat_at: null,
      revoked_at: null,
    });

    connections.set(openaiId, mkConn(openaiId, "openai", "gpt-6.2-sol", "https://api.openai.com/v1"));
    connections.set(
      anthropicId,
      mkConn(anthropicId, "anthropic", "claude-sonnet-5-6", "https://api.anthropic.com/v1"),
    );
    connections.set(
      geminiId,
      mkConn(
        geminiId,
        "google_gemini",
        "models/gemini-helium",
        "https://generativelanguage.googleapis.com/v1beta",
      ),
    );

    const prevImpl = query.getMockImplementation()!;
    query.mockImplementation((sql: string, args: unknown[] = []) => {
      if (sql.includes("FROM workspaces WHERE id=$1")) {
        return { rows: [{ capability_routes: routingMap, autonomy_policy: {} }], rowCount: 1 };
      }
      if (sql.includes("FROM ai_connections") && sql.includes("id=ANY($1::uuid[])")) {
        const wanted = new Set((args[0] as string[]) ?? []);
        const rows = [...connections.values()].filter((c) => wanted.has(c.id)).map((c) => ({ ...c }));
        return { rows, rowCount: rows.length };
      }
      return prevImpl(sql, args);
    });

    const recorded: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const u = String(url);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        recorded.push({ url: u, body });
        if (u === "https://api.openai.com/v1/chat/completions") {
          return Response.json({
            choices: [{ message: { content: '{"answer":"openai-ok"}' } }],
            usage: { prompt_tokens: 20, completion_tokens: 10 },
          });
        }
        if (u === "https://api.anthropic.com/v1/messages") {
          return Response.json({
            content: [
              { type: "thinking", thinking: "", signature: "sig" },
              { type: "text", text: '{"answer":"anthropic-ok"}' },
            ],
            usage: { input_tokens: 20, output_tokens: 10 },
          });
        }
        if (u === "https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent") {
          return Response.json({
            candidates: [
              {
                content: {
                  parts: [{ thought: true, text: "thinking..." }, { text: '{"answer":"gemini-ok"}' }],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10, thoughtsTokenCount: 5 },
          });
        }
        return new Response("Unexpected URL " + u, { status: 404 });
      }),
    );

    const r1 = await router.run(workspace, "fast_extraction", "Return JSON", "hi", openaiId);
    expect(r1?.result).toEqual({ answer: "openai-ok" });
    expect(recorded[0]?.body).toHaveProperty("max_completion_tokens");
    expect(recorded[0]?.body).not.toHaveProperty("max_tokens");

    const r2 = await router.run(workspace, "fast_extraction", "Return JSON", "hi", anthropicId);
    expect(r2?.result).toEqual({ answer: "anthropic-ok" });

    const r3 = await router.run(workspace, "fast_extraction", "Return JSON", "hi", geminiId);
    expect(r3?.result).toEqual({ answer: "gemini-ok" });
    expect(recorded[2]?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent",
    );
  });
});

describe("AI model catalog and live model routes", () => {
  it("allows viewer+ on GET /v1/ai/model-catalog", async () => {
    const { app, authCalls } = createRouteHarness({ role: "viewer" });
    const res = await app.inject({ method: "GET", url: "/v1/ai/model-catalog" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.providers.openai[0].id).toBe("gpt-6.2-sol");
    expect(body.providers.anthropic[0].id).toBe("claude-sonnet-5-6");
    expect(body.providers.google_gemini[0].id).toBe("gemini-helium");
    expect(body.providers.openrouter[0].id).toBe("anthropic/claude-sonnet-5.6");
    expect(authCalls[0]).toEqual({ scope: "ai:invoke", write: false });
  });

  it("enforces human product_lead/owner + admin:write + CSRF on POST /v1/ai/connections/models", async () => {
    const viewer = createRouteHarness({ role: "viewer" });
    expect(
      (
        await viewer.app.inject({
          method: "POST",
          url: "/v1/ai/connections/models",
          payload: { connection_kind: "byok_api", provider_or_agent: "openai", credentials: "sk-1" },
        })
      ).statusCode,
    ).toBe(403);

    const engineer = createRouteHarness({ role: "engineer" });
    expect(
      (
        await engineer.app.inject({
          method: "POST",
          url: "/v1/ai/connections/models",
          payload: { connection_kind: "byok_api", provider_or_agent: "openai", credentials: "sk-1" },
        })
      ).statusCode,
    ).toBe(403);

    const apiKeyCaller = createRouteHarness({ role: "owner", api_key_id: randomUUID() });
    const apiKeyRes = await apiKeyCaller.app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: { connection_kind: "byok_api", provider_or_agent: "openai", credentials: "sk-1" },
    });
    expect(apiKeyRes.statusCode).toBe(403);
    expect(apiKeyRes.json().code).toBe("SESSION_REQUIRED");

    const agentCaller = createRouteHarness({ role: "owner", agent_id: randomUUID() });
    const agentRes = await agentCaller.app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: { connection_kind: "byok_api", provider_or_agent: "openai", credentials: "sk-1" },
    });
    expect(agentRes.statusCode).toBe(403);
    expect(agentRes.json().code).toBe("SESSION_REQUIRED");

    const lead = createRouteHarness({ role: "product_lead" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          data: [
            { id: "gpt-4o", created: 1715367049 },
            { id: "gpt-6.2-sol", created: 1794873600 },
          ],
        }),
      ),
    );
    const leadRes = await lead.app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: {
        connection_kind: "byok_api",
        provider_or_agent: "openai",
        credentials: { api_key: "sk-transient-secret" },
      },
    });
    expect(leadRes.statusCode).toBe(200);
    expect(lead.authCalls[0]).toEqual({ scope: "admin:write", write: true });
    expect(lead.dbWrites).toHaveLength(0);
    expect(leadRes.json()).toEqual({
      models: [
        { id: "gpt-6.2-sol", created: 1794873600 },
        { id: "gpt-4o", created: 1715367049 },
      ],
      total: 2,
    });
    expect(leadRes.body).not.toContain("sk-transient-secret");
  });

  it("enforces SSRF allowlist, cloud fixed endpoints, localOnly mode, and safe error handling", async () => {
    vi.stubEnv("AI_LOCAL_ENDPOINT_ALLOWLIST", "localhost:11434");
    const { app } = createRouteHarness({ role: "owner" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // Cloud custom URL mismatch blocked before fetch
    const badCloud = await app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: {
        connection_kind: "byok_api",
        provider_or_agent: "openai",
        endpoint_url: "https://evil.example.com/v1",
        credentials: "sk-secret",
      },
    });
    expect(badCloud.statusCode).toBe(400);
    expect(badCloud.json().code).toBe("CLOUD_ENDPOINT_MISMATCH");

    // Local SSRF target blocked before fetch
    const badLocal = await app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: {
        connection_kind: "local_openai_compat",
        provider_or_agent: "ollama",
        endpoint_url: "http://169.254.169.254/v1",
      },
    });
    expect(badLocal.statusCode).toBe(403);
    expect(badLocal.json().code).toBe("LOCAL_ENDPOINT_DISALLOWED");

    // Missing API key for byok_api
    const noKey = await app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: {
        connection_kind: "byok_api",
        provider_or_agent: "openai",
      },
    });
    expect(noKey.statusCode).toBe(400);
    expect(noKey.json().code).toBe("MISSING_API_KEY");

    // LOCAL_ONLY_MODE blocks cloud BYOK before fetch
    vi.stubEnv("AI_LOCAL_ONLY", "true");
    const blockedByLocalOnly = await app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: {
        connection_kind: "byok_api",
        provider_or_agent: "openai",
        credentials: "sk-secret",
      },
    });
    expect(blockedByLocalOnly.statusCode).toBe(403);
    expect(blockedByLocalOnly.json().code).toBe("LOCAL_ONLY_MODE");
    expect(fetchMock).not.toHaveBeenCalled();

    // Allowlisted local endpoint still works under AI_LOCAL_ONLY
    fetchMock.mockResolvedValueOnce(
      Response.json({
        data: [
          { id: "nomic-embed-text:latest", created: 1790000000 },
          { id: "qwen3:8b", created: 1795000000 },
        ],
      }),
    );
    const localOk = await app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: {
        connection_kind: "local_openai_compat",
        provider_or_agent: "ollama",
        endpoint_url: "http://localhost:11434/v1",
      },
    });
    expect(localOk.statusCode).toBe(200);
    expect(localOk.json()).toEqual({
      models: [{ id: "qwen3:8b", created: 1795000000 }],
      total: 1,
    });

    // Upstream 401 returns safe PROVIDER_AUTH_FAILED without leaking credentials
    vi.stubEnv("AI_LOCAL_ONLY", "false");
    fetchMock.mockResolvedValueOnce(new Response("invalid key sk-leaked", { status: 401 }));
    const authFail = await app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: {
        connection_kind: "byok_api",
        provider_or_agent: "openai",
        credentials: "sk-leaked",
      },
    });
    expect(authFail.statusCode).toBe(502);
    expect(authFail.json().code).toBe("PROVIDER_AUTH_FAILED");
    expect(authFail.body).not.toContain("sk-leaked");
  });

  it("supports saved connection_id and prevents credential redirection on endpoint change", async () => {
    vi.stubEnv("AI_LOCAL_ENDPOINT_ALLOWLIST", "localhost:11434,localhost:1234");
    const { app, connections, workspace, user } = createRouteHarness({ role: "owner" });
    const connId = randomUUID();
    connections.set(connId, {
      id: connId,
      workspace_id: workspace,
      created_by: user,
      name: "Local Server",
      connection_kind: "local_openai_compat",
      provider_or_agent: "ollama",
      status: "connected",
      default_model_id: "qwen3:8b",
      endpoint_url: "http://localhost:11434/v1",
      encrypted_credentials: Buffer.from("enc:local-token", "utf8"),
      allowed_entity_scopes: [],
      bridge_token_hash: null,
      token_expires_at: null,
      last_heartbeat_at: null,
      revoked_at: null,
    });

    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer local-token");
      return Response.json({ data: [{ id: "qwen3:8b", created: 1795000000 }] });
    });
    vi.stubGlobal("fetch", fetchMock);

    // Changing endpoint_url on a credentialed saved connection without new credentials is rejected.
    const redirectAttempt = await app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: { connection_id: connId, endpoint_url: "http://localhost:1234/v1" },
    });
    expect(redirectAttempt.statusCode).toBe(400);
    expect(redirectAttempt.json().code).toBe("REENTER_CREDENTIALS");
    expect(fetchMock).not.toHaveBeenCalled();

    // Using saved credentials against the saved endpoint succeeds.
    const ok = await app.inject({
      method: "POST",
      url: "/v1/ai/connections/models",
      payload: { connection_id: connId },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().models).toEqual([{ id: "qwen3:8b", created: 1795000000 }]);
  });

  it("returns newest-first models and full-list model_found on POST /v1/ai/connections/:id/test", async () => {
    const { app, connections, workspace, user } = createRouteHarness({ role: "owner" });
    const foundConnId = randomUUID();
    const missingConnId = randomUUID();

    // Model beyond index 100 in OpenRouter response must still report model_found: true.
    connections.set(foundConnId, {
      id: foundConnId,
      workspace_id: workspace,
      created_by: user,
      name: "OpenRouter Valid",
      connection_kind: "byok_api",
      provider_or_agent: "openrouter",
      status: "disconnected",
      default_model_id: "vendor/older-valid-0",
      endpoint_url: "https://openrouter.ai/api/v1",
      encrypted_credentials: Buffer.from("enc:sk-or-valid", "utf8"),
      allowed_entity_scopes: [],
      bridge_token_hash: null,
      token_expires_at: null,
      last_heartbeat_at: null,
      revoked_at: null,
    });
    connections.set(missingConnId, {
      id: missingConnId,
      workspace_id: workspace,
      created_by: user,
      name: "OpenRouter Missing",
      connection_kind: "byok_api",
      provider_or_agent: "openrouter",
      status: "disconnected",
      default_model_id: "nonexistent/does-not-exist",
      endpoint_url: "https://openrouter.ai/api/v1",
      encrypted_credentials: Buffer.from("enc:sk-or-valid", "utf8"),
      allowed_entity_scopes: [],
      bridge_token_hash: null,
      token_expires_at: null,
      last_heartbeat_at: null,
      revoked_at: null,
    });

    const olderModels = Array.from({ length: 105 }, (_, i) => ({
      id: `vendor/older-valid-${i}`,
      created: 1700000000 + i,
      architecture: { output_modalities: ["text"] },
      endpoints: ["/api/v1/chat/completions"],
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          data: [
            ...olderModels,
            {
              id: "anthropic/claude-sonnet-5.6",
              created: 1797897600,
              architecture: { output_modalities: ["text"] },
              endpoints: ["/api/v1/chat/completions"],
            },
            {
              id: "openai/gpt-6.2-sol:batch",
              created: 1797999999,
              architecture: { output_modalities: ["text"] },
              endpoints: ["/api/v1/batches"],
            },
          ],
        }),
      ),
    );

    const foundRes = await app.inject({
      method: "POST",
      url: `/v1/ai/connections/${foundConnId}/test`,
    });
    expect(foundRes.statusCode).toBe(200);
    const foundBody = foundRes.json();
    expect(foundBody.reachable).toBe(true);
    expect(foundBody.model_found).toBe(true);
    expect(foundBody.models).toHaveLength(100);
    expect(foundBody.models[0]).toBe("anthropic/claude-sonnet-5.6");
    expect(foundBody.models).not.toContain("vendor/older-valid-0");
    expect(foundBody.models).not.toContain("openai/gpt-6.2-sol:batch");

    const missingRes = await app.inject({
      method: "POST",
      url: `/v1/ai/connections/${missingConnId}/test`,
    });
    expect(missingRes.statusCode).toBe(200);
    expect(missingRes.json().reachable).toBe(true);
    expect(missingRes.json().model_found).toBe(false);
  });
});
