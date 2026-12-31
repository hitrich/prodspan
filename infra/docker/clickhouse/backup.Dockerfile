FROM clickhouse/clickhouse-server:24.8-alpine
COPY config.d /etc/clickhouse-server/config.d
COPY users.d /etc/clickhouse-server/users.d
COPY backup-s3.xml /etc/clickhouse-server/config.d/backup-s3.xml
