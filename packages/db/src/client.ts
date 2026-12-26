import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.js";

export type DbClient = PostgresJsDatabase<typeof schema>;

export interface DbConnection {
  db: DbClient;
  close(): Promise<void>;
}

/**
 * Creates a pooled Drizzle client tuned for Supabase Supavisor transaction mode (:6543).
 */
export function createPooledDb(url: string): DbConnection {
  const client = postgres(url, {
    max: 10,
    prepare: false,
  });
  const db = drizzle(client, { schema });
  return {
    db,
    close: () => client.end({ timeout: 5 }),
  };
}

/**
 * Creates a direct Drizzle client intended for migrations and long-lived operations (:5432).
 */
export function createDirectDb(directUrl: string): DbConnection {
  const client = postgres(directUrl, {
    max: 5,
  });
  const db = drizzle(client, { schema });
  return {
    db,
    close: () => client.end({ timeout: 5 }),
  };
}
