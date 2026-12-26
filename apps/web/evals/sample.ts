import path from "node:path";
import { execFileSync } from "node:child_process";
import { db, users, contacts, bills, billItems, ledger, purchases, dailyLogs, issues, workers, attendance, permits, documents, stages, settings, eq, lte, type User } from "@site/db";
import { addDays, today, type LedgerKind } from "@site/shared";
import type { Bill, Line } from "./papers";

/* An invented building site in Warangal. Dates count back from today; every expected answer is worked out here from the same rows. */

export const dir = process.env.DATA_DIR!;
export const d = (n: number) => addDays(today(), -n);
const sum = (l: Line[]) => l.reduce((a, [, q, , r]) => a + q * r, 0);
type Paid = { amount: number; mode: string; source?: string };
export const BILLS: { dealer: string; no: string; on: string; due?: string; lines: Line[]; paid?: Paid }[] = [
  { dealer: "Laxmi Steels", no: "LS-221", on: d(40), due: d(10), lines: [["TMT 12mm Fe 500D", 1200, "kg", 62], ["TMT 8mm Fe 500D", 600, "kg", 64]], paid: { amount: 50000, mode: "Bank" } },
  { dealer: "Sri Sai Cement Traders", no: "SSC-0412", on: d(35), lines: [["OPC 53 grade cement", 100, "bags", 370]], paid: { amount: 37000, mode: "UPI" } },
  { dealer: "Sri Sai Cement Traders", no: "SSC-0455", on: d(5), due: d(-20), lines: [["PPC cement", 80, "bags", 345], ["OPC 53 grade cement", 50, "bags", 380]], paid: { amount: 20000, mode: "UPI" } },
  { dealer: "Kakatiya Sand Suppliers", no: "KS-88", on: d(30), lines: [["M-sand", 600, "cft", 55]], paid: { amount: 33000, mode: "Cash" } },
  { dealer: "Bhadrakali Bricks", no: "BB-17", on: d(20), due: d(-10), lines: [["Red bricks", 8000, "nos", 8.5]] },
  { dealer: "Orugallu Electricals", no: "OE-301", on: d(12), lines: [["25mm PVC conduit", 200, "m", 28], ["Junction box", 40, "nos", 35]], paid: { amount: 7000, mode: "UPI", source: "family" } },
];
export const ENTRIES: { to: string; kind: LedgerKind; amount: number; on: string; mode?: string; source?: string; note: string }[] = [
  { to: "Mallesh Mastri", kind: "advance", amount: 50000, on: d(45), mode: "Bank", note: "Start of footing work" },
  { to: "Mallesh Mastri", kind: "advance", amount: 25000, on: d(15), mode: "Cash", note: "Centring material" },
  { to: "Mallesh Mastri", kind: "advance", amount: 10000, on: d(3), mode: "UPI", source: "family", note: "Festival" },
  { to: "Mallesh Mastri", kind: "purchase", amount: 40000, on: d(10), note: "Footing work finished" },
  { to: "Laxmi Steels", kind: "advance", amount: 30000, on: d(18), mode: "UPI", note: "For next steel load" },
  { to: "Hanamkonda Tiles World", kind: "advance", amount: 20000, on: d(8), mode: "UPI", note: "Booking for hall tiles" },
  { to: "Sri Sai Cement Traders", kind: "return", amount: 1850, on: d(4), note: "5 bags returned" },
];
export const balance = (who?: string) => {
  const of = (name: string) => BILLS.filter((b) => b.dealer === name).reduce((a, b) => a + sum(b.lines) - (b.paid?.amount ?? 0), 0) + ENTRIES.filter((e) => e.to === name).reduce((a, e) => a + (e.kind === "purchase" ? e.amount : -e.amount), 0);
  return who ? of(who) : [...new Set(BILLS.map((b) => b.dealer))].reduce((a, n) => a + Math.max(0, of(n)), 0);
};
export const thisMonth = (what: RegExp) => BILLS.filter((b) => b.on.slice(0, 7) === today().slice(0, 7)).flatMap((b) => b.lines).filter((l) => what.test(l[0])).reduce((a, [, q, , r]) => a + q * r, 0);
export const paidOut = BILLS.reduce((a, b) => a + (b.paid?.amount ?? 0), 0) + ENTRIES.filter((e) => e.kind === "advance").reduce((a, e) => a + e.amount, 0);

