#!/usr/bin/env sh
set -eu
# Run from the repository root. Bootstrap is separate from deployment.
umask 077
. ./infra/secrets.sh
envfile=.env.production
if [ "${1:-}" = init ]; then
  test ! -e "$envfile" || { echo "$envfile already exists; refusing to rotate live credentials." >&2; exit 1; }
  domain=${2:?Specify a DNS hostname}
  contact=${3:?Specify a TLS contact email}
  printf '%s\n' "$domain" | grep -Eq '^[a-zA-Z0-9.-]+$'
  printf '%s\n' "$contact" | grep -Eq '^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+$'
  command -v openssl >/dev/null
  demo=false
  if [ -n "${4:-}" ] && [ "$4" != sandbox ]; then echo 'Expected sandbox or no deployment mode.' >&2; exit 1; fi
  if [ "${4:-}" = sandbox ]; then demo=true; fi
  # Do not overwrite existing secrets, even if another init races this run.
  set -C
  {
    printf 'PRODSPAN_DOMAIN=%s\nPRODSPAN_TLS_EMAIL=%s\nPRODSPAN_ORIGIN=https://%s\n' "$domain" "$contact" "$domain"
    printf 'PRODSPAN_DEMO=%s\nPRODSPAN_READ_ONLY=%s\nPRODSPAN_ALLOW_SIGNUP=false\n' "$demo" "$demo"
    printf 'PRODSPAN_ALLOW_UNAUTH_PUBLIC_SANDBOX=%s\n' "$demo"
    prodspan_write_credentials
  } > "$envfile"
  echo "Created $envfile. Store an encrypted backup and configure signup or OIDC before first use."
  exit 0
fi

test -r "$envfile" || { echo "First run infra/production.sh init HOSTNAME EMAIL [sandbox]" >&2; exit 1; }
prodspan_check_credentials "$envfile"
project=$(prodspan_deployment "$envfile")
if [ "${1:-}" = refresh ]; then
  [ "$project" = prodspan-sandbox ] || { echo 'Only a read-only sandbox can be refreshed.' >&2; exit 1; }
  set -- run --rm --no-deps migrate node --import tsx seeds/acme-ai-saas/index.ts --reset
fi
if [ "$project" = prodspan-sandbox ] && grep -Eq '^PRODSPAN_ARTIFACT_S3_ENDPOINT=.+' "$envfile"; then
  set -- -f infra/compose.s3-demo.yaml "$@"
fi
if grep -Eq '^PRODSPAN_CH_BACKUP_ENDPOINT=.+' "$envfile"; then
  set -- -f infra/compose.native-backup.yaml "$@"
fi
exec docker compose --env-file "$envfile" -p "$project" -f compose.yaml -f compose.production.yaml "$@"
