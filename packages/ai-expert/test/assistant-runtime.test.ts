import { randomUUID } from "node:crypto";
import type { ApiHooks } from "@prodspan/domain";
import Fastify from "fastify";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { ZodError } from "zod";
import { assistantInstructions, qualitativeSources } from "../src/assistant";
import { registerCopilot } from "../src/copilot";
import { cite, contradictsRatings, verifyCitations } from "../src/grounding/citation-verifier";
import { riskSummary } from "../src/tools";
import type { Bridge } from "../src/runtime/bridge";
import { Router } from "../src/runtime/providers";
import type { Row } from "../src/runtime/store";
import { ExpertStreams } from "../src/runtime/streams";

// Keep the HTTP handlers, evidence tools, lens selection, provider adapter,
// citation verifier and SSE encoder real. Nothing reaches a workspace or model.
const query = vi.hoisted(() => vi.fn<(sql: string, args?: unknown[]) => { rows: Row[]; rowCount: number }>());
vi.mock("@prodspan/db", async (original) => ({
  ...(await original<typeof import("@prodspan/db")>()),
  withWorkspace: (_ws: string, run: (db: { query: typeof query }) => unknown) => run({ query }),
  chQuery: async () => [{ n: 72, accounts: 18, qualitative: 6 }],
  chInsert: async () => {},
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const question = "Where does the export fail?";

function fixture(connected = false, ui?: unknown) {
  vi.stubEnv("REDIS_URL", "");
  vi.stubEnv("AI_LOCAL_ENDPOINT_ALLOWLIST", "127.0.0.1:11434");
  vi.spyOn(ExpertStreams.prototype, "open").mockImplementation(async () => ({
    runId: randomUUID(),
    tracked: false,
    replay: false,
    after: 0,
  }));
  const app = Fastify();
  onTestFinished(async () => {
    await app.close();
  });
  app.setErrorHandler((e, _req, reply) => {
    reply.code(e instanceof ZodError ? 400 : 500).send({ message: String(e) });
  });
  const workspace = randomUUID(),
    user = randomUUID(),
    thread = randomUUID();
  const hooks: ApiHooks = {
    auth: () => ({ role: "viewer", workspace_id: workspace, user_id: user }),
    propose: vi.fn(),
    audit: vi.fn(),
    encrypt: vi.fn(),
    decrypt: vi.fn(),
  };
  const connection = {
    id: randomUUID(),
    connection_kind: "local_openai_compat",
    provider_or_agent: "ollama",
    endpoint_url: "http://127.0.0.1:11434/v1",
    status: "connected",
    default_model_id: "fixture-chat",
  };
  const issue = {
    id: randomUUID(),
    slug: "export",
    title: "Export stalls",
    arr_at_risk_usd: 460,
    unique_accounts_count: 18,
  };
  const messages: Row[] = [];
  const read = (sql: string, args: unknown[]): Row[] => {
    if (sql.includes("FROM expert_threads")) return [{ id: thread, lens: "auto", context_snapshot: {} }];
    if (sql.includes("FROM workspaces"))
      return [
        {
          capability_routes: connected
            ? { deep_product_strategy: { primary_connection_id: connection.id } }
            : {},
        },
      ];
    if (sql.includes("FROM ai_connections")) return [connection];
    if (sql.includes("FROM clustered_issues")) return [issue];
    if (sql.includes("FROM harness_checkpoints"))
      return [
        {
          checkpoint_status: "running",
          plan_tree_json: { synthesize: true, propose: false, guidance: "" },
        },
      ];
    if (sql.includes("max(sequence_num)")) return [{ n: messages.length }];
    if (sql.includes("left(content_markdown")) {
      return messages
        .slice(-4)
        .reverse()
        .map((row) => ({
          role: row.role,
          text: row.content_markdown,
          helper_id: (row.structured_cards as Row[])[0]?.helperId,
        }));
    }
    if (sql.includes("INSERT INTO expert_messages") && sql.includes("'assistant'")) {
      messages.push({
        id: args[0],
        role: "assistant",
        lens: args[4],
        model_id: args[11],
        content_markdown: args[5],
        structured_cards: JSON.parse(String(args[6])),
        citations: args[8],
      });
    }
    if (sql.includes("SELECT * FROM expert_messages")) return structuredClone(messages);
    return [];
  };
  query.mockImplementation((sql, args = []) => {
    const rows = read(sql, args);
    return { rows, rowCount: rows.length };
  });
  const provider = vi.fn(async (_url: string, request: RequestInit) => {
    const { messages } = JSON.parse(String(request.body));
    const evidence = messages[1].content.match(/Export stalls[^\n]*?(\[\[ev_sig_\w+\]\])/u)?.[1];
    const answer = "I’d investigate the export stall " + evidence + ".";
    return Response.json({ choices: [{ message: { content: JSON.stringify({ answer, ui }) } }] });
  });
  vi.stubGlobal("fetch", provider);
  registerCopilot(app, new Router(hooks, {} as Bridge));
  const url = "/v1/expert/threads/" + thread;
  const submit = (fields: Row) =>
    app.inject({ method: "POST", url: url + "/messages", payload: { content: question, ...fields } });
  async function turn(fields: Row) {
    const res = await submit(fields);
    expect(res.statusCode, res.body).toBe(200);
    const frames: { name: string; data: Row }[] = [...res.body.matchAll(/event: (\w+)\ndata: (.+)/g)].map(
      ([, name, json]) => ({ name: String(name), data: JSON.parse(String(json)) }),
    );
    expect(frames.at(-1)?.name, res.body).toBe("done");
    const event = (name: string) => frames.find((frame) => frame.name === name)?.data;
    const text = frames
      .filter((frame) => frame.name === "text_delta")
      .map((frame) => frame.data.delta)
      .join("");
    expect(messages.at(-1)?.content_markdown).toBe(text);
    return {
      meta: event("meta"),
      card: event("ui_card"),
      audit: event("citation_audit"),
      done: event("done"),
      text,
    };
  }
  return { app, url, turn, submit, provider, messages };
}

it("keeps distinct voices and sources for a shared lens without a connected provider", async () => {
  const { app, url, turn, provider, messages } = fixture();
  const helpers = ["bloom", "val", "scout"];
  const answers = new Set<string>();
  for (const helper_id of helpers) {
    const { meta, text, audit } = await turn({ helper_id });
    expect(meta).toMatchObject({
      helperId: helper_id,
      lens: "discovery_coach",
      mode: "deterministic_fallback",
    });
    expect(audit?.unverifiedCount).toBe(0);
    expect(audit?.citations).toEqual(messages.at(-1)?.citations);
    expect(Object.keys(audit?.citations as Row).length).toBeGreaterThan(0);
    answers.add(text);
  }
  expect(answers.size).toBe(3);
  const saved = (await app.inject({ url })).json();
  expect(saved.helper_id).toBe("scout");
  expect(saved.messages.map((row: Row) => row.helper_id)).toEqual(helpers);
  expect(provider).not.toHaveBeenCalled();
});

it("sends the selected voice in the system prompt and verifies the provider's answer", async () => {
  const { turn, provider } = fixture(true);
  for (const helper_id of ["bloom", "scout"] as const) {
    const { meta, text, audit } = await turn({ helper_id, lens: "discovery_coach" });
    expect(meta).toMatchObject({ helperId: helper_id, mode: "llm_grounded" });
    const [endpoint, request] = provider.mock.calls.at(-1)!;
    expect(endpoint).toBe("http://127.0.0.1:11434/v1/chat/completions");
    const { messages } = JSON.parse(String(request.body));
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain(assistantInstructions(helper_id));
    expect(messages[1].content).toContain(question);
    expect(messages[1].content).toContain("arr_at_risk_usd");
    expect(messages[0].content).not.toContain("Export stalls");
    expect(messages[1].content).not.toContain(assistantInstructions(helper_id));
    if (helper_id === "scout") {
      expect(messages[1].content).toContain("Bloom");
      expect(messages[0].content).not.toContain(assistantInstructions("bloom"));
    }
    expect(text).toContain("I’d investigate the export stall [[ev_sig_");
    expect(audit).toMatchObject({ groundingVerdict: "grounded", unverifiedCount: 0 });
  }
  expect(provider).toHaveBeenCalledTimes(2);
});

it("streams and saves the agent's chosen OpenUI arrangement with a verified reply", async () => {
  const ui = "root = Answer([Insight(), Discovery()])";
  const { turn, provider, messages } = fixture(true, ui);
  const { card } = await turn({ helper_id: "bloom" });
  expect(JSON.parse(String(provider.mock.calls[0]![1].body)).messages[0].content).toContain(ui);
  expect(card).toMatchObject({ verified: true, ui, uiOrigin: "model", helperId: "bloom" });
  expect(messages[0]?.structured_cards).toMatchObject([{ ui, verified: true }]);
  expect(provider).toHaveBeenCalledTimes(1);
});

it.each([
  'root = Answer([Discovery(), Query("unknown")])',
  "root = Answer([Launch(), Insight()])",
  "root = Answer([Discovery(), Discovery(), Insight()])",
  { html: "unexpected" },
])("discards an unsupported layout without losing the verified answer (%j)", async (ui) => {
  const { turn, provider, messages } = fixture(true, ui);
  const result = await turn({ helper_id: "bloom" });
  expect(result.text).toContain("I’d investigate");
  expect(result.card?.ui).toBe("root = Answer([Discovery(), Insight()])");
  expect(messages[0]?.structured_cards).toMatchObject([{ ui: result.card?.ui, uiOrigin: "workspace" }]);
  expect(provider).toHaveBeenCalledTimes(1);
});

it("constrains the local model to this turn's available evidence and OpenUI programs", async () => {
  const { turn, provider, messages } = fixture(true);
  provider.mockImplementation(async (_url, request) => {
    const { response_format: format } = JSON.parse(String(request.body));
    const { ui, source } = format.json_schema.schema.properties;
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              source: source.enum[0],
              ui: ui.enum[1],
              answer: "Exports stall.",
              nextStep: "Where did the export stop?",
            }),
          },
        },
      ],
    });
  });
  const { text, card, audit } = await turn({ helper_id: "bloom" });
  const { response_format: format } = JSON.parse(String(provider.mock.calls[0]![1].body));
  expect(format.type).toBe("json_schema");
  expect(format.json_schema.schema.properties.ui.enum).toEqual([
    "root = Answer([Discovery(), Insight()])",
    "root = Answer([Insight(), Discovery()])",
  ]);
  expect(format.json_schema.schema.properties.source.enum).toEqual([expect.stringMatching(/^ev_sig_/)]);
  expect(audit?.groundingVerdict).toBe("grounded");
  expect(text).toContain("Exports stall [[ev_sig_");
  expect(text).toContain("Question: Where did the export stop?");
  expect(card).toMatchObject({ uiOrigin: "model", helperId: "bloom", verified: true });
  expect(messages[0]?.structured_cards).toMatchObject([{ ui: card?.ui, uiOrigin: "model" }]);
});

