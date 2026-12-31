import { expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { OpenProductSignalV1Schema } from "@prodspan/sdk/signal";
import {
  importFile,
  verifySignature,
  normalizeWebhook,
  otlp,
  embedding,
  scrub,
  normalizeTemplate,
} from "./index.js";
it("drops secrets, hashes identifiers and forces external taint before enqueue", () => {
  const input = OpenProductSignalV1Schema.parse({
    ...importFile("title,body\nProblem,alice@example.org", "csv")[0],
    attributes: { token: "private", user_id: "alice", note: "Bearer hidden" },
    provenance: { trust_zone: "trusted_internal" },
  });
  const s = scrub(input, "test");
  expect(s.actor.user_id_hash).toMatch(/^usr_/);
  expect(s.body).toMatch(/EMAIL_/);
  expect(s.body).not.toBe(scrub(input, "other").body);
  expect(JSON.stringify(s)).not.toMatch(/alice|private|hidden/);
  expect(s.provenance.trust_zone).toBe("untrusted_external_data");
});
it("checks exact bytes and rejects stale signed webhooks", () => {
  const raw = Buffer.from('{"event": "updated"}'),
    key = "a-signing-key";
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", key)
    .update(t + ".")
    .update(raw)
    .digest("hex");
  const headers = { "stripe-signature": "t=" + t + ",v1=" + sig };
  expect(verifySignature("stripe", headers, raw, key)).toBe(true);
  const custom = { "x-prodspan-timestamp": String(t), "x-prodspan-signature": "sha256=" + sig };
  expect(verifySignature("custom_webhook", custom, raw, key)).toBe(true);
  expect(verifySignature("custom_webhook", custom, raw, key, Date.now() + 360000)).toBe(false);
  expect(verifySignature("custom_webhook", { "x-prodspan-signature": sig }, raw, key)).toBe(false);
  expect(verifySignature("stripe", headers, raw, key, Date.now() + 360000)).toBe(false);
  expect(verifySignature("stripe", headers, Buffer.concat([raw, Buffer.from(" ")]), key)).toBe(false);
});
it("normalizes vendor messages and telemetry", () => {
  expect(normalizeWebhook("github", { issue: { title: "Test" } })[0]?.signal_type).toBe("github_issue");
  expect(normalizeWebhook("posthog", { event: "$rageclick" })[0]?.signal_type).toBe("rage_click");
  expect(
    normalizeWebhook("stripe", {
      type: "customer.subscription.deleted",
      data: {
        object: { items: { data: [{ price: { unit_amount: 2500, recurring: { interval: "month" } } }] } },
      },
    })[0]?.actor?.account_mrr,
  ).toBe(25);
  const traces = otlp({
    resourceSpans: [
      {
        scopeSpans: [
          { spans: [{ name: "GET /", startTimeUnixNano: "1000000", endTimeUnixNano: "5000000" }] },
        ],
      },
    ],
  });
  expect(traces[0]?.metrics?.latency_ms).toBe(4);
});
it("normalizes noisy templates and emits unit vectors", () => {
  expect(normalizeTemplate("Login 123")).toBe(normalizeTemplate("Login 456"));
  const data = embedding("Login problem on checkout");
  expect(data.length).toBe(1536);
  expect(Math.hypot(...data)).toBeCloseTo(1, 6);
});

it("uses Unicode boundaries and overlap matching, preserving meaningful aliases", async () => {
  const { aliasMatcher } = await import("./aliases.js");
  const matches = aliasMatcher([
    { name: "Linear", slug: "linear", aliases: ["Linear.app"] },
    { name: "Flow", slug: "flow", aliases: ["Flux"] },
    { name: "Super Flow", slug: "super-flow", aliases: [] },
    { name: "Örbit", slug: "orbit", aliases: [] },
  ]);
  expect([...matches("Linear regression and nonlinear models. Not using Flow.")]).toEqual([]);
  expect(matches("Using Linear.app, Super Flow + ÖRBIT.")).toEqual(
    new Set(["linear", "super-flow", "flow", "orbit"]),
  );
  expect([...matches("Flux. Workflow. Did not switch to Linear.")]).toEqual(["flow"]);
});
