import { ReminderPatch } from "@site/shared";
import { route, body } from "@/lib/api";
import { deleteReminder, editReminder, setReminderDone } from "@/lib/reminders";

/** { done } finishes or reopens it; anything else is the whole edited reminder. */
export const PATCH = route(null, async (user, req, p) => {
  const b = await body(req, ReminderPatch);
  return "done" in b ? setReminderDone(user, Number(p.id), b.done) : editReminder(user, Number(p.id), b);
});
export const DELETE = route(null, async (user, _req, p) => { await deleteReminder(user, Number(p.id)); return { ok: true }; });
