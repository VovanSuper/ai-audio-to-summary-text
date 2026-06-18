import pg from "pg";
import { createClient } from "redis";

const { Pool } = pg;

export async function runHealthcheck(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL ?? "postgres://audioscratch:audioscratch@postgres:5432/audioscratch";
  const redisUrl = process.env.REDIS_URL ?? "redis://redis:6379/0";

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const redis = createClient({ url: redisUrl });

  try {
    await pool.query("select 1");
    await redis.connect();
    await redis.ping();
  } finally {
    await Promise.allSettled([pool.end(), redis.quit()]);
  }
}

if (process.argv[1]?.endsWith("healthcheck.js")) {
  runHealthcheck().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
