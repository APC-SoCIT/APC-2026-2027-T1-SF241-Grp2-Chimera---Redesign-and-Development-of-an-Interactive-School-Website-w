/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// Pool for the auth store. Same TLS policy as server/supabase.ts: certificate verification is
// always on and URL ssl* options cannot weaken it. Small pool: each Vercel instance is short-lived.
import { Pool } from "pg";
import type { Queryable, Transaction } from "./store.js";

let pool: Pool | undefined;

export function authPool(databaseUrl: string | undefined, sslCa?: string): Pool {
  if (pool) return pool;
  if (!databaseUrl) throw new Error("Missing server database connection");
  const connection = new URL(databaseUrl);
  if (!["postgres:", "postgresql:"].includes(connection.protocol)) throw new Error("Invalid database connection format");
  for (const key of [...connection.searchParams.keys()]) if (key.startsWith("ssl")) connection.searchParams.delete(key);
  const local = connection.hostname === "127.0.0.1" || connection.hostname === "localhost";
  pool = new Pool({
    connectionString: connection.toString(),
    ssl: local ? undefined : { rejectUnauthorized: true, ...(sslCa ? { ca: sslCa } : {}) },
    max: 2, connectionTimeoutMillis: 10_000, query_timeout: 10_000, idleTimeoutMillis: 10_000, allowExitOnIdle: true,
  });
  pool.on("error", () => console.error("Auth database idle connection failed"));
  return pool;
}

// BEGIN/COMMIT on one pooled client; set local / set_config(..., true) end with the transaction,
// so claims never leak to the next request that reuses the connection.
export function pgTransaction(pool: Pool): Transaction {
  return async (work) => {
    const client = await pool.connect();
    let failed = false;
    try {
      await client.query("begin");
      const result = await work(client as unknown as Queryable);
      await client.query("commit");
      return result;
    } catch (error) {
      failed = true;
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release(failed);
    }
  };
}
