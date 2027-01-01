# Product expert

The expert works from workspace records in PostgreSQL and telemetry in ClickHouse. No subscription is required for the seven lenses, simulations, briefings, decision playbooks, or reviewable change drafts. Select **Settings → AI** to connect a local AI CLI (Antigravity, Claude Code, Codex CLI, Gemini CLI, Cursor) or an optional model provider. On Desktop, a connected local CLI automatically powers interactive Ask expert turns when no explicit capability route is set, while unattended background tasks never invoke local CLIs. On hosted servers, a question reaches an external provider only when a route is configured for its capability.

## Configure the API

| Setting | Purpose |
| --- | --- |
| `REDIS_URL` | Valkey for device pairing, bridge replay protection and resumable event streams. |
| `PRODSPAN_VAULT_KEY` | A base64-encoded 32-byte secret used by the workspace vault. Required to save API credentials. Pairing and keyless local models work without this key. |
| `AI_LOCAL_ENDPOINT_ALLOWLIST` | Comma-separated exact host and port pairs, for example `ollama:11434,vllm:8000`. Endpoints are resolved from the API container. Only the root and `/v1` paths are accepted. |
| `AI_LOCAL_ONLY=true` or `PRODSPAN_LOCAL_ONLY=true` | Skip hosted API routes, including fallback and health checks. A local CLI may itself use a hosted service. Check its configuration separately. |
| `PRODSPAN_MODEL_PRICES` | Map model IDs to USD per million uncached input, cached input and output tokens. An example for a private endpoint is `{"local-model":[0,0,0]}`. |

Use HTTPS outside a trusted local development network. The API rejects redirects and ignores endpoints supplied by model output. The router supports one primary connection and up to three fallbacks per capability. A route may set `allow_cloud_fallback` to false or override `max_latency_ms`. A disconnected bridge, timeout or malformed JSON can fall through to the next permitted provider. When every provider is unavailable the expert can still return its deterministic analysis.

The budget covers provider retries and up to two corrective turns. Repeated attempts and low remaining budget stop repairs early. Costs in the completion event are estimates based on the supplied prices and token usage. A hosted model needs a price entry before invocation. Unpriced local models and unavailable CLI usage contribute no reported spend. A malformed hosted response or missing usage reserves the ceiling for that request before fallback. Configure every metered model and enforce account limits with the provider.

## Work with evidence

A turn gathers proof before drafting text. Metrics are computed from SQL or the TypeScript calculators. For a comparison, the expert measures the share of selected signals in two adjacent windows. Without a query or issue selection it compares friction signals. Wilson intervals and a two-sided test describe the change. Repeated events from one account can be correlated and do not establish cause.

The margin tool can hydrate a 30-day baseline from revenue-bearing AI traces. Hydration uses a blended token rate to reproduce observed inference cost. It assumes zero additional infrastructure and payment costs unless supplied. Manual scenarios default to $2.50 in infrastructure per paying account and a 2.9% processing fee. Forecasts draw 2,000 scenarios, reuse the same random draws for scope cuts, and use weekdays for projected dates.

For grounded turns the model can include an optional `ui` string alongside `answer`. The [layout rules](../domain/src/answer-layout.ts) offer a small set of OpenUI programs for the available evidence. The server canonicalizes the choice and includes it on the verified `ui_card` event and its saved envelope. A missing or invalid choice falls back to the matching workspace layout. The [React renderer](../../apps/web/src/product/open-answer.tsx) rebuilds the program from known components after completion. ProdSpan supplies the data and handles actions. No OpenUI gateway or extra inference call is required.

Use `POST /v1/expert/threads/:id/messages` with a unique `Idempotency-Key`. On a transport interruption, repeat the same request and key with `Last-Event-ID` set to the last numeric SSE ID processed. A matching authenticated user can replay the stream for ten minutes. A changed payload returns 422. An expired resume returns 410. A tracked turn can finish after disconnect so reconnecting does not duplicate proposals.

To choose a speaker, send a [built-in helper ID](../domain/src/helpers.ts) with each turn, for example `{"helper_id":"scout","content":"Which signals break the pattern?"}`. Omit `lens` to use the selected helper’s specialty, set it to `"auto"` to route by question and screen, or choose a specific lens. Helpers share the workspace’s evidence, permissions and provider settings. Their voice and analytical focus come from the server’s built-in profiles. Without a usable provider answer, the workspace builds a local response from the same evidence.

The stream’s `meta` event identifies the speaker as `helperId`. Thread history returns `helper_id` on each attributed assistant reply and the latest speaker on the thread itself. Changing helpers leaves earlier replies attributed to the original speaker. Requests without a helper keep the existing lens-based behavior.

