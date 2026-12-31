#!/usr/bin/env bash
set -euo pipefail
umask 077
. /usr/local/bin/native-s3.sh
operation=${1:?Expected save or drill}
id=${2:?Missing UTC archive ID}
[[ $id =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || exit 2

tables=(schema_migrations product_signals ai_eval_traces surface_metrics_1m surface_metrics_1h signal_facets_1h ai_eval_rollups_1h)
views=(surface_metrics_1m_mv surface_metrics_1h_mv signal_facets_1h_mv ai_eval_rollups_1h_mv)

ch_request() {
  curl -fsS --max-time 3600 --data-binary @- \
    --config <(printf 'header = "X-ClickHouse-Key: %s"\n' "$CLICKHOUSE_ADMIN_PASSWORD") \
    --header 'X-ClickHouse-User: prodspan_admin' "http://clickhouse:8123/?wait_end_of_query=1${1:-}"
}
ch() { printf '%s\n' "$1" | ch_request; }
pg() { psql -XAtq -v ON_ERROR_STOP=1 -c "$1"; }
counts() {
  local table value expr filter pg_tables
  local date="toDateTime('${id:0:4}-${id:4:2}-${id:6:2} 00:00:00','UTC')"
  if [[ ${1:-} == legacy ]]; then
    pg_tables='workspaces product_surfaces clustered_issues strategic_bets'
  else
    pg_tables=$(pg "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename COLLATE \"C\"")
  fi
  for table in $pg_tables; do
    [[ $table =~ ^[a-z_][a-z_0-9]*$ ]] || exit 2
    value=$(pg "SELECT count(*) FROM public.\"$table\"")
    printf 'pg.%s %s\n' "$table" "$value"
  done
  for table in "${tables[@]}"; do
    # MergeTree compaction changes physical row counts. Compare logical event
    # totals over the retention window with two weeks of headroom for drills.
    expr='count()'
    filter=''
    case "$table" in
      product_signals) filter="WHERE timestamp >= $date - INTERVAL 350 DAY" ;;
      ai_eval_traces) filter="WHERE timestamp >= $date - INTERVAL 165 DAY" ;;
      surface_metrics_1m) expr='sum(signal_count)'; filter="WHERE bucket_1m >= $date - INTERVAL 15 DAY" ;;
      surface_metrics_1h) expr='sum(signal_count)'; filter="WHERE bucket_1h >= $date - INTERVAL 715 DAY" ;;
      signal_facets_1h) expr='sum(signal_count)'; filter="WHERE bucket_1h >= $date - INTERVAL 75 DAY" ;;
      ai_eval_rollups_1h) expr='sum(trace_count)'; filter="WHERE bucket_1h >= $date - INTERVAL 350 DAY" ;;
    esac
    value=$(ch "SELECT $expr FROM prodspan.$table $filter")
    printf 'ch.%s %s\n' "$table" "$value"
  done
}
encrypt() { age -r "$BACKUP_PUBKEY" -o "$1.age"; }
decrypt() { age -d -i /run/backup-identity "$1.age"; }
save() {
  : "${BACKUP_PUBKEY:?Supply an age recipient}"
  mkdir "/backups/$id.partial"
  cd "/backups/$id.partial"
  counts | encrypt before
  (cd /artifacts && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum) | encrypt files
  pg_dump --format=custom --no-owner | encrypt postgres.dump
  # Restore materialized views only after their target data has been restored.
  # This preserves the stored aggregation states without counting events twice.
  for name in "${tables[@]}" "${views[@]}"; do
    ch "SHOW CREATE TABLE prodspan.$name FORMAT TSVRaw" | encrypt "$name.sql"
  done
  for table in "${tables[@]}"; do
    ch "SELECT * FROM prodspan.$table FORMAT Native" | gzip -1 | encrypt "$table.native.gz"
  done
  tar -czf - -C /artifacts . | encrypt artifacts.tar.gz
  local native_result=0
  if [[ -n ${PRODSPAN_CH_BACKUP_ENDPOINT:-} ]]; then
    native_save "$PRODSPAN_CH_BACKUP_ENDPOINT" "$id" || native_result=$?
  fi
  counts | encrypt after
  sha256sum ./*.age | encrypt checksums
  cd /backups
  mv -T "$id.partial" "$id"
  echo "Encrypted archive $id ready"
  return "$native_result"
}

drill() {
  cd "/backups/$id"
  decrypt checksums | sha256sum --check --quiet
  # Even if invoked manually, refuse to write into an initialized target.
  [[ $(pg "SELECT count(*) FROM pg_tables WHERE schemaname='public'") == 0 ]]
  [[ $(ch "EXISTS DATABASE prodspan") == 0 ]]
  [[ ! -n $(find /artifacts -mindepth 1 -print -quit) ]]
  decrypt artifacts.tar.gz | tar xzf - --no-same-owner -C /artifacts
  local version=legacy
  if [[ -f files.age ]]; then
    version=full
    decrypt files > /tmp/files
    if [[ -s /tmp/files ]]; then (cd /artifacts && sha256sum --check --quiet /tmp/files); fi
  fi
  pg "CREATE ROLE prodspan_app LOGIN NOSUPERUSER NOBYPASSRLS"
  decrypt postgres.dump | pg_restore --single-transaction --no-owner --exit-on-error --dbname "$PGDATABASE"
  if [[ ${BACKUP_USE_NATIVE:-false} == true ]]; then
    native_restore "${PRODSPAN_CH_BACKUP_ENDPOINT:?Set a native backup prefix}" "$id"
  else
    ch "CREATE DATABASE prodspan"
    for table in "${tables[@]}"; do
      decrypt "$table.sql" | ch_request
      decrypt "$table.native.gz" | gzip -dc | ch_request "&query=INSERT+INTO+prodspan.$table+FORMAT+Native"
    done
    for view in "${views[@]}"; do decrypt "$view.sql" | ch_request; done
  fi
  decrypt before > /tmp/before
  decrypt after > /tmp/after
  counts "$version" > /tmp/restored
  # Account for ordinary arrivals during a running backup. On a quiescent
  # system both bounds coincide, so each count is checked exactly.
  paste /tmp/before /tmp/after /tmp/restored | awk '
    NF != 6 || $1!=$3 || $3!=$5 || $2!~/^[0-9]+$/ || $4!~/^[0-9]+$/ || $6!~/^[0-9]+$/ {exit 1}
    ($6<$2 && $6<$4) || ($6>$2 && $6>$4) {print "Count mismatch: " $1; exit 1}
  '
  echo "Restore drill passed for $id. Checksums, artifacts and $(wc -l < /tmp/restored) record counts verified."
}
case "$operation" in
  save) save ;;
  drill) drill ;;
  *) exit 2 ;;
esac
