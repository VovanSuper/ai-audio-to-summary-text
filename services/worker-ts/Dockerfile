FROM node:24-bookworm-slim

RUN groupadd --system --gid 1001 audioscratch \
  && useradd --system --uid 1001 --gid audioscratch --no-create-home --shell /usr/sbin/nologin audioscratch \
  && apt-get update \
  && apt-get install -y --no-install-recommends dumb-init ffmpeg gosu \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /repo

COPY package.json package.json
COPY package-lock.json package-lock.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/db/package.json packages/db/package.json
COPY apps/web/package.json apps/web/package.json
COPY services/api-ts/package.json services/api-ts/package.json
COPY services/media-ts/package.json services/media-ts/package.json
COPY services/worker-ts/package.json services/worker-ts/package.json
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --no-audit --fund=false

COPY tsconfig.base.json tsconfig.base.json
COPY scripts scripts
COPY packages/db packages/db
COPY packages/shared packages/shared
COPY services/worker-ts services/worker-ts
RUN npm run build --workspace @audioscratch/worker-ts

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

RUN chown -R audioscratch:audioscratch /repo

ENTRYPOINT ["dumb-init", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["npm", "run", "start", "--workspace", "@audioscratch/worker-ts"]
