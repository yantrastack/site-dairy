import crypto from "node:crypto";
import { after } from "next/server";
import { db, users, eq, like } from "@site/db";
import { transcribe } from "@site/ai";
import { getSetting, getAI } from "@/lib/settings";
import { send, download, tg } from "@/lib/telegram";
import { ask, type Turn } from "@/lib/agent";
import { dropDraft, saveDraft } from "@/lib/drafts";
import type { DraftView } from "@/lib/draft-types";
import { SaveError } from "@/lib/save";
import { logRun } from "@/lib/audit";
import { daySummary, duesText } from "@/lib/summary";
import { saveUpload, UploadError } from "@/lib/upload";
import { can, mimeOf, UPLOAD_MIME } from "@site/shared";

type Msg = { chat: { id: number }; text?: string; caption?: string; photo?: { file_id: string; file_size?: number }[]; voice?: { file_id: string; mime_type?: string };
  document?: { file_id: string; file_name?: string; mime_type?: string } };

const HELP = `Site Diary bot
/today: today's status
/dues: what we owe dealers
Send a bill, paper, drawing or photo: the AI reads it, asks what is missing, and shows a card to save.
Send a voice note or type anything (Telugu or English): "mastri ki 25000 advance icham", "cement entha undi?"`;

export const maxDuration = 300;

const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(req: Request) {
  const secret = await getSetting("telegram_secret");
  if (!secret || !same(req.headers.get("x-telegram-bot-api-secret-token") ?? "", secret)) return new Response("no", { status: 401 });
  const update = (await req.json()) as { message?: Msg; callback_query?: Tap };
  const m = update.message, q = update.callback_query;
  if (q) after(() => tapped(q).catch((e) => console.error(e)));
  if (m) after(() => handle(m).catch((e) => send(m.chat.id, `Something went wrong: ${e instanceof Error ? e.message : e}`).catch(() => {})));
  return Response.json({ ok: true }); // answer Telegram at once; the work runs after
}

type Tap = { id: string; from: { id: number }; data?: string; message?: { message_id: number; chat: { id: number } } };

const cardText = (d: DraftView, how = "") => [`${d.status === "saved" ? "✅ Saved: " : d.status === "dropped" ? "✖️ Not saved: " : "🧾 "}${d.title}${how}`, ...d.rows.map(([k, v]) => `${k}: ${v}`), ...d.items.map((i) => `• ${i.name} ${[i.qty, i.rate && `× ${i.rate}`, i.amount && `= ${i.amount}`].filter(Boolean).join(" ")}`),
  ...(d.status === "open" ? [...d.warnings.map((w) => `⚠️ ${w}`), ...d.missing.map((w) => `❓ ${w}`)] : [])].join("\n").slice(0, 3900);
const buttons = (d: DraftView) => d.status !== "open" ? undefined : { inline_keyboard: [[...(d.missing.length ? [] : [{ text: d.saveLabel, callback_data: `save:${d.id}` }]), { text: "Don't save", callback_data: `drop:${d.id}` }]] };

async function reply(chatId: string, t: Turn) {
  await send(chatId, t.reply.text);
  for (const d of t.reply.drafts) await tg("sendMessage", { chat_id: chatId, text: cardText(d), reply_markup: buttons(d) });
}

/** Save / Don't save under a card. */
async function tapped(q: Tap) {
  const user = await db.select().from(users).where(eq(users.telegramChatId, String(q.from.id))).get();
  const [, action, id] = q.data?.match(/^(save|drop):(\d+)$/) ?? [];
  const note = (text: string) => tg("answerCallbackQuery", { callback_query_id: q.id, text: text.slice(0, 190), show_alert: true });
  if (!user?.active || !action || !q.message) return note("This button does not work any more.");
  try {
    const d = action === "save" ? await saveDraft(user, Number(id)) : await dropDraft(user, Number(id));
    await tg("editMessageText", { chat_id: q.message.chat.id, message_id: q.message.message_id, text: cardText(d) });
    await tg("answerCallbackQuery", { callback_query_id: q.id });
  } catch (e) { await note(e instanceof SaveError ? e.message : "Something went wrong. Try again."); }
}

async function handle(m: Msg) {
  const chatId = String(m.chat.id);
  const text = (m.text ?? "").trim();
  const link = text.match(/^\/(?:link|start)\s+(\d{6})$/);
  if (link) {
    const u = await db.select().from(users).where(like(users.telegramLinkCode, `${link[1]}@%`)).get();
    const expires = Number(u?.telegramLinkCode?.split("@")[1] ?? 0);
    if (!u || !u.active || expires < Date.now()) return send(chatId, "That code is not valid. Make a new one in the app: More → Connect Telegram.");
    await db.update(users).set({ telegramChatId: chatId, telegramLinkCode: null }).where(eq(users.id, u.id));
    return send(chatId, `Linked to ${u.name}. ${HELP}`);
  }
  const user = await db.select().from(users).where(eq(users.telegramChatId, chatId)).get();
  if (!user || !user.active) return send(chatId, "This chat is not linked yet. In the app open More → Connect Telegram, then send /link with the 6-digit code.");

  if (text === "/today") return send(chatId, await daySummary(user));
  if (text === "/dues") return send(chatId, await duesText(user));
  if (text === "/help" || text === "/start") return send(chatId, HELP);

  const photo = m.photo?.at(-1), attached = photo ?? m.document;
  if (attached) {
    if (!can(user, "docs.upload")) return send(chatId, "You can't upload files. Ask the owner.");
    const name = photo ? `telegram-${Date.now()}.jpg` : m.document!.file_name ?? "document.pdf";
    const mime = photo ? "image/jpeg" : mimeOf(name, m.document!.mime_type ?? "");
    if (!UPLOAD_MIME.includes(mime)) return send(chatId, /\.dwg$/i.test(name) ? "I can't open DWG. Ask the architect to save it as DXF or PDF, and send that." : "I can read photos, PDFs, Excel sheets and DXF or IFC drawings.");
    const file = new File([(await download(attached.file_id)).bytes], name, { type: mime });
    try {
      if (!can(user, "agent")) { // no AI for this role: keep the photo as before
        const doc = await saveUpload(user, file, "photos", { title: m.caption?.slice(0, 120) || undefined });
        return send(chatId, doc.status === "review" ? "📷 Saved. The family will check it." : "📷 Saved to site photos.");
      }
      const doc = await saveUpload(user, file, "chat", { title: m.caption?.slice(0, 120) || undefined });
      await tg("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
      return reply(chatId, await ask(user, m.caption ?? "", "telegram", [doc.id]));
    } catch (e) { if (e instanceof UploadError) return send(chatId, e.message); throw e; }
  }

  let question = text;
  if (m.voice) {
    const ai = await getAI();
    const { bytes } = await download(m.voice.file_id);
    const r = await transcribe({ apiKey: ai.apiKey, model: ai.speech, base64: Buffer.from(bytes).toString("base64"), format: "ogg" });
    await logRun(user.id, "voice", { input: ai.speech, output: r.text, tokens: r.usage.tokens, cost: r.usage.cost });
    question = r.text;
    if (!question) return send(chatId, "I couldn't hear that. Try again or type it.");
    await send(chatId, `🎙 "${question}"`);
  }
  if (!question) return send(chatId, HELP);
  if (!can(user, "agent")) return send(chatId, "The AI helper is not on for your role. Try /today.");
  await tg("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
  return reply(chatId, await ask(user, question, "telegram"));
}
