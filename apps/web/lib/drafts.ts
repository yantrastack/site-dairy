import { db, drafts, contacts, bills, billItems, ledger, documents, permits, purchases, dailyLogs, eq, and, desc, isNotNull, type Draft, type User } from "@site/db";
import type { BillData, PermitData, QuoteData } from "@site/ai";
import { can, inr, fmtDate, isYmd, isPaid, today, addDays, itemsTotal, DailyInput, IssueInput, PurchaseInput, type Perm } from "@site/shared";
import { checkPlan, roomSize, type Plan } from "@site/planner/plan";
import { saveBill, savePermit, saveQuote, addLedgerEntry, upsertContact, SaveError, type QuoteInput } from "./save";
import { saveDailyLog, reportIssue, requestPurchase } from "./site";
import { getDues, getStages } from "./queries";
import { audit } from "./audit";
import type { DraftKind, DraftView } from "./draft-types";

/* Cards the chat shows before anything reaches the real tables. The AI fills them, code checks them, a person taps Save. */

type Item = { name: string; qty: number | null; unit: string | null; rate: number | null; amount: number | null };
/** All kinds share one loose shape; each kind uses its own fields. `null` = not known yet. */
export type Data = {
  dealer?: string | null; newDealer?: boolean; gstin?: string | null; billNo?: string | null; date?: string | null; items?: Item[]; total?: number | null; gst?: number | null;
  paidNow?: number | null; dueOn?: string | null; mode?: string | null; source?: string | null; totalOk?: boolean;
  amount?: number | null; note?: string | null;
  item?: string | null; qty?: number | null; unit?: string | null; neededBy?: string | null;
  name?: string | null; authority?: string | null; refNo?: string | null; status?: string | null; appliedOn?: string | null; approvedOn?: string | null; expiresOn?: string | null; fee?: number | null;
  done?: string | null; notDone?: string | null; planTomorrow?: string | null; materialsUsed?: string | null;
  title?: string | null; details?: string | null; severity?: string | null;
  quote?: QuoteInput; noScale?: boolean; askNorth?: boolean; plan?: Plan | null; ifc?: { rooms: string[]; walls: number };
};
type Checked = { missing: string[]; warnings: string[] };
type Kind = {
  label: string; perm: Perm; saveLabel?: string;
  /** What the AI may set, as JSON-schema properties. Empty = made only by reading a file. */
  fields: Record<string, { type: string; description?: string; enum?: string[]; items?: unknown }>;
  about?: string;
  check: (d: Data, draftId: number) => Promise<Checked>;
  rows: (d: Data) => [string, string | null | undefined][];
  save: (u: User, d: Data, documentId: number | null) => Promise<{ id: number; url: string }>;
};

const s = (description: string) => ({ type: "string", description }), n = (description: string) => ({ type: "number", description });
const DATE = s("YYYY-MM-DD");
const MODE = { type: "string", enum: ["UPI", "Bank", "Cash"] }, SOURCE = { type: "string", enum: ["own", "loan", "family"], description: "whose money; leave out unless said" };
const DEALER = s("dealer or mastri, spelled as in the known list when it is one of them"), NEW = { type: "boolean", description: "true only after the person said this is a new dealer or mastri" };
const SOURCES: Record<string, string> = { own: "Own money", loan: "Home loan", family: "Family" };
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const day = (d?: string | null) => (d ? fmtDate(d) : null);

