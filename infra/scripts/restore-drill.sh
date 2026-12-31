#!/usr/bin/env bash
# The recovery drill never connects to the live deployment. Its isolated
# Compose project has no published ports. Only the backup mount is shared.
set -euo pipefail
umask 077
: "${BACKUP_DIR:?Set a private, absolute backup directory on the Docker host}"
: "${BACKUP_IDENTITY:?Set the path to an age identity file on the Docker host}"
id=${1:?Specify an archive ID in YYYYMMDDTHHMMSSZ format}
if [[ $id == latest ]]; then
  id=$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | \
    grep -E '^[0-9]{8}T[0-9]{6}Z$' | LC_ALL=C sort | tail -1)
fi
[[ $BACKUP_DIR == /* && $BACKUP_IDENTITY == /* && $id =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
export BACKUP_READ_ONLY=true
project=prodspan-drill-$(openssl rand -hex 12)
compose=(docker)
if [[ -n ${DOCKER_CONTEXT:-} ]]; then compose+=(--context "$DOCKER_CONTEXT"); fi
compose+=(compose --env-file /dev/null -p "$project" -f compose.yaml -f infra/compose.backup.yaml -f infra/compose.drill.yaml)
if [[ ${BACKUP_USE_NATIVE:-false} == true ]]; then
  compose+=(-f infra/compose.native-backup.yaml)
fi
if [[ -n ${PRODSPAN_SUBNET_PREFIX:-} ]]; then
  compose+=(-f infra/compose.small-networks.yaml)
fi
cleanup() {
  "${compose[@]}" down -v
}
trap cleanup EXIT
"${compose[@]}" up --build --wait --wait-timeout 120 postgres clickhouse
"${compose[@]}" run --build --rm -T --no-deps \
  -v "$BACKUP_IDENTITY:/run/backup-identity:ro" backup drill "$id"
