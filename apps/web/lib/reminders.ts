import { db, reminders, users, eq, and, asc, desc, count, gt, lte, isNull, isNotNull, type User } from "@site/db";
import { REMINDER_MAX, fmtWhen, parseSpot, type Infer, type ReminderInput } from "@site/shared";
import { SaveError } from "./save";
import { getSetting } from "./settings";
import { notify } from "./push";

/** Reminders are personal: everyone signed in has their own, and every query here is limited to the person asking. */
const mine = (user: User, id: number) => and(eq(reminders.id, id), eq(reminders.userId, user.id));

/** Open ones (soonest first, places last), the latest finished ones, and the site's location for "when I reach the site". */
export async function listReminders(user: User) {
  const now = new Date(); // before reading, so a phone can tell the server exactly which edits it has seen
  const [open, done, site] = await Promise.all([
    db.select().from(reminders).where(and(eq(reminders.userId, user.id), isNull(reminders.doneAt))).orderBy(isNull(reminders.dueAt), asc(reminders.dueAt), desc(reminders.id)),
    db.select().from(reminders).where(and(eq(reminders.userId, user.id), isNotNull(reminders.doneAt))).orderBy(desc(reminders.doneAt)).limit(20),
    getSetting("site_location"),
  ]);
  return { now, site: parseSpot(site), open, done };
}

const values = (r: Infer<typeof ReminderInput>) => ({
  title: r.title, dueAt: r.dueAt ? new Date(r.dueAt) : null, updatedAt: new Date(),
  place: r.place?.name ?? null, lat: r.place?.lat ?? null, lng: r.place?.lng ?? null, on: r.place?.on ?? null,
});

/** A phone can only hold so many alerts, so more than that would silently never ring. */
async function room(user: User, kind: "time" | "place") {
  const [{ n }] = await db.select({ n: count() }).from(reminders).where(and(eq(reminders.userId, user.id), isNull(reminders.doneAt), kind === "time" ? isNotNull(reminders.dueAt) : isNull(reminders.dueAt)));
  if (n >= REMINDER_MAX[kind]) throw new SaveError(`You have ${n} open reminders of this kind. Finish or delete some first.`);
}

export async function addReminder(user: User, r: Infer<typeof ReminderInput>) {
  await room(user, r.dueAt ? "time" : "place");
  const [row] = await db.insert(reminders).values({ userId: user.id, ...values(r) }).returning();
  return row;
}

async function change(user: User, id: number, set: Partial<typeof reminders.$inferInsert>) {
  const [row] = await db.update(reminders).set({ ...set, updatedAt: new Date() }).where(mine(user, id)).returning();
  if (!row) throw new SaveError("That reminder was not found.");
  return row;
}

export async function editReminder(user: User, id: number, r: Infer<typeof ReminderInput>) {
  const was = await db.select().from(reminders).where(mine(user, id)).get();
  if (was && !was.dueAt !== !r.dueAt) await room(user, r.dueAt ? "time" : "place");
  return change(user, id, values(r));
}

export async function setReminderDone(user: User, id: number, done: boolean) {
  const was = await db.select().from(reminders).where(mine(user, id)).get();
  if (!done && was?.doneAt) await room(user, was.dueAt ? "time" : "place");
  return change(user, id, { doneAt: done ? new Date() : null });
}

export async function deleteReminder(user: User, id: number) {
  await db.delete(reminders).where(mine(user, id));
}

/**
 * Every minute or so: alert people whose reminder time has come, once per reminder and time. Phones that already hold this reminder
 * ring by themselves (also offline), so only browsers and phones that have not seen the latest edit get a push.
 */
export async function sendDueReminders(now = new Date()) {
  const due = await db.select({ r: reminders, u: users }).from(reminders).innerJoin(users, eq(users.id, reminders.userId))
    .where(and(isNull(reminders.doneAt), lte(reminders.dueAt, now), gt(reminders.dueAt, new Date(now.getTime() - 864e5)), eq(users.active, true))); // over a day late is no longer news
  let sent = 0;
  for (const { r, u } of due)
    sent += await notify([u], "reminder", `${r.id}:${r.dueAt!.getTime()}`, { title: `⏰ ${r.title}`, body: fmtWhen(r.dueAt!), url: "/app/reminders" }, (s) => !s.remindersAt || s.remindersAt < r.updatedAt);
  return sent;
}
