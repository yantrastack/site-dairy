import { db, pushSubscriptions, eq, and, sql } from "@site/db";
import { PushSubscribe, z } from "@site/shared";
import { route, body } from "@/lib/api";
import { firebaseWeb, hasFirebase } from "@/lib/firebase";
import { vapid } from "@/lib/push";

/** How to register: through Firebase when the owner set it up (`firebase` for phones, `web` for browsers), else Web Push / Expo. */
export const GET = route(null, async () => ({ publicKey: (await vapid()).publicKey, firebase: hasFirebase(), web: firebaseWeb() }));

/** Register this phone or browser for alerts, one row per device. Re-registering moves it to the person signed in now. */
export const POST = route(null, async (user, req) => {
  const s = await body(req, PushSubscribe);
  const endpoint = s.kind === "webpush" ? s.endpoint : s.token;
  const keys = s.kind === "webpush" ? JSON.stringify(s.keys) : null;
  if (s.kind !== "webpush" && s.replaces && s.replaces !== endpoint) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, s.replaces));
  await db.insert(pushSubscriptions).values({ userId: user.id, kind: s.kind, endpoint, keys, deviceName: s.deviceName })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: user.id, kind: s.kind, keys, deviceName: s.deviceName,
      remindersAt: sql`case when ${pushSubscriptions.userId} = ${user.id} then ${pushSubscriptions.remindersAt} end` } }); // a new person's reminders are not on this phone yet
  return { ok: true };
});

/** The phone now rings its owner's reminders itself, as they were at `remindersAt`, so the server need not push them. */
export const PATCH = route(null, async (user, req) => {
  const { endpoint, remindersAt } = await body(req, z.object({ endpoint: z.string().max(1000), remindersAt: z.string().datetime() }));
  await db.update(pushSubscriptions).set({ remindersAt: new Date(remindersAt) }).where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, endpoint)));
  return { ok: true };
});

export const DELETE = route(null, async (user, req) => {
  const { endpoint } = await body(req, z.object({ endpoint: z.string().max(1000) }));
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, endpoint)));
  return { ok: true };
});
