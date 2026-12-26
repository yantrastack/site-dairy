"use server";
import crypto from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, users, sessions, siteDevices, eq, and, ne } from "@site/db";
import { createDevice } from "@/lib/devices";
import { requireUser, hashPassword, normalisePhone } from "@/lib/auth";
import { setSetting, AI_JOBS } from "@/lib/settings";
import { parseSpot, parseTheme } from "@site/shared";
import { isRole, ROLE_DEFAULTS } from "@site/shared";
import { str, opt } from "@/lib/ctx";
import { isYmd } from "@site/shared";
import { tg } from "@/lib/telegram";
import { audit } from "@/lib/audit";

const back = (hash: string, msg?: string, err = false) => redirect(`/app/settings?${err ? "error" : "ok"}=${encodeURIComponent(msg ?? "Saved.")}#${hash}`);
const MODEL = /^[\w.-]+\/[\w.:-]+$/;

export async function saveAI(fd: FormData) {
  const user = await requireUser("settings");
  const key = str(fd, "openrouter_key");
  if (key) await setSetting("openrouter_key", key);
  if (fd.get("clear_key") === "1") await setSetting("openrouter_key", null);
  const url = str(fd, "ai_url").replace(/\/+$/, "");
  if (url && !/^https?:\/\/[^\s]+$/.test(url)) back("ai", "The AI address must start with http:// or https://.", true);
  await setSetting("ai_url", url || null);
  const limit = str(fd, "ai_limit"), dollars = Number(limit);
  if (limit && !(dollars >= 0 && dollars <= 1000)) back("ai", "The monthly limit must be a number of dollars, like 5.", true);
  await setSetting("ai_limit", limit ? String(dollars) : null);
  for (const k of AI_JOBS.map((j) => `model_${j}`)) {
    const v = str(fd, k);
    if (v && !(url ? /^[\w./:-]+$/ : MODEL).test(v)) back("ai", `“${v}” is not an OpenRouter model id (like anthropic/claude-haiku-5.5).`, true);
    await setSetting(k, v || null);
  }
  await setSetting("web_search", fd.get("web_search") === "1" ? "1" : null);
  await audit(user.id, "update", "settings", null, { section: "ai" });
  back("ai");
}

