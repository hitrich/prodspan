import { OpenProductSignalV1Schema } from "@prodspan/sdk/signal";
import { expect, it } from "vitest";
import { normalizeWebhook, otlp } from "./adapters.js";
import { slackDelivery } from "./dispatch.js";
import { decodeExport, exportResponse } from "./otlp.js";
import { pages } from "./sync.js";

it("decodes nested OTLP protobuf spans and emits wire-compatible partial success", () => {
  const bytes = Buffer.from([10, 14, 18, 12, 18, 10, 42, 8, ...Buffer.from("Checkout")]);
  const [span] = otlp(decodeExport("traces", bytes));
  expect(span?.title).toBe("Checkout");
  expect(OpenProductSignalV1Schema.safeParse(span).success).toBe(true);
  expect(() => decodeExport("traces", bytes.subarray(0, 8))).toThrow();
  expect(exportResponse("traces", false, 2)).toMatchObject({ partialSuccess: { rejectedSpans: "2" } });
  expect(exportResponse("metrics", true, 0)).toHaveLength(0);
  const partial = exportResponse("logs", true, 2);
  expect(partial).toBeInstanceOf(Uint8Array);
  if (partial instanceof Uint8Array) expect([...partial].slice(2, 4)).toEqual([8, 2]);
});
it("never ingests GenAI prompt bodies, including metrics and external context", () => {
  const attributes = Object.entries({
    "gen_ai.request.model": "test",
    "gen_ai.prompt": "sensitive prompt",
    "gen_ai.output.messages": "sensitive reply",
    "prodspan.eval.passed": "false",
  }).map(([key, value]) => ({ key, value: { stringValue: value } }));
  const [span] = otlp({ resourceSpans: [{ scopeSpans: [{ spans: [{ name: "Completion", attributes }] }] }] });
  expect(JSON.stringify(span)).not.toContain("sensitive");
  expect(span?.signal_type).toBe("ai_eval_regression");
});

const since = "2025-01-01T00:00:00.000Z";
const timestamp = Date.parse(since) / 1000;
const fixtures = [
  [
    "zendesk",
    "sample.zendesk.com",
    {
      tickets: [{ id: 11, subject: "Problem", description: "Error", updated_at: since }],
      end_of_stream: true,
    },
  ],
  ["github", "api.github.com", [{ title: "Checkout failure", id: 1, updated_at: since }]],
  [
    "linear",
    "api.linear.app",
    {
      data: {
        issues: {
          nodes: [{ title: "Regression", id: "id", updatedAt: since }],
          pageInfo: { hasNextPage: false },
        },
      },
    },
  ],
  ["posthog", "eu.posthog.com", { results: [["evt1", "$rageclick", since, "actor", "{}"]] }],
  [
    "stripe",
    "api.stripe.com",
    {
      data: [
        {
          id: "evt1",
          type: "customer.subscription.deleted",
          created: timestamp,
          data: { object: { customer: "company" } },
        },
      ],
      has_more: false,
    },
  ],
  ["slack", "slack.com", { ok: true, messages: [{ ts: timestamp, text: "Checkout is slow." }] }],
  [
    "intercom",
    "api.intercom.io",
    { conversations: [{ id: "1", source: { body: "How can I export?" }, updated_at: timestamp }] },
  ],
] as const;
for (const [provider, host, fixture] of fixtures)
  it("checks fixed destination, event mapping and checkpoint for " + provider, async () => {
    const signals = [];
    for await (const page of pages(
      provider,
      { subdomain: "sample", project_id: "12", region: "eu", repos: ["org/repo"], channels: ["C01"] },
      "fake-token",
      since,
      async (url, opts) => {
        expect(new URL(url).origin).toBe("https://" + host);
        expect(opts?.headers?.authorization).toBe("Bearer fake-token");
        return { status: 200, url, body: Buffer.from(JSON.stringify(fixture)), headers: {} };
      },
    )) {
      for (const row of page) signals.push(...normalizeWebhook(provider, row));
    }
    expect(signals).toHaveLength(1);
    const value = OpenProductSignalV1Schema.parse(signals[0]);
    expect(value.source).toBe(provider);
    expect(value.timestamp).toBe(since);
    expect(value.idempotency_key).toBeTruthy();
    expect(JSON.stringify(value)).not.toContain("fake-token");
  });
