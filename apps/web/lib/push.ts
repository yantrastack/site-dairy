import { generateVAPIDKeys, sendNotification } from "web-push";
import { db, users, pushSubscriptions, notificationLog, eq, inArray, and, type User } from "@site/db";
import { can } from "@site/shared";
import { getSetting, setSetting } from "./settings";
import { sendFcm } from "./firebase";

export type Msg = { title: string; body: string; url?: string };
type Sub = typeof pushSubscriptions.$inferSelect;

/** VAPID keys for Web Push: from the environment, or made once and kept (private key encrypted) in settings. */
export async function vapid() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  const [pub, priv] = await Promise.all([getSetting("vapid_public"), getSetting("vapid_private")]);
  if (pub && priv) return { publicKey: pub, privateKey: priv };
  const k = generateVAPIDKeys();
  await setSetting("vapid_public", k.publicKey);
  await setSetting("vapid_private", k.privateKey);
  return k;
}

/**
 * Send one alert to these people on every device they registered. The (person, kind, ref) row is written first,
 * so the same alert is never sent twice even when a cron job retries. `to` picks among their devices. Returns how many people it went to.
 */
export async function notify(people: User[], kind: string, ref: string, msg: Msg, to: (s: Sub) => boolean = () => true) {
  let sent = 0;
  for (const u of people) {
    const fresh = await db.insert(notificationLog).values({ userId: u.id, kind, ref }).onConflictDoNothing().returning();
    if (!fresh.length) continue;
    const subs = (await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, u.id))).filter(to);
    if (!subs.length) continue;
    await Promise.all(subs.map((s) => (s.kind === "fcm" ? sendFcm(s.endpoint, msg) : s.kind === "expo" ? sendExpo(s.endpoint, msg) : sendWeb(s, msg))
      .then(() => db.update(pushSubscriptions).set({ lastOkAt: new Date() }).where(eq(pushSubscriptions.id, s.id)))
      .catch(async (e: { statusCode?: number; gone?: boolean }) => {
        if (e?.statusCode === 404 || e?.statusCode === 410 || e?.gone) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id)); // uninstalled
        else console.error(`Alert not sent (${s.kind}):`, e);
      })));
    sent++;
  }
  return sent;
}

/** Alert everyone active in these roles who may see daily updates, except the person who caused it. */
export async function notifyRole(roles: string[], kind: string, ref: string, msg: Msg, exceptUserId?: number) {
  try {
    const people = (await db.select().from(users).where(and(inArray(users.role, roles), eq(users.active, true))))
      .filter((u) => u.id !== exceptUserId && can(u, "daily.view"));
    return await notify(people, kind, ref, msg);
  } catch { return 0; } // an alert must never make the save itself fail
}

async function sendExpo(token: string, msg: Msg) {
  const res = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ to: token, title: msg.title, body: msg.body, data: { url: msg.url ?? "/" }, sound: "default" }),
  });
  const j = (await res.json().catch(() => ({}))) as { data?: { status?: string; details?: { error?: string } } };
  if (j.data?.details?.error === "DeviceNotRegistered") throw { gone: true };
  if (!res.ok || j.data?.status === "error") throw new Error("Expo push failed");
}

async function sendWeb(s: Sub, msg: Msg) {
  const k = await vapid();
  await sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys ?? "{}") }, JSON.stringify(msg),
    { vapidDetails: { subject: process.env.APP_URL?.startsWith("https://") ? process.env.APP_URL : "mailto:owner@site-diary.app", ...k }, TTL: 3600 * 12 });
}