/* ---------- names ---------- */
const plain = (x: string) => x.toLowerCase().replace(/\b(m\/s|sri|shri|sree|the|and|co|traders?|enterprises?|stores?|garu)\b/g, " ").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
/** How alike two names are, 0 to 1 (shared letter pairs). */
export function alike(a: string, b: string) {
  const pairs = (x: string) => { const t = x.replace(/ /g, ""); return Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)); };
  const p = pairs(plain(a) || a.toLowerCase()), q = pairs(plain(b) || b.toLowerCase()), left = [...q];
  const both = p.filter((x) => { const i = left.indexOf(x); if (i < 0) return false; left.splice(i, 1); return true; }).length;
  return p.length + q.length ? (2 * both) / (p.length + q.length) : 0;
}
/** The dealer a name means: the same name or GSTIN, else the closest one worth asking about. */
export async function findDealer(name: string, gstin?: string | null) {
  const all = await db.select().from(contacts), low = name.trim().replace(/\s+/g, " ").toLowerCase();
  const same = all.find((c) => c.name.toLowerCase() === low) ?? (gstin ? all.find((c) => c.gstin === gstin) : undefined);
  if (same) return { same, close: null };
  const [best] = all.map((c) => ({ c, v: alike(c.name, name) })).sort((a, b) => b.v - a.v);
  return { same: null, close: best && best.v >= 0.55 ? best.c : null };
}
async function checkDealer(d: Data, out: Checked) {
  if (!d.dealer) { out.missing.push("Which dealer or mastri is this?"); return null; }
  const { same, close } = await findDealer(d.dealer, d.gstin);
  if (same) { d.dealer = same.name; return same; }
  if (d.newDealer) return null;
  out.missing.push(close ? `Is “${d.dealer}” the same as ${close.name}, or someone new?` : `“${d.dealer}” is not in our list. Is this a new dealer or mastri?`);
  return null;
}
function checkDate(d: Data, out: Checked, what: string) {
  if (!d.date) out.missing.push(`What is the date of this ${what}?`);
  else if (d.date > today()) out.missing.push(`The date ${fmtDate(d.date)} is in the future. What is the right date?`);
  else if (d.date < addDays(today(), -90)) out.warnings.push(`The date is ${fmtDate(d.date)}, more than 3 months ago. Check the year.`);
}

/* ---------- money entries ---------- */
const money = (label: string, about: string): Kind => ({
  label, perm: "money.write", about,
  fields: { dealer: DEALER, newDealer: NEW, amount: n("whole rupees; 25 వేలు = 25000, 1.5 lakh = 150000"), date: DATE, mode: MODE, source: SOURCE, note: s("what it was for"), ...(label === "Payment" ? { billNo: s("bill it pays, when said") } : {}) },
  async check(d) {
    const out: Checked = { missing: [], warnings: [] }, kind = label.toLowerCase();
    const c = await checkDealer(d, out);
    if (!d.amount || d.amount <= 0) out.missing.push("How much?");
    checkDate(d, out, kind);
    if (isPaid(kind) && !d.mode) out.missing.push("Paid by UPI, bank or cash?");
    if (!c || !d.amount) return out;
    const owed = (await getDues()).find((x) => x.id === c.id)?.owed ?? 0;
    if (label === "Payment") {
      const open = (await db.select().from(bills).where(eq(bills.contactId, c.id)).orderBy(bills.date)).filter((b) => b.paid < b.total);
      if (d.billNo) {
        const b = open.find((b) => b.billNo.toLowerCase() === d.billNo!.toLowerCase());
        if (!b) out.missing.push(`I can't find an unpaid bill ${d.billNo} from ${c.name}. Which bill is it?`);
        else if (d.amount > b.total - b.paid) out.missing.push(`Only ${inr(b.total - b.paid)} is due on bill ${b.billNo}. What is the right amount?`);
      } else if (open.length) out.warnings.push(`Not tied to one bill. Unpaid: ${open.slice(0, 4).map((b) => `${b.billNo} (${inr(b.total - b.paid)})`).join(", ")}. Tell me the bill number to tie it.`);
      if (d.amount > owed) out.warnings.push(owed > 0 ? `We owe ${c.name} only ${inr(owed)}. The rest becomes an advance.` : `We don't owe ${c.name} anything now, so this becomes an advance.`);
    }
    const dup = d.date && await db.select({ id: ledger.id }).from(ledger).where(and(eq(ledger.contactId, c.id), eq(ledger.amount, d.amount), eq(ledger.date, d.date), eq(ledger.kind, kind))).get();
    if (dup) out.warnings.push(`A ${kind} of ${inr(d.amount)} to ${c.name} on ${fmtDate(d.date)} is already saved. Save again only if there were two.`);
    return out;
  },
  rows: (d) => [[label === "Return" ? "Dealer" : "To", d.dealer], ["Amount", d.amount ? inr(d.amount) : null], ["Date", day(d.date)], ["By", d.mode], ["Money from", isPaid(label.toLowerCase()) ? SOURCES[d.source ?? "own"] : null], ["For bill", d.billNo], ["Note", d.note]],
  async save(u, d) {
    const c = await upsertContact(d.dealer!, { type: label === "Advance" ? "mastri" : "dealer" });
    const b = d.billNo ? (await db.select().from(bills).where(eq(bills.contactId, c.id))).find((b) => b.billNo.toLowerCase() === d.billNo!.toLowerCase()) : null;
    if (d.billNo && !b) throw new SaveError(`Bill ${d.billNo} was not found.`);
    const id = await addLedgerEntry(u, { contactId: c.id, kind: label.toLowerCase() as "payment", amount: Math.round(d.amount!), billId: b?.id ?? null, date: d.date!, mode: d.mode ?? null, source: d.source ?? "own", note: d.note ?? null });
    return { id, url: `/app/money/${c.id}` };
  },
});

