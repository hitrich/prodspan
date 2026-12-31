# Sourced by deployment launchers. Never execute this file to print secrets.
prodspan_secret_names='POSTGRES_PASSWORD POSTGRES_APP_PASSWORD CLICKHOUSE_ADMIN_PASSWORD CLICKHOUSE_READONLY_PASSWORD CLICKHOUSE_EVAL_PASSWORD CLICKHOUSE_INGEST_PASSWORD CLICKHOUSE_ERASE_PASSWORD VALKEY_PASSWORD PRODSPAN_SESSION_SECRET CRAWLER_RPC_SECRET'
prodspan_write_credentials() {
  for key in $prodspan_secret_names; do
    value=$(openssl rand -hex 32)
    printf '%s=%s\n' "$key" "$value"
  done
  value=$(openssl rand -base64 32)
  printf 'PRODSPAN_VAULT_KEY=%s\n' "$value"
}
prodspan_check_credentials() {
  test -r "$1" || { echo "Missing $1" >&2; exit 1; }
  for key in $prodspan_secret_names PRODSPAN_VAULT_KEY; do
    grep -Eq "^${key}=.{32,}$" "$1" || { echo "Missing $key" >&2; exit 1; }
    unset "$key"
  done
  # Compose gives the invoking environment precedence over --env-file.
  unset PRODSPAN_DEMO PRODSPAN_READ_ONLY PRODSPAN_ALLOW_SIGNUP PRODSPAN_ORIGIN PRODSPAN_BIND
  unset PRODSPAN_ALLOW_UNAUTH_PUBLIC_SANDBOX
  unset PRODSPAN_CH_BACKUP_ENDPOINT PRODSPAN_CH_BACKUP_ACCESS_KEY_ID PRODSPAN_CH_BACKUP_SECRET_ACCESS_KEY
}

prodspan_deployment() {
  # Reject ambiguous declarations before Compose applies last-value-wins.
  for key in PRODSPAN_DEMO PRODSPAN_READ_ONLY PRODSPAN_ALLOW_UNAUTH_PUBLIC_SANDBOX; do
    if [ "$(grep -Ec "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" "$1" || true)" -gt 1 ]; then
      echo "Duplicate setting for $key" >&2
      exit 1
    fi
  done
  if grep -qx 'PRODSPAN_DEMO=true' "$1"; then
    if ! grep -qx 'PRODSPAN_READ_ONLY=true' "$1" || ! grep -qx 'PRODSPAN_ALLOW_UNAUTH_PUBLIC_SANDBOX=true' "$1"; then
      echo 'A sandbox requires read-only mode and explicit public sandbox consent.' >&2
      exit 1
    fi
    printf '%s\n' prodspan-sandbox
  elif grep -qx 'PRODSPAN_DEMO=false' "$1"; then
    printf '%s\n' prodspan-production
  else
    echo 'Set PRODSPAN_DEMO explicitly.' >&2
    exit 1
  fi
}
