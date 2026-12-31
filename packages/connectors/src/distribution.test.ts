import { randomUUID } from "node:crypto";
import { OpenProductSignalV1Schema } from "@prodspan/sdk/signal";
import { describe, expect, it } from "vitest";
import { attributionBatch, attributionSignal, distributionError } from "./distribution.js";

const user_id_hash = "usr_" + "a".repeat(32);
const report = {
  signal_type: "gtm_campaign_metric",
  campaign_id: randomUUID(),
  channel_type: "clip_farming_ugc",
  clicks: 22,
};
function normalize(input: Record<string, unknown>) {
  const batch = attributionBatch.parse({
    events: [
      {
        timestamp: "2026-01-14T12:00:00Z",
        utm_campaign: "trial",
        ...input,
      },
    ],
  });
  return OpenProductSignalV1Schema.parse(attributionSignal(batch.events[0]!, randomUUID()));
}

describe("distribution telemetry", () => {
  it("maps flat fields and analytics maps to the same OPS signal", () => {
    const event = normalize({
      ...report,
      attributes: { creator_handle: "studio" },
      numeric_attributes: { impressions: 200 },
      metrics: { spend_usd: 5.25 },
    });
    expect(event).toMatchObject({
      source: "gtm_attribution",
      facet_type: "distribution",
      signal_category: "distribution",
      attributes: { utm_campaign: "trial", campaign_id: report.campaign_id, creator_handle: "studio" },
      metrics: { impressions: 200, clicks: 22, spend_usd: 5.25 },
    });
    expect(distributionError(event)).toBeUndefined();
    expect(distributionError({ ...event, facet_type: "adoption" })).toMatch(/facet/);
    expect(distributionError({ ...event, signal_type: "rage_click" })).toMatch(/facet/);
  });

  it("checks event-specific limits before queueing a batch", () => {
    for (const invalid of [
      { clicks: -1 },
      { clicks: 0.01 },
      { hold_3s_pct: 101 },
      { spend_usd: 1e12 },
      { channel_type: "test" },
    ])
      expect(distributionError(normalize({ ...report, ...invalid }))).toBeTruthy();
    expect(distributionError(normalize({ ...report, clicks: 0 }))).toBeUndefined();
    expect(attributionBatch.safeParse({ events: [] }).success).toBe(false);
  });
  it("keeps actor IDs and validates funnel stages, dropoffs and referrals", () => {
    const funnel = { signal_type: "acquisition_funnel_drop", funnel_step: "paywall_viewed" };
    expect(distributionError(normalize(funnel))).toMatch(/actor/);
    const event = normalize({ ...funnel, user_id_hash, dropoff_flag: 1, hdyhau_source: "video" });
    expect(event.context).toMatchObject({ funnel_step: funnel.funnel_step, funnel_name: "acquisition" });
    expect(distributionError(event)).toBeUndefined();
    expect(distributionError({ ...event, context: { funnel_step: "signup_started" } })).toMatch(/step/);
    expect(distributionError({ ...event, metrics: { dropoff_flag: 2 } })).toMatch(/flag/);
    const referral = {
      signal_type: "viral_referral_event",
      referral_mechanic: "affiliate_code",
      invites_sent: 2,
    };
    expect(distributionError(normalize(referral))).toMatch(/referrer/);
    expect(distributionError(normalize({ ...referral, referrer_actor_hash: user_id_hash }))).toBeUndefined();
    expect(distributionError(normalize({ ...referral, user_id_hash, referrer_actor_hash: "raw" }))).toMatch(
      /referrer/,
    );
  });
});
