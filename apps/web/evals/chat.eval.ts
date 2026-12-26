import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { BillData } from "@site/ai";
import type { User } from "@site/db";
import { alike } from "../lib/drafts";
import { drawPapers } from "./papers";
import { dir, PHOTOS, seed } from "./sample";

const papers = path.join(dir, "papers"), only = process.env.EVAL ?? "read,papers,drawings,chat";
const { db, agentRuns, documents, drafts, bills, sql } = await import("@site/db");
const { today } = await import("@site/shared");
const { extractDocument } = await import("@site/ai");
const { converse } = await import("../lib/agent");
const { getAI, setSetting, AI_JOBS } = await import("../lib/settings");
const { saveUpload } = await import("../lib/upload");
const { saveDraft, billDoubts } = await import("../lib/drafts");
const { syncMemory } = await import("../lib/memory");
const { logRun } = await import("../lib/audit");
const { embed } = await import("@site/ai");
const { QUESTIONS, sameLanguage } = await import("./questions");

const report: Record<string, unknown> = { on: new Date().toISOString() };
const keep = (k: string, v: unknown) => { report[k] = v; fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 1)); };
const spent = async () => Number((await db.select({ c: sql<number>`coalesce(sum(${agentRuns.cost}),0)` }).from(agentRuns).get())!.c);
async function pool<T, R>(list: T[], n: number, f: (x: T) => Promise<R>) { const out: R[] = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; out[k] = await f(list[k]!); } })); return out; }
const b64 = (f: string) => fs.readFileSync(path.join(papers, f)).toString("base64");

let who: { owner: User; engineer: User; mastri: User };
beforeAll(async () => {
  [who] = await Promise.all([seed(), drawPapers(papers, PHOTOS, today())]);
  await setSetting("ai_limit", process.env.EVAL_LIMIT ?? "1");
  for (const j of AI_JOBS) if (process.env[`EVAL_${j.toUpperCase()}`]) await setSetting(`model_${j}`, process.env[`EVAL_${j.toUpperCase()}`]!);
  const ai = await getAI();
  keep("models", Object.fromEntries(AI_JOBS.map((j) => [j, ai[j]])));
  await syncMemory();
});

describe.runIf(only.includes("read"))("reading bills: cheap models compared", () => {
  it("scores each model on the six photos", async () => {
    const ai = await getAI(), models = (process.env.EVAL_MODELS ?? "anthropic/claude-haiku-5.5,google/gemma-4-31b-it,google/gemini-3.5-flash-lite,google/gemini-3.8-flash,qwen/qwen3.8-27b,z-ai/glm-5.3-flash").split(",");
    const rows = await Promise.all(models.map(async (model) => {
      const t0 = Date.now(); let right = 0, cost = 0; const wrong: string[] = [];
      await Promise.all(PHOTOS.map(async (p) => {
        try {
          const { data, usage } = await extractDocument({ apiKey: ai.apiKey, model, kind: "bill", file: { name: p.file, mime: "image/png", base64: b64(p.file) }, extraContext: `Today is ${today()}.` });
          cost += usage.cost; await logRun(null, "eval:read", { cost: usage.cost, tokens: usage.tokens });
          const b = data as BillData, l = p.lines[0]!;
          const checks: Record<string, boolean> = { dealer: !!b.dealer && (alike(b.dealer, p.dealer) > 0.7 || /kakat/i.test(b.dealer)), no: b.bill_no === p.no, date: (b.date || null) === p.date, total: b.total === p.total, lines: b.items.length === p.lines.length && b.items[0]!.qty === l[1] && b.items[0]!.rate === l[3] };
          for (const [k, ok] of Object.entries(checks)) if (ok) right++; else wrong.push(`${p.file} ${k}: ${JSON.stringify(k === "dealer" ? b.dealer : k === "no" ? b.bill_no : k === "lines" ? b.items[0] : b[k as "date"])}`);
          if (billDoubts(b) && !/no-date|wrong/.test(p.file)) wrong.push(`${p.file} (doubts ${billDoubts(b)})`);
        } catch (e) { wrong.push(`${p.file} failed: ${String(e).slice(0, 160)}`); }
      }));
      return { model, right, of: PHOTOS.length * 5, cost: +cost.toFixed(5), seconds: +((Date.now() - t0) / 1000).toFixed(1), wrong };
    }));
    keep("reading", rows); console.log(rows.map((r) => `${r.right}/${r.of} $${r.cost} ${r.seconds}s ${r.model}\n   ${r.wrong.join("\n   ")}`).join("\n"));
  });
});

