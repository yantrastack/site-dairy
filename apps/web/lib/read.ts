import * as XLSX from "xlsx";
import { extractDocument, type BillData, type DocData, type Usage } from "@site/ai";
import { db, documents, quoteItems, eq, isNotNull, type Doc, type User } from "@site/db";
import { can, today, DXF, IFC } from "@site/shared";
import { CadError, readDxf, readIfc, type DxfAnswer } from "@site/planner";
import { fromBoxes, roomSize, type Plan } from "@site/planner/plan";
import { getAI } from "./settings";
import { getFile } from "./storage";
import { logRun } from "./audit";
import { notifyRole } from "./push";
import { billDoubts, fromBill, fromPermit, fromQuote, KINDS, putDraft } from "./drafts";
import type { DraftKind, DraftView } from "./draft-types";

/* Any file sent in the chat → what it is, what it says, the right folder, and a card to check. */

const FOLDER: Record<DocData["kind"], string> = { bill: "bills", permit: "permits", quote: "quotes", drawing: "plans", site_photo: "photos", loan: "loan", warranty: "warranties", design: "designs", other: "chat" };
const PAPERS = ["bill", "permit", "quote"] as const;
type Paper = (typeof PAPERS)[number];
export type Digest = { doc: Doc; about: string; draft: DraftView | null };

const isSheet = (mime: string) => mime.endsWith("spreadsheetml.sheet");
function sheetText(bytes: Uint8Array) {
  const wb = XLSX.read(bytes, { type: "array" });
  return wb.SheetNames.map((n) => `Sheet ${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n]!, { blankrows: false })}`).join("\n\n").slice(0, 60_000);
}

/** The paper readers need our checklist codes for quotes. */
export async function quoteContext() {
  const codes = await db.selectDistinct({ code: quoteItems.code, item: quoteItems.item }).from(quoteItems).where(isNotNull(quoteItems.code));
  return "Checklist codes:\n" + [...new Map(codes.map((c) => [c.code, `${c.code}: ${c.item}`])).values()].join("\n");
}

/** Reads one paper with the cheap model; a bill that fails our checks is read again by a different one, and the cleaner reading wins. */
export async function readPaper(kind: Paper, file: Parameters<typeof extractDocument>[0]["file"], userId: number | null) {
  const ai = await getAI();
  const extraContext = kind === "quote" ? await quoteContext() : `Today is ${today()}.`;
  const once = async (model: string) => {
    const r = await extractDocument({ apiKey: ai.apiKey, model, kind, file, extraContext });
    await logRun(userId, `read:${kind}`, { input: model, tokens: r.usage.tokens, cost: r.usage.cost });
    return r.data;
  };
  let data: Awaited<ReturnType<typeof once>> | null = null, failed: unknown = null;
  try { data = await once(ai.vision); } catch (e) { failed = e; }
  const doubts = data ? (kind === "bill" ? billDoubts(data as BillData) : 0) : 99;
  if (doubts && ai.vision2 !== ai.vision) {
    const again = await once(ai.vision2).catch(() => null);
    if (again && (kind !== "bill" || billDoubts(again as BillData) < doubts)) data = again;
  }
  if (!data) throw failed;
  return data;
}

/** First look at a file: kind, title and its words. The words are kept on the document so the chat can search them. */
export async function describe(doc: Doc, userId: number | null, file: Parameters<typeof extractDocument>[0]["file"], note?: string) {
  const ai = await getAI();
  const go = async (model: string) => {
    const r: { data: DocData; usage: Usage } = await extractDocument({ apiKey: ai.apiKey, model, kind: "doc", file, extraContext: note ? `The sender wrote: "${note.slice(0, 300)}"` : undefined });
    await logRun(userId, "read:any", { input: model, output: r.data.title, tokens: r.usage.tokens, cost: r.usage.cost });
    return r.data;
  };
  return go(ai.vision).catch(() => go(ai.vision2));
}

const planText = (p: Plan) => p.floors.map((f) => `${f.name}: ${f.rooms.map((r) => `${r.name} ${r.size ?? roomSize(r)}`).join(", ")}`).join("\n");

