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

it("preserves scrubbed public HTTPS origin/url from PostHog and never stores query strings, secrets, or emails", () => {
  const pageview = normalizeWebhook("posthog", {
    id: "evt-pv-1",
    event: "$pageview",
    timestamp: "2027-01-01T10:00:00.000Z",
    distinct_id: "user-42",
    properties: {
      $current_url:
        "https://app.acme.com/billing/12345?token=secret_tok_999&email=victim@acme.com&code=123#frag",
      $pathname: "/billing/12345?token=leak_in_path#bad",
      $session_id: "sess-1",
    },
  });
  expect(pageview).toHaveLength(1);
  const pv = pageview[0]!;
  expect(pv.signal_type).toBe("feature_adoption");
  expect(pv.facet_type).toBe("adoption");
  expect(pv.severity).toBe("info");
  expect(pv.attributes?.["posthog.origin"]).toBe("https://app.acme.com");
  expect(pv.attributes?.["posthog.url"]).toBe("https://app.acme.com/billing/12345");
  expect(pv.attributes?.["posthog.event"]).toBe("$pageview");
  expect(pv.context?.route_template).toBe("/billing/:id");
  const serializedPv = JSON.stringify(pv);
  expect(serializedPv).not.toContain("secret_tok_999");
  expect(serializedPv).not.toContain("victim@acme.com");
  expect(serializedPv).not.toContain("code=123");
  expect(serializedPv).not.toContain("leak_in_path");
  expect(serializedPv).not.toContain("#frag");
  expect(serializedPv).not.toContain("#bad");
  // Passes OpenProductSignalV1Schema & scrubber cleanly
  const scrubbedPv = scrub(OpenProductSignalV1Schema.parse(pv), "ws-test");
  expect(scrubbedPv.attributes["posthog.origin"]).toBe("https://app.acme.com");
  expect(scrubbedPv.attributes["posthog.url"]).toBe("https://app.acme.com/billing/12345");

  // Double-encoded secrets/emails in pathname AND raw top-level p.url are scrubbed/never leaked
  const encodedPath = normalizeWebhook("posthog", {
    id: "evt-pv-2",
    event: "$pageview",
    url: "https://app.acme.com/callback?token=webhook_top_secret&email=leak@acme.com&code=999",
    timestamp: "2027-01-01T10:01:00.000Z",
    distinct_id: "user-43",
    properties: {
      $current_url: "https://app.acme.com/users/victim%40acme.com/cb%253Ftoken%253Ddouble_secret%2526email%253Ddouble@acme.com",
      $host: "app.acme.com",
    },
  })[0]!;
  const serializedEncoded = JSON.stringify(encodedPath);
  expect(serializedEncoded).not.toContain("victim@acme.com");
  expect(serializedEncoded).not.toContain("double_secret");
  expect(serializedEncoded).not.toContain("webhook_top_secret");
  expect(serializedEncoded).not.toContain("leak@acme.com");
  expect(encodedPath.provenance?.external_url).toBe("https://app.acme.com/users/[REDACTED_EMAIL]/cb");

  // Non-public or HTTP origins are NOT stored as posthog.origin / posthog.url
  const unsafeUrls = [
    "http://localhost:3000/dashboard?token=abc",
    "http://127.0.0.1/admin",
    "https://169.254.169.254/latest/meta-data/",
    "http://app.acme.com/login?token=abc",
  ];
  for (const [idx, unsafeUrl] of unsafeUrls.entries()) {
    const res = normalizeWebhook("posthog", {
      id: "evt-unsafe-" + idx,
      event: "button_clicked",
      timestamp: "2027-01-01T10:02:00.000Z",
      distinct_id: "u",
      properties: { $current_url: unsafeUrl },
    })[0]!;
    expect(res.attributes?.["posthog.origin"]).toBeUndefined();
    expect(res.attributes?.["posthog.url"]).toBeUndefined();
    expect(JSON.stringify(res)).not.toContain("token=abc");
  }

  // Fallback to public $host when $current_url is absent
  const hostOnly = normalizeWebhook("posthog", {
    id: "evt-host-1",
    event: "checkout_started",
    timestamp: "2027-01-01T10:03:00.000Z",
    distinct_id: "u",
    properties: { $host: "app.acme.com", $pathname: "/checkout", $el_text: "Pay now alice@acme.com" },
  })[0]!;
  expect(hostOnly.attributes?.["posthog.origin"]).toBe("https://app.acme.com");
  expect(hostOnly.attributes?.["posthog.url"]).toBe("https://app.acme.com/checkout");
  expect(hostOnly.attributes?.["posthog.el_text"]).toContain("Pay now");
  expect(hostOnly.attributes?.["posthog.el_text"]).not.toContain("alice@acme.com");
});

it("normalizes PostHog $exception and $survey sent with scrubbing and proper severity/facet", () => {
  const exc = normalizeWebhook("posthog", {
    id: "evt-exc-1",
    event: "$exception",
    timestamp: "2027-01-01T10:05:00.000Z",
    distinct_id: "u1",
    properties: {
      $current_url: "https://app.acme.com/checkout?token=secret",
      $exception_type: "TypeError",
      $exception_message: "Cannot read properties of undefined for Bearer phx_supersecret123 alice@acme.com",
    },
  })[0]!;
  expect(exc.signal_type).toBe("ux_friction");
  expect(exc.facet_type).toBe("friction");
  expect(exc.severity).toBe("high");
  expect(exc.classification?.friction_category).toBe("bug_crash");
  expect(exc.context?.error_signature).toBe("TypeError");
  expect(exc.attributes?.["posthog.exception_type"]).toBe("TypeError");
  expect(exc.attributes?.["posthog.exception_message"]).not.toContain("phx_supersecret123");
  expect(exc.attributes?.["posthog.exception_message"]).not.toContain("alice@acme.com");
  expect(OpenProductSignalV1Schema.safeParse(exc).success).toBe(true);

  const survey = normalizeWebhook("posthog", {
    id: "evt-surv-1",
    event: "$survey sent",
    timestamp: "2027-01-01T10:06:00.000Z",
    distinct_id: "u2",
    properties: {
      $current_url: "https://app.acme.com/settings",
      $survey_name: "Onboarding NPS",
      $survey_response: "Love it, contact bob@acme.com for SSO",
    },
  })[0]!;
  expect(survey.signal_category).toBe("qualitative");
  expect(survey.signal_type).toBe("nps_csat_feedback");
  expect(survey.facet_type).toBe("feedback");
  expect(survey.attributes?.["posthog.survey_response"]).toContain("Love it");
  expect(survey.attributes?.["posthog.survey_response"]).not.toContain("bob@acme.com");
  expect(OpenProductSignalV1Schema.safeParse(survey).success).toBe(true);
});
