import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://audioscratch:audioscratch@localhost:5432/audioscratch"
});

const here = fileURLToPath(new URL(".", import.meta.url));
const schemaPath = resolve(here, "..", "..", "..", "packages", "db", "schema.sql");

export const schemaSql: string = readFileSync(schemaPath, "utf8");

export type Queryable = {
  query(sql: string, values?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>;
};

export async function ensureSchema(db: Queryable = pool): Promise<void> {
  await db.query(schemaSql);
}
