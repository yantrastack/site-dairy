import type { Tool } from "@site/ai";
import { db, bills, billItems, documents, contacts, quotes, quoteItems, permits, dailyLogs, purchases, workers, attendance, issues, loan, tranches, ledger, eq, desc, and, gte, lte, like, or, sql, inArray } from "@site/db";
import type { User } from "@site/db";
import { can, canSeeFolder, type Perm } from "@site/shared";
import { getDues, getStages, getToday, dayNumber, inboxCount } from "./queries";
import { findDealer } from "./drafts";
import { findGaps } from "./gaps";
import { searchMemory } from "./memory";
import { hideRupees } from "./rupees";
import { house } from "./house";
import { tools as designTools } from "./design/agent";
import { getWeather } from "./weather";
import { today, addDays } from "@site/shared";

export type Team = "money" | "documents" | "design" | "site";
type Def = Tool & { perm?: Perm; for: Team[]; /** Where the person can see the same records. */ page?: [string, string] };
const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object", properties, required });
const date = { type: "string", description: "YYYY-MM-DD" };

/** Every feature's AI tools in one list. The agent gets only the tools the person asking is allowed to use. */
function all(user: User): Def[] {
  return [
    { name: "site_today", description: "Today's (or a given day's) site status: daily update, who is on site with in/out times, open problems, current stage and day number.",
      parameters: obj({ date }), perm: "daily.view", for: ["site"], page: ["Today", "/app"],
      run: async (a) => { const d = (a.date as string) || today(); const [td, stages, day] = await Promise.all([getToday(d), getStages(), dayNumber(d)]);
        const s = stages.find((x) => x.status === "now"); return { ...td, peopleOnSite: td.present.length, present: td.present.map((p) => ({ ...p, wage: can(user, "money") ? p.wage : undefined })), day, stage: s && { name: s.name, position: s.position, progress: s.progress, of: stages.length } }; } },
    { name: "daily_logs", description: "Daily updates between two dates (done, not done, plan, materials used).", parameters: obj({ from: date, to: date }), perm: "daily.view", for: ["site"], page: ["Daily updates", "/app/daily"],
      run: async (a) => db.select().from(dailyLogs).where(and(gte(dailyLogs.date, (a.from as string) || addDays(today(), -7)), lte(dailyLogs.date, (a.to as string) || today()))).orderBy(desc(dailyLogs.date)).limit(30) },
    { name: "stages", description: "All 12 construction stages with status and progress.", parameters: obj(), for: ["site"], page: ["Stages", "/app/stages"], run: () => getStages() },
    { name: "weather", description: "Warangal site weather now and for the next 2 days (rain chance matters for concrete, plaster and curing).", parameters: obj(), for: ["site"], run: async () => (await getWeather()) ?? { error: "Weather unavailable" } },
    { name: "dealer_dues", description: "Balance with every dealer and mastri. weOwe = we must pay them; advanceLeft = they still hold our advance. Totals are worked out already.", parameters: obj(), perm: "money", for: ["money"], page: ["Money", "/app/money"],
      run: async () => { const d = await getDues(); return { weOwe: d.filter((x) => x.owed > 0).map(({ name, owed, last }) => ({ name, weOwe: owed, lastEntry: last })), totalWeOwe: sum(d.filter((x) => x.owed > 0).map((x) => x.owed)),
        advanceLeft: d.filter((x) => x.owed < 0).map(({ name, owed, last }) => ({ name, advanceLeft: -owed, lastEntry: last })), totalAdvanceLeft: sum(d.filter((x) => x.owed < 0).map((x) => -x.owed)), settled: d.filter((x) => !x.owed).map((x) => x.name) }; } },
    { name: "account", description: "Every entry with one dealer or mastri: bought, paid, advance, returned, with dates, totals and the balance. Use for 'how much advance / how much paid to X'.", perm: "money", for: ["money"], page: ["Money", "/app/money"],
      parameters: obj({ name: { type: "string" } }, ["name"]),
      run: async (a) => { const { same, close } = await findDealer(String(a.name)); const c = same ?? close;
        if (!c) return { error: `Nobody called ${a.name}.`, known: (await db.select({ name: contacts.name }).from(contacts)).map((x) => x.name) };
        const e = await db.select({ date: ledger.date, kind: ledger.kind, amount: ledger.amount, mode: ledger.mode, from: ledger.source, note: ledger.note }).from(ledger).where(eq(ledger.contactId, c.id)).orderBy(desc(ledger.date)).limit(200);
        const of = (k: string) => sum(e.filter((x) => x.kind === k).map((x) => x.amount)), balance = of("purchase") - of("payment") - of("advance") - of("return") - of("credit_note");
        return { name: c.name, sameAsAsked: !!same, bought: of("purchase"), paidForBills: of("payment"), advances: of("advance"), returned: of("return") + of("credit_note"), ...(balance >= 0 ? { weOwe: balance } : { advanceLeft: -balance }), entries: e }; } },
    { name: "advances_given", description: "Advances only, newest first, with their total. For money by who gave it (own, family, loan) use spend_summary: bills are paid from there too.", perm: "money", for: ["money"], page: ["Money", "/app/money"], parameters: obj({ from: date, to: date }),
      run: async (a) => { const e = await db.select({ name: contacts.name, date: ledger.date, amount: ledger.amount, mode: ledger.mode, moneyFrom: ledger.source, note: ledger.note }).from(ledger).innerJoin(contacts, eq(contacts.id, ledger.contactId))
        .where(and(eq(ledger.kind, "advance"), a.from ? gte(ledger.date, a.from as string) : undefined, a.to ? lte(ledger.date, a.to as string) : undefined)).orderBy(desc(ledger.date)); return { total: sum(e.map((x) => x.amount)), advances: e }; } },
    { name: "pending", description: "Everything pending or missing: overdue bills, unused advances, deliveries without a bill, uploads to check, requests to approve, late material, permissions not approved, cards not saved.", for: ["money", "site", "documents"], parameters: obj(), run: () => findGaps(user) },
    { name: "search_bills", description: "Find bills by dealer, item name or date range. Returns bills with their lines, what is still due, and totals. Item names are in English (cement, steel, sand).", perm: "money", for: ["money"], page: ["Bills", "/app/bills"],
      parameters: obj({ text: { type: "string", description: "dealer or item name, e.g. cement" }, from: date, to: date }),
      run: async (a) => {
        const t = a.text ? `%${a.text}%` : null;
        const rows = await db.selectDistinct({ id: bills.id, dealer: contacts.name, billNo: bills.billNo, date: bills.date, total: bills.total, paid: bills.paid })
          .from(bills).innerJoin(contacts, eq(contacts.id, bills.contactId)).leftJoin(billItems, eq(billItems.billId, bills.id))
          .where(and(t ? or(like(contacts.name, t), like(billItems.name, t)) : undefined, a.from ? gte(bills.date, a.from as string) : undefined, a.to ? lte(bills.date, a.to as string) : undefined))
          .orderBy(desc(bills.date)).limit(25);
        const items = rows.length ? await db.select().from(billItems).where(sql`${billItems.billId} in (${sql.join(rows.map((r) => sql`${r.id}`), sql`, `)})`) : [];
        const list = rows.map((r) => ({ ...r, due: r.total - r.paid, items: items.filter((i) => i.billId === r.id).map(({ name, qty, unit, rate, amount }) => ({ name, qty, unit, rate, amount })) }));
        const hits = t ? items.filter((i) => i.name.toLowerCase().includes(String(a.text).toLowerCase())) : [];
        const qty: Record<string, number> = {}; for (const i of hits) qty[i.unit] = (qty[i.unit] ?? 0) + i.qty;
        return { bills: list, count: list.length, totalBilled: sum(list.map((r) => r.total)), totalPaid: sum(list.map((r) => r.paid)), totalDue: sum(list.map((r) => r.due)), ...(hits.length ? { matchingItems: { quantity: qty, amount: sum(hits.map((i) => i.amount)) } } : {}) };
      } },
    { name: "material_rates_paid", description: "Rates we actually paid per material across all bills (min, max, latest), to compare with market prices.", perm: "money", for: ["money"], page: ["Bills", "/app/bills"],
      parameters: obj({ text: { type: "string", description: "item name, e.g. TMT 12mm" } }, ["text"]),
      run: async (a) => db.select({ name: billItems.name, unit: billItems.unit, rate: billItems.rate, qty: billItems.qty, date: bills.date, dealer: contacts.name })
        .from(billItems).innerJoin(bills, eq(bills.id, billItems.billId)).innerJoin(contacts, eq(contacts.id, bills.contactId)).where(like(billItems.name, `%${a.text}%`)).orderBy(desc(bills.date)).limit(30) },
    { name: "estimate", description: "Our house estimate: how much of each material the whole house needs, and (for people who may see money) the approximate Warangal rate of December 2026. Use to compare a quoted rate or to say how much is still to buy. Not a live price.", for: ["money", "design", "site"], perm: "quotes.view", page: ["Materials & cost", "/app/estimate"],
      parameters: obj({ text: { type: "string", description: "material in English, e.g. cement, TMT, sand, tiles" } }, ["text"]),
      run: async (a) => { const w = String(a.text).toLowerCase().split(/\s+/).filter((x) => x.length > 1); const hit = house.materials.map((m) => ({ m, n: w.filter((x) => `${m.category} ${m.item} ${m.spec}`.toLowerCase().includes(x)).length })).filter((x) => x.n).sort((x, y) => y.n - x.n).slice(0, 8);
        return hit.map(({ m }) => ({ item: m.item, spec: m.spec, needed: m.qty, unit: m.unit, note: m.note, ...(can(user, "money") ? { approxRate: m.rate, approxAmount: m.amount } : {}) })); } },
    { name: "spend_summary", description: "Totals of everything: bought, paid for bills, advances, and all money paid out by where it came from (own, home loan, family). Use for 'how much came from family / the loan / our own money'. Also spend per stage.", perm: "money", for: ["money"], page: ["Money", "/app/money"],
      parameters: obj(), run: async () => ({
        ...await (async () => { const e = await db.select({ kind: ledger.kind, total: sql<number>`sum(${ledger.amount})` }).from(ledger).groupBy(ledger.kind); const of = (k: string) => Number(e.find((x) => x.kind === k)?.total ?? 0);
          return { totalBought: of("purchase"), paidForBills: of("payment"), advancesGiven: of("advance"), totalPaidOut: of("payment") + of("advance"), returned: of("return") + of("credit_note") }; })(),
        allPaidOutByWhereMoneyCameFrom: await db.select({ source: ledger.source, total: sql<number>`sum(${ledger.amount})`, ofWhichForBills: sql<number>`sum(case when ${ledger.kind} = 'payment' then ${ledger.amount} else 0 end)`, ofWhichAdvances: sql<number>`sum(case when ${ledger.kind} = 'advance' then ${ledger.amount} else 0 end)` }).from(ledger).where(inArray(ledger.kind, ["payment", "advance"])).groupBy(ledger.source),
        byStage: await db.select({ stageId: bills.stageId, total: sql<number>`sum(${bills.total})`, paid: sql<number>`sum(${bills.paid})` }).from(bills).groupBy(bills.stageId),
        stages: (await getStages()).map((s) => ({ id: s.id, name: s.name })),
      }) },
    { name: "quotes", description: "Builder quotes with totals, area and every spec line (status inc/part/exc). Use to compare quotes or find gaps.", perm: "quotes.view", for: ["documents", "money"], page: ["Quotes", "/app/quotes"],
      parameters: obj({ code: { type: "string", description: "optional checklist code to filter" } }),
      run: async (a) => ({ quotes: (await db.select().from(quotes)).map((q) => ({ ...q, total: can(user, "money") ? q.total : undefined })),
        items: await db.select({ quoteId: quoteItems.quoteId, code: quoteItems.code, category: quoteItems.category, item: quoteItems.item, spec: quoteItems.spec, status: quoteItems.status }).from(quoteItems).where(a.code ? eq(quoteItems.code, a.code as string) : undefined) }) },
    { name: "permits", description: "Permission / approval status (BuildNow, GWMC, TGNPDCL…).", parameters: obj(), perm: "permits.view", for: ["documents", "site"], page: ["Permissions", "/app/permits"],
      run: async () => (await db.select().from(permits)).map((p) => ({ ...p, fee: can(user, "money") ? p.fee : undefined })) },
    { name: "purchases", description: "Material requests and orders with status and delivered quantity.", parameters: obj(), perm: "purchases.view", for: ["site", "money"], page: ["Purchases", "/app/purchases"],
      run: async () => (await db.select().from(purchases).orderBy(desc(purchases.id)).limit(40)).map((p) => ({ ...p, rate: can(user, "money") ? p.rate : undefined })) },
    { name: "attendance", description: "Attendance between dates: how many people came each day (peopleByDay, counted already), then worker, day, in/out time (and wage when allowed).", parameters: obj({ from: date, to: date }), perm: "attendance.view", for: ["site"], page: ["Workers", "/app/workers"],
      run: async (a) => { const list = (await db.select({ name: workers.name, trade: workers.trade, date: attendance.date, inTime: attendance.inTime, outTime: attendance.outTime, wage: attendance.wage })
        .from(attendance).innerJoin(workers, eq(workers.id, attendance.workerId)).where(and(gte(attendance.date, (a.from as string) || addDays(today(), -6)), lte(attendance.date, (a.to as string) || today()))))
        .map((r) => ({ ...r, wage: can(user, "money") ? r.wage : undefined }));
        const peopleByDay: Record<string, number> = {}; for (const r of list) peopleByDay[r.date] = (peopleByDay[r.date] ?? 0) + 1; return { peopleByDay, list }; } },
    { name: "problems", description: "Open and recently resolved site problems.", parameters: obj(), perm: "issues.view", for: ["site"], page: ["Problems", "/app/issues"], run: () => db.select().from(issues).orderBy(desc(issues.id)).limit(30) },
    { name: "home_loan", description: "Home loan details and tranche releases.", parameters: obj(), perm: "loan.view", for: ["money", "documents"], page: ["Home loan", "/app/loan"], run: async () => ({ loan: await db.select().from(loan).get(), tranches: await db.select().from(tranches) }) },
    { name: "search_records", description: "Search papers, photos, drawings, daily updates, problems and notes by meaning. Works in Telugu and English. Say the question in full.", for: ["documents", "site", "design"],
      parameters: obj({ question: { type: "string" } }, ["question"]),
      run: async (a) => (await searchMemory(user, String(a.question))).map((r) => ({ from: r.source, id: r.refId, ...(r.source === "note" ? { noteId: r.id } : {}), text: can(user, "money") ? r.text : hideRupees(r.text) })) },
    { name: "list_papers", description: "Files we have, newest first: title, folder, date. Filter by folder: permits, bills, quotes, plans, designs, loan, photos, sheets, warranties.", for: ["documents", "design"], perm: "docs.view", page: ["Papers", "/app/docs"],
      parameters: obj({ folder: { type: "string" } }),
      run: async (a) => ({ waitingToBeChecked: can(user, "review") ? await inboxCount() : undefined, papers: (await db.select({ id: documents.id, title: documents.title, folder: documents.folder, status: documents.status, added: documents.createdAt }).from(documents).where(a.folder ? eq(documents.folder, String(a.folder)) : undefined).orderBy(desc(documents.id)).limit(60)).filter((d) => canSeeFolder(user, d.folder)) }) },
    ...designTools({ ip: "chat", author: user.name, userId: user.id, proposals: [], maxProposals: 1 }).map((t): Def => ({ ...t, for: ["design"], perm: "quotes.view", page: ["Design studio", "/design"] })),
  ];
}

const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);

/** The tools of one specialist (or all of them) that this person may use. */
export function toolsFor(user: User, team?: Team): (Tool & { page?: [string, string] })[] {
  return all(user).filter((t) => (!t.perm || can(user, t.perm)) && (!team || t.for.includes(team))).map(({ name, description, parameters, run, page }) => ({ name, description, parameters, run, page }));
}
