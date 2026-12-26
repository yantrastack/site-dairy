import Link from "next/link";
import { notFound } from "next/navigation";
import { db, contacts, ledger, bills, eq, desc, asc, sql } from "@site/db";
import { ctx } from "@/lib/ctx";
import { inr, fmtDate, today } from "@site/shared";
import { balance } from "@site/shared";
import { AppBar } from "@/components/appbar";
import { Submit } from "@/components/submit";
import { addEntry, updateContact } from "../actions";

const KIND = { purchase: "Bought", payment: "Paid", advance: "Advance", return: "Returned", credit_note: "Credit note" } as const;

export default async function Khata({ params, searchParams }: { params: Promise<{ contactId: string }>; searchParams: Promise<{ error?: string; ok?: string; bill?: string }> }) {
  const { t, can, locale } = await ctx("money");
  const id = Number((await params).contactId);
  const sp = await searchParams;
  const c = await db.select().from(contacts).where(eq(contacts.id, id)).get();
  if (!c) notFound();
  const [entries, open] = await Promise.all([
    db.select().from(ledger).where(eq(ledger.contactId, id)).orderBy(desc(ledger.date), desc(ledger.id)),
    db.select().from(bills).where(sql`${bills.contactId} = ${id} and ${bills.paid} < ${bills.total}`).orderBy(asc(bills.date)),
  ]);
  const owed = balance(entries);
  return (<>
    <AppBar title={c.name} back="/app/money" locale={locale}>{c.phone && <a className="pill" href={`tel:${c.phone}`}>Call</a>}</AppBar>
    <main className="stack">
      {sp.ok && <div className="okmsg" role="status">{KIND[sp.ok as keyof typeof KIND] ?? "Entry"} saved.</div>}
      <div className="owe"><div style={{ color: "var(--muted)", fontSize: 14 }}>{owed >= 0 ? "We owe" : "They owe us (advance)"}</div><div className="big" style={{ color: owed > 0 ? "var(--alert)" : "var(--done)" }}>{inr(Math.abs(owed))}</div>
        <p>{open.length} bill{open.length === 1 ? "" : "s"} not fully paid.</p></div>

      {can("money.write") && <details className="card" id="pay" open={!!sp.bill || !!sp.error}>
        <summary>Record payment, return or credit</summary>
        <form action={addEntry} className="form">
          <input type="hidden" name="contactId" value={id} />
          {sp.error && <div className="err" role="alert">{sp.error}</div>}
          <div className="radio-seg" role="radiogroup" aria-label="Type">
            {(["payment", "advance", "return", "credit_note", "purchase"] as const).map((k) => <label key={k}><input type="radio" name="kind" value={k} defaultChecked={k === "payment"} /><span>{KIND[k]}</span></label>)}
          </div>
          <div className="two"><div><label htmlFor="amount">Amount (₹)</label><input id="amount" name="amount" inputMode="numeric" required /></div><div><label htmlFor="date">{t("Date")}</label><input id="date" name="date" type="date" defaultValue={today()} /></div></div>
          <div className="two">
            <div><label htmlFor="mode">Paid by</label><select id="mode" name="mode"><option>UPI</option><option>Cash</option><option>Bank</option><option>Cheque</option></select></div>
            <div><label htmlFor="source">Money from</label><select id="source" name="source"><option value="own">Own savings</option><option value="loan">Home loan</option><option value="family">Family</option></select></div>
          </div>
          <div><label htmlFor="billId">Against bill (optional)</label><select id="billId" name="billId" defaultValue={sp.bill ?? ""}><option value="">— Not for one bill —</option>{open.map((b) => <option key={b.id} value={b.id}>{b.billNo}, {fmtDate(b.date, true)}, {inr(b.total - b.paid)} due</option>)}</select></div>
          <div><label htmlFor="note">Note</label><input id="note" name="note" placeholder="e.g. Returned 4 tins of paint" /></div>
          <p className="note" style={{ margin: 0 }}>“Bought” is for goods taken on credit before the bill comes, or work a mastri has finished. “Advance” is money given before the bill or the work. “Returned” and “Credit note” reduce what we owe.</p>
          <Submit className="btn blue wide">{t("Save")}</Submit>
        </form>
      </details>}

      <div className="sec-h" style={{ marginTop: 8 }}><h2>Khata</h2></div>
      <div className="list">
        {entries.map((e) => (
          <div key={e.id} className="row">
            <span className={`chip ${e.kind === "purchase" ? "c-bad" : "c-ok"}`} style={{ minWidth: 86, justifyContent: "center" }}>{KIND[e.kind as keyof typeof KIND] ?? e.kind}</span>
            <div className="main"><div className="t">{e.billId ? <Link href={`/app/bills/${e.billId}`}>{e.note ?? "Bill"}</Link> : e.note ?? "—"}</div><div className="m">{fmtDate(e.date)}{e.mode ? `, ${e.mode}` : ""}{e.source ? `, ${e.source}` : ""}</div></div>
            <div className="amt">{e.kind === "purchase" ? "+" : "−"}{inr(e.amount)}</div>
          </div>))}
        {!entries.length && <div className="empty">No entries yet.</div>}
      </div>

      {can("money.write") && <details className="card"><summary>Contact details</summary>
        <form action={updateContact} className="form"><input type="hidden" name="contactId" value={id} />
          <div className="two"><div><label htmlFor="phone">Phone</label><input id="phone" name="phone" defaultValue={c.phone ?? ""} inputMode="tel" /></div><div><label htmlFor="gstin">GSTIN</label><input id="gstin" name="gstin" defaultValue={c.gstin ?? ""} /></div></div>
          <div><label htmlFor="notes">Notes</label><textarea id="notes" name="notes" rows={2} defaultValue={c.notes ?? ""} /></div>
          <Submit className="btn">{t("Save")}</Submit></form></details>}
    </main>
  </>);
}
