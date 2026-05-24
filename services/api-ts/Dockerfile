FROM node:24-bookworm-slim

WORKDIR /repo

COPY package.json package.json
COPY package-lock.json package-lock.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/web/package.json apps/web/package.json
COPY services/api-ts/package.json services/api-ts/package.json
COPY services/worker-ts/package.json services/worker-ts/package.json
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --no-audit --fund=false

COPY packages/shared packages/shared
COPY services/api-ts services/api-ts
RUN npm run build --workspace @audioscratch/api-ts

CMD ["npm", "run", "start", "--workspace", "@audioscratch/api-ts"]