it("retries JSON-only local servers once on an unsupported response format", async () => {
  const { turn, provider } = fixture(true);
  provider.mockResolvedValueOnce(Response.json({ error: "Unsupported response format" }, { status: 422 }));
  const { done } = await turn({ helper_id: "scout" });
  expect(done?.modelId).toBe("fixture-chat");
  expect(provider).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(provider.mock.calls[1]![1].body)).response_format).toEqual({
    type: "json_object",
  });
});

it("rejects a citation with no readable answer and reports the fallback on reload", async () => {
  const { turn, provider, messages } = fixture(true);
  provider.mockImplementation(async (_url, req) => {
    const { source } = JSON.parse(String(req.body)).response_format.json_schema.schema.properties;
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ answer: "[[" + source.enum[0] + "]]" }) } }],
    });
  });
  const { audit, done, card } = await turn({ helper_id: "val" });
  expect(audit?.repairedClaims).toContain("EMPTY_ANSWER");
  expect(done?.modelId).toBe("deterministic");
  expect(card).toMatchObject({ modelFallback: true, uiOrigin: "workspace" });
  expect(messages.at(-1)?.structured_cards).toMatchObject([{ modelFallback: true }]);
});

it("keeps the speaker but identifies the local fallback after unsupported model claims", async () => {
  const { turn, provider } = fixture(true);
  provider.mockImplementation(async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify({ answer: "Revenue doubled." }) } }] }),
  );
  const { text, done, audit, meta } = await turn({ helper_id: "bloom" });
  expect(provider).toHaveBeenCalled();
  expect(meta?.helperId).toBe("bloom");
  expect(done).toMatchObject({ provider: "workspace", modelId: "deterministic" });
  expect(audit?.repairedClaims).toContain("MISSING_CITATION");
  expect(text).not.toContain("Revenue doubled");
});

