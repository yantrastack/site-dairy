import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@site/db";

process.env.DATABASE_URL = ":memory:";
process.env.APP_SECRET = "test";
process.env.OPENROUTER_API_KEY = "test";
const { db, users, contacts, bills, ledger, drafts, documents, memory, purchases, workers, attendance, eq } = await import("@site/db");
const { migrate } = await import("../../../packages/db/node_modules/drizzle-orm/libsql/migrator.js");
const { putDraft, saveDraft, dropDraft, alike, billDoubts } = await import("./drafts");
const { syncMemory, searchMemory, remember, forget } = await import("./memory");
const { findGaps } = await import("./gaps");
const { converse, chatHistory } = await import("./agent");
const { setSetting, getAI, DEFAULT_MODELS } = await import("./settings");
const { toolsFor } = await import("./agent-tools");
const { logRun } = await import("./audit");
const { today, addDays } = await import("@site/shared");

let owner: User, mastri: User;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "../../packages/db/drizzle" });
  [owner, mastri] = await db.insert(users).values([{ name: "Ravi", email: "r@x.in", passwordHash: "x", role: "owner" }, { name: "Yellaiah", phone: "9000000009", passwordHash: "x", role: "mastri", hideMoney: true, needsReview: true }]).returning() as [User, User];
  const [c] = await db.insert(contacts).values([{ name: "Laxmi Steels" }, { name: "Mallesh Mastri", type: "mastri" }]).returning();
  const [b] = await db.insert(bills).values({ contactId: c!.id, billNo: "LS-1", date: "2026-12-01", total: 117000, paid: 0 }).returning();
  await db.insert(ledger).values({ contactId: c!.id, date: "2026-12-01", kind: "purchase", amount: 117000, billId: b!.id });
});