A standalone greeting or capability question with a helper ID returns a built-in introduction. These replies use `modelId: "assistant-profile"`, zero tokens and no evidence cards. The same conversation can continue with a grounded question. A greeting followed by a product question uses the normal analysis path.

The worker checks for briefings each minute. Reports default to 08:00 in the workspace time zone and Monday for weekly editions. Unknown time zones default to UTC. Owners and product leads can put `{"daily":true,"weekly":true,"hour":8,"weekday":1,"channel_id":null}` at `/v1/briefings/schedule`. Monday is day 1 and Sunday is day 7. Choose an enabled Slack or webhook channel without surface or severity restrictions to receive scheduled reports. Leave the channel empty for in-app reports only. Daily delivery requires a live alert or verified threat. The worker retries failed queue submissions during the scheduled hour. A transaction lock prevents concurrent schedulers from creating duplicate reports.

Read the archive using `GET /v1/briefings?cadence=weekly&period=2026-W53`. Optional `surface_ids` takes a comma-separated list of UUIDs and matches the exact stored selection. The latest edition covers the full workspace. Use `thread_id` for a direct link to a briefing. Both `/v1/briefings` and `/v1/expert/threads` support literal substring search with `q` across titles and messages. Pass the `X-Next-Cursor` response value in the next request’s `cursor` parameter and keep the same filters.

The D30 calibration percentage counts shipped bets with a measured verdict. Missing or insufficient data stays outside the denominator. Legacy numeric checkpoints follow metric direction. Workspace owners can configure `settings.sprint_length_days` from 1 to 90 engineering days. The default is 10. Evidence warnings check linked issues, signals and interviews first and use surface-level reports only for bets without linked IDs.

A read-only demo (`PRODSPAN_DEMO=true` and `PRODSPAN_READ_ONLY=true`) can serve `GET /v1/expert/demo?helper_id=orbit&lens=cpo_skeptic`. This rate-limited route caches a deterministic answer per helper, lens and workspace for five minutes. It performs no provider or repository calls and writes no thread.

## Optional repository context

Set `PRODSPAN_REPO_WORKSPACE_ID`, `PRODSPAN_REPO_MCP_CONNECTION_ID` and `PRODSPAN_REPO_MCP_URL` together to bind a trusted HTTPS MCP server to one workspace. The server must speak Streamable HTTP protocol version `2025-03-26`. If authentication is needed, mount a read-only bearer secret file inside the API container and set `PRODSPAN_REPO_MCP_TOKEN_FILE` to that path. Configure the MCP service with a restricted checkout and read-only access.

An owner must first review and pin the server’s `tools/list` result on that connection in **AI connections → MCP server → Outbound tool schemas**. Send the reviewed `tools` array and optional `aliases` to `PUT /v1/ai/connections/:id/mcp-lock`. The lock stores BLAKE3 digests of the canonical tool definitions. A schema mismatch or a tool change notification quarantines the connection. Investigate the change and pin the reviewed definitions again to release it. Proposals tied to different digests need fresh review.

The client allows `list_files`, `read_file`, `search_code` and `recent_commits`. It rejects sensitive paths and oversized responses and masks recognizable secrets. The spec lens looks up an explicit file from the question or reads recent commits. Linked workspace specs remain available if the service cannot be reached. Repository excerpts may be sent to the configured code-aware provider. Only connect source trees that this provider is authorized to review.

## Review runs and changes

The [workspace guide](../../docs/workspace-and-reviews.md) describes the Auto lens, pause and steering controls, workspace rules, skill checks and evaluation limits. `review_plan: true` waits up to 90 seconds before collecting evidence. The `plan_proposed` event includes `threadId` and `checkpointId`. Use `POST /v1/ai/threads/:threadId/checkpoints/:checkpointId/{pause,steer,resume,cancel}` in the same human session. `steer` pauses the run. `resume` can apply `{"synthesize":false,"propose":false,"guidance":"Focus on repeat reports"}` in the same request. Changes take effect at a checkpoint. They cannot retract a tool call or draft that has already run.

## Bridge and review

See the [bridge instructions](../agent-bridge/README.md). Browser approval does not expose the bearer token. Only a device that holds the one-time code can redeem it. Scopes are checked again against the sponsoring member and the ledger when a change is proposed. External evidence always requires human review in the AI inbox.

Live bridge dispatch holds the WebSocket or polling session in the API process. Use one API replica for bridge deployments, or route the bridge and its workspace requests to the same replica. Revocation messages also go through Valkey. The terminal must authorize each task and approve the returned answer.

Run the checks described in [evaluation instructions](../../evals/README.md).
