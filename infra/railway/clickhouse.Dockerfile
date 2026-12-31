FROM clickhouse/clickhouse-server:24.8-alpine
COPY infra/docker/clickhouse/config.d /etc/clickhouse-server/config.d
COPY infra/docker/clickhouse/users.d /etc/clickhouse-server/users.d
