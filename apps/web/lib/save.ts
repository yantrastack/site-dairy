import { db, contacts, bills, billItems, ledger, permits, quotes, quoteItems, documents, eq, and, sql, type User } from "@site/db";
import { audit } from "./audit";
import { LEDGER_KINDS, isPaid, type LedgerKind } from "@site/shared";

type DB = typeof db;

export class SaveError extends Error {}

/** Find a dealer by name (case-insensitive) or create one. */
export async function upsertContact(name: string, extra: { gstin?: string | null; phone?: string | null; type?: string } = {}) {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean) throw new SaveError("Add the dealer name.");
  const found = await db.select().from(contacts).where(sql`lower(${contacts.name}) = ${clean.toLowerCase()}`).get();
  if (found) {
    if (extra.gstin && !found.gstin) await db.update(contacts).set({ gstin: extra.gstin }).where(eq(contacts.id, found.id));
    return found;
  }
  const [c] = await db.insert(contacts).values({ name: clean, type: extra.type ?? "dealer", gstin: extra.gstin ?? null, phone: extra.phone ?? null }).returning();
  return c;
}

export type BillInput = {
  dealer: string; gstin: string | null; billNo: string; date: string; stageId: number | null;
  items: { name: string; qty: number; unit: string; rate: number; amount: number }[];
  total: number; gst: number; paidNow: number; mode: string | null; source: string; dueOn: string | null; documentId: number | null;
};

/** One bill = bill + lines + a purchase on the dealer's khata, and a payment entry if something was paid now. All or nothing. */
export async function saveBill(user: User, b: BillInput) {
  if (!b.billNo) throw new SaveError("Add the bill number. If the bill has none, write the date, e.g. 07-12.");
  if (b.total <= 0) throw new SaveError("The total must be more than zero.");
  if (b.paidNow < 0 || b.paidNow > b.total) throw new SaveError("Paid now must be between 0 and the total.");
  const c = await upsertContact(b.dealer, { gstin: b.gstin });
  const dup = await db.select({ id: bills.id }).from(bills).where(and(eq(bills.contactId, c.id), eq(bills.billNo, b.billNo))).get();
  if (dup) throw new SaveError(`Bill ${b.billNo} from ${c.name} is already saved. Open Bills to see it.`);
  const bill = await db.transaction(async (tx) => {
    const [bill] = await tx.insert(bills).values({
      contactId: c.id, billNo: b.billNo, date: b.date, stageId: b.stageId, total: b.total, gst: b.gst, paid: b.paidNow,
      source: b.source, dueOn: b.paidNow < b.total ? b.dueOn : null, documentId: b.documentId, createdBy: user.id,
    }).returning();
    if (b.items.length) await tx.insert(billItems).values(b.items.map((i) => ({ ...i, billId: bill.id })));
    await tx.insert(ledger).values({ contactId: c.id, date: b.date, kind: "purchase", amount: b.total, billId: bill.id, note: `Bill ${b.billNo}`, createdBy: user.id });
    if (b.paidNow > 0) await tx.insert(ledger).values({ contactId: c.id, date: b.date, kind: "payment", amount: b.paidNow, billId: bill.id, mode: b.mode, source: b.source, createdBy: user.id });
    if (b.documentId) await tx.update(documents).set({ status: "ok", linkType: "bill", linkId: bill.id }).where(eq(documents.id, b.documentId));
    return bill;
  });
  await audit(user.id, "create", "bill", bill.id, { total: b.total, dealer: c.name }); // outside the transaction: SQLite allows one writer
  return bill;
}

export type PermitInput = { id: number | null; name: string; authority: string | null; refNo: string | null; status: string; appliedOn: string | null; approvedOn: string | null; expiresOn: string | null; fee: number; notes: string | null; documentId: number | null };

export async function savePermit(user: User, p: PermitInput) {
  if (!p.name) throw new SaveError("Add what this permission is for.");
  const values = { name: p.name, authority: p.authority, refNo: p.refNo, status: p.status, appliedOn: p.appliedOn, approvedOn: p.approvedOn, expiresOn: p.expiresOn, fee: p.fee, notes: p.notes, ...(p.documentId ? { documentId: p.documentId } : {}) };
  const [row] = p.id
    ? await db.update(permits).set(values).where(eq(permits.id, p.id)).returning()
    : await db.insert(permits).values(values).returning();
  if (p.documentId) await db.update(documents).set({ status: "ok", linkType: "permit", linkId: row.id }).where(eq(documents.id, p.documentId));
  await audit(user.id, p.id ? "update" : "create", "permit", row.id, { status: p.status });
  return row;
}

