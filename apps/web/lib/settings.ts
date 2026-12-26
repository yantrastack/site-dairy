import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db, settings, agentRuns, eq, gte, sql, dataDir } from "@site/db";
import { configure } from "@site/ai";
import { parseTheme, today } from "@site/shared";

const SECRET_KEYS = new Set(["openrouter_key", "telegram_token", "telegram_secret", "vapid_private"]);

function appKey() {
  let secret = process.env.APP_SECRET;
  if (!secret) {
    if (process.env.VERCEL) throw new Error("APP_SECRET is not set. Add a long random string in Vercel project settings.");
    const f = path.join(dataDir(), "app-secret"); // dev only: a random secret kept next to the local database
    if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
    secret = fs.readFileSync(f, "utf8");
  }
  return crypto.createHash("sha256").update(secret).digest();
}

/** Short signature for URLs this server hands out (local uploads in development). */
export const hmac = (text: string) => crypto.createHmac("sha256", appKey()).update(text).digest("base64url").slice(0, 32);

export function encrypt(text: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", appKey(), iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${enc.toString("base64")}`;
}

export function decrypt(blob: string) {
  const [v, iv, tag, enc] = blob.split(":");
  if (v !== "v1") throw new Error("Unknown secret format");
  const d = crypto.createDecipheriv("aes-256-gcm", appKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}

export async function getSetting(key: string): Promise<string | null> {
  const row = await db.select().from(settings).where(eq(settings.key, key)).get();
  if (!row) return null;
  if (!SECRET_KEYS.has(key)) return row.value;
  try { return decrypt(row.value); } catch { return null; }
}

export async function setSetting(key: string, value: string | null) {
  if (value === null || value === "") { await db.delete(settings).where(eq(settings.key, key)); return; }
  const v = SECRET_KEYS.has(key) ? encrypt(value) : value;
  await db.insert(settings).values({ key, value: v }).onConflictDoUpdate({ target: settings.key, set: { value: v } });
}

/** One cheap model per job. `helper` = the specialists the main helper asks; `vision2` = second opinion when the first reading fails our checks. */
export const DEFAULT_MODELS = {
  chat: "anthropic/claude-haiku-5.5",
  helper: "google/gemma-4-31b-it",
  vision: "google/gemini-3.5-flash-lite",
  vision2: "google/gemini-3.8-flash",
  speech: "google/gemini-3.8-flash",
  embed: "qwen/qwen3-embedding-8b",
};
export type AIJob = keyof typeof DEFAULT_MODELS;
export const AI_JOBS = Object.keys(DEFAULT_MODELS) as AIJob[];
export const DEFAULT_LIMIT = 5; // US dollars a month

/** Spent on AI this calendar month (India time), in US dollars. */
export async function spentThisMonth() {
  const from = new Date(`${today().slice(0, 7)}-01T00:00:00+05:30`);
  return Number((await db.select({ cost: sql<number>`coalesce(sum(${agentRuns.cost}), 0)` }).from(agentRuns).where(gte(agentRuns.createdAt, from)).get())?.cost ?? 0);
}

/** Models, key and address for AI calls. Call it before every use: it also points @site/ai at the right server and pauses it at the monthly limit. */
export async function getAI() {
  const [key, url, limit, spent, ...picked] = await Promise.all([getSetting("openrouter_key"), getSetting("ai_url"), getSetting("ai_limit"), spentThisMonth(), ...AI_JOBS.map((j) => getSetting(`model_${j}`))]);
  const max = Number(limit ?? DEFAULT_LIMIT);
  configure({ url, blocked: !url && spent >= max ? `AI is paused: this month's limit of $${max} is used. The owner can raise it in Settings → AI.` : null });
  return {
    apiKey: url ? "local" : key || process.env.OPENROUTER_API_KEY || "", // our OpenRouter key never goes to another server
    url, limit: max, spent,
    ...(Object.fromEntries(AI_JOBS.map((j, i) => [j, picked[i] || DEFAULT_MODELS[j]])) as Record<AIJob, string>),
  };
}

export const mask = (s: string | null) => (s ? `••••${s.slice(-4)}` : "");

/** The site theme the owner picked on Settings → Theme (the default until then). */
export const getTheme = async () => parseTheme(await getSetting("theme"));