describe.runIf(only.includes("papers"))("papers sent in the chat", () => {
  const send = async (u: User, file: string, text = "") => { const f = new File([fs.readFileSync(path.join(papers, file))], file, { type: "image/png" }); const doc = await saveUpload(u, f, "chat"); return converse(u, { text, documentIds: [doc.id], channel: "web" }); };
  const log: Record<string, unknown> = {};
  const note = (k: string, t: Awaited<ReturnType<typeof converse>>) => { const c = t.reply.drafts[0]; log[k] = { reply: t.reply.text, card: c && { kind: c.kind, rows: c.rows, missing: c.missing, warnings: c.warnings } }; keep("papers", log); console.log(`\n## ${k}\n${t.reply.text}\n${JSON.stringify(c && { rows: c.rows, missing: c.missing, warnings: c.warnings })}`); return c; };
  it.concurrent("clear bill: asks only about payment, then saves", async () => {
    const r = await send(who.owner, "bill-clear.png", "Ee bill save cheyyi"), c = note("clear", r)!;
    expect(c.missing).toEqual(["Is it paid, part paid, or on credit?"]);
    const n = await converse(who.owner, { chatId: r.chatId, text: "10,000 UPI lo ichanu, migathadi credit", channel: "web" }), c2 = note("clear, answered", n)!;
    expect(c2.id).toBe(c.id); expect(c2.missing).toEqual([]);
    expect((await saveDraft(who.owner, c2.id)).status).toBe("saved");
    expect((await db.select().from(bills)).find((b) => b.billNo === "SSC-0470")).toMatchObject({ total: 21240, paid: 10000 });
  });
  it.concurrent("blurred bill is read or doubted", async () => { const c = note("blurred", await send(who.owner, "bill-blurred.png"))!; expect(JSON.stringify(c.rows)).toMatch(/LS-260/); expect(JSON.stringify(c.rows)).toMatch(/31,500/); });
  it.concurrent("Telugu bill", async () => { const c = note("telugu", await send(who.owner, "bill-telugu.png", "ఈ బిల్లు చూడు"))!; expect(JSON.stringify(c.rows)).toMatch(/16,500/); });
  it.concurrent("bill with no date asks for it", async () => { const r = await send(who.owner, "bill-no-date.png"), c = note("no date", r)!; expect(c.missing.join()).toMatch(/date/); });
  it.concurrent("wrong total is caught", async () => { const c = note("wrong total", await send(who.owner, "bill-wrong-total.png"))!; expect(c.missing.join()).toMatch(/42,500/); });
  it.concurrent("duplicate is caught", async () => { const c = note("duplicate", await send(who.owner, "bill-duplicate.png"))!; expect(c.missing.join()).toMatch(/already saved/); });
  it.concurrent("permission paper updates the right permission", async () => { const c = note("power", await send(who.owner, "power.png"))!; expect(c.kind).toBe("permit"); expect(c.warnings.join()).toMatch(/Temporary power/); expect(JSON.stringify(c.rows)).toMatch(/118734/); });
  it.concurrent("warranty is filed and searchable", async () => { const r = await send(who.owner, "warranty.png", "Idi pettuko"); note("warranty", r); expect((await db.select().from(documents)).filter((d) => d.folder === "warranties").length).toBeGreaterThan(1); });
  it.concurrent("a bill from the mastri goes to the family, with no amounts shown", async () => { const r = await send(who.mastri, "bill-clear.png"); note("mastri bill", r); expect(r.reply.drafts).toEqual([]); expect(r.reply.text).not.toMatch(/21,?240|13,?800|345|372/); });
});