/** A stand-in for the AI server: answers each call from a list, and turns texts into tiny vectors by the words in them. */
type Reply = string | { tool: string; args: unknown };
const sent: { model: string; messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[]; provider?: unknown }[] = [];
let script: Reply[] = [];
beforeEach(() => {
  sent.length = 0; script = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    if (String(url).endsWith("/embeddings")) return Response.json({ data: body.input.map((t: string, index: number) => ({ index, embedding: ["water", "cement", "door", "borewell"].map((w) => (t.toLowerCase().includes(w) ? 1 : 0.01)) })), usage: { total_tokens: 1, cost: 0 } });
    if (!String(url).endsWith("/chat/completions")) throw new Error("offline");
    sent.push(body);
    const r = script.shift() ?? "ok";
    return Response.json({ choices: [{ message: typeof r === "string" ? { content: r } : { content: null, tool_calls: [{ id: "1", type: "function", function: { name: r.tool, arguments: JSON.stringify(r.args) } }] } }], usage: { total_tokens: 10, cost: 0.001 } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("cards", () => {
  it("asks for what is missing, then saves once even when tapped twice", async () => {
    const a = await putDraft(owner, { chatId: null, kind: "advance", data: { dealer: "Mallesh Mastri", amount: "25,000" } });
    expect(a.missing).toEqual(["What is the date of this advance?", "Paid by UPI, bank or cash?"]);
    await expect(saveDraft(owner, a.id)).rejects.toThrow("date");
    const b = await putDraft(owner, { chatId: null, kind: "advance", draftId: a.id, data: { date: today(), mode: "cash" } });
    expect(b.missing).toEqual([]);
    const taps = await Promise.allSettled([saveDraft(owner, a.id), saveDraft(owner, a.id)]);
    expect(taps.some((t) => t.status === "fulfilled")).toBe(true);
    expect(await db.select().from(ledger).where(eq(ledger.kind, "advance"))).toMatchObject([{ amount: 25000, mode: "Cash", source: "own" }]);
  });
  it("does not let one person touch another's card, or a mastri save money", async () => {
    const a = await putDraft(owner, { chatId: null, kind: "issue", data: { title: "Crack" } });
    await expect(saveDraft(mastri, a.id)).rejects.toThrow("not found");
    await expect(dropDraft(mastri, a.id)).rejects.toThrow();
    await expect(putDraft(mastri, { chatId: null, kind: "payment", data: {} })).rejects.toThrow("not allowed");
  });
  it("checks a bill: sum, duplicate, dealer name, future date", async () => {
    const line = { name: "TMT 12mm", qty: 100, unit: "kg", rate: 62, amount: 6200 };
    const v = await putDraft(owner, { chatId: null, kind: "bill", data: { dealer: "Lakshmi Steels", billNo: "ls-1", date: addDays(today(), 3), items: [line], total: 8200, paidNow: 0 } });
    expect(v.missing.join("\n")).toMatch(/same as Laxmi Steels/);
    expect(v.missing.join("\n")).toMatch(/in the future/);
    expect(v.missing.join("\n")).toMatch(/add up to ₹6,200 but the total says ₹8,200/);
    const w = await putDraft(owner, { chatId: null, kind: "bill", draftId: v.id, data: { dealer: "Laxmi Steels", date: today(), totalOk: true } });
    expect(w.missing).toEqual([expect.stringMatching(/already saved/)]);
    const ok = await putDraft(owner, { chatId: null, kind: "bill", draftId: v.id, data: { billNo: "LS-2" } });
    expect(ok.missing).toEqual([]);
    await saveDraft(owner, v.id);
    const dear = await putDraft(owner, { chatId: null, kind: "bill", data: { dealer: "Laxmi Steels", billNo: "LS-3", date: today(), items: [{ ...line, rate: 75, amount: 7500 }], total: 7500, paidNow: 0 } });
    expect(dear.warnings.join()).toMatch(/21% more than ₹62/);
  });
  it("won't pay more than a bill has due", async () => {
    const p = await putDraft(owner, { chatId: null, kind: "payment", data: { dealer: "Laxmi Steels", amount: 200000, billNo: "LS-1", date: today(), mode: "UPI" } });
    expect(p.missing[0]).toMatch(/Only ₹1,17,000 is due/);
  });
  it("knows alike names from different ones", () => {
    expect(alike("Sri Laxmi Steels", "Lakshmi Steels")).toBeGreaterThan(0.55);
    expect(alike("Laxmi Steels", "Kakatiya Sand Suppliers")).toBeLessThan(0.4);
  });
  it("asks for north when the plan was read from a picture", async () => {
    const plan = { title: "", north: "up" as const, floors: [{ name: "GF", walls: [], openings: [], rooms: [{ name: "Hall", size: null, x0: 0, y0: 0, x1: 10, y1: 12 }] }] };
    const v = await putDraft(owner, { chatId: null, kind: "plan", data: { title: "Plan", plan, askNorth: true }, trusted: true });
    expect(v.missing[0]).toMatch(/north arrow.*I read it as up/);
    expect((await putDraft(owner, { chatId: null, kind: "plan", draftId: v.id, data: { plan: { ...plan, north: "left" }, askNorth: false }, trusted: true })).missing).toEqual([]);
  });
  it("counts what looks wrong on a bill", () => {
    const c = { dealer: "high", bill_no: "high", date: "high", total: "high" } as const;
    const good = { dealer: "A", gstin: null, bill_no: "1", date: today(), items: [{ name: "x", qty: 2, unit: "nos", rate: 50, amount: 100 }], total: 118, gst_amount: 18, confidence: c, notes: null };
    expect(billDoubts(good)).toBe(0);
    expect(billDoubts({ ...good, total: 200, date: null })).toBe(2);
  });
});

describe("memory", () => {
  it("finds by meaning, keeps money papers away from people who may not see money, and forgets", async () => {
    await db.insert(documents).values([
      { folder: "warranties", title: "Dr Fixit", fileKey: "a/1", mime: "image/png", size: 1, text: "Waterproofing warranty 5 years" },
      { folder: "bills", title: "Cement bill", fileKey: "a/2", mime: "image/png", size: 1, text: "Cement 50 bags ₹18,500" }]);
    const note = await remember(mastri, "Borewell is 320 feet deep");
    await syncMemory();
    expect((await syncMemory()).added).toBe(0);
    expect((await searchMemory(owner, "water leak promise"))[0]!.text).toContain("Waterproofing");
    expect((await searchMemory(owner, "cement"))[0]!.text).toContain("18,500");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); })); // words alone, from the start of a word
    expect((await searchMemory(owner, "aterproofing")).length).toBe(0);
    expect((await searchMemory(owner, "waterproof"))[0]!.text).toContain("Waterproofing");
    vi.unstubAllGlobals();
    const seen = (await searchMemory(mastri, "cement water borewell")).map((x) => x.text).join();
    expect(seen).toContain("320 feet");
    expect(seen).not.toContain("18,500");
    expect(await forget(owner, note)).toBe(true);
    await db.update(documents).set({ status: "rejected" }).where(eq(documents.title, "Dr Fixit"));
    await syncMemory();
    expect((await db.select().from(memory)).map((m) => m.source)).not.toContain("note");
    expect((await searchMemory(owner, "water leak promise")).map((x) => x.text).join()).not.toContain("Waterproofing");
  });
});

describe("gaps", () => {
  it("lists unused advances and deliveries without a bill, only to people who may see money", async () => {
    await db.insert(purchases).values({ item: "Sand", qty: 5, unit: "tons", dealer: "Kakatiya Sand", status: "delivered", receivedQty: 5 });
    const g = (await findGaps(owner)).map((x) => x.what).join("\n");
    expect(g).toMatch(/Advance not used up: Mallesh Mastri has ₹25,000/);
    expect(g).toMatch(/No bill yet for Sand/);
    expect((await findGaps(mastri)).map((x) => x.what).join("\n")).not.toMatch(/₹|bill/);
  });
});

