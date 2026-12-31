# Run ProdSpan

## Private demo

From the repository root, run `docker compose up --build --wait`. Open [the command center](http://localhost:3000/overview). The owner is signed in automatically to a writable synthetic workspace. Web and API bind only to the host loopback interface. Keep this instance private.

A one-shot migration job creates both stores, then seeds the Acme workspace on first start. The six long-running services are PostgreSQL 17 with pgvector, ClickHouse 24.8, Valkey 8, API, worker and web. Their configured limits total 4,288 MiB. The migration job has a separate 384 MiB startup limit. Measurements vary with traffic and the host. `docker compose stats --no-stream` shows the actual usage.

Fresh installations use `pgvector/pgvector:0.8.7-pg17`. Before reusing a PostgreSQL volume, check the installed extension with `SELECT extversion FROM pg_extension WHERE extname='vector'`. For volumes using a newer extension, set `PRODSPAN_POSTGRES_IMAGE` to the compatible image used by the installation. Preserve the same image for recovery drills. An image change alone does not update the installed extension.

Use `docker compose down` to stop while retaining the named volumes. To refresh **only the demo workspace**, run the command below. This removes all changes made to the synthetic Acme tenant. Keep that tenant separate from real data.

```sh
docker compose run --rm --no-deps migrate node --import tsx seeds/acme-ai-saas/index.ts --reset
```

### Test your own provider privately

The default demo does not supply a vault key. Do not put provider credentials in an anonymous workspace. For a **password-protected local instance** with separate data volumes, first run `./infra/private-demo.sh init` from a terminal. Choose a unique password, then sign in at [localhost:3030](http://localhost:3030) as `alex@acme.example`. The launcher generates a private `.env.private-demo` with per-instance database, vault and signing keys. The password goes through standard input once and only its Argon2id hash is stored. Both demo auto-login and account signup are disabled. Use this launcher only on the local machine. Use HTTPS in production.

Run `./infra/private-demo.sh down` to stop or `./infra/private-demo.sh up --wait` to resume. Keep the credential file private and preserve it with the deployment. Do not replace the password of an existing instance by rerunning initialization. New releases can be built with `./infra/private-demo.sh up --build --wait`.

### Optional crawler

```sh
ENABLE_PLAYWRIGHT=true docker compose --profile crawler up --build --wait
```

The proxy and renderer raise the long-running limits to 5,184 MiB. The proxy resolves and validates destinations. The renderer receives immutable markup over a private network with no direct path to the internet. Its browser runs offline with page scripts disabled. Captures are optional. When disabled, the renderer rejects capture requests. The seed uses reserved example domains and paused sources, so a fresh deployment does not crawl them.

### Custom networks and remote Docker

All source and configuration files are copied at build time. The default stack has no client-side bind mounts. On hosts that have exhausted Docker's default address pools, choose a free RFC1918 /24 per project and add the network overlay **on the first start and every subsequent command**. The overlay uses six /28s within the selected range.

```sh
PRODSPAN_SUBNET_PREFIX=172.16.247 docker compose -f compose.yaml -f infra/compose.small-networks.yaml up --build --wait
```

With a remote Docker daemon, loopback refers to the daemon host. Prefer an SSH tunnel for private demos. If the UI uses a non-default origin, set `PRODSPAN_ORIGIN` to that exact browser origin. Do not expose a writable demo on an untrusted network.

## Native development

Run the services and clients on the same machine. The development overlay adds three database ports bound to 127.0.0.1. The shell file uses development credentials and matches this overlay.

```sh
corepack enable
pnpm install --frozen-lockfile
docker compose -f compose.yaml -f compose.dev.yaml up --build --wait postgres clickhouse valkey
. infra/dev-env.sh
pnpm db:migrate
pnpm exec tsx packages/db/src/doctor.ts
pnpm db:verify
pnpm seed:acme
pnpm seed:verify
pnpm dev
```

For another instance, give Compose a unique project name with `-p` and export `PRODSPAN_PG_PORT`, `PRODSPAN_CH_PORT` and `PRODSPAN_VALKEY_PORT` before both starting the containers and sourcing the shell file. The defaults are 15434, 18124 and 16380. Do not source the development file when deploying production.

### Verification

- `pnpm exec tsx packages/db/src/doctor.ts` checks runtime connectivity, PostgreSQL extensions and tenant policies, ClickHouse reader limits and Valkey persistence and memory headroom. The queue check requires permission to read Valkey's memory and persistence metadata.
- `pnpm db:verify` checks 38 business tables, 37 forced RLS policies, fail-closed pooling, cross-tenant foreign keys, append-only audit records, ledger provenance, authenticated ClickHouse roles, four materialized views and actor erasure. PostgreSQL probes roll back. ClickHouse probes write under a new random identifier and remove their rows in a final cleanup.
- `pnpm seed:verify` expects a fresh fixture. It checks counts, real artifact reads, normalized vector matches, issue evidence, pricing exposure, funnel drop-off, eval pass rates, gross margin and retries. Six query benchmarks include client round trips and enforce their p95 budgets after warmup. Run before importing other data or enabling live traffic.
- `pnpm exec tsx packages/db/src/plan-benchmark.ts` checks filtered Explorer histograms, five facet groups and rows, the surface grid, linked evidence and traces, churn correlation, and margin rollups. It checks returned data and enforces p95 budgets of 85, 45, 65, 95 and 30 ms respectively over 30 warm samples. It runs on Acme's 120,000 events. The one-million-row gate below is separate.
- `pnpm exec tsx packages/db/src/benchmark.ts` runs an optional, **isolated demo only**, one-million-row SQL benchmark. It plans a UTC hour-aligned 30-day window, validates that all 60 histogram bins and facets include exactly one million observations, and compares the first page with a full-range sort. The benchmark reports separate Explorer and Command Center latencies. It measures SQL performance, excluding HTTP API and browser rendering. It cleans up its random workspace on completion. Do not run concurrent builds or load tests during latency measurement.
- `docker compose --profile crawler config --format json | node infra/check-resources.mjs` checks resource limits and isolation in the generated configuration.
- `PRODSPAN_DB_DEBUG=true` enables ClickHouse diagnostics for local debugging only. Error bodies may contain parts of records or SQL.

### Migrations and data boundaries

Migration files are immutable once applied. Add a new numbered file under `packages/db/migrations/postgres` or `packages/db/migrations/clickhouse`. PostgreSQL changes and version tracking use a single transaction per file. Use idempotent ClickHouse statements with a terminator at the end of each statement line. A PostgreSQL advisory lock serializes operations across the two engines. The ClickHouse and PostgreSQL commits are independent. An interruption during demo refresh can leave the analytics fixture incomplete. Repeat the demo refresh to rebuild it.

Use `withWorkspace` for tenant SQL. Always filter ClickHouse by a bound `workspace_id` and exclude deleted signals. The read-only profile limits allowed operations and resource use. It cannot enforce the workspace predicate for a shared database login. The API must derive the workspace from its authenticated principal. The ingest role can insert into raw data tables. A separate API telemetry role can insert only into the eval trace table. Erasure can delete rows and change only the visibility bit on raw tables. It leaves aggregate statistics without row-level actor identifiers. Rebuild aggregates from raw events if historical counts must also change. Lightweight deletion hides raw rows first. The erasure path then queues asynchronous part rewrites.

## Production on a single host

Use an independent host, TLS hostname and newly initialized project. The production overlay removes direct HTTP ports, adds Caddy on 80 and 443, and streams WebSocket, SSE and MCP routes directly to the API. Secrets live in a mode-0600 environment file on the operator's machine. Preserve an encrypted backup of that file separately from the database backups.

```sh
./infra/production.sh init product.example.org ops@example.org
# Configure identity and signup policy in .env.production before starting.
./infra/production.sh up --build --wait
./infra/production.sh ps
```

The generated production file sets `PRODSPAN_DEMO=false` and disables signup. To create the first user, temporarily enable `PRODSPAN_ALLOW_SIGNUP=true` on a private origin. Register the owner, turn signup off and rerun `./infra/production.sh up --wait`. For OIDC set `PRODSPAN_OIDC_ISSUER`, `PRODSPAN_OIDC_CLIENT_ID` and `PRODSPAN_OIDC_CLIENT_SECRET`. The callback URI is the public origin plus `/v1/auth/oidc/callback`. New identity provisioning follows the same signup policy. Browser session cookies require HTTPS.

Set `PRODSPAN_WORKSPACES` to the comma-separated workspace UUIDs for scheduled tasks. Add permitted AI runtime endpoints explicitly to `AI_LOCAL_ENDPOINT_ALLOWLIST`. A container's loopback address refers to itself. Keep local model access separate from the crawler network policy. Do not commit secrets or expose database ports. For production migration and backup jobs, use a separate privileged identity. Keep `DATABASE_ADMIN_URL` and `CLICKHOUSE_ADMIN_PASSWORD` off the API and worker.

Changing a generated password in an environment file does not rotate the corresponding database role. Coordinate the database update first. Preserve the vault key and its key ID or existing encrypted provider credentials will be unreadable. Back up PostgreSQL, ClickHouse, the artifacts volume and encryption keys. Test a restore into an independent project before changing the running stack.

### Artifact storage

The API, worker and seed write to the same named volume in Compose. Native development defaults to `.prodspan/artifacts` at the repository root. Set `ARTIFACT_DIR` to a shared absolute path when overriding this. Local files use `<workspace-id>/<sha256>`. New writes require an atomic hard link within one filesystem. Reads verify the content digest.

For S3 or MinIO, create a private bucket. Supply `PRODSPAN_ARTIFACT_S3_ENDPOINT` as an HTTPS service endpoint without the bucket name, plus `PRODSPAN_ARTIFACT_S3_REGION`, `PRODSPAN_ARTIFACT_S3_BUCKET`, `PRODSPAN_ARTIFACT_S3_ACCESS_KEY_ID` and `PRODSPAN_ARTIFACT_S3_SECRET_ACCESS_KEY`. Temporary credentials can include `PRODSPAN_ARTIFACT_S3_SESSION_TOKEN`. Use the deployment environment file or the Kubernetes API and worker Secrets. Objects use path-style requests to `<bucket>/<workspace-id>/sha256/<first-two-hex-chars>/<sha256>`. Grant GetObject and conditional PutObject. Keep bucket versioning, retention and offsite backups separate from the local archive. Before switching a populated installation, copy each existing file to its remote key and validate its digest.

The normal migration network has no internet route. If a private demo needs remote object storage while seeding, add `-f infra/compose.s3-demo.yaml` after `-f compose.yaml`. Keep public demos on isolated storage. The production launcher adds the overlay when a public sandbox has an explicit S3 endpoint.

### Encrypted backups and recovery drills

The [backup launcher](scripts/backup.sh) runs against the single-host production project. On the Docker host, prepare an empty directory outside the checkout, owned by UID 1000 and writable only by that account. Set `BACKUP_DIR` to its absolute path and `BACKUP_PUBKEY` to an age public recipient. Keep the corresponding private key off the live host. Run `./infra/scripts/backup.sh`. It streams a PostgreSQL custom dump, ClickHouse DDL and Native table data, artifact files and checksums through age. Only a complete archive gets its final UTC directory name. If you explicitly set `BACKUP_S3_PREFIX` to an S3 destination, the host AWS CLI also uploads the encrypted directory. Configure retention at the destination.

These are full logical backups. Each store captures its own point in time. Pause ingestion and scheduled writes before a backup that needs exact cross-store consistency. Preserve the production environment file and any queued Valkey jobs separately. Treat all backups as sensitive even after an erasure request.

On a separate recovery host, copy a recent encrypted archive, set `BACKUP_DIR` and set `BACKUP_IDENTITY` to the absolute path of an age key file readable only by UID 1000. Run `./infra/scripts/restore-drill.sh 20261229T222840Z` with your archive ID, or use `latest` for the most recent local archive on Linux. The drill checks encrypted file digests, extracts artifacts to an empty private volume and verifies every file against its encrypted manifest. It restores both databases in a fresh Compose project and checks all public PostgreSQL and seven ClickHouse table counts. Older archives retain their original eleven count checks. The checks exclude the oldest 15 days of each ClickHouse retention window so that compaction cannot invalidate a weekly drill. Use an archive less than two weeks old. The drill removes only its temporary containers and volumes on exit.

The [systemd units](systemd) schedule daily backups and weekly drills. Use the matching service and timer on each host. Adapt the account and checkout path before installing the units, provide the listed environment variables in the referenced mode-0600 environment files, and monitor both services for failed runs. The recovery host needs a local copy of the archive.

### Incremental ClickHouse backups on S3

To retain a second, native ClickHouse copy, add these settings to `.env.production` before starting or rebuilding the deployment.

| Setting | Value |
| --- | --- |
| `PRODSPAN_CH_BACKUP_ENDPOINT` | A dedicated private HTTPS prefix such as `https://example-bucket.s3.eu-west-1.amazonaws.com/prodspan/ch/` |
| `PRODSPAN_CH_BACKUP_ACCESS_KEY_ID` | Backup service identity scoped to the prefix |
| `PRODSPAN_CH_BACKUP_SECRET_ACCESS_KEY` | Its secret key |

Run `./infra/production.sh up --build --wait` to activate the dedicated ClickHouse egress network. The ClickHouse server resolves credentials from its endpoint configuration. No secret keys enter the generated SQL. Require server-side encryption and private bucket access because native backups use the bucket's encryption settings. Keep the native prefix separate from the encrypted archive upload destination.

The regular backup command creates a full native backup on its first run each ISO week in UTC. Later runs use that full as the base for [incremental backups](https://clickhouse.com/docs/concepts/features/backup-restore/overview). Retain each full until all dependent backups have expired. Preserve hidden `.base-*` files in `BACKUP_DIR` to continue the current week. A missing file causes a fresh full backup. A native backup failure returns a nonzero exit code while preserving the independent local age archive.

For a native recovery drill, set the three settings above on a separate recovery host with credentials restricted to reading the backup prefix. Use the matching local encrypted archive for the PostgreSQL dump, artifacts and count manifest. Run `BACKUP_USE_NATIVE=true ./infra/scripts/restore-drill.sh 20261230T120000Z` with the actual archive ID. Omit the flag to use only the encrypted archive. Both modes refuse an initialized database or populated artifact target.

### Public read-only sandbox

Run `./infra/production.sh init demo.example.org ops@example.org sandbox` in a **separate checkout, on a separate host or Docker context**. This creates project `prodspan-sandbox` with `PRODSPAN_DEMO=true`, `PRODSPAN_READ_ONLY=true` and `PRODSPAN_ALLOW_UNAUTH_PUBLIC_SANDBOX=true`. Existing public demos need explicit consent in their environment file and a new isolated sandbox project. Keep all provider credentials out of this sandbox. After `./infra/production.sh up --build --wait`, run `./infra/production.sh exec -T api node --input-type=module < infra/smoke-sandbox.mjs`. The optional [hourly cron entry](docker/sandbox.cron) calls `./infra/production.sh refresh`. Update the checkout location before installing it. Refresh replaces the fixture in place and analytics can be temporarily incomplete during that operation.

## Kubernetes with external storage

The [chart](helm/prodspan) assumes a dedicated namespace, pre-provisioned PostgreSQL 17 with pgvector, ClickHouse 24.8, Valkey with AOF and no eviction, and an RWX storage class or existing shared claim. The bundled ClickHouse roles and resource profiles are under [infra/docker/clickhouse](docker/clickhouse). Deploy one release per namespace. The web image's API rewrite expects a Service named `api`.

Provision Secrets before installation. Each key listed below is an environment variable.

| Secret | Required configuration |
| --- | --- |
| `prodspan-migration` | `DATABASE_ADMIN_URL`, `DATABASE_URL`, `CLICKHOUSE_URL`, `CLICKHOUSE_ADMIN_PASSWORD` |
| `prodspan-api` | `DATABASE_URL`, `CLICKHOUSE_URL`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_EVAL_PASSWORD`, `CLICKHOUSE_ERASE_PASSWORD`, `REDIS_URL`, `PRODSPAN_VAULT_KEY`, `PRODSPAN_SESSION_SECRET`, identity settings |
| `prodspan-worker` | `DATABASE_URL`, `CLICKHOUSE_URL`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_INGEST_PASSWORD`, `REDIS_URL`, `PRODSPAN_VAULT_KEY`, `PRODSPAN_WORKSPACES` |
| `prodspan-crawler` | `CRAWLER_RPC_SECRET` when the crawler is enabled |

Runtime PostgreSQL URLs must use the restricted `prodspan_app` role. If the database operator manages this login and password separately, set `PRODSPAN_MANAGED_DATABASE=true` on the migration Job's Secret. The migration identity must be able to install extensions, create the schema and own the narrow security-definer login lookups with the necessary RLS bypass. For optional External Secrets Operator integration, set `externalSecrets.enabled=true`, configure the store and use one object per runtime role. Provision the migration Secret separately because the hook runs before chart-managed resources.

```sh
helm lint --strict infra/helm/prodspan
helm template prodspan infra/helm/prodspan --set crawler.enabled=true,crawler.visual=true
helm upgrade --install prodspan infra/helm/prodspan --namespace prodspan \
  --set host=product.example.org --set registry=ghcr.io/your-org --set tag=1.0.0 --wait
```

Use an image tag actually built and published by your operator. Tags beginning with `desktop-` skip image and chart publication. The server release workflow scans the native image before publication, builds amd64 and arm64 variants with SBOM and provenance, and packages the matching chart under `oci://ghcr.io/<owner>/charts/prodspan`. Manual workflow dispatch builds without pushing. The chart enables autoscaling and a disruption budget for web. Keep the API on one replica while the live agent bridge uses process-local dispatch. Worker readiness uses `/healthz` on port 4001. For remote artifact storage, set `artifacts.s3=true` to omit the shared volume and require S3 configuration in both Secrets. Enforce private database access at your storage provider or cluster firewall. Protect ingress with managed TLS and configure the referenced certificate Secret.

## Fly and Railway

The [hosting guide](hosting.md) covers both deployment layouts. Run `python3 infra/check-deployments.py` from the repository root with Python 3.11 or newer and Bash to check service targets, health paths, read-only sandbox guards and native backup SQL generation.
