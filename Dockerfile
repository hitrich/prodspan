# syntax=docker/dockerfile:1
# Hosting providers that only support a Dockerfile path pass this build argument.
ARG PRODSPAN_IMAGE_TARGET=web
FROM node:22-bookworm-slim AS manifests
WORKDIR /opt/prodspan
ENV COREPACK_HOME=/opt/corepack NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.30.3 --activate && \
    mkdir -p /var/lib/prodspan/artifacts && chown node:node /var/lib/prodspan/artifacts
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
# Keep installation and Chromium layers valid when only application code changes.
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/browser-renderer/package.json apps/browser-renderer/
COPY apps/egress-proxy/package.json apps/egress-proxy/
COPY packages/agent-bridge/package.json packages/agent-bridge/
COPY packages/agent-bridge/bin packages/agent-bridge/bin
COPY packages/ai-expert/package.json packages/ai-expert/
COPY packages/chrome-ui/package.json packages/chrome-ui/
COPY packages/comp-intel/package.json packages/comp-intel/
COPY packages/connectors/package.json packages/connectors/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/idea-gtm/package.json packages/idea-gtm/
COPY packages/mcp-server/package.json packages/mcp-server/
COPY packages/query-lang/package.json packages/query-lang/
COPY packages/sdk/package.json packages/sdk/
COPY packages/security/package.json packages/security/
COPY packages/ui/package.json packages/ui/

FROM manifests AS server-deps
ENV NODE_ENV=production
RUN --mount=type=cache,id=prodspan-store,target=/opt/store \
    pnpm --filter @prodspan/api... --filter @prodspan/worker... --filter @prodspan/egress-proxy... \
      --filter @prodspan/browser-renderer... install --prod --frozen-lockfile --store-dir=/opt/store && \
    ln -s ../apps/api/node_modules/tsx node_modules/tsx && node --import tsx --eval 'void 0'

FROM server-deps AS services
COPY tsconfig*.json LICENSE NOTICE ./
COPY packages ./packages

FROM services AS api
COPY apps/api ./apps/api
COPY seeds ./seeds
# The demo fixtures run from the workspace root, outside the API's pnpm links.
RUN mkdir -p node_modules/@prodspan && ln -s ../../packages/idea-gtm node_modules/@prodspan/idea-gtm
USER node
EXPOSE 4000
CMD ["node","--import","tsx","apps/api/src/index.ts"]

FROM services AS worker
COPY apps/worker ./apps/worker
USER node
EXPOSE 4001
CMD ["node","--import","tsx","apps/worker/src/index.ts"]

FROM services AS egress-proxy
COPY apps/egress-proxy ./apps/egress-proxy
USER node
EXPOSE 3128
CMD ["node","--import","tsx","apps/egress-proxy/src/index.ts"]

FROM server-deps AS browser-renderer
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN pnpm --filter @prodspan/browser-renderer exec playwright install --with-deps --only-shell chromium && \
    chmod -R a+rX /ms-playwright && rm -rf /var/lib/apt/lists/*
COPY tsconfig*.json LICENSE NOTICE ./
COPY apps/browser-renderer ./apps/browser-renderer
USER node
EXPOSE 3200
CMD ["node","--import","tsx","apps/browser-renderer/src/index.ts"]

FROM manifests AS web
RUN --mount=type=cache,id=prodspan-store,target=/opt/store \
    pnpm --filter prodspan --filter @prodspan/web... install --frozen-lockfile --store-dir=/opt/store
COPY tsconfig*.json LICENSE NOTICE ./
COPY packages/chrome-ui ./packages/chrome-ui
COPY packages/domain ./packages/domain
COPY packages/ui ./packages/ui
COPY packages/query-lang ./packages/query-lang
COPY packages/idea-gtm ./packages/idea-gtm
COPY apps/web ./apps/web
ARG API_URL=http://api:4000
ENV NODE_ENV=production API_URL=$API_URL
RUN pnpm --filter @prodspan/web build && chown -R node:node apps/web/.next
USER node
WORKDIR /opt/prodspan/apps/web
EXPOSE 3000
CMD ["node","node_modules/next/dist/bin/next","start","-H","0.0.0.0"]

FROM web AS hosted-web
COPY --from=caddy:2.9-alpine /usr/bin/caddy /usr/local/bin/caddy
COPY infra/docker/hosted-web.Caddyfile infra/docker/hosted-web.sh /opt/prodspan/infra/
ENV PORT=8080 XDG_CONFIG_HOME=/tmp/config XDG_DATA_HOME=/tmp/data
EXPOSE 8080
CMD ["bash","/opt/prodspan/infra/hosted-web.sh"]

FROM ${PRODSPAN_IMAGE_TARGET} AS deployment
