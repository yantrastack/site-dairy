import http from "node:http";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { appLogin, OWNER, PNG, sideways, stateFile, WATCHMAN } from "./helpers";

test.use({ storageState: stateFile("owner") });
test.describe.configure({ mode: "serial" });

/* A stand-in AI on this computer: the real chat, cards, checks and saving run, with fixed answers in place of a model. */
const seed = path.join(import.meta.dirname, "../../../packages/planner/seed");
const day = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
type Body = { messages: { role: string; content: unknown }[]; response_format?: { json_schema: { name: string } } };
function reply({ messages, response_format }: Body): { text?: string; tool?: string; args?: unknown } {
  const kind = response_format?.json_schema.name, c = { dealer: "high", bill_no: "high", date: "high", total: "high" };
  if (kind === "doc") return { text: JSON.stringify({ kind: "bill", title: "Orugallu Electricals bill", text: "Orugallu Electricals OE-9", language: "en" }) };
  if (kind === "bill") return { text: JSON.stringify({ dealer: "Orugallu Electricals", gstin: null, bill_no: "OE-9", date: day(), items: [{ name: "PVC conduit", qty: 100, unit: "m", rate: 28, amount: 2800 }], total: 2800, gst_amount: null, confidence: c, notes: null }) };
  const last = messages.at(-1)!, said = String(last.content);
  if (last.role === "tool") return { text: "Check the card and tap Save." };
  if (said.includes("Komuraiah")) return { tool: "draft_advance", args: { dealer: "Komuraiah Mastri", amount: 15000, date: day(), mode: "UPI" } };
  const card = Number(JSON.stringify(messages).match(/card[^\d]{1,12}(\d+)/i)?.[1]);
  if (said.includes("kotha")) return { tool: "draft_advance", args: { card, newDealer: true } };
  if (said.includes("credit")) return { tool: "draft_bill", args: { card, newDealer: true, paidNow: 0 } };
  return { text: "Namaste. Card chudandi." };
}
let ai: http.Server;
test.beforeAll(async ({ browser }) => {
  ai = http.createServer(async (req, res) => {
    const b = JSON.parse((await req.setEncoding("utf8").toArray()).join("") || "{}");
    const r = req.url!.endsWith("/embeddings") ? null : reply(b);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(r ? { choices: [{ message: r.tool ? { content: null, tool_calls: [{ id: "t1", type: "function", function: { name: r.tool, arguments: JSON.stringify(r.args) } }] } : { content: r.text } }], usage: { total_tokens: 1, cost: 0 } }
      : { data: b.input.map((_: string, index: number) => ({ index, embedding: [1, 0, 0] })), usage: { total_tokens: 1, cost: 0 } }));
  });
  await new Promise<void>((ok) => ai.listen(3211, "127.0.0.1", ok));
  await address(await (await browser.newContext({ storageState: stateFile("owner") })).newPage(), "http://127.0.0.1:3211/v1");
});
test.afterAll(async ({ browser }) => { // the other tests expect AI to be off
  await address(await (await browser.newContext({ storageState: stateFile("owner") })).newPage(), "");
  ai.close();
});
async function address(page: Page, url: string) {
  await page.goto("/app/settings");
  const form = page.locator("form").filter({ has: page.locator("[name=ai_url]") });
  await form.locator("details").evaluate((d: HTMLDetailsElement) => { d.open = true; });
  await form.getByLabel("AI address").fill(url);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").first()).toContainText("aved");
}
const say = async (page: Page, text: string) => { await page.getByLabel("Message").fill(text); await page.getByRole("button", { name: "Send" }).click(); };
/** Retried because a file chosen before React has started is ignored. */
const attach = (page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) => expect(async () => {
  await page.getByLabel("Add photo or file").setInputFiles(file);
  await expect(page.locator(".picked .pill")).toHaveCount(1, { timeout: 1500 });
}).toPass();
const save = (page: Page, name = "Save") => page.locator(".draft.open").last().getByRole("button", { name, exact: true });

test("an advance told in the chat is asked about, then saved with one tap", async ({ page }) => {
  await page.goto("/app/agent");
  await say(page, "Komuraiah mastri ki 15,000 advance UPI lo icham");
  const card = page.locator(".draft").last();
  await expect(card).toContainText("₹15,000");
  await expect(card).toContainText("not in our list");
  await expect(save(page)).toBeDisabled();
  await say(page, "avunu, kotha mastri");
  await expect(save(page)).toBeEnabled();
  expect(await sideways(page)).toBe(0);
  await save(page).click();
  await expect(page.locator(".draft.saved")).toContainText("Saved");
  await page.reload(); // the chat is kept
  await expect(page.locator(".draft.saved")).toHaveCount(1);
  await page.goto("/app/money");
  await expect(page.getByRole("link", { name: /Komuraiah Mastri/ })).toContainText("₹15,000");
});

test("a bill photo becomes a card that waits for the answer", async ({ page }) => {
  await page.goto("/app/agent");
  await attach(page, { name: "bill.png", mimeType: "image/png", buffer: PNG });
  await say(page, "");
  await expect(page.locator(".draft").last()).toContainText("OE-9");
  await expect(save(page)).toBeDisabled();
  await say(page, "antha credit");
  await expect(save(page)).toBeEnabled();
  await save(page).click();
  await expect(page.locator(".draft.saved")).toContainText("₹2,800");
});

test("a DXF is drawn flat, opens in 3D as a draft, and an IFC is read", async ({ page }) => {
  await page.goto("/app/agent");
  await attach(page, path.join(seed, "sample-plan.dxf"));
  await say(page, "3D lo chupinchu");
  await expect(page.locator(".flat svg")).toContainText("BEDROOM 2");
  await expect(page.locator(".flat svg")).toContainText("19' × 11'");
  expect(await sideways(page)).toBe(0);
  await page.getByRole("link", { name: "See in 3D" }).click();
  await expect(page).toHaveURL(/\/planner\/draft\/\d+/);
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
  await page.goto("/app/agent");
  await attach(page, path.join(seed, "sample-plan.ifc"));
  await say(page, "idi kuda");
  await expect(page.locator(".draft").last()).toContainText("HALL");
});

test("another person cannot open the chat, save its cards or get a money card", async ({ request, playwright, baseURL }) => {
  const [owner, guard] = [await appLogin(request, OWNER), await appLogin(request, WATCHMAN)];
  const chats = await (await request.get("/api/v1/agent", { headers: owner })).json();
  expect(chats.length).toBeGreaterThan(1);
  const msgs = await (await request.get(`/api/v1/agent?chat=${chats[0].id}`, { headers: owner })).json();
  const card = msgs.flatMap((m: { drafts: { id: number }[] }) => m.drafts)[0];
  expect((await request.get(`/api/v1/agent?chat=${chats[0].id}`, { headers: guard })).ok()).toBe(false);
  expect((await request.post(`/api/v1/drafts/${card.id}`, { headers: guard, data: { action: "save" } })).ok()).toBe(false);
  const nobody = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  expect((await nobody.get("/api/v1/agent")).status()).toBe(401);
  await nobody.dispose();
});
