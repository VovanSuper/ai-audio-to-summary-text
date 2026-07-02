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
COPY tsconfig.base.json tsconfig.base.json
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build --workspace @audioscratch/web

FROM node:24-bookworm-slim AS runner
RUN groupadd --system --gid 1001 audioscratch \
  && useradd --system --uid 1001 --gid audioscratch --no-create-home --shell /usr/sbin/nologin audioscratch \
  && apt-get update \
  && apt-get install -y --no-install-recommends dumb-init gosu \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=builder --chown=audioscratch:audioscratch /repo/apps/web/.next/standalone ./
COPY --from=builder --chown=audioscratch:audioscratch /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=audioscratch:audioscratch /repo/apps/web/public ./apps/web/public
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh
ENTRYPOINT ["dumb-init", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "apps/web/server.js"]
