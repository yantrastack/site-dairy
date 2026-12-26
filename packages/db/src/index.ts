import fs from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";

export * from "./schema";
export { eq, ne, and, or, not, desc, asc, sql, inArray, like, gte, lte, gt, lt, isNull, isNotNull, count, sum } from "drizzle-orm";

/** Repo root = the folder holding turbo.json. Local data (SQLite file, uploads) lives in <root>/.data. DATA_DIR overrides it (e2e tests). */
export function dataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  let dir = process.cwd();
  while (!fs.existsSync(path.join(dir, "turbo.json"))) {
    const up = path.dirname(dir);
    if (up === dir) { dir = process.cwd(); break; }
    dir = up;
  }
  const d = path.join(dir, ".data");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set. Add your Turso URL and DATABASE_AUTH_TOKEN in Vercel project settings.");
  return "file:" + path.join(dataDir(), "site.db");
}

type DB = LibSQLDatabase<typeof schema> & { $client: Client };
const g = globalThis as unknown as { __siteDb?: DB };

export const db: DB = g.__siteDb ?? drizzle(createClient({ url: databaseUrl(), authToken: process.env.DATABASE_AUTH_TOKEN }), { schema });
if (process.env.NODE_ENV !== "production") g.__siteDb = db; // survive dev hot reloads

export type User = typeof schema.users.$inferSelect;
export type Bill = typeof schema.bills.$inferSelect;
export type Doc = typeof schema.documents.$inferSelect;
export type DesignVersion = typeof schema.designVersions.$inferSelect;
export type DesignAsset = typeof schema.designAssets.$inferSelect;
export type PlannerVersion = typeof schema.plannerVersions.$inferSelect;
export type Session = typeof schema.sessions.$inferSelect;
export type Draft = typeof schema.drafts.$inferSelect;
export type Chat = typeof schema.chats.$inferSelect;
export type SiteDevice = typeof schema.siteDevices.$inferSelect;
export type Reminder = typeof schema.reminders.$inferSelect;
export type Measurement = typeof schema.measurements.$inferSelect;
