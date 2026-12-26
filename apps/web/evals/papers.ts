import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

/* Sample papers in the local style, drawn as web pages and photographed. All names, numbers and amounts are invented. */

export type Line = [name: string, qty: number, unit: string, rate: number];
export type Bill = { file: string; dealer: string; place: string; gstin?: string; no: string; date: string | null; lines: Line[]; total: number; words?: "te"; look?: "blur" };
const inr = (n: number) => n.toLocaleString("en-IN");
const dmy = (d: string) => d.split("-").reverse().join("/");

function bill(b: Bill) {
  const te = b.words === "te", L = te ? { no: "బిల్లు నం.", date: "తేదీ", item: "వస్తువు", qty: "పరిమాణం", rate: "ధర", amt: "మొత్తం", total: "మొత్తం రూ.", foot: "అమ్మిన సరుకు వాపసు తీసుకోబడదు" }
    : { no: "Bill No.", date: "Date", item: "Particulars", qty: "Qty", rate: "Rate", amt: "Amount", total: "TOTAL Rs.", foot: "Goods once sold will not be taken back. Subject to Warangal jurisdiction." };
  return `<div class="p ${b.look ?? ""}"><h1>${b.dealer}</h1><p class="c">${b.place}${b.gstin ? `<br>GSTIN: ${b.gstin}` : ""}</p>
  <div class="r"><span>${L.no} <b>${b.no}</b></span><span>${L.date}: <b class="h">${b.date ? dmy(b.date) : "__________"}</b></span></div>
  <table><tr><th>${L.item}</th><th>${L.qty}</th><th>${L.rate}</th><th>${L.amt}</th></tr>${b.lines.map(([n, q, u, r]) => `<tr class="h"><td>${n}</td><td>${q} ${u}</td><td>${r}</td><td>${inr(q * r)}</td></tr>`).join("")}
  <tr class="t"><td colspan="3">${L.total}</td><td class="h">${inr(b.total)}/-</td></tr></table><p class="c">${L.foot}</p><p class="s">For ${b.dealer}</p></div>`;
}
const css = `body{margin:0;background:#8a7a66;padding:26px;width:760px;font:17px "Kohinoor Telugu",Georgia,serif}.p{background:#fdfbf3;padding:30px;transform:rotate(-.6deg)}h1{text-align:center;margin:0;color:#8b1a1a;font-size:30px}.c{text-align:center;font-size:14px}.r{display:flex;justify-content:space-between;margin:14px 0}
table{width:100%;border-collapse:collapse}td,th{border:1px solid #555;padding:9px}td:nth-child(n+2){text-align:right}.t td{font-weight:700}.h{font-family:"Bradley Hand","Kohinoor Telugu",cursive;color:#1b2f8f;font-weight:700}.s{text-align:right;margin-top:40px}.blur{filter:blur(1.3px) contrast(.72) brightness(.92);transform:rotate(2.4deg)}`;

const PAPERS: Record<string, string> = {
  "warranty.png": `<div class="p"><h1>Sri Balaji Waterproofing</h1><p class="c">Naimnagar, Hanamkonda</p><h2>WARRANTY CARD</h2><p>Work: Terrace and sump waterproofing with two coats of polyurethane membrane.</p><p>Warranty period: <b>10 years</b> from date of completion.</p><p>Not covered: drilling or tiling work done later by others.</p><p class="s">Authorised signatory</p></div>`,
  "soil.png": `<div class="p"><h1>Kakatiya Geo Labs</h1><p class="c">Soil investigation report (extract)</p><p>Site: Vivekananda Colony, Warangal</p><p>Safe bearing capacity at 1.5 m depth: <b>18 t/m²</b></p><p>Soil type: medium dense gravelly moram. Water table not met up to 4.5 m.</p><p>Recommendation: isolated footings at not less than 1.5 m below ground.</p></div>`,
  "power.png": `<div class="p"><h1>TGNPDCL</h1><p class="c">Northern Power Distribution Company of Telangana Ltd, Warangal</p><h2>Temporary supply: sanction letter (sample)</h2><p>Application No: <b>NR-2026-118734</b></p><p>Purpose: Temporary power connection for house construction</p><p>Status: <b>APPROVED</b></p><p>Fee paid: Rs. 4,850/-</p><p>APPROVED_ON</p></div>`,
};

/** Draws everything into `dir`. */
export async function drawPapers(dir: string, bills: Bill[], today: string) {
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 812, height: 700 } });
  const shoot = async (file: string, html: string) => { await page.setContent(`<style>${css}</style><body>${html}</body>`); await page.screenshot({ path: path.join(dir, file), fullPage: true }); };
  for (const b of bills) await shoot(b.file, bill(b));
  for (const [f, html] of Object.entries(PAPERS)) await shoot(f, html.replace("APPROVED_ON", `Approved on: ${dmy(today)}`));
  await browser.close();
}
