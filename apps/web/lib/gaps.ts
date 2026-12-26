import { db, bills, contacts, purchases, documents, permits, eq, and, desc, gte, isNull, or, type User } from "@site/db";
import { can, inr, fmtDate, today, addDays, canSeeFolder } from "@site/shared";
import { getDues, purchasesWaiting } from "./queries";
import { openDrafts, parseData, KINDS, alike } from "./drafts";
import type { DraftKind } from "./draft-types";

export type Gap = { what: string; url: string };

/** What is pending or missing in the records, found by code. Each person sees only what their role may see. */
export async function findGaps(user: User): Promise<Gap[]> {
  const out: Gap[] = [], money = can(user, "money");
  for (const d of await openDrafts(user.id)) {
    const x = parseData(d);
    out.push({ what: `Not saved yet: ${KINDS[d.kind as DraftKind].label.toLowerCase()}${x.dealer || x.item || x.title || x.name ? ` (${x.dealer ?? x.item ?? x.title ?? x.name})` : ""}`, url: d.chatId ? `/app/agent?chat=${d.chatId}` : "/app/agent" });
  }
  if (can(user, "review")) for (const d of (await db.select().from(documents).where(eq(documents.status, "review")).orderBy(desc(documents.id)).limit(20)).filter((d) => canSeeFolder(user, d.folder)))
    out.push({ what: `Upload to check: ${d.title}`, url: `/app/review/${d.id}` });
  if (money) {
    const rows = await db.select({ id: bills.id, no: bills.billNo, dealer: contacts.name, total: bills.total, paid: bills.paid, date: bills.date, dueOn: bills.dueOn, documentId: bills.documentId }).from(bills).innerJoin(contacts, eq(contacts.id, bills.contactId)).orderBy(desc(bills.date));
    for (const b of rows) if (b.paid < b.total && b.dueOn && b.dueOn < today()) out.push({ what: `Overdue: ${inr(b.total - b.paid)} to ${b.dealer}, bill ${b.no}, was due ${fmtDate(b.dueOn)}`, url: `/app/bills/${b.id}` });
    for (const d of await getDues()) if (d.owed < 0) out.push({ what: `Advance not used up: ${d.name} has ${inr(-d.owed)} of ours since ${fmtDate(d.last)}`, url: `/app/money/${d.id}` });
    // Goods that came with no bill from that dealer around the delivery.
    const came = await db.select().from(purchases).where(and(eq(purchases.status, "delivered"), gte(purchases.createdAt, new Date(Date.now() - 60 * 864e5))));
    for (const p of came) {
      const from = addDays(today(p.createdAt), -7);
      if (p.dealer && !rows.some((b) => alike(b.dealer, p.dealer!) >= 0.7 && b.date >= from)) out.push({ what: `No bill yet for ${p.item} (${p.receivedQty ?? p.qty} ${p.unit}) from ${p.dealer}`, url: "/app/bills" });
    }
    for (const b of rows.filter((b) => !b.documentId).slice(0, 5)) out.push({ what: `No photo of bill ${b.no} from ${b.dealer}`, url: `/app/bills/${b.id}` });
  }
  if (can(user, "purchases.view")) for (const p of await purchasesWaiting()) {
    if (p.status === "requested") out.push({ what: `Waiting for approval: ${p.item}, ${p.qty} ${p.unit}`, url: "/app/purchases" });
    else if (p.neededBy && p.neededBy < today()) out.push({ what: `Not delivered: ${p.item}, ${p.qty} ${p.unit}, needed by ${fmtDate(p.neededBy)}`, url: "/app/purchases" });
  }
  if (can(user, "permits.view")) for (const p of await db.select().from(permits).where(or(eq(permits.status, "Approved"), isNull(permits.approvedOn))))
    if (p.status === "Approved" && p.expiresOn && p.expiresOn < addDays(today(), 60)) out.push({ what: `${p.name} ${p.expiresOn < today() ? "expired" : "expires"} on ${fmtDate(p.expiresOn)}`, url: "/app/permits" });
    else if (p.status !== "Approved") out.push({ what: `Permission not approved yet: ${p.name} (${p.status})`, url: "/app/permits" });
  return out;
}