it("follows cursor pages and treats provider-level errors as failures", async () => {
  let calls = 0;
  const results = pages("slack", { channels: ["C1"] }, "fake", since, async (url) => {
    calls++;
    if (calls === 2) expect(new URL(url).searchParams.get("cursor")).toBe("page=2");
    const reply =
      calls === 1
        ? { ok: true, messages: [], response_metadata: { next_cursor: "page=2" } }
        : { ok: false, error: "denied" };
    return { status: 200, url, body: Buffer.from(JSON.stringify(reply)), headers: {} };
  });
  await results.next();
  await expect(results.next()).rejects.toThrow("denied");
  expect(calls).toBe(2);
});
it("uses Zendesk cursor values on the configured tenant only", async () => {
  let calls = 0;
  const pagesRead = [];
  for await (const rows of pages("zendesk", { subdomain: "acme" }, "fake", since, async (url) => {
    expect(new URL(url).host).toBe("acme.zendesk.com");
    if (calls++) expect(new URL(url).searchParams.get("cursor")).toBe("abc/123");
    return {
      status: 200,
      url,
      headers: {},
      body: Buffer.from(
        JSON.stringify({
          tickets: [{ id: calls }],
          after_url: "https://invalid.example",
          after_cursor: "abc/123",
          end_of_stream: calls === 2,
        }),
      ),
    };
  }))
    pagesRead.push(...rows);
  expect(pagesRead).toHaveLength(2);
  await expect(pages("zendesk", { subdomain: "bad.example" }, "fake", since).next()).rejects.toThrow(
    "subdomain",
  );
});
it("attributes releases and successful deployments without inventing commit SHAs", () => {
  const release = normalizeWebhook("github", {
    release: { id: 3, tag_name: "v3", target_commitish: "main", published_at: since },
  })[0];
  expect(release).toMatchObject({
    signal_type: "release_event",
    title: "v3",
    release_version: "v3",
    timestamp: since,
  });
  expect(release?.release_sha).toBeUndefined();
  const deployment = { id: 4, sha: "deadbeef" };
  expect(normalizeWebhook("github", { deployment, deployment_status: { state: "failure" } })).toEqual([]);
  expect(
    normalizeWebhook("github", { deployment, deployment_status: { state: "success" } })[0]?.release_sha,
  ).toBe("deadbeef");
});
it("classifies healthy spans independently from errors and preserves nanosecond interval arithmetic", () => {
  const spans = otlp({
    resourceSpans: [
      {
        scopeSpans: [
          {
            spans: [
              {
                name: "OK",
                startTimeUnixNano: "1710000000000000001",
                endTimeUnixNano: "1710000000000000011",
              },
              { name: "Failed", status: { code: 2 } },
            ],
          },
        ],
      },
    ],
  });
  expect(spans[0]).toMatchObject({ facet_type: "adoption", metrics: { latency_ms: 0.00001 } });
  expect(spans[1]).toMatchObject({ facet_type: "friction", severity: "high" });
});

it("edits an existing Slack bot message without falling back to a second post", () => {
  const config = { token: "fixture", channel: "C01" };
  const event = {
    id: "event",
    title: "Latency",
    severity: "critical",
    status: "resolved",
    external_refs: { destination: { provider: "slack", channel: "C01", ts: "112.12345" } },
  };
  const update = slackDelivery("workspace", "destination", event, config, true);
  expect(update?.target).toBe("https://slack.com/api/chat.update");
  expect(update?.payload).toMatchObject({ channel: "C01", ts: "112.12345", text: "[RESOLVED] Latency" });
  expect(slackDelivery("workspace", "other", event, config, true)).toBeUndefined();
  expect(
    slackDelivery("workspace", "destination", event, { ...config, channel: "C02" }, true),
  ).toBeUndefined();
  expect(
    slackDelivery("workspace", "destination", event, { url: "https://hooks.slack.com" }, true),
  ).toBeUndefined();
});