const G = "36ABCDE1234F1Z5";
/** The six bill photos and what a perfect reading gives. */
export const PHOTOS: Bill[] = [
  { file: "bill-clear.png", dealer: "Sri Sai Cement Traders", place: "Station Road, Warangal", gstin: G, no: "SSC-0470", date: d(1), lines: [["PPC cement", 40, "bags", 345], ["OPC 53 cement", 20, "bags", 372]], total: 21240 },
  { file: "bill-blurred.png", dealer: "Laxmi Steels", place: "Industrial Area, Warangal", gstin: "36PQRSX5678K1Z2", no: "LS-260", date: d(2), lines: [["TMT 10mm Fe 500D", 500, "kg", 63]], total: 31500, look: "blur" },
  { file: "bill-telugu.png", dealer: "కాకతీయ సాండ్ సప్లయర్స్", place: "హన్మకొండ", no: "102", date: d(3), lines: [["ఎం-సాండ్ ఇసుక", 300, "cft", 55]], total: 16500, words: "te" },
  { file: "bill-no-date.png", dealer: "Orugallu Electricals", place: "JPN Road, Warangal", no: "OE-333", date: null, lines: [["1.5 sqmm wire coil", 5, "nos", 1850]], total: 9250 },
  { file: "bill-wrong-total.png", dealer: "Bhadrakali Bricks", place: "Hunter Road, Warangal", no: "BB-29", date: d(2), lines: [["Red bricks", 5000, "nos", 8.5]], total: 44500 },
  { file: "bill-duplicate.png", dealer: "Sri Sai Cement Traders", place: "Station Road, Warangal", gstin: G, no: "SSC-0455", date: d(5), lines: [["PPC cement", 80, "bags", 345], ["OPC 53 cement", 50, "bags", 380]], total: 46600 },
];