describe("chat", () => {
  it("asks a specialist, shows the source, and remembers the talk", async () => {
    script = [{ tool: "ask_money", args: { question: "dues?" } }, { tool: "dealer_dues", args: {} }, "We owe Laxmi Steels.", "Laxmi Steels ki ₹1,25,200 ivvali."];
    const r = await converse(owner, { text: "entha ivvali?", channel: "web" });
    expect(r.reply).toMatchObject({ text: "Laxmi Steels ki ₹1,25,200 ivvali.", agents: ["Money"], sources: [{ label: "Money", url: "/app/money" }] });
    expect(sent[0]!.provider).toEqual({ data_collection: "deny", zdr: true });
    expect((await chatHistory(owner, r.chatId))!.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(await chatHistory(mastri, r.chatId)).toBeNull();
  });
  it("lets the main model answer when the cheap specialist fails", async () => {
    const real = globalThis.fetch, models: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => { const { model } = JSON.parse(init.body); models.push(model); return model === DEFAULT_MODELS.helper ? new Response("busy", { status: 503 }) : real(url, init as RequestInit); }));
    script = [{ tool: "ask_site", args: { question: "today?" } }, "Nothing today.", "Ivala emi ledu."];
    expect((await converse(owner, { text: "ivala emi ayindi?", channel: "web" })).reply.text).toBe("Ivala emi ledu.");
    expect(models.filter((m) => m === DEFAULT_MODELS.helper)).toHaveLength(1);
  });
  it("takes out an amount that no record has", async () => {
    script = ["We owe ₹99,999.", "We owe ₹99,999."];
    expect((await converse(owner, { text: "dues?", channel: "web" })).reply.text).toBe("We owe (amount not confirmed).");
  });
  it("answers in English letters when asked in English letters", async () => {
    script = ["రేపు రండి.", "Repu randi."];
    expect((await converse(owner, { text: "eppudu ravali?", channel: "web" })).reply.text).toBe("Repu randi.");
    script = ["రేపు రండి."];
    expect((await converse(owner, { text: "ఎప్పుడు రావాలి?", channel: "web" })).reply.text).toBe("రేపు రండి.");
  });
  it("never offers money tools or shows amounts to a mastri", async () => {
    script = ["The bill was ₹18,500."];
    expect((await converse(mastri, { text: "bill entha?", channel: "web" })).reply.text).toBe("The bill was (amount hidden).");
    const names = sent[0]!.tools!.map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining(["ask_site", "draft_purchase", "draft_daily"]));
    expect(names.filter((n) => /payment|advance|bill|permit/.test(n))).toEqual([]);
    expect(JSON.stringify(sent[0]!.messages)).not.toContain("Laxmi");
  });
  it("counts the people on site, so the AI does not have to", async () => {
    const w = await db.insert(workers).values(["Ramesh", "Odelu", "Srinu"].map((name) => ({ name, trade: "Mason" }))).returning();
    await db.insert(attendance).values(w.map((x) => ({ workerId: x.id, date: "2026-11-02", inTime: "08:10" })));
    const run = (name: string, args: object) => toolsFor(owner).find((t) => t.name === name)!.run(args as never);
    expect(await run("attendance", { from: "2026-11-02", to: "2026-11-02" })).toMatchObject({ peopleByDay: { "2026-11-02": 3 } });
  });
  it("makes a card but saves nothing by itself", async () => {
    const before = (await db.select().from(ledger)).length;
    script = [{ tool: "draft_advance", args: { dealer: "Mallesh Mastri", amount: 5000, date: today(), mode: "UPI" } }, "Check the card and tap Save."];
    const r = await converse(owner, { text: "mallesh ki 5000 advance UPI lo icham", channel: "web" });
    expect(r.reply.drafts).toMatchObject([{ kind: "advance", status: "open", missing: [] }]);
    expect((await db.select().from(ledger)).length).toBe(before);
    expect((await db.select().from(drafts).where(eq(drafts.chatId, r.chatId))).length).toBe(1);
    const card = r.reply.drafts[0]!.id;
    await saveDraft(owner, card);
    script = ["Yes."]; sent.length = 0;
    await converse(owner, { chatId: r.chatId, text: "is it saved?", channel: "web" });
    expect(String(sent[0]!.messages[0]!.content)).toContain(`Card ${card} (Advance): SAVED`);
  });
  it("stops at the monthly limit, and never sends our key to another server", async () => {
    await logRun(owner.id, "test", { cost: 6 });
    expect((await converse(owner, { text: "hi", channel: "web" })).reply.text).toMatch(/AI is paused/);
    expect(sent).toHaveLength(0);
    await setSetting("ai_url", "http://localhost:11434/v1");
    expect((await getAI()).apiKey).toBe("local");
    script = ["hello"];
    await converse(owner, { text: "hi", channel: "web" });
    expect(sent[0]).not.toHaveProperty("provider");
    expect(sent[0]!.model).toBe(DEFAULT_MODELS.chat);
    await setSetting("ai_url", null);
  });
});
