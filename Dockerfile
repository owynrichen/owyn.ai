# syntax=docker/dockerfile:1
# owyn.ai: the Vite client (dist/) served by the Node session server (server/src, run with tsx).
# Build: docker build -t owyn-ai .
# Run:   docker run -p 3000:3000 --read-only --tmpfs /tmp --env-file .env owyn-ai
# Deploy: docs/architecture/deploy.md. The base is pinned by digest; Dependabot bumps it.

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json vite.config.ts index.html ./
COPY src src
COPY shared shared
COPY server server
COPY config config
COPY data/knowledge/index.json data/knowledge/index.json
COPY public public
# the commit, for problem reports (src/report); CI sets it
ARG BUILD_SHA=unknown
RUN BUILD_SHA=$BUILD_SHA npm run build \
  && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
ENV NODE_ENV=production \
    PORT=3000 \
    STATIC_DIR=/app/dist \
    PERSONA_FILE=/app/config/persona.default.md
WORKDIR /app
# the server runs with node and tsx only: npm, npx and corepack are dropped (smaller attack surface)
RUN apt-get update && apt-get upgrade -y --no-install-recommends \
  && apt-get clean && rm -rf /var/lib/apt/lists/* \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
COPY --from=build /app/shared shared
COPY --from=build /app/server server
COPY --from=build /app/config config
COPY --from=build /app/data/knowledge/index.json data/knowledge/index.json
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "server/src/main.ts"]
