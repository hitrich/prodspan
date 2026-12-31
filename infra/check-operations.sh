#!/usr/bin/env bash
set -euo pipefail
. ./infra/docker/backup/native-s3.sh
. ./infra/secrets.sh

dest=https://backups.example.org/private/prodspan
first=20261229T120000Z
next=20261230T120000Z
full=$(native_sql save "$dest/" "$first")
delta=$(native_sql save "$dest" "$next" "$first")
restore=$(native_sql restore "$dest" "$next")
[[ $full == "BACKUP DATABASE prodspan TO S3('$dest/$first/', '', '')" ]]
[[ $delta == "BACKUP DATABASE prodspan TO S3('$dest/$next/', '', '') SETTINGS base_backup=S3('$dest/$first/', '', '')" ]]
[[ $restore == "RESTORE DATABASE prodspan FROM S3('$dest/$next/', '', '')" ]]
for invalid in "http://bucket.example/prod" "https://name:password@bucket.example/prod" "$dest/../other" "$dest'x"; do
  if native_sql save "$invalid" "$first" 2>/dev/null; then exit 1; fi
done
if native_sql save "$dest" "$first" "$next" 2>/dev/null; then exit 1; fi
if native_sql save "$dest" "$first" "invalid" 2>/dev/null; then exit 1; fi

envfile=$(mktemp)
trap 'rm -f "$envfile"' EXIT
printf 'PRODSPAN_DEMO=false\n' > "$envfile"
[[ $(prodspan_deployment "$envfile") == prodspan-production ]]
printf 'PRODSPAN_DEMO=true\nPRODSPAN_READ_ONLY=true\n' > "$envfile"
if (prodspan_deployment "$envfile" 2>/dev/null); then exit 1; fi
printf 'PRODSPAN_ALLOW_UNAUTH_PUBLIC_SANDBOX=true\n' >> "$envfile"
[[ $(prodspan_deployment "$envfile") == prodspan-sandbox ]]
printf 'export PRODSPAN_READ_ONLY=false\n' >> "$envfile"
if (prodspan_deployment "$envfile" 2>/dev/null); then exit 1; fi
