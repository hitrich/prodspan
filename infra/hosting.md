# Deploying ProdSpan on hosted platforms

The hosted web image runs Next.js on loopback behind Caddy. Only Caddy listens on the platform's externally routed port. The private API receives HTTP, WebSocket, webhook and streaming requests from Caddy. Use the provider's TLS termination and a single HTTPS origin. Keep database, worker, migration and API ports private. The crawler is optional and remains disabled in these templates.

Provision the runtime and migration credentials from the [Kubernetes Secret table](README.md#kubernetes-with-external-storage). The table lists ordinary environment variables and works for both providers. Set both runtime services to production with `PRODSPAN_DEMO=false`, `PRODSPAN_TELEMETRY=false`, `PRODSPAN_ORIGIN=https://<public-host>`, `PRODSPAN_ARTIFACT_STORAGE=s3`, and the [object storage settings](README.md#artifact-storage) for a shared private bucket. Keep the same vault key on both. Use a separate migration identity. Disable signup after securely creating the first owner.

## Fly

1. Create three apps in the same private Fly network. Use the [Fly configuration reference](https://docs.fly.io/reference/configuration) when adapting the three files under `infra/fly`. Replace all example app names, origins and the private API address. Choose one region close to the databases.
2. Configure PostgreSQL 17 with pgvector 0.8 or newer, ClickHouse with the restricted roles in `infra/docker/clickhouse` and persistent Valkey with no eviction. Run `pnpm db:migrate` from a controlled job that can reach those private endpoints. Keep the migration secrets out of the three app environments.
3. Set private app secrets in Fly. The API binds to the private IPv6 network. The web gateway uses `<api-app>.internal:4000`. Deploy from the repository root. Keep the API on one Machine while agent bridge dispatch is process-local.

```sh
fly deploy -c infra/fly/fly.api.toml --ha=false
fly deploy -c infra/fly/fly.worker.toml --ha=false
fly deploy -c infra/fly/fly.web.toml
```

## Railway

Create a private project and attach each service to the same repository revision using the repository root as build context. Select its [configuration file](https://docs.railway.com/config-as-code/reference) relative to that root. The provider stores the project topology, service variables and volume mounts. These files can also serve as the source for an operator-published Railway template.

| Service | Config under `infra/railway` | Required service-specific settings |
| --- | --- | --- |
| postgres | `postgres.json` | Mount `/var/lib/postgresql/data`, set `POSTGRES_DB=prodspan`, `POSTGRES_USER=prodspan_admin` and a unique `POSTGRES_PASSWORD` |
| clickhouse | `clickhouse.json` | Mount `/var/lib/clickhouse`, set `CLICKHOUSE_SKIP_USER_SETUP=1` and the five `CLICKHOUSE_*_PASSWORD` variables defined in `compose.yaml`. Allocate at least 2 GiB. |
| valkey | `valkey.json` | Mount `/data`, set a unique `VALKEY_PASSWORD` and allocate at least 256 MiB |
| migrate | `migrate.json` | Set build argument `PRODSPAN_IMAGE_TARGET=api` and migration credentials only |
| api | `api.json` | Set `PRODSPAN_IMAGE_TARGET=api`, `HOST=::`, `PORT=4000` and API credentials |
| worker | `worker.json` | Set `PRODSPAN_IMAGE_TARGET=worker`, `PORT=4001`, `WORKER_HEALTH_PORT=4001` and worker credentials |
| web | `railway.json` | Set `PRODSPAN_IMAGE_TARGET=hosted-web`, `PORT=8080` and `PRODSPAN_API_UPSTREAM=api.railway.internal:4000` |

Use Railway's private service addresses on PostgreSQL 5432, ClickHouse HTTP 8123 and Valkey 6379. Allow the stores to start before running the one-shot migration. A successful migration exits with code zero. Start the API and worker next, then expose web on the configured public HTTPS domain. Re-run the migration before each runtime upgrade.

After either deployment, verify `/readyz` and `/overview` through the public origin. Sign in, open Explorer and confirm that the worker health probe succeeds on its internal port. Before onboarding any customer workspace, complete a backup and an isolated restore drill using the provider's managed backups or the documented recovery procedure.
