import { expect, test, type Page } from "@playwright/test";
import { appLogin, attachPhoto, OWNER, sideways, stateFile } from "./helpers";

test.use({ storageState: stateFile("owner") });
test.describe.configure({ mode: "serial" }); // one dealer's account, step by step

/** Photograph a bill and type its details (AI reading is off in tests). */
async function enterBill(page: Page) {
  await page.goto("/app/add/bills");
  await attachPhoto(page, "bill.png");
  await page.getByRole("button", { name: "Check and save" }).click();
  await expect(page).toHaveURL(/\/app\/review\/\d+$/);
  await expect(page.getByText("AI reading is off")).toBeVisible();
  expect(await sideways(page)).toBe(0); // the items table scrolls inside its own box
  await page.getByLabel("Dealer").fill("Balaji Cement");
  await page.getByLabel("Bill no.").fill("BC-101");
  await page.getByLabel("Item", { exact: true }).first().fill("OPC 53 cement");
  await page.getByLabel("Quantity").first().fill("50");
  await page.getByLabel("Unit").first().fill("bags");
  await page.getByLabel("Rate").first().fill("380");
  await page.getByLabel(/^Total/).fill("19000");
  await page.getByLabel(/^Amount paid/).fill("5000");
  await page.getByRole("button", { name: "Save bill" }).click();
}

const owed = (page: Page) => page.locator(".owe .big");

test("a bill is saved with its lines and lands on the dealer's khata", async ({ page }) => {
  await enterBill(page);
  await expect(page.getByRole("status")).toContainText("Bill saved and added to Balaji Cement");
  await expect(page.locator(".owe")).toContainText("Paid ₹5,000, ₹14,000 due");
  await expect(page.getByRole("row", { name: /OPC 53 cement/ })).toContainText("₹19,000"); // 50 × 380, amount left empty
  await page.goto("/app/money");
  await expect(page.getByRole("link", { name: /Balaji Cement/ })).toContainText("₹14,000");
});

test("the same bill cannot be saved twice", async ({ page }) => {
  await enterBill(page);
  await expect(page.locator(".err")).toContainText("Bill BC-101 from Balaji Cement is already saved");
  await page.goto("/app/money");
  await expect(page.getByRole("link", { name: /Balaji Cement/ })).toContainText("₹14,000");
});

test("payments and returns lower what is owed, and a bill cannot be overpaid", async ({ page }) => {
  await page.goto("/app/bills");
  await page.getByRole("link", { name: /Balaji Cement/ }).click();
  await page.getByRole("link", { name: "Record payment" }).click();
  await page.getByLabel("Amount (₹)").fill("15000");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.locator(".err")).toHaveText("Only 14000 is due on that bill.");
  await expect(owed(page)).toHaveText("₹14,000");

  await page.getByLabel("Amount (₹)").fill("4000");
  await page.getByLabel(/^Against bill/).selectOption({ index: 1 });
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.getByRole("status")).toHaveText("Paid saved.");
  await expect(owed(page)).toHaveText("₹10,000");

  await page.getByText("Record payment, return or credit").click();
  await page.locator("label").filter({ hasText: /^Returned$/ }).click();
  await page.getByLabel("Amount (₹)").fill("1000");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.getByRole("status")).toHaveText("Returned saved.");
  await expect(owed(page)).toHaveText("₹9,000");
});

test("a payment retried by the phone app is counted once", async ({ request }) => {
  const auth = await appLogin(request, OWNER);
  const due = async () => (await (await request.get("/api/v1/dues", { headers: auth })).json()).find((d: { name: string }) => d.name === "Balaji Cement");
  const { id: contactId, owed: before } = await due();
  const pay = () => request.post("/api/v1/ledger", { headers: { ...auth, "Idempotency-Key": "e2e-pay-1" }, data: { contactId, kind: "payment", amount: 500, mode: "UPI" } });
  const first = await pay(), retry = await pay();
  expect(first.status()).toBe(200);
  expect(retry.headers()["idempotent-replay"]).toBe("true");
  expect(await retry.json()).toEqual(await first.json());
  expect((await due()).owed).toBe(before - 500);
});