export type QuoteInput = { label: string; contactName: string | null; date: string | null; type: string; total: number; areaSft: number; notes: string | null; documentId: number | null;
  items: { code: string | null; category: string; item: string; spec: string; status: string; target?: string | null; note?: string | null }[] };

export async function saveQuote(user: User, q: QuoteInput) {
  if (!q.label) throw new SaveError("Give the quote a name, e.g. the builder's name.");
  const row = await db.transaction(async (tx) => {
    const [row] = await tx.insert(quotes).values({ label: q.label, contactName: q.contactName, date: q.date, type: q.type, total: q.total, areaSft: q.areaSft, notes: q.notes, documentId: q.documentId }).returning();
    if (q.items.length) await tx.insert(quoteItems).values(q.items.map((i) => ({ ...i, quoteId: row.id })));
    if (q.documentId) await tx.update(documents).set({ status: "ok", linkType: "quote", linkId: row.id }).where(eq(documents.id, q.documentId));
    return row;
  });
  await audit(user.id, "create", "quote", row.id, { total: q.total });
  return row;
}

export type EntryInput = { contactId: number; kind: LedgerKind; amount: number; billId: number | null; date: string; mode: string | null; source: string | null; note: string | null };

/** A payment, advance, return, credit note or credit purchase on a dealer's khata. A payment against a bill can never take it past its total, even when two people pay at once. */
export async function addLedgerEntry(user: User, e: EntryInput, d: DB = db) {
  if (!LEDGER_KINDS.includes(e.kind)) throw new SaveError("Pick what this is.");
  if (!Number.isInteger(e.amount) || e.amount <= 0) throw new SaveError("Enter an amount more than zero.");
  if (!(await d.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, e.contactId)).get())) throw new SaveError("That dealer was not found.");
  const payment = e.kind === "payment", paid = isPaid(e.kind);
  if (e.kind === "advance" && e.billId) throw new SaveError("An advance is not for one bill. Choose Paid instead.");
  const row = { contactId: e.contactId, date: e.date, kind: e.kind, amount: e.amount, billId: e.billId, mode: paid ? e.mode : null, source: paid ? e.source || "own" : null, note: e.note, createdBy: user.id };
  let id: number;
  if (e.billId && payment) {
    const b = await d.select().from(bills).where(eq(bills.id, e.billId)).get();
    if (!b || b.contactId !== e.contactId) throw new SaveError("That bill is not from this dealer.");
    // Both statements re-check "still enough due" and run as one batch (one transaction), so they succeed or fail together.
    const fits = sql`exists (select 1 from ${bills} where ${bills.id} = ${e.billId} and ${bills.paid} + ${e.amount} <= ${bills.total})`;
    const [ins, upd] = await d.batch([
      d.run(sql`insert into ${ledger} (contact_id, date, kind, amount, bill_id, mode, source, note, created_by, created_at)
        select ${row.contactId}, ${row.date}, ${row.kind}, ${row.amount}, ${row.billId}, ${row.mode}, ${row.source}, ${row.note}, ${row.createdBy}, ${Math.floor(Date.now() / 1000)} where ${fits}`),
      d.update(bills).set({ paid: sql`${bills.paid} + ${e.amount}` }).where(and(eq(bills.id, e.billId), sql`${bills.paid} + ${e.amount} <= ${bills.total}`)).returning({ id: bills.id }),
    ]);
    if (!upd.length) {
      const now = await d.select({ total: bills.total, paid: bills.paid }).from(bills).where(eq(bills.id, e.billId)).get();
      throw new SaveError(`Only ${Math.max(0, (now?.total ?? 0) - (now?.paid ?? 0))} is due on that bill.`);
    }
    id = Number(ins.lastInsertRowid);
  } else {
    [{ id }] = await d.insert(ledger).values(row).returning({ id: ledger.id });
  }
  await audit(user.id, "create", "ledger", id, { kind: e.kind, amount: e.amount }, d);
  return id;
}