/** Everything the chat does with one file. Never throws: a file that can't be read is kept and explained. */
export async function digest(user: User, doc: Doc, o: { chatId: number; note?: string; step?: (s: string) => void }): Promise<Digest> {
  o.step?.(`Reading ${doc.title}`);
  const set = async (v: Partial<typeof documents.$inferInsert>) => { [doc] = await db.update(documents).set(v).where(eq(documents.id, doc.id)).returning(); };
  try {
    if (doc.mime.startsWith("video/")) { await set({ folder: "photos", status: user.needsReview ? "review" : "ok" }); return { doc, about: "A video, saved in site photos. Videos are not looked into.", draft: null }; }
    const bytes = await getFile(doc.fileKey);
    if (!bytes) throw new Error("The file could not be found.");
    if (doc.mime === DXF || doc.mime === IFC) return await cad(user, doc, bytes, o.chatId, set);
    const file = isSheet(doc.mime) ? { text: sheetText(bytes) } : { name: doc.title, mime: doc.mime, base64: Buffer.from(bytes).toString("base64") };
    const seen = await describe(doc, user.id, file, o.note);
    const paper = (PAPERS as readonly string[]).includes(seen.kind) ? (seen.kind as Paper) : null;
    await set({
      text: seen.text.slice(0, 30_000), title: seen.title.slice(0, 120) || doc.title,
      folder: isSheet(doc.mime) && !paper ? "sheets" : FOLDER[seen.kind], status: paper || user.needsReview ? "review" : "ok",
    });
    if (seen.kind === "drawing") return { doc, about: `A drawing, saved in Plans. Its text:\n${doc.text}`, draft: await drawing(user, doc, file, o) };
    if (!paper) return { doc, about: `${seen.kind === "site_photo" ? "A site photo. It shows" : `Saved in ${doc.folder}. It says`}:\n${doc.text}`, draft: null };

    o.step?.(`Checking the ${paper}`);
    const data = await readPaper(paper, file, user.id);
    await set({ extracted: JSON.stringify(data), extractError: null });
    const kind: DraftKind = paper;
    if (!can(user, KINDS[kind].perm)) {
      await notifyRole(["owner", "family"], "review", String(doc.id), { title: "📥 Waiting for review", body: `${doc.title} from ${user.name}`, url: `/app/review/${doc.id}` }, user.id);
      return { doc, about: `A ${paper}. It is saved and the family has been told to check it. This person can't save it or see its amounts.`, draft: null };
    }
    const d = paper === "bill" ? fromBill(data as never) : paper === "permit" ? fromPermit(data as never) : fromQuote(data as never);
    const draft = await putDraft(user, { chatId: o.chatId, kind, data: d as Record<string, unknown>, documentId: doc.id, trusted: true });
    return { doc, about: `A ${paper}. Card ${draft.id} was made from it.`, draft };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    // An unread paper must not vanish: it waits in the inbox where a person can type the details.
    await set({ extractError: why.slice(0, 500), status: "review" });
    return { doc, about: `This file is kept but could not be read: ${why.slice(0, 300)}`, draft: null };
  }
}

type Setter = (v: Partial<typeof documents.$inferInsert>) => Promise<void>;
async function cad(user: User, doc: Doc, bytes: Uint8Array, chatId: number, set: Setter): Promise<Digest> {
  await set({ folder: "plans", status: user.needsReview ? "review" : "ok" });
  const allowed = can(user, KINDS.plan.perm);
  if (doc.mime === IFC) {
    const { rooms, walls } = await readIfc(bytes);
    await set({ text: `IFC model. Walls: ${walls}. Rooms: ${rooms.join(", ")}` });
    const draft = allowed ? await putDraft(user, { chatId, kind: "plan", data: { title: doc.title, ifc: { rooms, walls } }, documentId: doc.id, trusted: true }) : null;
    return { doc, about: `A 3D (IFC) model with ${walls} walls and ${rooms.length} named rooms.`, draft };
  }
  const r = readDxf(Buffer.from(bytes).toString("utf8"));
  if (r.ask) return { doc, about: `A CAD drawing (document ${doc.id}). Ask the person: ${r.ask.question} Choices: ${r.ask.options.join(", ")}. Then call read_cad with the answer.`, draft: null };
  await set({ text: `CAD drawing.\n${planText(r.plan)}` });
  return { doc, about: `A CAD drawing. Rooms:\n${planText(r.plan)}`, draft: allowed ? await putDraft(user, { chatId, kind: "plan", data: { title: doc.title, plan: r.plan }, documentId: doc.id, trusted: true }) : null };
}

/** The same DXF again, now with the person's answer about units, wall layer or north. */
export async function readCad(user: User, documentId: number, answer: DxfAnswer, chatId: number, draftId?: number | null) {
  const doc = await db.select().from(documents).where(eq(documents.id, documentId)).get();
  if (!doc || doc.mime !== DXF || (doc.uploadedBy !== user.id && !can(user, "docs.view"))) throw new CadError("That drawing was not found.");
  const bytes = await getFile(doc.fileKey);
  if (!bytes) throw new CadError("The drawing file is missing. Send it again.");
  const r = readDxf(Buffer.from(bytes).toString("utf8"), answer);
  if (r.ask) return { ask: r.ask };
  await db.update(documents).set({ text: `CAD drawing.\n${planText(r.plan)}` }).where(eq(documents.id, doc.id));
  return { draft: await putDraft(user, { chatId, kind: "plan", data: { title: doc.title, plan: r.plan }, documentId: doc.id, draftId, trusted: true }) };
}

/** A PDF or photo of a floor plan → rooms. Only a draft: a picture is never as exact as CAD. */
async function drawing(user: User, doc: Doc, file: Parameters<typeof extractDocument>[0]["file"], o: { chatId: number; step?: (s: string) => void }) {
  if (!can(user, KINDS.plan.perm)) return null;
  o.step?.("Measuring the rooms");
  const r = await planFromPicture(file, user.id);
  return r ? putDraft(user, { chatId: o.chatId, kind: "plan", data: { title: doc.title, ...r, askNorth: true }, documentId: doc.id, trusted: true }) : null;
}

export async function planFromPicture(file: Parameters<typeof extractDocument>[0]["file"], userId: number | null, model?: string): Promise<{ plan: Plan; noScale: boolean } | null> {
  const ai = await getAI(), use = model ?? ai.vision2;
  const { data, usage } = await extractDocument({ apiKey: ai.apiKey, model: use, kind: "plan", file });
  await logRun(userId, "read:plan", { input: use, tokens: usage.tokens, cost: usage.cost });
  const { floors, scaled } = fromBoxes(data.floors);
  return floors.length ? { plan: { title: data.title ?? "", north: data.north, floors }, noScale: !scaled } : null;
}
