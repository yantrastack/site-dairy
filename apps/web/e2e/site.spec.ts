import { expect, test } from "@playwright/test";
import { NAV } from "../lib/nav";
import { attachPhoto, sideways, stateFile } from "./helpers";

test.use({ storageState: stateFile("owner") });

test("every screen in the menu opens and fits a phone", async ({ page }) => {
  test.setTimeout(120_000);
  for (const { href } of NAV) {
    const res = await page.goto(href);
    expect(res?.status(), href).toBe(200);
    expect(new URL(page.url()).pathname, href).toBe(href);
    await expect(page.locator("h1").first(), href).toBeVisible();
    expect.soft(await sideways(page), `${href} scrolls sideways`).toBe(0);
  }
});

test("a daily update with a photo shows on Daily and Home", async ({ page, playwright, baseURL }) => {
  await page.goto("/app/daily/new");
  await page.getByLabel("What was done").fill("Plinth beam shuttering");
  await page.getByLabel("What was not done").fill("Column steel");
  await page.getByLabel("Plan for tomorrow").fill("Pump out footing pits");
  await attachPhoto(page, "plinth.png");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page.getByRole("status")).toHaveText("Update saved.");
  await expect(page.getByText("Plinth beam shuttering")).toBeVisible();
  const src = (await page.locator(".thumbs img").first().getAttribute("src"))!;
  expect((await page.request.get(src)).status()).toBe(200);
  const stranger = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  expect((await stranger.get(src)).status()).toBe(401); // photos are never public
  await stranger.dispose();

  await page.goto("/app");
  for (const text of ["Plinth beam shuttering", "Column steel", "Pump out footing pits"]) await expect(page.getByText(text)).toBeVisible();
});

test("a worker is added, marked in and out, and the wage is counted", async ({ page }) => {
  await page.goto("/app/workers");
  await page.getByText("Add a worker").click();
  await page.getByLabel("Name", { exact: true }).fill("Raju");
  await page.locator("#trade").selectOption("Mason");
  await page.locator("#dailyWage").fill("950");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Worker added.")).toBeVisible();

  const row = page.locator(".row").filter({ hasText: "Raju" });
  await expect(row).toContainText("Not here");
  await row.getByRole("button", { name: "Mark in" }).click();
  await expect(row).toContainText(/In \d\d:\d\d, ₹950/);
  await row.getByRole("button", { name: "Mark out" }).click();
  await expect(row).toContainText(/Out \d\d:\d\d/);
  await expect(page.locator(".stat").filter({ hasText: "Wages for the day" })).toContainText("₹950");
});

test("an urgent problem shows on Home until it is resolved", async ({ page }) => {
  await page.goto("/app/issues");
  await page.locator("details#new").evaluate((d: HTMLDetailsElement) => { d.open = true; }); // closed when other problems are open
  await page.getByLabel("What is wrong?").fill("Cracks in plinth beam");
  await page.getByLabel("How serious?").selectOption("high");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Problem reported.")).toBeVisible();
  await page.goto("/app");
  await expect(page.getByText("Cracks in plinth beam")).toBeVisible();

  await page.goto("/app/issues");
  const row = page.locator(".row").filter({ hasText: "Cracks in plinth beam" });
  await row.getByRole("button", { name: "Resolved" }).click();
  await expect(row.getByRole("button", { name: "Open" })).toBeVisible();
  await page.goto("/app");
  await expect(page.getByText("Cracks in plinth beam")).toHaveCount(0);
});

test("material goes from the engineer's request to a short delivery", async ({ page, browser }) => {
  const engineer = await (await browser.newContext({ storageState: stateFile("engineer") })).newPage();
  const card = (p: typeof page) => p.locator(".card.stack").filter({ hasText: "Cement OPC 53" });

  await engineer.goto("/app/purchases");
  await engineer.getByText("Request material").click();
  await engineer.getByLabel("What", { exact: true }).fill("Cement OPC 53");
  await engineer.getByLabel("How much", { exact: true }).fill("100");
  await engineer.getByRole("button", { name: "Send for review" }).click();
  await expect(card(engineer)).toContainText("Requested");
  await expect(card(engineer).getByRole("button", { name: "Approve" })).toHaveCount(0);

  await page.goto("/app");
  await page.getByText("Approve: Cement OPC 53, 100 bags").click();
  await card(page).getByRole("button", { name: "Approve" }).click();
  await card(page).getByLabel("Dealer").fill("Sri Sai Cement");
  await card(page).getByLabel(/^Rate per/).fill("390");
  await card(page).getByRole("button", { name: "Mark ordered" }).click();
  await expect(card(page)).toContainText("₹390/bags");

  await engineer.reload();
  await expect(card(engineer)).toContainText("Sri Sai Cement");
  await expect(card(engineer)).not.toContainText("₹");
  await card(engineer).getByLabel(/How much arrived/).fill("90");
  await card(engineer).getByRole("button", { name: "Delivered" }).click();
  await expect(card(engineer)).toContainText("Short delivery: 90 of 100 bags");
});

test("a reminder is added, done and deleted", async ({ page }) => {
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(Date.now() + 864e5);
  await page.goto("/app/reminders");
  await page.getByLabel("Remind me to").fill("Water the slab");
  await page.getByLabel("Date and time").fill(`${tomorrow}T07:30`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Reminder saved.");

  const row = page.locator(".row").filter({ hasText: "Water the slab" });
  await row.getByRole("button", { name: "Done" }).click();
  await row.getByRole("button", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
});

test("the language switch changes the app and is remembered", async ({ page }) => {
  await page.goto("/app/workers");
  await expect(page.locator("h1")).toHaveText("Workers");
  const toggle = page.getByRole("button", { name: "Switch language" });
  await toggle.click();
  await expect(toggle).toHaveText("EN");
  await page.reload();
  await expect(page.locator("h1")).not.toHaveText("Workers");
  await toggle.click();
  await expect(page.locator("h1")).toHaveText("Workers");
});
