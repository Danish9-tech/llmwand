# LLMWand — Production Multi-Stage Docker Image (Team / Agency Self-Hosted Gateway)
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci

COPY tsconfig.json ./
COPY src ./src
COPY web ./web
COPY catalog.json ./

RUN npm run build:server && npm run build:web

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4100

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/web/dist ./web/dist
COPY --from=builder /app/catalog.json ./catalog.json

RUN mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 4100

CMD ["node", "dist/server.js"]