/** Same material on two bills: "UltraTech OPC 53 Cement" and "OPC cement 53 grade". The size (12mm) must match. */
function sameItem(a: string, b: string) {
  const size = (x: string) => (x.match(/\d+(\.\d+)?\s*(mm|inch|")/i)?.[0] ?? "").replace(/\s/g, "").toLowerCase();
  const grade = (x: string) => x.match(/\b(opc|ppc|psc|fe\s*\d+)/i)?.[0].replace(/\s/g, "").toLowerCase(); // OPC and PPC, or Fe 500 and Fe 550, have different prices
  if (grade(a) && grade(b) && grade(a) !== grade(b)) return false;
  return size(a) === size(b) && alike(a, b) >= 0.6;
}

export const KINDS: Record<DraftKind, Kind> = {
  payment: money("Payment", "Money paid to a dealer for goods already bought."),
  advance: money("Advance", "Money given to a dealer or mastri before the bill or the work (advance, అడ్వాన్స్)."),
  return: money("Return", "Goods sent back to a dealer: reduces what we owe."),
  bill: {
    label: "Bill", perm: "money.write", about: "A purchase bill told in words. For a photo or PDF the card already exists: update it instead.",
    fields: {
      dealer: DEALER, newDealer: NEW, gstin: s("dealer's GSTIN"), billNo: s("bill number; if it has none use the date like 07-12"), date: DATE,
      items: { type: "array", description: "all lines (replaces the old ones)", items: { type: "object", properties: { name: s("item"), qty: n(""), unit: s("bags, kg, tons, cft, nos"), rate: n(""), amount: n("") }, required: ["name"] } },
      total: n("bill total with GST, whole rupees"), gst: n("GST part"), paidNow: n("paid at once: 0 if all on credit, the total if fully paid"), mode: MODE, source: SOURCE, dueOn: DATE,
      totalOk: { type: "boolean", description: "true only after the person confirmed the total although the lines do not add up" },
    },
    async check(d) {
      const out: Checked = { missing: [], warnings: [] };
      const c = await checkDealer(d, out);
      if (!d.billNo) out.missing.push("What is the bill number? If there is none, I will use the date.");
      checkDate(d, out, "bill");
      const lines = itemsTotal(d.items ?? []), slack = Math.max(2, (d.total ?? 0) * 0.005);
      if (!d.total || d.total <= 0) out.missing.push("What is the bill total?");
      else if (lines && !d.totalOk && Math.abs(lines - d.total) > slack && Math.abs(lines + (d.gst ?? 0) - d.total) > slack)
        out.missing.push(`The lines add up to ${inr(lines)}${d.gst ? ` (${inr(lines + d.gst)} with GST)` : ""} but the total says ${inr(d.total)}. Which is right?`);
      for (const i of d.items ?? []) if (i.qty && i.rate && i.amount && Math.abs(i.qty * i.rate - i.amount) > Math.max(2, i.amount * 0.01)) out.warnings.push(`${i.name}: ${i.qty} × ${inr(i.rate)} is ${inr(i.qty * i.rate)}, but the bill says ${inr(i.amount)}.`);
      if (d.gstin && !GSTIN.test(d.gstin)) out.warnings.push(`GSTIN ${d.gstin} does not look right (15 letters and digits).`);
      if (d.paidNow == null) out.missing.push("Is it paid, part paid, or on credit?");
      else if (d.total && d.paidNow > d.total) out.missing.push(`Paid ${inr(d.paidNow)} is more than the total. How much was paid?`);
      else if (d.paidNow > 0 && !d.mode) out.missing.push("Paid by UPI, bank or cash?");
      if (!c) return out;
      const old = await db.select().from(bills).where(eq(bills.contactId, c.id));
      const same = d.billNo && old.find((b) => b.billNo.toLowerCase() === d.billNo!.toLowerCase());
      if (same) out.missing.push(`Bill ${same.billNo} from ${c.name} is already saved (${inr(same.total)}, ${fmtDate(same.date)}). Is this a different bill? If yes, what is its number?`);
      else if (d.total && d.date) { const twin = old.find((b) => b.total === d.total && Math.abs(Date.parse(b.date) - Date.parse(d.date!)) <= 3 * 864e5); if (twin) out.warnings.push(`Looks like bill ${twin.billNo} saved on ${fmtDate(twin.date)}: same dealer and total.`); }
      const came = d.items?.length ? (await db.select().from(purchases).where(and(eq(purchases.status, "delivered"), isNotNull(purchases.dealer))).orderBy(desc(purchases.id)).limit(60)).filter((p) => alike(p.dealer!, c.name) >= 0.7) : [];
      for (const i of d.items ?? []) { const p = came.find((p) => sameItem(p.item, i.name)), got = p?.receivedQty ?? p?.qty; if (p && i.qty && got !== i.qty && p.unit.toLowerCase().replace(/s$/, "") === (i.unit ?? "").toLowerCase().replace(/s$/, "")) out.warnings.push(`${i.name}: billed ${i.qty} ${i.unit}, but ${got} came.`); }
      const adv = (await getDues()).find((x) => x.id === c.id)?.owed ?? 0;
      if (adv < 0) out.warnings.push(`${c.name} still has our advance of ${inr(-adv)}. It is adjusted in the account automatically.`);
      const paid = d.items?.length ? await db.select({ name: billItems.name, unit: billItems.unit, rate: billItems.rate, date: bills.date, dealer: contacts.name }).from(billItems)
        .innerJoin(bills, eq(bills.id, billItems.billId)).innerJoin(contacts, eq(contacts.id, bills.contactId)).orderBy(desc(bills.date)).limit(400) : [];
      for (const i of d.items ?? []) {
        const last = i.rate ? paid.find((p) => p.rate > 0 && p.unit.toLowerCase().replace(/s$/, "") === (i.unit ?? "").toLowerCase().replace(/s$/, "") && sameItem(p.name, i.name)) : null;
        if (last && i.rate! > last.rate * 1.1) out.warnings.push(`${i.name}: ${inr(i.rate)} is ${Math.round((i.rate! / last.rate - 1) * 100)}% more than ${inr(last.rate)} we paid ${last.dealer} on ${fmtDate(last.date, true)}.`);
      }
      return out;
    },
    rows: (d) => [["Dealer", d.dealer], ["Bill no.", d.billNo], ["Date", day(d.date)], ["Total", d.total ? inr(d.total) : null], ["GST", d.gst ? inr(d.gst) : null],
      ["Paid now", d.paidNow == null ? null : d.paidNow === 0 ? "Nothing, on credit" : `${inr(d.paidNow)}${d.mode ? ` by ${d.mode}` : ""}`], ["Balance", d.total && d.paidNow != null && d.paidNow < d.total ? inr(d.total - d.paidNow) : null], ["Pay by", day(d.dueOn)], ["Money from", d.paidNow ? SOURCES[d.source ?? "own"] : null]],
    async save(u, d, documentId) {
      const items = (d.items ?? []).map((i) => ({ name: i.name, qty: i.qty ?? 1, unit: i.unit || "nos", rate: i.rate ?? i.amount ?? 0, amount: Math.round(i.amount ?? (i.qty ?? 1) * (i.rate ?? 0)) }));
      const b = await saveBill(u, { dealer: d.dealer!, gstin: d.gstin && GSTIN.test(d.gstin) ? d.gstin : null, billNo: d.billNo!, date: d.date!, stageId: (await getStages()).find((x) => x.status === "now")?.id ?? null, items,
        total: Math.round(d.total!), gst: Math.round(d.gst ?? 0), paidNow: Math.round(d.paidNow!), mode: d.mode ?? null, source: d.source ?? "own", dueOn: d.dueOn ?? null, documentId });
      return { id: b.id, url: `/app/bills/${b.id}` };
    },
  },
  purchase: {
    label: "Material request", perm: "purchases.request", about: "Something to buy or order.",
    fields: { item: s("material in English, with size or brand"), qty: n(""), unit: s("bags, tons, cft, nos, load"), neededBy: DATE, note: s("") },
    check: async (d) => ({ missing: [...(d.item ? [] : ["What do we need?"]), ...(d.qty ? [] : ["How much do we need?"]), ...(d.unit ? [] : ["In which unit: bags, tons, cft, nos?"])], warnings: d.neededBy && d.neededBy < today() ? [`${fmtDate(d.neededBy)} is already over.`] : [] }),
    rows: (d) => [["Item", d.item], ["Quantity", d.qty ? `${d.qty} ${d.unit ?? ""}` : null], ["Needed by", day(d.neededBy)], ["Note", d.note]],
    save: async (u, d) => ({ id: (await requestPurchase(u, PurchaseInput.parse({ item: d.item, qty: d.qty, unit: d.unit ?? undefined, neededBy: d.neededBy, note: d.note }))).id, url: "/app/purchases" }),
  },
  daily: {
    label: "Daily update", perm: "daily.write", about: "What happened on site today.",
    fields: { date: DATE, done: s("work done"), notDone: s("not done and why"), planTomorrow: s("plan for tomorrow"), materialsUsed: s("materials used with quantities") },
    async check(d) {
      const out: Checked = { missing: [], warnings: [] };
      d.date ??= today();
      if (d.date > today()) out.missing.push("That date is in the future. Which day is this for?");
      if (!d.done && !d.notDone) out.missing.push("What work was done?");
      if (await db.select({ id: dailyLogs.id }).from(dailyLogs).where(eq(dailyLogs.date, d.date)).get()) out.warnings.push(`There is already an update for ${fmtDate(d.date)}. This adds another.`);
      return out;
    },
    rows: (d) => [["Date", day(d.date)], ["Done", d.done], ["Not done", d.notDone], ["Tomorrow", d.planTomorrow], ["Materials used", d.materialsUsed]],
    save: async (u, d) => ({ id: (await saveDailyLog(u, DailyInput.parse({ date: d.date ?? undefined, done: d.done, notDone: d.notDone, planTomorrow: d.planTomorrow, materialsUsed: d.materialsUsed }))).id, url: "/app/daily" }),
  },
  issue: {
    label: "Problem", perm: "issues.write", about: "A problem on site that someone must fix.",
    fields: { title: s("the problem in one line"), details: s(""), severity: { type: "string", enum: ["high", "medium", "low"], description: "high = unsafe or work has stopped" } },
    check: async (d) => ({ missing: d.title ? [] : ["What is the problem?"], warnings: [] }),
    rows: (d) => [["Problem", d.title], ["Details", d.details], ["How serious", { high: "Urgent", medium: "Normal", low: "Small" }[d.severity ?? "medium"]]],
    save: async (u, d) => ({ id: (await reportIssue(u, IssueInput.parse({ title: d.title, details: d.details, severity: d.severity ?? undefined }))).id, url: "/app/issues" }),
  },
  permit: {
    label: "Permission", perm: "review", about: "A government permission or approval and its status.",
    fields: { name: s("what the permission is for"), authority: s("BuildNow, GWMC, TGNPDCL…"), refNo: s("application or file number"), status: { type: "string", enum: ["Applied", "Approved", "Rejected"] }, appliedOn: DATE, approvedOn: DATE, expiresOn: DATE, fee: n("fee paid, whole rupees"), note: s("") },
    async check(d) {
      const out: Checked = { missing: [], warnings: [] };
      if (!d.name) out.missing.push("What is this permission for?");
      if (!d.status) out.missing.push("Is it applied, approved or rejected?");
      if (d.expiresOn && d.expiresOn < today()) out.warnings.push(`It expired on ${fmtDate(d.expiresOn)}.`);
      else if (d.expiresOn && d.expiresOn < addDays(today(), 60)) out.warnings.push(`It expires soon: ${fmtDate(d.expiresOn)}.`);
      const old = await oldPermit(d);
      if (old) out.warnings.push(`Updates “${old.name}”, which is ${old.status} now.`);
      return out;
    },
    rows: (d) => [["For", d.name], ["Office", d.authority], ["Number", d.refNo], ["Status", d.status], ["Applied", day(d.appliedOn)], ["Approved", day(d.approvedOn)], ["Valid till", day(d.expiresOn)], ["Fee", d.fee ? inr(d.fee) : null], ["Note", d.note]],
    async save(u, d, documentId) {
      const old = await oldPermit(d); // keep what the new paper does not say
      const p = await savePermit(u, { id: old?.id ?? null, name: old?.name ?? d.name!, authority: d.authority ?? old?.authority ?? null, refNo: d.refNo ?? old?.refNo ?? null, status: d.status!, appliedOn: d.appliedOn ?? old?.appliedOn ?? null,
        approvedOn: d.approvedOn ?? old?.approvedOn ?? null, expiresOn: d.expiresOn ?? old?.expiresOn ?? null, fee: Math.round(d.fee ?? old?.fee ?? 0), notes: d.note ?? old?.notes ?? null, documentId });
      return { id: p.id, url: "/app/permits" };
    },
  },
  quote: {
    label: "Quote", perm: "review", fields: {},
    check: async (d) => ({ missing: d.quote?.label ? [] : ["Who gave this quote?"], warnings: d.quote && !d.quote.total ? ["No total found on this quote."] : [] }),
    rows: (d) => [["From", d.quote?.label], ["Date", day(d.quote?.date)], ["Type", d.quote?.type === "labour" ? "Labour only" : "With material"], ["Total", d.quote?.total ? inr(d.quote.total) : null], ["Area", d.quote?.areaSft ? `${d.quote.areaSft} sft` : null],
      ["Lines", d.quote ? `${d.quote.items.length} (${d.quote.items.filter((i) => i.status === "exc").length} not included)` : null]],
    save: async (u, d, documentId) => ({ id: (await saveQuote(u, { ...d.quote!, documentId })).id, url: "/app/quotes" }),
  },
  plan: {
    label: "3D draft", perm: "review", saveLabel: "Use as our 3D plan", fields: {},
    check: async (d) => ({ missing: !d.plan && !d.ifc ? ["I need one more answer before I can draw this."] : d.askNorth ? [`Which side of the sheet does the north arrow point to: up, down, left or right?${d.plan?.north ? ` I read it as ${d.plan.north}, but I often misread the arrow.` : ""}`] : [], warnings: [...(d.askNorth !== undefined ? ["Read from a picture, so a room can be a few feet off. Compare it with the paper. For exact walls, ask the architect for the DXF."] : []), ...(d.noScale ? ["No sizes are printed on this drawing, so these are guesses. Send the DXF or tell me the sizes."] : []), ...(d.plan ? checkPlan(d.plan).slice(0, 6) : []), ...(d.plan && !d.plan.north && !d.askNorth ? ["The north side is not marked. Up on the sheet is taken as north."] : [])] }),
    rows: (d) => d.ifc ? [["Rooms", d.ifc.rooms.slice(0, 20).join(", ") || "none named"], ["Walls", String(d.ifc.walls)]] : (d.plan?.floors ?? []).flatMap((f) => f.rooms.slice(0, 30).map((r) => [d.plan!.floors.length > 1 ? `${r.name} (${f.name})` : r.name, r.size && !d.plan!.north ? r.size : roomSize(r)] as [string, string])),
    async save(u, d, documentId) {
      const { draftScene, addVersion } = await import("./planner");
      const scene = await draftScene(d, documentId);
      const v = await addVersion({ scene, source: "drawing", note: `From ${d.title ?? "a drawing sent in chat"}`, author: u.name });
      return { id: v.id, url: "/planner" };
    },
  },
};

async function oldPermit(d: Data) {
  if (!d.name) return null;
  const all = await db.select().from(permits);
  return (d.refNo ? all.find((p) => p.refNo === d.refNo) : undefined) ?? all.find((p) => alike(p.name, d.name!) >= 0.8 && (!p.refNo || !d.refNo)) ?? null;
}

/* ---------- create, change, show, save ---------- */
export const parseData = (x: Pick<Draft, "data">) => JSON.parse(x.data) as Data;
const DATES = ["date", "dueOn", "neededBy", "appliedOn", "approvedOn", "expiresOn"] as const, NUMS = ["amount", "total", "gst", "paidNow", "qty", "fee"] as const;

/** Keeps only this kind's fields, with sane types. The AI's arguments are untrusted input like any form. */
function tidy(kind: DraftKind, raw: Record<string, unknown>): Data {
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(KINDS[kind].fields)) {
    const v = raw[k];
    if (v === undefined || v === null || v === "") continue;
    if ((DATES as readonly string[]).includes(k)) { if (isYmd(String(v))) out[k] = String(v); }
    else if ((NUMS as readonly string[]).includes(k)) { const x = Number(String(v).replace(/[₹,\s]/g, "")); if (Number.isFinite(x) && x >= 0 && x < 1e9) out[k] = x; }
    else if (f.type === "boolean") out[k] = v === true;
    else if (k === "items") out[k] = (Array.isArray(v) ? v : []).slice(0, 60).map((i: Partial<Item>) => ({ name: String(i.name ?? "").slice(0, 120), qty: num(i.qty), unit: i.unit ? String(i.unit).slice(0, 20) : null, rate: num(i.rate), amount: num(i.amount) })).filter((i) => i.name);
    else if (f.enum) { const hit = f.enum.find((e) => e.toLowerCase() === String(v).toLowerCase()); if (hit) out[k] = hit; }
    else out[k] = String(v).trim().slice(0, 1000);
  }
  return out as Data;
}
const num = (v: unknown) => { const x = typeof v === "number" ? v : v == null || v === "" ? NaN : Number(String(v).replace(/[₹,\s]/g, "")); return Number.isFinite(x) ? x : null; };

export async function view(row: Draft): Promise<DraftView> {
  const k = KINDS[row.kind as DraftKind], d = parseData(row);
  const { missing, warnings } = row.status === "open" ? await k.check(d, row.id) : { missing: [], warnings: [] };
  return {
    id: row.id, kind: row.kind as DraftKind, title: k.label, status: row.status as DraftView["status"], rows: k.rows(d).filter((r): r is [string, string] => !!r[1]),
    items: (d.items ?? []).map((i) => ({ name: i.name, qty: i.qty == null ? "" : `${i.qty} ${i.unit ?? ""}`.trim(), rate: i.rate == null ? "" : inr(i.rate), amount: i.amount == null ? "" : inr(i.amount) })),
    missing, warnings, documentId: row.documentId, url: row.status === "saved" ? await savedUrl(row) : row.kind === "plan" ? `/planner/draft/${row.id}` : null, saveLabel: k.saveLabel ?? "Save", plan: d.plan ?? null,
  };
}
async function savedUrl(row: Draft) {
  const d = parseData(row);
  if (row.kind === "bill") return `/app/bills/${row.resultId}`;
  if (["payment", "advance", "return"].includes(row.kind)) { const c = d.dealer ? (await findDealer(d.dealer)).same : null; return c ? `/app/money/${c.id}` : "/app/money"; }
  return { purchase: "/app/purchases", daily: "/app/daily", issue: "/app/issues", permit: "/app/permits", quote: "/app/quotes", plan: "/planner" }[row.kind] ?? null;
}

/** Makes a card, or changes an open one of the same person. */
export async function putDraft(user: User, a: { chatId: number | null; kind: DraftKind; data: Record<string, unknown>; draftId?: number | null; documentId?: number | null; trusted?: boolean }): Promise<DraftView> {
  const k = KINDS[a.kind];
  if (!can(user, k.perm)) throw new SaveError(`This person is not allowed to save a ${k.label.toLowerCase()}. Ask them to tell the family.`);
  const data = a.trusted ? (a.data as Data) : tidy(a.kind, a.data);
  if (a.draftId) {
    const old = await db.select().from(drafts).where(and(eq(drafts.id, a.draftId), eq(drafts.userId, user.id))).get();
    if (!old || old.kind !== a.kind) throw new SaveError(`There is no open ${k.label.toLowerCase()} card ${a.draftId}.`);
    const merged = { ...parseData(old), ...data };
    const [row] = await db.update(drafts).set({ data: JSON.stringify(merged) }).where(and(eq(drafts.id, old.id), eq(drafts.status, "open"))).returning();
    if (!row) throw new SaveError(`Card ${a.draftId} is already ${old.status}. Make a new one.`);
    return view(row);
  }
  const [row] = await db.insert(drafts).values({ userId: user.id, chatId: a.chatId, kind: a.kind, data: JSON.stringify(data), documentId: a.documentId ?? null }).returning();
  return view(row);
}

export const getDraft = (user: User, id: number) => db.select().from(drafts).where(and(eq(drafts.id, id), eq(drafts.userId, user.id))).get();

/** Tapping Save. Only one tap can win: the card is claimed first, and given back if saving fails. */
export async function saveDraft(user: User, id: number): Promise<DraftView> {
  const row = await getDraft(user, id);
  if (!row) throw new SaveError("That card was not found.");
  const k = KINDS[row.kind as DraftKind], d = parseData(row);
  if (!can(user, k.perm)) throw new SaveError("You are not allowed to do this.");
  if (row.status === "saved") return view(row);
  if (row.status !== "open") throw new SaveError(row.status === "saving" ? "This card is being saved. Look at the records before you try again." : "This card was cancelled.");
  const { missing } = await k.check(d, id);
  if (missing.length) throw new SaveError(missing[0]!);
  const [mine] = await db.update(drafts).set({ status: "saving" }).where(and(eq(drafts.id, id), eq(drafts.status, "open"))).returning();
  if (!mine) throw new SaveError("This card is already being saved.");
  try {
    const { id: resultId } = await k.save(user, d, row.documentId);
    const [done] = await db.update(drafts).set({ status: "saved", resultId, data: JSON.stringify(d) }).where(eq(drafts.id, id)).returning();
    if (row.documentId) await db.update(documents).set({ status: "ok" }).where(eq(documents.id, row.documentId));
    await audit(user.id, "save_draft", row.kind, resultId, { draft: id });
    return view(done);
  } catch (e) {
    await db.update(drafts).set({ status: "open" }).where(and(eq(drafts.id, id), eq(drafts.status, "saving")));
    throw e;
  }
}

/** Cancel a card. Its file stays in the inbox when it still has to be checked. */
export async function dropDraft(user: User, id: number): Promise<DraftView> {
  const [row] = await db.update(drafts).set({ status: "dropped" }).where(and(eq(drafts.id, id), eq(drafts.userId, user.id), eq(drafts.status, "open"))).returning();
  if (!row) throw new SaveError("That card is not open any more.");
  return view(row);
}

/* ---------- what the reader found → card data ---------- */
const ymd = (x: string | null) => (x && isYmd(x) ? x : null);
export const fromBill = (b: BillData): Data => ({
  dealer: b.dealer, gstin: b.gstin?.toUpperCase().replace(/\s/g, "") ?? null, billNo: b.bill_no, date: ymd(b.date), items: b.items, total: b.total == null ? null : Math.round(b.total), gst: b.gst_amount == null ? null : Math.round(b.gst_amount), paidNow: null,
});
export const fromPermit = (p: PermitData): Data => ({ name: p.name, authority: p.authority, refNo: p.ref_no, status: p.status, appliedOn: ymd(p.applied_on), approvedOn: ymd(p.approved_on), expiresOn: ymd(p.expires_on), fee: p.fee, note: p.notes });
export const fromQuote = (q: QuoteData): Data => ({ quote: { label: q.builder ?? "", contactName: q.builder, date: ymd(q.date), type: q.type ?? "turnkey", total: Math.round(q.total ?? 0), areaSft: Math.round(q.area_sft ?? 0), notes: q.notes, documentId: null, items: q.items.map(({ unclear, ...i }) => ({ ...i, note: unclear ? "Unclear on the paper" : null })) } });

/** Bills read badly by one model get a second opinion: this counts what looks wrong. */
export function billDoubts(b: BillData) {
  const lines = itemsTotal(b.items), total = b.total ?? 0, slack = Math.max(2, total * 0.005);
  return [!b.dealer, !b.bill_no, !b.date || !isYmd(b.date) || b.date > today() || b.date < addDays(today(), -90), !total, !b.items.length,
    !!lines && Math.abs(lines - total) > slack && Math.abs(lines + (b.gst_amount ?? 0) - total) > slack,
    b.items.some((i) => i.qty && i.rate && i.amount && Math.abs(i.qty * i.rate - i.amount) > Math.max(2, i.amount * 0.01)),
    ...Object.values(b.confidence).map((c) => c === "low"), !!b.gstin && !GSTIN.test(b.gstin)].filter(Boolean).length;
}

/** Open cards, for the AI's memory of what is on screen and for the reminder of unfinished work. */
export const openDrafts = (userId: number, chatId?: number) => db.select().from(drafts).where(and(eq(drafts.userId, userId), eq(drafts.status, "open"), chatId ? eq(drafts.chatId, chatId) : undefined)).orderBy(desc(drafts.id)).limit(10);
