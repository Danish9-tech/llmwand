# LLMWand — Production Multi-Stage Docker Image (Team / Agency Self-Hosted Gateway)
FROM node:22-bookworm-slim AS builder
WORKDIR /app

# Build tools for native better-sqlite3 addon on amd64 & arm64 (if prebuild unavailable)
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci

COPY tsconfig.json ./
COPY src ./src
COPY web ./web
COPY catalog.json ./

RUN npm run build:server && npm run build:web && npm prune --omit=dev

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4100

COPY package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/web/dist ./web/dist
COPY --from=builder /app/catalog.json ./catalog.json

RUN mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 4100

CMD ["node", "dist/server.js"]
