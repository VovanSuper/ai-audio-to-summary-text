FROM node:24-bookworm-slim

WORKDIR /repo

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package.json
COPY package-lock.json package-lock.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/web/package.json apps/web/package.json
COPY services/api-ts/package.json services/api-ts/package.json
COPY services/worker-ts/package.json services/worker-ts/package.json
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --no-audit --fund=false

COPY packages/shared packages/shared
COPY services/worker-ts services/worker-ts
RUN npm run build --workspace @audioscratch/worker-ts

CMD ["npm", "run", "start", "--workspace", "@audioscratch/worker-ts"]
