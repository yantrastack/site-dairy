import Link from "next/link";
import { db, ledger, funding, eq, sql, inArray } from "@site/db";
import { ctx } from "@/lib/ctx";
import { getDues } from "@/lib/queries";
import { inr, fmtDate, lakh } from "@site/shared";
import { AppBar } from "@/components/appbar";
import { Icon } from "@/components/icons";
import { Submit } from "@/components/submit";
import { addContact } from "./actions";

export default async function Money({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { t, can, locale } = await ctx("money");
  const { error } = await searchParams;
  const [dues, bySource, spent, plan] = await Promise.all([
    getDues(),
    db.select({ source: ledger.source, paid: sql<number>`sum(${ledger.amount})` }).from(ledger).where(inArray(ledger.kind, ["payment", "advance"])).groupBy(ledger.source),
    db.select({ n: sql<number>`coalesce(sum(case when ${ledger.kind} = 'purchase' then ${ledger.amount} when ${ledger.kind} in ('return','credit_note') then -${ledger.amount} else 0 end), 0)` }).from(ledger).get(),
    db.select().from(funding),
  ]);
  const owe = dues.filter((d) => d.owed > 0);
  const totalOwe = owe.reduce((s, d) => s + d.owed, 0);
  const paid = bySource.reduce((s, r) => s + Number(r.paid), 0);
  const label = { own: "Own savings", loan: "Home loan", family: "Family" } as Record<string, string>;
  return (<>
    <AppBar title={t("Money")} locale={locale} />
    <main className="stack">
      <div className="owe"><div style={{ color: "var(--muted)", fontSize: 14 }}>{t("You owe dealers")}</div><div className="big">{inr(totalOwe)}</div>
        <p>{owe.length} dealer{owe.length === 1 ? "" : "s"} with dues. Bought so far {inr(spent?.n)}, paid {inr(paid)}.</p></div>
      <div className="grid2 lg4">
        {["own", "loan", "family"].map((s) => { const p = Number(bySource.find((r) => (r.source ?? "own") === s)?.paid ?? 0); const pl = plan.find((x) => x.source === s)?.planned;
          return <div key={s} className="stat"><div className="l">{label[s]}</div><div className="v">{lakh(p)}</div>{pl ? <div className="l">of {lakh(pl)} planned</div> : null}</div>; })}
        <Link href="/app/bills" className="stat"><div className="l">All bills</div><div className="v" style={{ color: "var(--blue-2)" }}>→</div></Link>
      </div>
      <div className="sec"><div className="sec-h"><h2>Dealers & khata</h2></div>
        <div className="list">
          {dues.map((d) => (
            <Link key={d.id} className="row" href={`/app/money/${d.id}`}><span className={`ico ${d.owed > 0 ? "bad" : "ok"}`}><Icon name="money" /></span>
              <div className="main"><div className="t">{d.name}</div><div className="m">{d.last ? `Last entry ${fmtDate(d.last, true)}` : "No entries yet"}</div></div>
              <div className="amt">{d.owed > 0 ? inr(d.owed) : d.owed < 0 ? <>{inr(-d.owed)}<small>advance</small></> : <small>settled</small>}</div></Link>))}
          {!dues.length && <div className="empty">Dealers appear here when you save their first bill.</div>}
        </div>
      </div>
      {can("money.write") && <details className="card" id="new"><summary>Add a dealer or worker account</summary>
        <form action={addContact} className="form">
          {error && <div className="err">{error}</div>}
          <div><label htmlFor="name">Name</label><input id="name" name="name" required /></div>
          <div className="two"><div><label htmlFor="phone">Phone</label><input id="phone" name="phone" inputMode="tel" /></div>
            <div><label htmlFor="type">Type</label><select id="type" name="type"><option value="dealer">Dealer / shop</option><option value="mastri">Mastri / contractor</option><option value="engineer">Engineer</option><option value="other">Other</option></select></div></div>
          <Submit className="btn blue">Add</Submit>
        </form></details>}
    </main>
  </>);
}
