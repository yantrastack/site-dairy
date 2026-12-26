import { embed } from "@site/ai";
import { db, memory, documents, dailyLogs, issues, eq, and, inArray, isNull, isNotNull, ne, or, sql, type User } from "@site/db";
import { can, folderPerm, fmtDate, PERMS, type Perm } from "@site/shared";
import { getAI } from "./settings";
import { logRun } from "./audit";

/* Search by meaning over papers, photos, daily updates, problems and notes. The real records stay the truth: this table is rebuilt from them. */

const CHUNK = 1200;
/** Long text → parts of about 1200 letters, cut at line ends. */
export function split(text: string) {
  const out: string[] = [];
  for (const line of text.split("\n").flatMap((l) => l.match(/[\s\S]{1,1200}/g) ?? [])) {
    if (out.length && out.at(-1)!.length + line.length < CHUNK) out[out.length - 1] += "\n" + line; else out.push(line);
  }
  return out.filter((t) => t.trim());
}

type Row = { source: string; refId: number; part: number; text: string; perm: Perm };
async function wanted(): Promise<Row[]> {
  const [docs, days, probs] = await Promise.all([
    db.select().from(documents).where(and(isNotNull(documents.text), ne(documents.status, "rejected"))),
    db.select().from(dailyLogs), db.select().from(issues),
  ]);
  const parts = (source: string, refId: number, perm: Perm, head: string, text: string) => split(text).map((t, part) => ({ source, refId, part, perm, text: `${head}\n${t}` }));
  return [
    ...docs.flatMap((d) => parts("doc", d.id, folderPerm(d.folder) ?? "docs.view", `${d.title} (${d.folder}, added to the app ${fmtDate(d.createdAt.toISOString().slice(0, 10))})`, d.text!)),
    ...days.flatMap((d) => parts("daily", d.id, "daily.view", `Daily update ${fmtDate(d.date)}`, [d.done && `Done: ${d.done}`, d.notDone && `Not done: ${d.notDone}`, d.planTomorrow && `Plan: ${d.planTomorrow}`, d.materialsUsed && `Materials: ${d.materialsUsed}`].filter(Boolean).join("\n"))),
    ...probs.flatMap((i) => parts("issue", i.id, "issues.view", `Problem (${i.status}, ${i.severity})`, `${i.title}\n${i.details ?? ""}`)),
  ];
}

/** Brings the table in step with the records, then embeds what is new. Safe to run any time, also twice at once. */
export async function syncMemory() {
  const want = await wanted(), have = await db.select({ id: memory.id, source: memory.source, refId: memory.refId, part: memory.part, text: memory.text, perm: memory.perm }).from(memory).where(ne(memory.source, "note"));
  const key = (r: Pick<Row, "source" | "refId" | "part">) => `${r.source}:${r.refId}:${r.part}`;
  const byKey = new Map(want.map((w) => [key(w), w])), kept = new Set<string>(), old: number[] = [];
  for (const h of have) { const w = byKey.get(key(h)); if (w && w.text === h.text && w.perm === h.perm && !kept.has(key(h))) kept.add(key(h)); else old.push(h.id); }
  for (let i = 0; i < old.length; i += 200) await db.delete(memory).where(inArray(memory.id, old.slice(i, i + 200)));
  const fresh = want.filter((w) => !kept.has(key(w)));
  for (let i = 0; i < fresh.length; i += 50) await db.insert(memory).values(fresh.slice(i, i + 50));

  const ai = await getAI();
  if (!ai.apiKey) return { added: fresh.length, embedded: 0 };
  let embedded = 0;
  for (;;) {
    const rows = await db.select({ id: memory.id, text: memory.text }).from(memory).where(or(isNull(memory.model), ne(memory.model, ai.embed))).limit(32);
    if (!rows.length) break;
    const { vectors, usage } = await embed({ apiKey: ai.apiKey, model: ai.embed, input: rows.map((r) => r.text) });
    await logRun(null, "embed", { input: `${rows.length} texts`, tokens: usage.tokens, cost: usage.cost });
    for (const [i, r] of rows.entries()) await db.update(memory).set({ model: ai.embed, embedding: Buffer.from(new Float32Array(vectors[i]!).buffer) }).where(eq(memory.id, r.id));
    embedded += rows.length;
  }
  return { added: fresh.length, embedded };
}

export type Found = { id: number; source: string; refId: number; text: string };
/** Best matches for a question, by meaning and by words, only from what this person may see. */
export async function searchMemory(user: User, question: string, limit = 8): Promise<Found[]> {
  const perms = PERMS.filter((p) => can(user, p)), seen = inArray(memory.perm, perms as string[]);
  const pick = { id: memory.id, source: memory.source, refId: memory.refId, text: memory.text };
  const score = new Map<number, { row: Found; s: number }>();
  const add = (rows: Found[], weight: number) => rows.forEach((row, i) => { const x = score.get(row.id) ?? { row, s: 0 }; x.s += weight / (10 + i); score.set(row.id, x); });
  const ai = await getAI();
  if (ai.apiKey) try {
    const { vectors, usage } = await embed({ apiKey: ai.apiKey, model: ai.embed, input: [/qwen3-embedding/.test(ai.embed) ? `Instruct: Find the house-construction record that answers the question\nQuery: ${question}` : question] });
    await logRun(user.id, "embed", { input: question.slice(0, 200), tokens: usage.tokens, cost: usage.cost });
    const q = Buffer.from(new Float32Array(vectors[0]!).buffer);
    // shortcut: compares with every row; fine for one house (thousands), add a libSQL vector index past about 50,000.
    add(await db.select(pick).from(memory).where(and(seen, eq(memory.model, ai.embed))).orderBy(sql`vector_distance_cos(${memory.embedding}, ${q})`).limit(12), 1);
  } catch { /* word search below still works */ }
  const words = [...new Set(question.toLowerCase().match(/[\p{L}\p{M}\p{N}-]{4,}/gu) ?? [])].slice(0, 8);
  if (words.length) {
    // From the start of a word, or "date" finds every "Daily update".
    const has = (w: string) => sql`(' ' || replace(${memory.text}, char(10), ' ')) like ${`% ${w}%`}`;
    const hits = words.map((w) => sql<number>`(case when ${has(w)} then 1 else 0 end)`);
    add(await db.select(pick).from(memory).where(and(seen, or(...words.map(has)))).orderBy(sql`${sql.join(hits, sql` + `)} desc`).limit(12), 0.6);
  }
  return [...score.values()].sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.row);
}

/** A fact the person told us that has no table of its own ("borewell is 320 feet"). */
export async function remember(user: User, text: string) {
  const perm: Perm = /₹|\brs\b|రూ|rupee|lakh|లక్ష|వేలు/i.test(text) ? "money" : "agent";
  const [row] = await db.insert(memory).values({ source: "note", refId: user.id, text: `${user.name}: ${text.slice(0, 1000)}`, perm }).returning({ id: memory.id });
  return row!.id;
}
/** People can remove their own notes; the owner can remove any. */
export async function forget(user: User, id: number) {
  const [row] = await db.delete(memory).where(and(eq(memory.id, id), eq(memory.source, "note"), user.role === "owner" ? undefined : eq(memory.refId, user.id))).returning({ id: memory.id });
  return !!row;
}