export async function saveTelegram(fd: FormData) {
  const user = await requireUser("settings");
  const token = str(fd, "telegram_token");
  if (!token) back("telegram", "Paste the bot token from @BotFather.", true);
  let me: { username: string };
  try { me = await tg<{ username: string }>("getMe", {}, token); } catch { back("telegram", "Telegram did not accept that token.", true); }
  const h = await headers();
  const base = process.env.APP_URL || `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  if (!base.startsWith("https://")) back("telegram", "Telegram needs an https address. Set APP_URL after you deploy, then connect again.", true);
  const secret = crypto.randomBytes(24).toString("hex");
  try {
    await tg("setWebhook", { url: `${base}/api/telegram`, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: true }, token);
    await tg("setMyCommands", { commands: [{ command: "today", description: "Today's site status" }, { command: "dues", description: "What we owe dealers" }, { command: "help", description: "How to use the bot" }] }, token);
  } catch (e) { back("telegram", e instanceof Error ? e.message : "Could not set the webhook.", true); }
  await setSetting("telegram_token", token);
  await setSetting("telegram_secret", secret);
  await setSetting("telegram_username", me!.username);
  await audit(user.id, "update", "settings", null, { section: "telegram" });
  back("telegram", `Connected to @${me!.username}.`);
}

export async function saveProject(fd: FormData) {
  await requireUser("settings");
  const d = str(fd, "start_date"), site = str(fd, "site_location");
  if (site && !parseSpot(site)) back("project", "Write the site location as two numbers, like 17.97840, 79.59410.", true);
  await setSetting("site_location", site || null);
  await setSetting("start_date", isYmd(d) ? d : null);
  revalidatePath("/app", "layout");
  back("project");
}

export async function addUser(fd: FormData) {
  const owner = await requireUser("settings");
  const role = str(fd, "role");
  const name = str(fd, "name");
  const phone = normalisePhone(str(fd, "phone"));
  const email = opt(fd, "email")?.toLowerCase() ?? null;
  const pw = str(fd, "password");
  if (!isRole(role) || !name) back("people", "Add a name and pick a role.", true);
  if (!phone && !email) back("people", "Add a 10-digit phone or an email to sign in with.", true);
  if (pw.length < 4) back("people", "PIN or password must be at least 4 characters.", true);
  if (["owner", "family"].includes(role) && pw.length < 8) back("people", "Family and owner accounts need a password of 8+ characters.", true);
  const dupe = await db.select({ id: users.id }).from(users).where(phone ? eq(users.phone, phone) : eq(users.email, email!)).get();
  if (dupe) back("people", "Someone already uses that phone or email.", true);
  const d = ROLE_DEFAULTS[role as keyof typeof ROLE_DEFAULTS];
  const [u] = await db.insert(users).values({ name, phone, email, role, passwordHash: await hashPassword(pw), hideMoney: d.hideMoney, needsReview: d.needsReview, locale: ["mastri", "mason", "watchman"].includes(role) ? "te" : "en" }).returning();
  await audit(owner.id, "create", "user", u.id, { role });
  back("people", `${name} added. They sign in with ${phone ?? email} and the PIN you set.`);
}

export async function updateUser(fd: FormData) {
  const owner = await requireUser("settings");
  const id = Number(fd.get("id"));
  const role = str(fd, "role");
  if (!isRole(role)) back("people", "Pick a role.", true);
  const active = fd.get("active") === "1";
  if (id === owner.id && (role !== "owner" || !active)) back("people", "You can't remove your own owner access.", true);
  if (role !== "owner" || !active) {
    const others = await db.select({ id: users.id }).from(users).where(and(eq(users.role, "owner"), eq(users.active, true), ne(users.id, id)));
    if (!others.length) back("people", "There must be at least one active owner.", true);
  }
  await db.update(users).set({ role, active, hideMoney: fd.get("hideMoney") === "1", needsReview: fd.get("needsReview") === "1" }).where(eq(users.id, id));
  const pw = str(fd, "password");
  if (pw) {
    if (pw.length < 4) back("people", "PIN must be at least 4 characters.", true);
    await db.update(users).set({ passwordHash: await hashPassword(pw), failedLogins: 0, lockedUntil: null }).where(eq(users.id, id));
    await db.delete(sessions).where(eq(sessions.userId, id)); // sign them out everywhere
  }
  if (!active) await db.delete(sessions).where(eq(sessions.userId, id));
  await audit(owner.id, "update", "user", id, { role, active });
  back("people");
}

/** Returns the new board's key so the form can show it once. Never put it in a URL. */
export async function addDevice(_prev: { key?: string; name?: string; error?: string } | null, fd: FormData) {
  const user = await requireUser("settings");
  const kind = str(fd, "kind"), name = str(fd, "name");
  if (!name || !["esp32", "beacon", "camera"].includes(kind)) return { error: "Give the board a name." };
  const { key, device } = await createDevice(user, { kind: kind as "esp32", name });
  await audit(user.id, "create", "device", device.id);
  revalidatePath("/app/settings");
  return { key, name };
}

export async function setDevice(fd: FormData) {
  const user = await requireUser("settings");
  const id = Number(fd.get("id"));
  if (fd.get("delete") === "1") await db.delete(siteDevices).where(eq(siteDevices.id, id));
  else await db.update(siteDevices).set({ status: fd.get("off") === "1" ? "off" : "new" }).where(eq(siteDevices.id, id));
  await audit(user.id, "update", "device", id);
  back("devices");
}

/** Sign one phone out (lost or shared phone). */
export async function signOutPhone(fd: FormData) {
  const user = await requireUser("settings");
  await db.delete(sessions).where(and(eq(sessions.id, str(fd, "sid")), eq(sessions.client, "app")));
  await audit(user.id, "revoke", "session", null);
  back("phones");
}

export async function saveTheme(fd: FormData) {
  const user = await requireUser("settings");
  const reset = fd.get("reset") === "1";
  const theme = parseTheme(Object.fromEntries(fd));
  await setSetting("theme", reset ? null : JSON.stringify(theme));
  await audit(user.id, "update", "settings", null, { section: "theme", ...(reset ? { reset: true } : theme) });
  revalidatePath("/", "layout");
  redirect(`/app/settings/theme?ok=${encodeURIComponent(reset ? "Back to the default theme." : "Theme saved for the website and the app.")}`);
}
