# ProdSpan connectors

The API receives events and the worker processes batches. Both processes need the
same workspace database, Valkey, ClickHouse and credential vault configuration.
The SDK input contract is [OpenProductSignal v1](../sdk/schemas/open-product-signal.v1.schema.json).

## Send a file

Use an ingestion key with `ingest:write`. The import endpoint accepts a CSV,
Markdown notes or a text, VTT or SRT transcript. Supply a JSON object to map
canonical CSV fields to the columns in your export. For example, the command
below reads titles from `Subject` and annual recurring revenue from `ARR`.

```sh
curl --fail-with-body "$PRODSPAN_URL/v1/ingest/import" \
  --header "Authorization: Bearer $PRODSPAN_INGEST_KEY" \
  --form file=@feedback.csv \
  --form surface_slug=checkout \
  --form 'mapping={"title":"Subject","account_arr":"ARR"}'
```

The multipart request limit is 25 MiB with up to 25,000 records. The importer
queues accepted records in batches of up to 250, and reports malformed items by
zero-based index. Use `POST /v1/ingest/signals` for one OPS object, an array,
a `{"signals":[...]}` envelope, or NDJSON with up to 1,000 signals. HTTP 202
acknowledges the queue operation. HTTP 207 includes errors alongside accepted
records. HTTP 429 indicates that clients should back off before retrying.

