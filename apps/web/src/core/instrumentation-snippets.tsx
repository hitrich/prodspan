import type { TrackedCampaign } from "@prodspan/idea-gtm/launch";
import type { Signal } from "./models";

export const events = [
  ["feature_adoption", "Feature used", "Send when someone completes an action on this surface."],
  ["landing_visit", "Landing page visited", "Record each visit and keep its campaign tag through signup."],
  ["signup_started", "Signup started", "Send when a visitor starts creating an account."],
  ["signup_completed", "Signup completed", "Send after account creation succeeds."],
  [
    "aha_activated",
    "First value reached",
    "Send once per person when they get a first result, like exporting their first video.",
  ],
  ["paywall_viewed", "Paywall viewed", "Send when the customer sees the upgrade offer."],
  ["checkout_started", "Checkout started", "Send when a customer begins the payment flow."],
  ["paid_converted", "Converted to paid", "Send after the first payment succeeds."],
] as const;

export type TrackingEvent = (typeof events)[number][0];
export type Example = {
  id: string;
  event: TrackingEvent;
  campaign?: Pick<TrackedCampaign, "id" | "utm_campaign">;
  surface: { id: string; slug: string; name?: string };
};

export function matchesSignal(
  row: Pick<Signal, "signal_id" | "surface_id" | "source" | "signal_type" | "attributes"> & {
    funnel_step?: string;
    numeric_attributes?: Record<string, number>;
  },
  { id, event, surface, campaign }: Example,
) {
  if (row.signal_id !== id || row.surface_id !== surface.id) return false;
  if (event === "feature_adoption")
    return row.signal_type === event && (row.source === "sdk" || row.source === "webhook");
  return (
    row.source === "gtm_attribution" &&
    row.signal_type === "acquisition_funnel_drop" &&
    row.funnel_step === event &&
    !row.numeric_attributes?.dropoff_flag &&
    (row.attributes?.campaign_id || undefined) === campaign?.id
  );
}

export function trackingSnippet(example: Example, origin: string, sdk: boolean) {
  const { id, event, surface, campaign } = example;
  const base = { signal_id: id, surface_slug: surface.slug };
  const product = {
    ...base,
    signal_type: "feature_adoption",
    signal_category: "quantitative",
    facet_type: "adoption",
    title: "Feature used",
  };
  const adoption = event === "feature_adoption";
  const attribution = campaign ? { campaign_id: campaign.id, utm_campaign: campaign.utm_campaign } : {};
  if (sdk) {
    const capture = adoption
      ? product
      : {
          ...base,
          source: "gtm_attribution",
          signal_type: "acquisition_funnel_drop",
          signal_category: "distribution",
          facet_type: "distribution",
          title: events.find(([key]) => key === event)?.[1],
          context: { funnel_name: "acquisition", funnel_step: event },
          metrics: { dropoff_flag: 0 },
          attributes: attribution,
          actor: { user_id_hash: null },
        };
    const args = JSON.stringify(capture, null, 2).replace(
      '"user_id_hash": null',
      '"user_id_hash": process.env.PRODSPAN_USER_HASH',
    );
    return `import { ProdSpan } from "@prodspan/sdk";

const client = new ProdSpan({
  baseUrl: ${JSON.stringify(origin)},
  ingestKey: process.env.PRODSPAN_INGEST_KEY,
});
client.capture(${args});
console.log(await client.flush());`;
  }

  const path = adoption ? "/v1/ingest/signals" : "/v1/gtm/ingest/attribution";
  const timestamp = "$(date -u +%Y-%m-%dT%H:%M:%SZ)";
  const payload = adoption
    ? { schema_version: "ops/v1", ...product, source: "webhook_custom", timestamp }
    : {
        events: [
          {
            ...base,
            signal_type: "acquisition_funnel_drop",
            timestamp,
            funnel_step: event,
            dropoff_flag: 0,
            user_id_hash: "${PRODSPAN_USER_HASH:?Set PRODSPAN_USER_HASH}",
            ...attribution,
          },
        ],
      };
  // Only the date and hash may expand in the shell. Escape every other value,
  // even though slugs and campaign tags are restricted on the server.
  const body = JSON.stringify(payload, null, 2)
    .split("\n")
    .map((line) => (/^\s*"(timestamp|user_id_hash)":/.test(line) ? line : line.replace(/[\\$`]/g, "\\$&")))
    .join("\n");
  const url = (origin + path).replaceAll("'", "'\\''");
  return `curl --fail-with-body -sS '${url}' \\
  --header @- --header 'Content-Type: application/json' \\
  --data-binary @/dev/fd/3 3<<JSON <<HEADERS
${body}
JSON
Authorization: Bearer \${PRODSPAN_INGEST_KEY:?Set PRODSPAN_INGEST_KEY}
HEADERS`;
}