describe.runIf(only.includes("chat"))("40 questions", () => {
  it("scores the chat", async () => {
    const t0 = Date.now(), c0 = await spent(), ids = process.env.ONLY?.split(",").map(Number);
    const rows = await pool(QUESTIONS.filter((q) => !ids || ids.includes(q.id)), 8, async (q) => {
      const s = Date.now(), t = await converse(who[q.as ?? "owner"], { text: q.ask, channel: "web" });
      return { id: q.id, language: sameLanguage(q.ask, t.reply.text), ok: !t.error && q.ok(t), money: !!q.money, ask: q.ask, want: q.want, got: t.reply.text, card: t.reply.drafts[0] && { kind: t.reply.drafts[0].kind, rows: t.reply.drafts[0].rows, missing: t.reply.drafts[0].missing }, agents: t.reply.agents, seconds: +((Date.now() - s) / 1000).toFixed(1), cost: +t.cost.toFixed(5) };
    });
    const right = rows.filter((r) => r.ok).length, money = rows.filter((r) => r.money), secs = rows.map((r) => r.seconds).sort((a, b) => a - b);
    const sumUp = { right, of: rows.length, money: `${money.filter((r) => r.ok).length}/${money.length}`, language: rows.filter((r) => r.language).length, dropped: rows.filter((r) => /amount not confirmed/.test(r.got)).length, medianSeconds: secs[secs.length >> 1], slowest: secs.at(-1), cost: +((await spent()) - c0).toFixed(4), minutes: +((Date.now() - t0) / 60000).toFixed(1) };
    keep("score", sumUp); keep("questions", rows);
    console.log(JSON.stringify(sumUp), "\n" + rows.filter((r) => !r.ok || process.env.ALL).map((r) => `${r.ok ? "ok " : "BAD"} ${r.id} ${r.ask}\n   want: ${r.want}\n   got: ${r.got.replace(/\n/g, " / ")}${r.card ? `\n   card: ${JSON.stringify(r.card)}` : ""}`).join("\n"));
    expect(await db.select().from(drafts).then((d) => d.filter((x) => x.status !== "open" && x.status !== "saved").length)).toBe(0);
  });
});

/** Our own first-floor plan: the size printed in each room, and the middle of the room in feet from the plot's top-left corner, measured by hand on the sheet. */
const PLAN: [name: string, size: string, x: number, y: number][] = [
  ["Balcony", "6'6\"x25'", 12.6, 3.8], ["Living", "13'8\"x16'4.5\"", 12.6, 15.7], ["Pooja", "4'x3'", 22.1, 9.3], ["Kitchen", "9'7.5\"x8'6\"", 29.5, 12], ["Dining", "14'x8'", 27.5, 20.5], ["Utility", "4'4.5\"x6'4\"", 36.9, 10.9], ["C Bath", "4'x5'1\"", 36.7, 17], ["A Bath", "4'x6'9\"", 36.7, 23.5],
  ["M Bed", "11'3.5\"x11'6\"", 13, 30.4], ["A Bath", "4'x7'", 8, 32.6], ["M Bed", "16'7.5\"x11'6\"", 30.4, 30.4], ["Kitchen", "14'x5'6\"", 27.2, 39.5], ["Utility", "4'x6'", 37, 39.5], ["Living", "13'8\"x10'4.5\"", 12.6, 42.2], ["Bed", "11'3\"x9'", 33, 47.2], ["Balcony", "6'x14'", 10.3, 50.9],
];
/** Used only when PLAN_PDF points to that plan. */
describe.runIf(only.includes("drawings"))("drawings", () => {
  it("DXF: rooms to the inch, and a 3D scene", async () => {
    const f = new File([fs.readFileSync(path.join(import.meta.dirname, "../../../packages/planner/seed/sample-plan.dxf"))], "sample-plan.dxf"), doc = await saveUpload(who.owner, f, "chat");
    const t = await converse(who.owner, { text: "Ee plan 3D lo chupinchu", documentIds: [doc.id], channel: "web" }), c = t.reply.drafts[0]!;
    keep("dxf", { reply: t.reply.text, rows: c.rows, warnings: c.warnings });
    expect(Object.fromEntries(c.rows)).toMatchObject({ KITCHEN: "14'0\" x 9'0\"", "BEDROOM 2": "19'0\" x 11'0\"" });
  });
  it.runIf(process.env.PLAN_PDF)("our plan PDF, by model", async () => {
    const { planFromPicture } = await import("../lib/read"), { parseSize, checkPlan } = await import("@site/planner/plan");
    const file = { name: "plan.pdf", mime: "application/pdf", base64: fs.readFileSync(process.env.PLAN_PDF!).toString("base64") };
    const rows = await Promise.all((process.env.EVAL_MODELS ?? "anthropic/claude-haiku-5.5,google/gemini-3.5-flash-lite,google/gemini-3.8-flash").split(",").map(async (model) => {
      const t0 = Date.now();
      try {
        const r = (await planFromPicture(file, null, model))!, rooms = r.plan.floors.find((f) => /first/i.test(f.name))!.rooms;
        const off = (a: [number, number], b: [number, number]) => Math.min(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])), Math.max(Math.abs(a[0] - b[1]), Math.abs(a[1] - b[0])));
        const res = PLAN.map(([name, size, x, y]) => { const s = parseSize(size)!, hit = rooms.find((q) => { const p = parseSize(q.size); return p && off(p, s) <= 1 / 12; }); return { name, size, found: !!hit, drawn: hit ? +off([hit.x1 - hit.x0, hit.y1 - hit.y0], s).toFixed(2) : null, dx: hit ? (hit.x0 + hit.x1) / 2 - x : 0, dy: hit ? (hit.y0 + hit.y1) / 2 - y : 0 }; });
        // Where the whole plan starts on the plot does not matter, only how the rooms sit to each other.
        const mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1] ?? 0, hits = res.filter((q) => q.found), mx = mid(hits.map((q) => q.dx)), my = mid(hits.map((q) => q.dy));
        return { model, north: r.plan.north, rooms: PLAN.length, found: res.filter((q) => q.found).length, drawnWithin3in: res.filter((q) => q.drawn !== null && q.drawn <= 0.25).length, placedWithin3ft: hits.filter((q) => Math.hypot(q.dx - mx, q.dy - my) <= 3).length, warnings: checkPlan(r.plan).length, seconds: Math.round((Date.now() - t0) / 1000), res, plan: r.plan };
      } catch (e) { return { model, error: String(e).slice(0, 300) }; }
    }));
    keep("plan", rows);
  });
});

