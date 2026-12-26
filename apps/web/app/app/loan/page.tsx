import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, loan, tranches, funding, ledger, eq, asc, sql, inArray } from "@site/db";
import { ctx, str, opt } from "@/lib/ctx";
import { requireUser } from "@/lib/auth";
import { num } from "@site/shared";
import { isYmd, inr, lakh, fmtDate, today } from "@site/shared";
import { emi, preEmi } from "@site/shared";
import { audit } from "@/lib/audit";
import { AppBar } from "@/components/appbar";
import { Submit } from "@/components/submit";

async function saveLoan(fd: FormData) {
  "use server";
  const user = await requireUser("money.write");
  const v = { bank: str(fd, "bank") || "Bank", sanctioned: Math.round(num(str(fd, "sanctioned"))), rate: num(str(fd, "rate")) || null, tenureYears: Math.round(num(str(fd, "tenureYears"))) || null, accountLast4: opt(fd, "accountLast4")?.replace(/\D/g, "").slice(-4) ?? null };
  const row = await db.select().from(loan).get();
  if (row) await db.update(loan).set(v).where(eq(loan.id, row.id)); else await db.insert(loan).values(v);
  for (const s of ["own", "loan", "family"]) {
    const planned = Math.round(num(str(fd, `plan_${s}`)));
    await db.insert(funding).values({ source: s, planned }).onConflictDoUpdate({ target: funding.source, set: { planned } });
  }
  await audit(user.id, "update", "loan", null);
  revalidatePath("/app/loan");
  redirect("/app/loan");
}

async function saveTranche(fd: FormData) {
  "use server";
  const user = await requireUser("money.write");
  const id = Number(fd.get("id")) || null;
  const status = ["planned", "requested", "released"].includes(str(fd, "status")) ? str(fd, "status") : "planned";
  const v = { stage: str(fd, "stage") || "Tranche", amount: Math.round(num(str(fd, "amount"))), status, releasedOn: status === "released" ? (isYmd(str(fd, "releasedOn")) ? str(fd, "releasedOn") : today()) : null, note: opt(fd, "note") };
  if (id) await db.update(tranches).set(v).where(eq(tranches.id, id)); else await db.insert(tranches).values(v);
  await audit(user.id, id ? "update" : "create", "tranche", id);
  revalidatePath("/app", "layout");
  redirect("/app/loan");
}

