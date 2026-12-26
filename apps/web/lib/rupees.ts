/* Guards for money in AI replies. An amount may appear only when it came from our records, the person, or the calculator. */

const NUM = String.raw`\d(?:[\d,]*\d)?(?:\.\d+)?`;
const UNIT = String.raw`crores?|cr|koti|కోట్[\p{L}\p{M}]*|కోటి|lakhs?|lacs?|lakhalu|laksha(?:lu)?|లక్ష[\p{L}\p{M}]*|thousand|velu|vela|వేలు|వేల|k`;
const CUR = String.raw`₹|\bRs\.?|\bINR|రూ\.?`, AFTER = String.raw`rupees|rupayalu|rupayala|రూపాయ[\p{L}\p{M}]*|\/-`;
const RE = new RegExp(String.raw`(${CUR})\s*(${NUM})(?:\s*(${UNIT})(?![\p{L}\p{M}]))?|(?<![\d,.])(${NUM})(?:\s*(${UNIT})(?![\p{L}\p{M}]))?\s*(${AFTER})|(?<![\d,.])(${NUM})\s*(${UNIT})(?![\p{L}\p{M}])`, "giu");

const scale = (u?: string) => !u ? 1 : /^(cr|koti|కోట)/i.test(u) ? 1e7 : /^(la|లక్ష)/i.test(u) ? 1e5 : 1e3;
export type Amount = { text: string; at: number; value: number; slack: number; marked: boolean };

/** Rupee amounts written in a text: ₹1,17,000, Rs 500, 1.5 lakh, 25 వేలు, 25k. `marked` = clearly money, not "5 thousand bricks". */
export function amountsIn(text: string): Amount[] {
  return [...text.matchAll(RE)].map((m) => {
    const raw = m[2] ?? m[4] ?? m[7]!, unit = m[3] ?? m[5] ?? m[8], x = Number(raw.replace(/,/g, "")), decimals = raw.split(".")[1]?.length ?? 0;
    return { text: m[0], at: m.index, value: x * scale(unit), slack: unit ? 0.5 * scale(unit) / 10 ** decimals : 1, marked: !!(m[1] || m[6]) || (!!unit && !/^(k|thousand)$/i.test(unit)) };
  });
}

/** Every number inside a tool's answer or a person's message. */
export function numbersIn(v: unknown, into = new Set<number>()): Set<number> {
  if (typeof v === "number") into.add(Math.abs(v));
  else if (typeof v === "string") { for (const m of v.matchAll(new RegExp(NUM, "g"))) into.add(Number(m[0].replace(/,/g, ""))); for (const a of amountsIn(v)) into.add(a.value); }
  else if (v && typeof v === "object") for (const x of Object.values(v)) numbersIn(x, into);
  return into;
}

/** Amounts in a reply that nothing backs up. */
export const unbacked = (reply: string, known: Set<number>) => amountsIn(reply).filter((a) => a.marked && a.value > 0 && ![...known].some((k) => Math.abs(k - a.value) <= a.slack));

const swap = (text: string, list: Amount[], by: string) => [...list].sort((a, b) => b.at - a.at).reduce((t, a) => t.slice(0, a.at) + by + t.slice(a.at + a.text.length), text);
export const dropAmounts = (text: string, list: Amount[]) => swap(text, list, "(amount not confirmed)");
/** For people who may not see money. */
export const hideRupees = (text: string) => swap(text, amountsIn(text).filter((a) => a.marked), "(amount hidden)");

/** + − × ÷ and brackets only. The AI adds up with this instead of in its head. */
export function calc(expr: string): number {
  const t = expr.replace(/[₹,\s]/g, "").replace(/×/g, "*").replace(/÷/g, "/").match(/\d+(?:\.\d+)?|[-+*/()]/g) ?? [];
  if (t.join("") !== expr.replace(/[₹,\s]/g, "").replace(/×/g, "*").replace(/÷/g, "/")) throw new Error("Use only numbers and + - * / ( ).");
  let i = 0;
  const atom = (): number => {
    const x = t[i++];
    if (x === "(") { const v = sum(); if (t[i++] !== ")") throw new Error("A bracket is not closed."); return v; }
    if (x === "-") return -atom();
    if (x === undefined || !/^\d/.test(x)) throw new Error("That is not a sum I can work out.");
    return Number(x);
  };
  const product = () => { let v = atom(); while (t[i] === "*" || t[i] === "/") v = t[i++] === "*" ? v * atom() : v / atom(); return v; };
  const sum = (): number => { let v = product(); while (t[i] === "+" || t[i] === "-") v = t[i++] === "+" ? v + product() : v - product(); return v; };
  const v = sum();
  if (i !== t.length || !Number.isFinite(v)) throw new Error("That is not a sum I can work out.");
  return Math.round(v * 100) / 100;
}
