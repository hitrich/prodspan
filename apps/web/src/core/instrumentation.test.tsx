import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { events, matchesSignal, trackingSnippet, type Example } from "./instrumentation-snippets";

const origin = "https://prodspan.example";
const product: Example = {
  surface: { slug: "editor-export", id: "fe594b46-db4b-4fc0-a455-29eb5fbb43b2" },
  id: "787ad493-0e97-47e0-b7e2-c239012720fb",
  event: "feature_adoption",
};
const campaign = { id: "06d54ee5-0ded-442d-b849-bd937c9b1e35", utm_campaign: "spring.launch" };
const activation: Example = { ...product, event: "aha_activated", campaign };
const hash = "usr_" + "7a".repeat(16);

it("only verifies the exact event, product surface, successful funnel step and campaign", () => {
  const row = {
    signal_id: product.id,
    surface_id: product.surface.id,
    source: "gtm_attribution",
    signal_type: "acquisition_funnel_drop",
    funnel_step: "aha_activated",
    attributes: { campaign_id: campaign.id },
  };
  expect(matchesSignal(row, activation)).toBe(true);
  expect(matchesSignal(row, product)).toBe(false);
  expect(matchesSignal({ ...row, signal_id: "different" }, activation)).toBe(false);
  expect(matchesSignal({ ...row, surface_id: "different" }, activation)).toBe(false);
  expect(matchesSignal({ ...row, funnel_step: "landing_visit" }, activation)).toBe(false);
  expect(matchesSignal({ ...row, attributes: {} }, activation)).toBe(false);
  expect(matchesSignal({ ...row, numeric_attributes: { dropoff_flag: 1 } }, activation)).toBe(false);
  expect(matchesSignal({ ...row, attributes: {} }, { ...activation, campaign: undefined })).toBe(true);
  const feature = { ...row, signal_type: "feature_adoption" };
  expect(matchesSignal({ ...feature, source: "sdk" }, product)).toBe(true);
  expect(matchesSignal({ ...feature, source: "webhook" }, product)).toBe(true);
  expect(matchesSignal({ ...feature, source: "seed_demo" }, product)).toBe(false);
});

it("uses the local origin and server environment in the SDK examples", () => {
  for (const [event] of events) {
    const script = trackingSnippet({ ...product, event }, origin, true);
    expect(script).toContain(JSON.stringify(origin));
    expect(script).toContain("process.env.PRODSPAN_INGEST_KEY");
    expect(script).toContain(product.surface.slug);
    expect(script).toContain(product.id);
    expect(script).toContain(event);
    expect(script.includes("process.env.PRODSPAN_USER_HASH")).toBe(event !== "feature_adoption");
    expect(script).toContain("await client.flush()");
  }
});

// Read the actual here-documents locally. The shell function never opens a socket.
it.skipIf(process.platform === "win32")(
  "generates runnable cURL requests for adoption and attribution",
  () => {
    for (const example of [product, activation, { ...activation, campaign: undefined }]) {
      const snippet = trackingSnippet(example, origin, false);
      expect(snippet).toMatch(/^curl /);
      const capture = snippet.replace(/^curl /, "captureRequest ");
      const request = execFileSync("/bin/sh", ["-c", `captureRequest() { cat; cat <&3; }\n${capture}\n`], {
        encoding: "utf8",
        env: {
          NODE_ENV: "test",
          PATH: "/bin:/usr/bin",
          PRODSPAN_INGEST_KEY: "fixture",
          PRODSPAN_USER_HASH: hash,
        },
      });
      expect(request).toMatch(/^Authorization: Bearer fixture\n/);
      const body = JSON.parse(request.slice(request.indexOf("\n")));
      const row = body.events?.[0] ?? body;
      expect(row.signal_id).toBe(product.id);
      expect(row.surface_slug).toBe(product.surface.slug);
      expect(Date.parse(row.timestamp)).toBeGreaterThan(0);
      if (example.event === "feature_adoption") {
        expect(snippet).toContain(origin + "/v1/ingest/signals");
        expect(row).toMatchObject({ schema_version: "ops/v1", signal_type: "feature_adoption" });
      } else {
        expect(snippet).toContain(origin + "/v1/gtm/ingest/attribution");
        expect(row).toMatchObject({ user_id_hash: hash, funnel_step: "aha_activated", dropoff_flag: 0 });
        expect(row.campaign_id).toBe(example.campaign?.id);
        expect(row.utm_campaign).toBe(example.campaign?.utm_campaign);
      }
    }
  },
);
