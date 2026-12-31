# ProdSpan API

The Fastify service listens on port 4000 by default. Serve the web app and API through the same HTTPS origin so the browser can present its secure session cookies. Forward `/v1/*`, preserve `Origin`, disable buffering for event streams and allow the WebSocket upgrade on the agent bridge.

## Run and inspect

Use the repository's supported Node.js 22 release and pnpm. Start the data services and apply the repository migrations first. From the repository root, load your deployment environment and run these commands in separate terminals.

```sh
pnpm --filter @prodspan/api start
pnpm --silent --filter @prodspan/api openapi > openapi.json
```

`GET /healthz` reports liveness. `GET /readyz` checks PostgreSQL, ClickHouse and the configured Valkey instance. `GET /openapi.json` and `GET /v1/openapi.json` expose the registered HTTP routes. The document describes common authentication, signal and product inputs and responses. Connector-specific payloads and streaming events use their package contracts.

## Authentication

- Set `PRODSPAN_ORIGIN` to the exact browser origin, without a trailing slash. Set `PRODSPAN_SESSION_SECRET` to a stable secret with at least 32 characters before issuing API keys.
- To bootstrap a private workspace, set `PRODSPAN_ALLOW_SIGNUP=true` and register through the browser. Disable open signup once account creation is complete. A workspace owner can add another registered account by email.
- OIDC uses `PRODSPAN_OIDC_ISSUER`, `PRODSPAN_OIDC_CLIENT_ID` and `PRODSPAN_OIDC_CLIENT_SECRET`. Register the callback `/v1/auth/oidc/callback` under the first configured origin. The identity provider must include a verified email in the ID token. First-time provisioning respects the signup setting.
- Use `PRODSPAN_DEMO=true` only with disposable, seeded data. It grants anonymous clients a demo session. Set `PRODSPAN_READ_ONLY=true` for a shared read-only demo. A demo without a stable session secret loses issued key access on restart.
- Credentials use a 32-byte, base64-encoded `PRODSPAN_VAULT_KEY`. For rotation, give the new key a distinct `PRODSPAN_VAULT_KEY_ID`. Keep old key IDs and base64 values in `PRODSPAN_VAULT_PREVIOUS_KEYS` as a JSON object until affected credentials have been saved again. Keep these values in the deployment secret store.

Browser requests send `__Host-prodspan_session` automatically. For state-changing requests copy the `prodspan_csrf` cookie to `X-ProdSpan-CSRF`. To select another workspace set `X-ProdSpan-Workspace-Id` to one of the IDs listed by `GET /v1/auth/me`. Every request checks membership.

For automation, send `Authorization: Bearer <key>`. An engineer can create query, ingestion and MCP keys. Administrative keys require an owner and explicit scopes. `POST /v1/api-keys` returns `plaintext_key` once. Revoke it with `DELETE /v1/api-keys/{id}`.

| Prefix | Use |
| --- | --- |
| `ps_ing` | Send telemetry with `ingest:write`. A surface-restricted key works only on `POST /v1/ingest/signals`. |
| `ps_qry` | Read signals, query data and strategy records with the requested read scopes. |
| `ps_mcp` | Connect an [MCP client](../../packages/mcp-server/README.md). Add `mutations:propose` to draft edits for review. |
| `ps_adm` | Use the explicit administrative scopes granted by an owner. |
| `ps_brg` | A paired agent can send proposals with its workspace header. Its token remains bound to its sponsor, connection and permitted entity types. |

Query and ingestion keys accept `surface_allowlist` with 1–128 active surface UUIDs. Restricted query keys can access signal search, streaming, export and signal details, surface lists and metrics, issue lists, and the collection routes for bets, North Star metrics, specs and decisions. Workspace-wide summaries and unrelated routes return `403`. API keys can also restrict client IPs with `ip_allowlist`. The API uses its immediate peer address for this check.

## Request conventions

Records use snake_case. List routes return arrays. Read `X-Next-Cursor`, if present, and supply it as the next `cursor` parameter, keeping the filters and order fixed. Errors return `application/problem+json` with a stable `code`, `detail` and an `error.request_id` for support.

```sh
curl --get "$PRODSPAN_URL/v1/signals/explore" \
  --header "Authorization: Bearer $PRODSPAN_QUERY_KEY" \
  --data-urlencode 'q=type:friction severity:high' \
  --data-urlencode 'from=now-7d' \
  --data-urlencode 'limit=50'
```

Explorer returns `signals`, `histogram`, `facets`, `releases`, `compiled_filters` and `pagination`. The time range includes the start and excludes the end. Deployment markers show up to 50 recent releases in chronological order within that interval. A restricted query key sees only its allowed surfaces. Use `POST /v1/signals/export` for CSV or NDJSON downloads up to 50,000 records. `GET /v1/signals/stream` reconnects periodically to check authorization.

For ordinary JSON writes, reuse the same `Idempotency-Key` only with an identical method, URL and payload. The first successful POST response is retained for 24 hours. Telemetry ingestion handles its own deduplication. Credential, pairing, MCP and streaming requests are excluded from the shared response cache.

## Proposal review

Submit `POST /v1/ai/mutations` with `entity_type`, `entity_id`, `operation`, `rationale` and `patch_ops`. Omit the entity ID for `create`. External proposals always require human review. Reviewers send `POST /v1/ai/mutations/{id}/approve` with optional `edited_patch_ops`, or `/reject` with a reason. To undo an approved edit, send `/rollback`. A `409` response reports drift when later changes conflict with the stored snapshot. Inspect the current entity and propose a new edit.

The worker schedules shipped-bet checks at 7, 30 and 90 days. A product lead can run a due check manually via `POST /v1/bets/{id}/outcome-check` with `{"window":"d7"}`, `d30` or `m3`. Repeating an evaluated checkpoint returns its stored result.

## Verification

```sh
pnpm --filter @prodspan/api test
PRODSPAN_TEST_INTEGRATION=true pnpm exec vitest run apps/api/src/integration.test.ts
```

Use a disposable migrated database for integration tests. The suite creates private accounts, exercises PostgreSQL, ClickHouse and Valkey, and checks subject erasure across multiple batches. Enable the ingestion and erasure roles in that test environment. The suite leaves its isolated account and audit history for inspection.