export async function seed(): Promise<{ owner: User; engineer: User; mastri: User }> {
  const repo = path.join(import.meta.dirname, "../../..");
  execFileSync("pnpm", ["--filter", "@site/db", "migrate"], { cwd: repo, env: process.env, stdio: "pipe" });
  execFileSync("pnpm", ["--filter", "@site/db", "seed"], { cwd: repo, env: process.env, stdio: "pipe" });
  const [owner, engineer, mastri] = await db.insert(users).values([
    { name: "Ravi", email: "ravi@site.test", passwordHash: "x", role: "owner" },
    { name: "Kiran", phone: "9000000002", passwordHash: "x", role: "engineer", hideMoney: true },
    { name: "Mallesh", phone: "9000000003", passwordHash: "x", role: "mastri", hideMoney: true, needsReview: true },
  ]).returning() as [User, User, User];
  const names = ["Laxmi Steels", "Sri Sai Cement Traders", "Kakatiya Sand Suppliers", "Bhadrakali Bricks", "Orugallu Electricals", "Hanamkonda Tiles World"];
  const people = await db.insert(contacts).values([...names.map((name) => ({ name, type: "dealer", gstin: name.startsWith("Sri Sai") ? G : null })), { name: "Mallesh Mastri", type: "mastri" }]).returning();
  const who = (n: string) => people.find((p) => p.name === n)!.id;
  for (const b of BILLS) {
    const total = sum(b.lines), [row] = await db.insert(bills).values({ contactId: who(b.dealer), billNo: b.no, date: b.on, total, paid: b.paid?.amount ?? 0, dueOn: b.due ?? null, source: b.paid?.source ?? "own" }).returning();
    await db.insert(billItems).values(b.lines.map(([name, qty, unit, rate]) => ({ billId: row!.id, name, qty, unit, rate, amount: qty * rate })));
    await db.insert(ledger).values([{ contactId: who(b.dealer), date: b.on, kind: "purchase", amount: total, billId: row!.id }, ...(b.paid ? [{ contactId: who(b.dealer), date: b.on, kind: "payment", amount: b.paid.amount, billId: row!.id, mode: b.paid.mode, source: b.paid.source ?? "own" }] : [])]);
  }
  await db.insert(ledger).values(ENTRIES.map((e) => ({ contactId: who(e.to), date: e.on, kind: e.kind, amount: e.amount, mode: e.mode ?? null, source: e.kind === "advance" ? e.source ?? "own" : null, note: e.note })));
  await db.insert(purchases).values([
    { item: "20mm aggregate", qty: 400, unit: "cft", dealer: "Sammakka Crushers", status: "delivered", receivedQty: 380, rate: 45 },
    { item: "Binding wire", qty: 25, unit: "kg", status: "requested", requestedBy: engineer.id },
    { item: "OPC 53 grade cement", qty: 100, unit: "bags", dealer: "Sri Sai Cement Traders", status: "ordered", neededBy: d(2) },
  ]);
  await db.insert(dailyLogs).values([
    { date: d(0), done: "Plinth beam shuttering, south and east sides.", notDone: "Column steel: 8mm stirrups came, drawing needs 10mm.", planTomorrow: "Pump out footing pits, swap the stirrups." },
    { date: d(1), done: "Plinth beam bar bending. Curing of footings.", materialsUsed: "TMT 12mm 150 kg" },
    { date: d(12), done: "Footing concrete M20 poured for all 14 footings.", materialsUsed: "45 bags OPC cement, 220 cft M-sand, 400 cft 20mm aggregate" },
    { date: d(25), done: "Excavation finished. Anti-termite treatment sprayed.", materialsUsed: "Anti-termite chemical 5 litres" },
  ]);
  await db.insert(issues).values([{ title: "Water leaking from the sump wall", severity: "high" }, { title: "Wrong stirrup size delivered (8mm, need 10mm)", severity: "medium" }, { title: "Mixer machine not starting", severity: "low", status: "resolved" }]);
  const ws = await db.insert(workers).values(["Ramesh", "Venkatesh", "Srinu", "Lakshmi", "Odelu", "Komuraiah"].map((name, i) => ({ name, trade: i < 3 ? "Mason" : "Helper", dailyWage: i < 3 ? 950 : 650 }))).returning();
  await db.insert(attendance).values([...ws.slice(0, 5).map((w) => ({ workerId: w.id, date: d(0), inTime: "08:10", wage: w.dailyWage })), ...ws.map((w) => ({ workerId: w.id, date: d(1), inTime: "08:00", outTime: "17:30", wage: w.dailyWage }))]);
  await db.update(permits).set({ status: "Approved", refNo: "TGB/0423/2026", appliedOn: d(120), approvedOn: d(80), fee: 86000 }).where(eq(permits.name, "Building permission (TS-bPASS)"));
  await db.update(permits).set({ status: "Applied", appliedOn: d(14), refNo: "NR-2026-118734" }).where(eq(permits.name, "Temporary power connection"));
  const doc = (title: string, folder: string, text: string) => ({ title, folder, text, fileKey: `${folder}/2026-01/${title.replace(/\W/g, "")}`, mime: "application/pdf", size: 1, uploadedBy: owner.id });
  await db.insert(documents).values([
    doc("Sri Balaji Waterproofing warranty", "warranties", "Sri Balaji Waterproofing, Hanamkonda. Warranty card. Terrace and sump waterproofing, two coats polyurethane membrane. Warranty period 10 years from completion. Not covered: drilling or tiling done later."),
    doc("Soil test report", "permits", "Kakatiya Geo Labs. Safe bearing capacity at 1.5 m depth: 18 t/m2. Medium dense gravelly moram. Water table not met up to 4.5 m. Isolated footings at not less than 1.5 m."),
    doc("Labour agreement with Mallesh", "permits", "Labour contract with Mallesh Mastri for RCC and brickwork at Rs 260 per sft. Curing water and scaffolding by the owner. Work to finish in 8 months."),
    doc("బోర్ వెల్ రసీదు", "bills", "సమ్మక్క బోర్‌వెల్స్. లోతు 320 అడుగులు, కేసింగ్ 60 అడుగులు. మొత్తం రూ. 78,400"),
  ]);
  await db.update(stages).set({ status: "done", progress: 100 }).where(lte(stages.position, 2));
  await db.update(stages).set({ status: "now", progress: 60 }).where(eq(stages.position, 3));
  await db.insert(settings).values({ key: "start_date", value: d(50) }).onConflictDoNothing();
  return { owner, engineer, mastri };
}
