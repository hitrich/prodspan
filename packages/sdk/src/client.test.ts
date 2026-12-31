import { expect, it, vi } from "vitest";
import { ProdSpanClient, ProdSpanSpanProcessor } from "./index.js";
import { OpenProductSignalV1Schema } from "./signal.js";

it("batches valid envelopes, hashes actor identifiers locally and drains the queue", async () => {
  const rows: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      rows.push(...JSON.parse(String(init.body)).signals);
      return Response.json({ accepted: rows.length, errors: [] }, { status: 202 });
    }),
  );
  try {
    const client = new ProdSpanClient({
      endpoint: "https://example.test/v1/ingest/signals",
      ingestKey: "mock",
      hashUserIdsLocally: true,
    });
    client.identifyAccount({ accountId: "tenant", arr: 45000 });
    await client.trackFunnelDrop({ funnelName: "Activation", funnelStep: "SSO", userId: "local-user" });
    client.trackAiEval({
      model: "test",
      evalPassed: false,
      inputTokens: 12,
      outputTokens: 4,
      costUsd: 0.03,
      latencyMs: 150,
    });
    client.trackFeedback({ title: "Customer feedback" });
    const processor = new ProdSpanSpanProcessor(client);
    processor.onEnd({
      name: "Call generation",
      status: { code: 1 },
      duration: [1, 250_000_000],
      attributes: {
        "gen_ai.request.model": "sample-model",
        "gen_ai.usage.input_tokens": 90,
        "gen_ai.input.messages": "never serialize this",
        "prodspan.eval.passed": false,
      },
      spanContext: () => ({ traceId: "a".repeat(32), spanId: "b".repeat(16) }),
    });
    expect((await client.flush())[0]?.accepted).toBe(4);
    expect(await client.flush()).toEqual([]);
    const parsed = OpenProductSignalV1Schema.array().parse(rows);
    expect(parsed[3]).toMatchObject({
      facet_type: "eval_fail",
      ai_telemetry: { model: "sample-model", latency_ms: 1250, input_tokens: 90, eval_passed: false },
    });
    expect(JSON.stringify(rows)).not.toContain("never serialize this");
    expect(parsed[0]?.actor.user_id_hash).toMatch(/^usr_/);
    expect(parsed[1]?.actor.account_arr).toBe(45000);
    expect(JSON.stringify(rows)).not.toContain("local-user");
  } finally {
    vi.unstubAllGlobals();
  }
});