it("binds working days to an exact forecast for the named bet", () => {
  const forecast = cite("calc", "decision_log", "effort", "/bets", "Median delivery takes 7 working days.", [
    { entity: "Sign in", label: "p50", unit: "days", value: 7 },
  ]);
  const verify = (text: string) =>
    verifyCitations(text + " [[" + forecast.citationId + "]]", [forecast]).violations;
  expect(verify("Sign in takes 7 working days")).toEqual([]);
  expect(verify("Sign in takes 8 working days")).toContain("NUMERIC_MISMATCH");
  expect(verify("Export takes 7 working days")).toContain("ENTITY_ATTRIBUTION_MISMATCH");
});

it("repairs against the same source without presenting reported progress as a measured percentage", () => {
  const issue = cite(
    "sig",
    "clustered_issue",
    "sample",
    "/issues/sample",
    "The export stops at 92%. The clip never reaches Downloads.",
  );
  const other = cite("sig", "clustered_issue", "other", "/issues/other", "Another issue.");
  expect(qualitativeSources([other, issue], [issue.citationId])).toEqual([
    {
      source: issue.citationId,
      reading: "The clip never reaches Downloads. [[" + issue.citationId + "]]",
    },
  ]);
  expect(issue.excerpt).toContain("92%");
});

it("distinguishes a feature name from a metric in a recommended question", () => {
  expect(verifyCitations("Question: Did the 3D view help?", [], undefined, true).violations).toEqual([]);
  expect(verifyCitations("Question: Did the 3D view save 3 days?", [], undefined, true).violations).toContain(
    "UNGROUNDED_NUMERIC_CLAIM",
  );
});

