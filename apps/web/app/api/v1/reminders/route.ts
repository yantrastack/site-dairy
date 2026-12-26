import { ReminderInput } from "@site/shared";
import { route, body } from "@/lib/api";
import { addReminder, listReminders } from "@/lib/reminders";

export const GET = route(null, listReminders);
export const POST = route(null, async (user, req) => addReminder(user, await body(req, ReminderInput)));
