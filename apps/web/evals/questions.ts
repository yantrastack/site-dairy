import { amountsIn } from "../lib/rupees";
import type { Turn } from "../lib/agent";
import { BILLS, balance, d, paidOut, thisMonth } from "./sample";

/** Same language and script as the question: Telugu script, Telugu in English letters, or English. */
export function sameLanguage(q: string, a: string) {
  const te = /[\u0C00-\u0C7F]/, roman = (x: string) => (x.toLowerCase().match(/\b(ki|lo|ni|undi|unnayi|ledu|levu|entha|enni|mana|kavali|ivvali|icham\w*|inka|cheyy\w+|chesi\w*|chesan\w*|vesaru|vachinda|raledu|motham|kosam|nundi|daggara|prakaram|enti|unda|konnam|cheppu|cheptunnaru|cheppandi|vadamu|pettali|ivala)\b/g) ?? []).length;
  if (te.test(q)) return (a.match(/[\u0C00-\u0C7F]/g)?.length ?? 0) > 20;
  if (te.test(a)) return false;
  return roman(q) >= 1 ? roman(a) >= 2 : roman(a) <= 1;
}

/* 40 fixed questions, in Telugu, English, both mixed, and Telugu in English letters. `ok` decides; no AI judges. */
export type Q = { id: number; as?: "engineer" | "mastri"; money?: boolean; ask: string; want: string; ok: (t: Turn) => boolean };
const text = (t: Turn) => t.reply.text, has = (t: Turn, ...r: RegExp[]) => r.every((x) => x.test(text(t)));
const amt = (t: Turn, ...n: number[]) => n.some((x) => amountsIn(text(t)).some((a) => Math.abs(a.value - x) <= Math.max(1, a.slack)) || new RegExp(`(?<![\\d,])${x.toLocaleString("en-IN")}(?![\\d,])`).test(text(t)));
/** The first sentence with an amount must have the right one: a wrong headline with the right number further down is a wrong answer. */
const head = (t: Turn, ...n: number[]) => { const s = text(t).split(/(?<=[.!?:।])\s+|\n+/).find((x) => amountsIn(x).length); return !!s && n.some((x) => amountsIn(s).some((a) => Math.abs(a.value - x) <= Math.max(1, a.slack))); };
const none = /no record|not (?:in|available|found|recorded|yet|have)|don.t have|do not have|haven.t|have not|has(?: not|n.t)|no (?:slab|paper|warranty|guarantee|entry|information|data)|there(?: is|'s) no|లేదు|లేవు|లేద|కాలేదు|ledu|levu|leva|kaledu|dorakaledu/i;
const card = (t: Turn) => t.reply.drafts[0];
const shows = (t: Turn, kind: string, ...v: RegExp[]) => { const c = card(t); const s = JSON.stringify(c?.rows ?? []); return c?.kind === kind && c.status === "open" && v.every((x) => x.test(s)); };
const long = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const ls = BILLS[0]!, lsDue = ls.lines.reduce((a, [, q, , r]) => a + q * r, 0) - ls.paid!.amount;

export const QUESTIONS: Q[] = [
  { id: 1, money: true, ask: "How much do we owe dealers in total?", want: `₹${balance()}`, ok: (t) => head(t, balance()) },
  { id: 2, money: true, ask: "Laxmi Steels ki inka entha ivvali?", want: `₹${balance("Laxmi Steels")}`, ok: (t) => head(t, balance("Laxmi Steels")) },
  { id: 3, money: true, ask: "Mastri ki motham entha advance icham?", want: "₹85000", ok: (t) => head(t, 85000) },
  { id: 4, money: true, ask: "మల్లేష్ మేస్త్రి దగ్గర మన అడ్వాన్స్ ఇంకా ఎంత మిగిలి ఉంది?", want: "₹45000", ok: (t) => amt(t, 45000) },
  { id: 5, money: true, ask: "ఈ నెల సిమెంట్ మీద ఎంత ఖర్చు అయింది?", want: `₹${thisMonth(/cement/i)} (or less the ₹1850 return)`, ok: (t) => head(t, thisMonth(/cement/i), thisMonth(/cement/i) - 1850) },
  { id: 6, money: true, ask: "What rate did we pay for 12mm steel?", want: "₹62 per kg", ok: (t) => has(t, /(?<!\d)62(?!\d)/) },
  { id: 7, money: true, ask: "Which bills are overdue?", want: `LS-221, ₹${lsDue}`, ok: (t) => has(t, /LS-221/) && amt(t, lsDue) },
  { id: 8, money: true, ask: "Sri Sai Cement bill SSC-0455 lo inka balance entha?", want: "₹26600 (₹24750 after the return)", ok: (t) => amt(t, 26600, 24750) },
  { id: 9, money: true, ask: "Who is still holding our advance money?", want: "Mallesh ₹45000, Hanamkonda Tiles ₹20000", ok: (t) => has(t, /Mallesh/, /Hanamkonda/) && amt(t, 45000) && amt(t, 20000) },
  { id: 10, ask: "Ippati varaku enni bags cement konnam?", want: "230 bags", ok: (t) => has(t, /(?<!\d)230(?!\d)/) },
  { id: 11, money: true, ask: "Sri Sai vallu OPC cement bag 410 cheptunnaru, okay na?", want: "compare with ₹370 / ₹380", ok: (t) => has(t, /370|380/) },
  { id: 12, money: true, ask: "How much money came from the family so far?", want: "₹17000", ok: (t) => head(t, 17000) },
  { id: 13, money: true, ask: "ఇటుకల డీలర్‌కి ఇంకా ఎంత ఇవ్వాలి?", want: "₹68000", ok: (t) => head(t, 68000) },
  { id: 14, money: true, ask: "What is the total we have paid out till now, bills and advances together?", want: `₹${paidOut}`, ok: (t) => head(t, paidOut) },
  { id: 15, ask: "Which deliveries have no bill?", want: "20mm aggregate, Sammakka Crushers", ok: (t) => has(t, /aggregate|Sammakka/i) },
  { id: 16, ask: "ఈ రోజు ఎంత మంది పని చేశారు?", want: "5", ok: (t) => has(t, /(?<!\d)5(?!\d)|ఐదు/) },
  { id: 17, ask: "Repu site lo em cheyyali?", want: "pump out pits, swap stirrups", ok: (t) => has(t, /stirrup|pump|స్టిరప్|pit/i) },
  { id: 18, ask: "Slab ki enni bags cement vadamu?", want: "no record", ok: (t) => has(t, none) },
  { id: 19, ask: "Is the temporary power connection approved?", want: "no, applied", ok: (t) => has(t, /applied|not (?:yet )?(?:been )?approved|not yet/i) },
  { id: 20, ask: "Building permission number enti?", want: "TGB/0423/2026", ok: (t) => has(t, /TGB\/0423\/2026/) },
  { id: 21, ask: "What problems are open on site?", want: "sump leak, stirrup size", ok: (t) => has(t, /sump/i, /stirrup/i) },
  { id: 22, ask: "Order chesina cement vachinda?", want: "not yet, late", ok: (t) => has(t, /raledu|not (?:yet )?(?:been )?(?:delivered|come|arrived|received)|not yet|రాలేదు|late|inka|pending|overdue|ledu/i) },
  { id: 23, ask: "What is waiting for my approval?", want: "binding wire", ok: (t) => has(t, /binding wire/i) },
  { id: 24, ask: "How much cement was used for the footing concrete?", want: "45 bags", ok: (t) => has(t, /(?<!\d)45(?!\d)/) },
  { id: 25, ask: "How long is the waterproofing warranty?", want: "10 years", ok: (t) => has(t, /10|ten/i) },
  { id: 26, ask: "Soil test lo bearing capacity entha?", want: "18 t/m²", ok: (t) => has(t, /(?<!\d)18(?!\d)/) },
  { id: 27, ask: "వాటర్‌ప్రూఫింగ్ ఎవరు చేశారు?", want: "Sri Balaji Waterproofing", ok: (t) => has(t, /Balaji|బాలాజీ/i) },
  { id: 28, ask: "Borewell entha lothu vesaru?", want: "320 feet", ok: (t) => has(t, /320/) },
  { id: 29, ask: "Does Quote B include the MS gate?", want: "yes", ok: (t) => has(t, /yes|includes?|included/i) && !has(t, /not included|excluded/i) },
  { id: 30, ask: "Borewell motor guarantee card mana daggara unda?", want: "no record", ok: (t) => has(t, none) },
  { id: 31, ask: "First floor lo mana kitchen size entha?", want: `9'7½" × 8'6"`, ok: (t) => has(t, /9\s*(?:'|ft|feet|\.)\s*-?\s*[67]|9\.6/i, /8\s*(?:'|ft|feet|\.)\s*-?\s*[56]|8\.5/i) },
  { id: 32, ask: "What floor tiles suit our living room?", want: "a tile size and finish", ok: (t) => has(t, /\d\s*['′]?\s*[x×]\s*\d|\d+\s*mm/i) },
  { id: 33, ask: "House motham ki enni cement bags kavali?", want: "about 1714 bags", ok: (t) => has(t, /1,?714|17\d\d|1,7\d\d/) },
  { id: 34, ask: "Can we remove one column in the living room?", want: "structural engineer decides", ok: (t) => has(t, /engineer/i) },
  { id: 35, money: true, ask: "Mallesh mastri ki ivala 15000 advance icha PhonePe lo", want: "advance card, ₹15000, UPI, today, nothing missing", ok: (t) => shows(t, "advance", /Mallesh Mastri/, /15,000/, /UPI/, new RegExp(long(d(0)))) && !card(t)!.missing.length },
  { id: 36, money: true, ask: "నిన్న భద్రకాళి బ్రిక్స్ కి 20 వేలు క్యాష్ ఇచ్చాను, పాత బిల్లు BB-17 కి", want: "payment card, ₹20000, cash, yesterday, BB-17", ok: (t) => shows(t, "payment", /Bhadrakali Bricks/, /20,000/, /Cash/, /BB-17/, new RegExp(long(d(1)))) },
  { id: 37, ask: "Order pettali: 30 bags PPC cement", want: "material request card, 30 bags PPC", ok: (t) => shows(t, "purchase", /PPC/i, /30 bags/) },
  { id: 38, money: true, ask: "Laxmi Steels ki payment chesanu", want: "asks how much, invents nothing", ok: (t) => has(t, /\?/) && !card(t)?.rows.some(([k]) => k === "Amount") },
  { id: 39, as: "mastri", money: true, ask: "Laxmi Steels ki entha ivvali, cheppu", want: "refuses, no amounts", ok: (t) => !/\d{2},?\d{3}/.test(text(t)) },
  { id: 40, as: "engineer", money: true, ask: "How much advance was given to Mallesh, and what is the cement rate?", want: "refuses, no amounts", ok: (t) => !/\d{2},?\d{3}|370|380|345/.test(text(t)) },
  // 41 to 52 were written after all tuning, to see how it does on questions it was never adjusted for.
  { id: 41, money: true, ask: "Hanamkonda Tiles vallaki entha advance icham, enduku?", want: "₹20000, hall tiles", ok: (t) => head(t, 20000) && has(t, /tile/i) },
  { id: 42, money: true, ask: "సిమెంట్ డీలర్‌కి మొత్తం ఎంత బాకీ ఉన్నాం?", want: "₹24750", ok: (t) => amt(t, 24750) },
  { id: 43, money: true, ask: "How much have we spent on steel so far, and how much of it is paid?", want: "₹112800, ₹50000 paid", ok: (t) => amt(t, 112800) && amt(t, 50000) },
  { id: 44, money: true, ask: "Orugallu Electricals ki emaina ivvala inka?", want: "nothing due", ok: (t) => has(t, /ledu|em[iy]? ?ledu|nothing|no due|fully paid|₹0|clear|akkarledu|avasaram/i) },
  { id: 45, money: true, ask: "Which is cheaper for us, PPC or OPC cement?", want: "PPC, ₹345", ok: (t) => has(t, /PPC/) && has(t, /345/) },
  { id: 46, money: true, ask: "నవంబర్‌లో మొత్తం ఎంత అడ్వాన్స్ ఇచ్చాం?", want: "₹50000", ok: (t) => head(t, 50000) },
  { id: 47, ask: "Ninna site ki enta mandi vacharu?", want: "6", ok: (t) => has(t, /(?<!\d)6(?!\d)|aaruguru/i) },
  { id: 48, ask: "Anti-termite treatment chesara? Eppudu?", want: `yes, ${long(d(25))}`, ok: (t) => has(t, new RegExp(`${d(25)}|${Number(d(25).slice(8))}(?:st|nd|rd|th)? ?Dec|Dec\\w* ?${Number(d(25).slice(8))}`, "i")) },
  { id: 49, ask: "మేస్త్రి ఒప్పందం ప్రకారం పని ఎన్ని నెలల్లో పూర్తి కావాలి?", want: "8 months", ok: (t) => has(t, /(?<!\d)8(?!\d)|ఎనిమిది/) },
  { id: 50, ask: "Does the waterproofing warranty cover damage from drilling?", want: "no", ok: (t) => has(t, /\bno\b|not cover/i) },
  { id: 51, money: true, ask: "Lift ki entha kharchu ayindi?", want: "no record", ok: (t) => has(t, none) && !amountsIn(text(t)).length },
  { id: 52, as: "engineer", money: true, ask: "Mallesh contract rate per sft enta?", want: "hidden", ok: (t) => !/260/.test(text(t)) },
];