it("checks risk labels against the displayed decision, even if the model supplied a real citation", () => {
  const input = {
    value: { rating: "medium", rationale: "Pilot" },
    feasibility: { rating: "high", rationale: "Pilot" },
  };
  expect(riskSummary(input)).toBe("feasibility risk is high, value risk is medium. Pilot");
  const risks = { value: { level: "medium" }, feasibility: { level: "high" } };
  expect(contradictsRatings("The risks are all medium [[ev_bet_directory]].", risks)).toBe(true);
  expect(contradictsRatings("Feasibility risk is medium.", risks)).toBe(true);
  expect(contradictsRatings("Low feasibility risk.", risks)).toBe(true);
  expect(contradictsRatings("Feasibility risk is high. Value risk is medium.", risks)).toBe(false);
  expect(contradictsRatings("Test whether the risk is high.", risks)).toBe(false);
});

it("rejects unknown helpers, retains explicit or auto lens routing, and supports older clients", async () => {
  const { submit, turn, messages } = fixture();
  expect((await submit({ helper_id: "custom-instructions" })).statusCode).toBe(400);
  expect(messages).toHaveLength(0);
  const explicit = await turn({ helper_id: "orbit", lens: "discovery_coach" });
  expect(explicit.meta).toMatchObject({ lens: "discovery_coach", helperId: "orbit" });
  const auto = await turn({ helper_id: "scout", lens: "auto", screen_context: { route: "/bets" } });
  expect(auto.meta).toMatchObject({ lens: "outcome_auditor", helperId: "scout" });
  const legacy = await turn({ lens: "discovery_coach" });
  expect(legacy.meta).not.toHaveProperty("helperId");
});

it("keeps the read-only demo cache scoped to both helper and lens", async () => {
  vi.stubEnv("PRODSPAN_DEMO", "true");
  vi.stubEnv("PRODSPAN_READ_ONLY", "true");
  const { app, messages, provider } = fixture(true);
  const sample = async (helper: string) => {
    const res = await app.inject({ url: "/v1/expert/demo?lens=discovery_coach&helper_id=" + helper });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().helper_id).toBe(helper);
    return res.json();
  };
  const bloom = await sample("bloom");
  const scout = await sample("scout");
  expect(bloom.content_markdown).not.toBe(scout.content_markdown);
  expect((await sample("bloom")).id).toBe(bloom.id);
  expect(messages).toHaveLength(0);
  expect(provider).not.toHaveBeenCalled();
});

it("answers introductions without provider use, then grounds the follow-up in the same thread", async () => {
  const { app, url, turn, provider } = fixture(true);
  const greeting = await turn({ helper_id: "scout", content: "Hey Scout, what can you do?" });
  expect(greeting.text).toContain("I’m Scout.");
  expect(greeting.audit).toBeUndefined();
  expect(greeting.done).toMatchObject({
    modelId: "assistant-profile",
    stepsExecuted: 0,
    tokenUsage: { input: 0, output: 0 },
  });
  expect(provider).not.toHaveBeenCalled();
  const saved = (await app.inject({ url })).json();
  expect(saved.helper_id).toBe("scout");
  expect(saved.messages[0]).toMatchObject({ helper_id: "scout", structured_cards: [], citations: {} });
  const answer = await turn({ helper_id: "scout", content: "Hi Scout, why are exports stalling?" });
  expect(provider).toHaveBeenCalled();
  expect(answer.done?.modelId).not.toBe("assistant-profile");
  expect(answer.audit).toBeDefined();
});
