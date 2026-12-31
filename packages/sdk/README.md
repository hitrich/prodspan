# @prodspan/sdk

Use an ingestion key in a server-side process. Keep credentials out of public browser bundles.

```ts
import { ProdSpan } from '@prodspan/sdk'

const client = new ProdSpan({
  baseUrl: 'https://your-instance.example',
  apiKey: process.env.PRODSPAN_INGEST_KEY!,
  onError: console.error,
})
client.identifyAccount({ account_id: 'team-127', account_arr: 18000 })
client.capture({
  signal_category: 'quantitative', facet_type: 'friction', signal_type: 'rage_click',
  title: 'Repeated checkout clicks', surface_slug: 'checkout',
})
const receipts = await client.flush()
```

Each receipt includes partial batch errors and deduplicated counts. The buffer is in memory.
Inspect receipts and call flush before shutting down. The public JSON format is
[OpenProductSignal v1](schemas/open-product-signal.v1.schema.json).

## Product events

```ts
await client.trackFunnelDrop({
  funnelName: 'Checkout',
  funnelStep: 'Identity verification',
  errorSignature: 'SSO_CALLBACK_EXPIRED',
})
client.trackFeedback({ title: 'SSO login loops', body: 'The callback returned to sign-in.' })
client.trackAiEval({
  model: 'example-model',
  evalName: 'Grounding check',
  evalPassed: false,
  inputTokens: 250,
  outputTokens: 100,
  latencyMs: 240,
  costUsd: 0.018,
  revenueUsd: 0.04,
})
for (const receipt of await client.flush()) {
  if (receipt.rejected) console.error(receipt.errors)
}
```

Set `hashUserIdsLocally: true` to hash the optional funnel `userId` before
sending. You can supply `endpoint` and `ingestKey` instead of `baseUrl` and
`apiKey`. The endpoint must include the full route. Set `defaultSurface` to
a permitted surface slug when using a restricted key.

## Browser measurements

Use a same-origin proxy that authenticates the browser, controls allowed
fields and forwards signals with a server-side ingestion key. The browser
observer listens for repeated clicks and performance regressions. It captures
element tag names and numeric metrics. Call the returned teardown function when
your application unmounts.

```ts
const web = new ProdSpan({ endpoint: new URL('/telemetry', location.origin).href })
const stop = web.observeBrowser()
// Call stop() when the application unmounts.
```

For OpenTelemetry, applications can attach `ProdSpanSpanProcessor` or use an
OTLP HTTP exporter with the [ingestion endpoints](../connectors/README.md).
For Node-side validation, import `OpenProductSignalV1Schema` from
`@prodspan/sdk/signal`. The main client entry point keeps the schema validator
out of browser bundles.

Build the ESM and CommonJS artifacts with `pnpm --filter @prodspan/sdk build`.