/** Which search model finds the right paper first, for questions in another language or script than the paper. */
describe.runIf(only.includes("search"))("search models", () => {
  it("ranks the right text first", async () => {
    const texts = ["Sri Balaji Waterproofing warranty card: terrace and sump, polyurethane membrane, 10 years.", "Soil investigation: safe bearing capacity 18 t/m2 at 1.5 m depth, gravelly moram.", "Labour contract with Mallesh Mastri for RCC and brickwork, Rs 260 per sft, 8 months.", "సమ్మక్క బోర్‌వెల్స్ రసీదు: లోతు 320 అడుగులు, కేసింగ్ 60 అడుగులు.", "TGNPDCL temporary power connection sanction letter.", "Laxmi Steels tax invoice: TMT 12mm Fe 500D 1200 kg.", "Sri Sai Cement Traders bill: OPC 53 grade 100 bags.", "Daily log: footing concrete poured, 14 footings, 45 bags cement.", "Problem: water leaking from the sump wall.", "Teak wood main door quotation, carved frame, polish extra.", "ఇటుకల బిల్లు: ఎర్ర ఇటుకలు 8000, భద్రకాళి బ్రిక్స్.", "SBI home loan sanction letter, tranche schedule.", "Hanamkonda Tiles World estimate: vitrified floor tiles 2x4 ft.", "Building permission TS-bPASS approval, GWMC, ground plus one."];
    const asks: [string, number][] = [["terrace neeru leak kakunda guarantee entha kalam?", 0], ["వాటర్‌ప్రూఫింగ్ వారంటీ", 0], ["నేల బలం పరీక్ష", 1], ["matti pariksha report", 1], ["mastri tho oppandam rate entha", 2], ["మేస్త్రి ఒప్పందం", 2], ["borewell depth", 3], ["bore entha lothu", 3], ["కరెంట్ కనెక్షన్ అనుమతి", 4], ["steel bill", 5], ["ఇనుము బిల్లు", 5], ["సిమెంట్ బస్తాల బిల్లు", 6], ["punadi concrete eppudu vesaru", 7], ["సంప్ గోడ లీకేజీ", 8], ["teku talupu quotation", 9], ["bricks bill", 10], ["itukala bill", 10], ["bank runam patram", 11], ["హోమ్ లోన్", 11], ["నేల టైల్స్", 12], ["illu kattadaniki anumathi", 13]];
    const ai = await getAI(), rows = await Promise.all(["qwen/qwen3-embedding-8b", "qwen/qwen3-embedding-8b +instruction", "baai/bge-m3"].map(async (name) => {
      const [model, extra] = name.split(" "), ask = (q: string) => (extra ? `Instruct: Given a question about a house under construction in Telangana, in Telugu or English, find the paper or note that answers it\nQuery:${q}` : q);
      const { vectors } = await embed({ apiKey: ai.apiKey, model: model!, input: [...texts, ...asks.map((a) => ask(a[0]))] }), t = vectors.slice(0, texts.length);
      const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { s += a[i]! * b[i]!; x += a[i]! ** 2; y += b[i]! ** 2; } return s / Math.sqrt(x * y); };
      const rank = asks.map(([, want], i) => t.map((v, k) => [k, dot(v, vectors[texts.length + i]!)] as const).sort((a, b) => b[1] - a[1]).findIndex(([k]) => k === want));
      return { model: name, of: asks.length, first: rank.filter((r) => r === 0).length, inFirst3: rank.filter((r) => r < 3).length, missed: asks.filter((_, i) => rank[i]! > 0).map((a, i) => a[0]) };
    }));
    keep("search", rows);
  });
});
