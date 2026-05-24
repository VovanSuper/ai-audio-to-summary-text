FROM node:24-bookworm-slim AS deps
WORKDIR /repo
COPY package.json package.json
COPY package-lock.json package-lock.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/web/package.json apps/web/package.json
COPY services/api-ts/package.json services/api-ts/package.json
COPY services/worker-ts/package.json services/worker-ts/package.json
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --no-audit --fund=false

FROM node:24-bookworm-slim AS builder
WORKDIR /repo
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
COPY --from=deps /repo/node_modules node_modules
COPY --from=deps /repo/package-lock.json package-lock.json
COPY package.json package.json
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build --workspace @audioscratch/web

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=builder /repo/apps/web/.next/standalone ./
COPY --from=builder /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /repo/apps/web/public ./apps/web/public
CMD ["node", "apps/web/server.js"]