Use one `Idempotency-Key` per request. Matching retries receive a cached receipt
for 24 hours. Reusing a key with different content returns HTTP 409. We also
deduplicate individual event keys for 72 hours in Valkey, and check retained
ClickHouse signal IDs and event keys on each worker retry. The optional OTLP
input endpoints at `/v1/ingest/otlp/v1/{logs,traces,metrics}` accept JSON or
protobuf, with identity, gzip or Zstandard content encoding. The receiver
projects the supported scalar attributes, spans, log records, gauges, sums
and histogram counts from the [OpenTelemetry schemas](https://github.com/open-telemetry/opentelemetry-proto/tree/main/opentelemetry/proto).

## Record distribution and acquisition

Use the campaign UUID from Launch and an `ingest:write` key. A scoped key
needs an explicit allowed surface on every event, including the surface
linked to its campaign. Set `REPORT_ID` to a stable UUID for this measurement
and `OBSERVED_AT` to its original RFC 3339 timestamp, including a time zone.

```sh
curl --fail-with-body "$PRODSPAN_URL/v1/gtm/ingest/attribution" \
  --header "Authorization: Bearer $PRODSPAN_INGEST_KEY" \
  --header "Content-Type: application/json" \
  --data-binary @- <<JSON
{"events":[{
  "event_id":"$REPORT_ID",
  "signal_type":"gtm_campaign_metric",
  "campaign_id":"$CAMPAIGN_ID",
  "surface_slug":"checkout",
  "timestamp":"$OBSERVED_AT",
  "impressions":1200,
  "clicks":24,
  "spend_usd":27,
  "bounty_payout_usd":3
}]}
JSON
```

Send increments for each reporting period. The worker adds spend and bounty
payouts, counts distinct visitors at each completed step and refreshes the
linked campaign from ClickHouse after ingestion. The PostgreSQL snapshot
covers the last 365 days. Launch can show a shorter reporting window.
Retry with the same event IDs and the same batch-level `Idempotency-Key`.
Each JSON batch accepts 1 to 1,000 events within 5 MiB.

- For `acquisition_funnel_drop`, include `user_id_hash` and `funnel_step`.
  Valid steps are `landing_visit`, `signup_started`, `signup_completed`,
  `aha_activated`, `paywall_viewed`, `checkout_started` and `paid_converted`.
  Mark an abandoned step with `dropoff_flag: 1`. Send `hdyhau_source` on
  signup and `account_arr_usd` on payment.
- For `viral_referral_event`, send `referrer_actor_hash`, a
  `referral_mechanic` such as `public_embed`, and the measured counts
  such as `invites_sent` and `invitee_signups`.
- Use a stable pseudonym of the form `usr_` followed by 32 to 64 lowercase
  hexadecimal digits. Keep raw addresses and names out of event parameters.
  If the campaign ID is unknown, an unambiguous `utm_campaign` tag can link
  the event to a launch. Organic visits and referrals can omit both fields.

Find these events in Signals with the query
`type:distribution signal:acquisition_funnel_drop funnel_step:paywall_viewed`.

## Configure a source

A workspace owner or product lead can create a source at `POST /v1/connectors`.
Pass a provider and a display name. The API returns a relative webhook URL.
When it generates the signing secret, it displays the secret once. Supply a
`webhook_secret` explicitly for providers that generate their own signing key.
Supply a read-only `credentials.token` for polling.

```json
{
  "provider": "github",
  "name": "Checkout tracker",
  "config": {
    "repos": ["organization/repository"],
    "surface_slug": "checkout",
    "poll_interval_sec": 1800
  }
}
```

| Provider | Incoming events | Additional poll configuration |
| --- | --- | --- |
| `github` | Issues, merged pull requests, releases | `repos` with up to ten owner/repository pairs |
| `linear` | Issues | Access token or personal API key |
| `posthog` | Product events | Numeric `project_id` string and `region` of `us` or `eu` |
| `stripe` | Subscription and billing events | Restricted key with event access |
| `slack` | Messages on allowed channels | `channels` with up to 25 channel IDs, also required for webhooks |
| `intercom` | Conversations | Read access to conversations |
| `zendesk` | Tickets | Tenant `subdomain` and a bearer token with ticket export access |
| `custom_webhook` | OPS v1 objects | Webhook only |

For a custom webhook set `X-ProdSpan-Timestamp` to the Unix time in seconds.
Sign the timestamp followed by a dot and the exact body bytes using HMAC-SHA256
with the webhook secret. Requests expire after five minutes. Send the hex digest in `X-ProdSpan-Signature`, prefixed by
`sha256=`. Use the provider's native signature headers for vendor webhooks.
The workspace identifier in the returned URL is part of the lookup. It does
not authenticate a webhook.

Polling starts when a source is active, has encrypted credentials and has a
`poll_interval_sec` of 300 to 86,400. `POST /v1/connectors/{id}/sync` queues a
one-off poll with an optional `{"full_backfill":true}` for the previous 30
days. Scheduled polling uses the stored cursor, or one day for its first run.
A failed run leaves the cursor in place. Review the most recent runs with
`GET /v1/connectors/{id}`. Pause or revoke access with the PATCH or DELETE
operation at the same path. The worker reads active workspaces from Valkey
and optional comma-separated `PRODSPAN_WORKSPACES`.

The connector list and detail responses include `has_credentials` and the
latest signed delivery's `last_webhook_at` and `last_webhook_accepted` count.
Only events admitted to the queue count toward this receipt. Handshakes,
ignored payloads and duplicate events leave it unchanged. Replacing the signing
secret clears the receipt until another event arrives. Replacing the polling
token clears the sync verification time. A new data selection or surface
clears both and resets the polling cursor. A name or interval change keeps
both. Use `attr.provenance.connector_id:<uuid>` in Signals to review the
records that reached storage from one connector.

## Recover rejected items

Owners and product leads can inspect `GET /v1/ingest/dlq`. Malformed records
retain a digest and error index only. Replay a corrected signal with
`POST /v1/ingest/dlq/{id}/replay` and `{"patched_payload":{...}}`. A failed
storage operation can be retried with `{}` when the redacted envelope fits
the 64 KiB replay limit. Credentials are excluded from queue messages.

## Verification

Run `pnpm exec vitest run packages/connectors` for transport, signature and
normalization fixtures. On a disposable migrated stack, set
`PRODSPAN_ENGINE_INTEGRATION=true` and use a separate Valkey database to run
the storage integration test. It provisions a fresh workspace, injects requests
in Fastify and uses a real BullMQ worker, PostgreSQL and ClickHouse. The test
requires database administrator credentials to provision and clean up that
workspace. Vendor polling tests use local fixtures.

