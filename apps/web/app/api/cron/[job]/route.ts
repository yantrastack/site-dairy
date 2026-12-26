import crypto from "node:crypto";
import { db, users, documents, isNotNull, isNull, and, or, ne, like, desc, eq } from "@site/db";
import { daySummary } from "@/lib/summary";
import { send } from "@/lib/telegram";
import { getAI } from "@/lib/settings";
import { getFile } from "@/lib/storage";
import { describe } from "@/lib/read";
import { syncMemory } from "@/lib/memory";
import { can, today } from "@site/shared";
import { watchDevices } from "@/lib/devices";
import { notify } from "@/lib/push";
import { sendDueReminders } from "@/lib/reminders";

/** Push the evening summary to owner, family and engineer phones and browsers (once per person per day). */
async function notifyEvening() {
  const people = (await db.select().from(users).where(eq(users.active, true))).filter((u) => can(u, "daily.view") && ["owner", "family", "engineer"].includes(u.role));
  let n = 0;
  for (const u of people) n += await notify([u], "evening", today(), { title: "🌙 Evening summary", body: (await daySummary(u)).slice(0, 900), url: "/app" }).catch(() => 0);
  return n;
}

/** Reads up to 10 older papers a day that the chat has not looked into yet, then brings the search up to date. */
async function catchUp() {
  const ai = await getAI();
  if (!ai.apiKey) return;
  const rows = await db.select().from(documents).where(and(isNull(documents.text), isNull(documents.extractError), ne(documents.status, "rejected"), ne(documents.folder, "camera"), or(like(documents.mime, "image/%"), eq(documents.mime, "application/pdf")))).orderBy(desc(documents.id)).limit(10);
  for (const d of rows) {
    const bytes = await getFile(d.fileKey);
    // A file that fails is marked empty, so it is not paid for again every evening.
    const text = bytes ? await describe(d, null, { name: d.title, mime: d.mime, base64: Buffer.from(bytes).toString("base64") }).then((r) => r.text, () => "") : "";
    await db.update(documents).set({ text }).where(eq(documents.id, d.id));
  }
  await syncMemory();
}

export const maxDuration = 300;

/** Vercel Cron calls this with "Authorization: Bearer $CRON_SECRET". evening = day summary to everyone linked on Telegram who follows daily updates. */
export async function GET(req: Request, { params }: { params: Promise<{ job: string }> }) {
  const want = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  if (!want || got.length !== want.length + 7 || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(`Bearer ${want}`))) return new Response("no", { status: 401 });
  const { job } = await params;
  if (job === "watch") { // every minute (Vercel Pro cron, or cron-job.org on Hobby)
    const [reminders, down] = await Promise.all([sendDueReminders(), watchDevices()]);
    return Response.json({ down, reminders });
  }
  if (job !== "evening") return new Response("Unknown job", { status: 404 });
  await catchUp().catch((e) => console.error(e)); // AI trouble must not stop the summary
  const pushed = await notifyEvening();
  const linked = await db.select().from(users).where(and(isNotNull(users.telegramChatId), eq(users.active, true)));
  let sent = 0;
  for (const u of linked.filter((x) => can(x, "daily.view") && ["owner", "family", "engineer"].includes(x.role))) {
    try { await send(u.telegramChatId!, "🌙 Evening summary\n" + (await daySummary(u))); sent++; } catch { /* one bad chat must not stop the rest */ }
  }
  return Response.json({ sent, pushed });
}
