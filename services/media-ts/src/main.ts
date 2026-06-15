import { defaultMediaPolicy } from "./media.js";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379/0";

console.log(JSON.stringify({
  ts: new Date().toISOString(),
  service: "media-ts",
  event: "media.ready",
  redis_url_configured: Boolean(redisUrl),
  policy: defaultMediaPolicy
}));

setInterval(() => {
  console.log(JSON.stringify({
    ts: new Date().toISOString(),
    service: "media-ts",
    event: "media.heartbeat"
  }));
}, 60_000);
