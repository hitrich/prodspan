#!/usr/bin/env bash
set -euo pipefail
: "${PRODSPAN_API_UPSTREAM:?Set internal API host and port}"
[[ $PRODSPAN_API_UPSTREAM =~ ^[a-zA-Z0-9.-]+:[0-9]{1,5}$ ]] || exit 2
[[ ${PORT:-} =~ ^[0-9]{1,5}$ ]] || exit 2
# Keep browser requests same-origin. Only the gateway listens on a public port.
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000 &
web=$!
caddy run --adapter caddyfile --config /opt/prodspan/infra/hosted-web.Caddyfile &
proxy=$!
trap 'kill "$web" "$proxy" 2>/dev/null || true; wait || true' EXIT
trap 'exit 0' TERM INT
wait -n "$web" "$proxy"
exit 1
