#!/usr/bin/env bash
# Bootstrap a loopback-only, password-protected Acme instance in separate volumes.
set -euo pipefail
umask 077
. ./infra/secrets.sh
envfile=.env.private-demo
if [[ ${1:-} == init && ! -e $envfile ]]; then
  command -v openssl >/dev/null
  (
    set -C
    prodspan_write_credentials > "$envfile"
  )
fi
prodspan_check_credentials "$envfile"
export PRODSPAN_DEMO=false PRODSPAN_READ_ONLY=false PRODSPAN_ALLOW_SIGNUP=false
export PRODSPAN_BIND=127.0.0.1
export PRODSPAN_WEB_PORT=${PRODSPAN_WEB_PORT:-3030} PRODSPAN_API_PORT=${PRODSPAN_API_PORT:-4030}
export PRODSPAN_ORIGIN="http://localhost:$PRODSPAN_WEB_PORT"
export PRODSPAN_WORKSPACES=01950000-0000-7000-8000-000000000001
prodspan_compose() {
  docker compose --env-file "$envfile" -p prodspan-private -f compose.yaml "$@"
}
if [[ ${1:-} == init ]]; then
  prodspan_compose up --build --wait postgres clickhouse valkey
  prodspan_compose run --rm --build --no-deps migrate node --import tsx packages/db/src/migrate.ts
  prodspan_compose run --rm --no-deps migrate node --import tsx seeds/acme-ai-saas/index.ts
  read -r -s -p 'Choose a password for alex@acme.example (at least 12 characters): ' password
  printf '\n'
  printf '%s' "$password" | prodspan_compose run --rm -T --no-deps migrate node --import tsx seeds/acme-ai-saas/secure-owner.mjs
  unset password
  prodspan_compose up --build --wait
  echo "Sign in as alex@acme.example at $PRODSPAN_ORIGIN"
  exit 0
fi
prodspan_compose "$@"