export default async function Loan() {
  const { t, can, locale } = await ctx("loan.view");
  const [l, ts, plan, paid] = await Promise.all([
    db.select().from(loan).get(), db.select().from(tranches).orderBy(asc(tranches.id)), db.select().from(funding),
    db.select({ source: ledger.source, n: sql<number>`sum(${ledger.amount})` }).from(ledger).where(inArray(ledger.kind, ["payment", "advance"])).groupBy(ledger.source),
  ]);
  const released = ts.filter((x) => x.status === "released").reduce((s, x) => s + x.amount, 0);
  const write = can("money.write");
  const planOf = (s: string) => plan.find((p) => p.source === s)?.planned ?? 0;
  const paidOf = (s: string) => Number(paid.find((p) => (p.source ?? "own") === s)?.n ?? 0);
  const label = { own: "Own savings", loan: "Home loan", family: "Family" } as Record<string, string>;
  const trancheForm = (x?: (typeof ts)[number]) => { const k = x?.id ?? "new"; return (
    <form action={saveTranche} className="form"><input type="hidden" name="id" value={x?.id ?? ""} />
      <div className="two"><div><label htmlFor={`s${k}`}>Stage</label><input id={`s${k}`} name="stage" defaultValue={x?.stage ?? ""} placeholder="e.g. Plinth complete" required /></div><div><label htmlFor={`a${k}`}>Amount (₹)</label><input id={`a${k}`} name="amount" inputMode="numeric" defaultValue={x?.amount ?? ""} required /></div></div>
      <div className="two"><div><label htmlFor={`st${k}`}>Status</label><select id={`st${k}`} name="status" defaultValue={x?.status ?? "planned"}><option value="planned">Planned</option><option value="requested">Requested from bank</option><option value="released">Released</option></select></div>
        <div><label htmlFor={`r${k}`}>Released on</label><input id={`r${k}`} name="releasedOn" type="date" defaultValue={x?.releasedOn ?? ""} /></div></div>
      <div><label htmlFor={`n${k}`}>Note</label><input id={`n${k}`} name="note" defaultValue={x?.note ?? ""} placeholder="Engineer certificate, photos sent…" /></div>
      <Submit className="btn sm blue">{t("Save")}</Submit></form>); };
  return (<>
    <AppBar title={t("Home loan")} locale={locale} />
    <main className="stack">
      {l ? <div className="owe"><div style={{ color: "var(--muted)", fontSize: 14 }}>{l.bank}{l.accountLast4 ? ` ····${l.accountLast4}` : ""}, {l.rate ?? "—"}%{l.tenureYears ? `, ${l.tenureYears} years` : ""}</div>
        <div className="big" style={{ color: "var(--ink)" }}>{lakh(released)} <span style={{ fontSize: 20, color: "var(--muted)" }}>of {lakh(l.sanctioned)} released</span></div>
        <p>{l.rate ? <>Pre-EMI now about {inr(preEmi(released, l.rate))}/month. Full EMI after release: {inr(emi(l.sanctioned, l.rate, l.tenureYears ?? 20))}/month.</> : "Add the interest rate to see EMI."}</p></div>
        : <div className="empty card">Add the loan details below to track tranches and EMI.</div>}
      <div className="sec-h"><h2>Where the money comes from</h2></div>
      <div className="grid2 lg4">{["own", "loan", "family"].map((s) => <div key={s} className="stat"><div className="l">{label[s]}</div><div className="v">{lakh(paidOf(s))}</div><div className="l">{planOf(s) ? `of ${lakh(planOf(s))} planned` : "paid so far"}</div></div>)}</div>
      <div className="sec-h" style={{ marginTop: 8 }}><h2>Tranches</h2></div>
      <div className="stack" style={{ gap: 8 }}>
        {ts.map((x) => <details key={x.id} className="card"><summary><span>{x.stage}<br /><span className={`chip ${x.status === "released" ? "c-ok" : x.status === "requested" ? "c-wait" : "c-mute"}`}>{x.status}{x.releasedOn ? ` ${fmtDate(x.releasedOn, true)}` : ""}</span></span><span style={{ marginLeft: "auto", marginRight: 10 }}>{inr(x.amount)}</span></summary>{x.note && <p className="note" style={{ marginTop: 0 }}>{x.note}</p>}{write && trancheForm(x)}</details>)}
        {!ts.length && <div className="list"><div className="empty">No tranches yet. Banks usually release at plinth, slab and finishing stages.</div></div>}
        {write && <details className="card"><summary>Add tranche</summary>{trancheForm()}</details>}
      </div>
      {write && <details className="card"><summary>Loan details & funding plan</summary>
        <form action={saveLoan} className="form">
          <div className="two"><div><label htmlFor="bank">Bank</label><input id="bank" name="bank" defaultValue={l?.bank ?? ""} required /></div><div><label htmlFor="sanctioned">Sanctioned (₹)</label><input id="sanctioned" name="sanctioned" inputMode="numeric" defaultValue={l?.sanctioned ?? ""} required /></div></div>
          <div className="two"><div><label htmlFor="rate">Interest %</label><input id="rate" name="rate" inputMode="decimal" defaultValue={l?.rate ?? ""} /></div><div><label htmlFor="tenureYears">Years</label><input id="tenureYears" name="tenureYears" inputMode="numeric" defaultValue={l?.tenureYears ?? 20} /></div></div>
          <div><label htmlFor="accountLast4">Loan account, last 4 digits only</label><input id="accountLast4" name="accountLast4" inputMode="numeric" maxLength={4} defaultValue={l?.accountLast4 ?? ""} /></div>
          <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>{["own", "loan", "family"].map((s) => <div key={s}><label htmlFor={`plan_${s}`}>{label[s]} plan (₹)</label><input id={`plan_${s}`} name={`plan_${s}`} inputMode="numeric" defaultValue={planOf(s) || ""} /></div>)}</div>
          <Submit className="btn blue">{t("Save")}</Submit>
        </form></details>}
    </main>
  </>);
}
