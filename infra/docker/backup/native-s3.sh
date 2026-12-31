#!/usr/bin/env bash
# Sourced by archive.sh. Endpoints and archive IDs are the only rendered data.
# ClickHouse supplies the credentials from its endpoint-scoped configuration.
native_sql() {
  local operation=$1 endpoint=${2%/} id=$3 base=${4:-}
  local archive='^[0-9]{8}T[0-9]{6}Z$'
  local uri='^https://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]{1,5})?(/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$'
  if [[ ! $id =~ $archive || ! $endpoint =~ $uri || $endpoint == *..* ]]; then
    echo "Invalid HTTPS backup prefix or archive ID" >&2
    return 2
  fi
  if [[ $operation == restore && -z $base ]]; then
    printf "RESTORE DATABASE prodspan FROM S3('%s/%s/', '', '')\n" "$endpoint" "$id"
    return
  fi
  [[ $operation == save ]] || return 2
  if [[ -n $base && ( ! $base =~ $archive || ! $base < $id ) ]]; then
    echo "The incremental base must be a previous archive" >&2
    return 2
  fi
  printf "BACKUP DATABASE prodspan TO S3('%s/%s/', '', '')" "$endpoint" "$id"
  if [[ -n $base ]]; then
    printf " SETTINGS base_backup=S3('%s/%s/', '', '')" "$endpoint" "$base"
  fi
  printf '\n'
}

native_save() {
  local endpoint=$1 id=$2 stamp base='' query status
  # One full per UTC ISO week. Later runs refer directly to that full, never
  # to a long chain of daily deltas. Losing local state forces a fresh full.
  stamp="/backups/.base-$(printf '%s' "${endpoint%/}" | sha256sum | cut -c1-16)-$(date -u +%G%V)"
  if [[ -f $stamp ]]; then read -r base < "$stamp"; fi
  query=$(native_sql save "$endpoint" "$id" "$base") || return
  status=$(ch "$query") || return
  [[ $status == *$'\tBACKUP_CREATED' ]] || { echo 'Native backup failed' >&2; return 1; }
  if [[ -z $base ]]; then
    printf '%s\n' "$id" > "$stamp.$id" || return
    mv "$stamp.$id" "$stamp" || return
    echo "Native ClickHouse full backup $id ready"
  else
    echo "Native ClickHouse backup $id ready with base $base"
  fi
}

native_restore() {
  local query status
  query=$(native_sql restore "$1" "$2") || return
  status=$(ch "$query") || return
  [[ $status == *$'\tRESTORED' ]] || { echo 'Native restore failed' >&2; return 1; }
}
