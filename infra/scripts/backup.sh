#!/usr/bin/env bash
# Run in the checkout of a live production.sh deployment.
set -euo pipefail
umask 077
. ./infra/secrets.sh
prodspan_check_credentials .env.production
project=$(prodspan_deployment .env.production)
: "${BACKUP_DIR:?Set a private, absolute backup directory on the Docker host}"
: "${BACKUP_PUBKEY:?Set an age recipient public key}"
[[ $BACKUP_DIR == /* ]]
export BACKUP_READ_ONLY=false
id=$(date -u +%Y%m%dT%H%M%SZ)
docker compose -p "$project" --env-file .env.production \
  -f compose.yaml -f infra/compose.backup.yaml run --build --rm -T --no-deps backup save "$id"
if [[ -n ${BACKUP_S3_PREFIX:-} ]]; then
  [[ $BACKUP_S3_PREFIX == s3://* && -d "$BACKUP_DIR/$id" ]]
  aws s3 cp --only-show-errors --recursive "$BACKUP_DIR/$id/" "${BACKUP_S3_PREFIX%/}/$id/"
fi
