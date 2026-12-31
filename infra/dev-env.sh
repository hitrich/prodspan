#!/usr/bin/env sh
# Source this file in a local shell only, for Compose + native Node development.
export DATABASE_ADMIN_URL="postgresql://prodspan_admin:${POSTGRES_PASSWORD:-devAdminOnly}@127.0.0.1:${PRODSPAN_PG_PORT:-15434}/prodspan"
export DATABASE_URL="postgresql://prodspan_app:${POSTGRES_APP_PASSWORD:-devRuntimeOnly}@127.0.0.1:${PRODSPAN_PG_PORT:-15434}/prodspan"
export CLICKHOUSE_URL="http://127.0.0.1:${PRODSPAN_CH_PORT:-18124}"
export CLICKHOUSE_ADMIN_PASSWORD="${CLICKHOUSE_ADMIN_PASSWORD:-devMigrateOnly}"
export CLICKHOUSE_USER=prodspan_query_ro
export CLICKHOUSE_PASSWORD="${CLICKHOUSE_READONLY_PASSWORD:-devReadOnly}"
export CLICKHOUSE_INGEST_PASSWORD="${CLICKHOUSE_INGEST_PASSWORD:-devIngestOnly}"
export CLICKHOUSE_EVAL_PASSWORD="${CLICKHOUSE_EVAL_PASSWORD:-devEvalOnly}"
export CLICKHOUSE_ERASE_PASSWORD="${CLICKHOUSE_ERASE_PASSWORD:-devEraseOnly}"
export REDIS_URL="redis://:${VALKEY_PASSWORD:-devQueueOnly}@127.0.0.1:${PRODSPAN_VALKEY_PORT:-16380}"
export PRODSPAN_DEMO="${PRODSPAN_DEMO:-true}"
export PRODSPAN_ORIGIN="${PRODSPAN_ORIGIN:-http://localhost:3000}"
export API_URL="${API_URL:-http://127.0.0.1:4000}"
