import { expect, test } from "@playwright/test";
import { addPerson, ENGINEER, signIn, stateFile } from "./helpers";

test("signed-out visitors are sent to sign in", async ({ page, request }) => {
  await page.goto("/app/money");
  await expect(page).toHaveURL(/\/login$/);
  expect((await request.get("/api/v1/home")).status()).toBe(401);
  expect((await request.get("/api/cron/watch")).status()).toBe(401);
});

test("signing out ends the session", async ({ page }) => {
  await signIn(page, ENGINEER);
  await expect(page).toHaveURL(/\/app$/);
  const cookies = await page.context().cookies();
  await page.goto("/app/more");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.context().addCookies(cookies); // a copied cookie must be dead too
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);
});

test("five wrong PINs lock the account, and turning access off signs the person out", async ({ page, browser }) => {
  const relative = { name: "Relative", role: "viewer", id: "9000000003", password: "1357" };
  const owner = await (await browser.newContext({ storageState: stateFile("owner") })).newPage();
  await addPerson(owner, relative);

  await signIn(page, relative);
  await expect(page).toHaveURL(/\/app$/);

  const other = await (await browser.newContext()).newPage();
  for (let i = 0; i < 5; i++) {
    await signIn(other, { ...relative, password: `000${i}` });
    await expect(other).toHaveURL(/error=/);
    await expect(other.locator(".err")).toHaveText("Wrong phone/email or password.");
  }
  await signIn(other, relative);
  await expect(other.locator(".err")).toContainText("Too many tries");

  await page.goto("/app/daily"); // the lock is only for new sign-ins
  await expect(page).toHaveURL(/\/app\/daily$/);
  await owner.goto("/app/settings");
  const card = owner.locator("#people details").filter({ hasText: `Signs in with ${relative.id}` });
  await card.locator("summary").click();
  await card.getByLabel("Access").selectOption("0");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.locator("summary")).toContainText("Off");
  await page.goto("/app/daily");
  await expect(page).toHaveURL(/\/login$/);
});

test.describe("watchman", () => {
  test.use({ storageState: stateFile("watchman") });

  test("cannot open money, papers or settings", async ({ page }) => {
    for (const path of ["/app/money", "/app/bills", "/app/loan", "/app/quotes", "/app/inbox", "/app/settings"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/app\/denied$/);
    }
  });

  test("sees the app in Telugu and no money", async ({ page }) => {
    await page.goto("/app/workers");
    await expect(page.getByRole("button", { name: "Switch language" })).toHaveText("EN");
    await expect(page.locator("main")).not.toContainText("₹");
  });

  test("gets no money from the API either", async ({ request }) => {
    for (const path of ["dues", "bills", "loan"]) expect((await request.get(`/api/v1/${path}`)).status(), path).toBe(403);
    expect((await request.post("/api/v1/ledger", { data: { contactId: 1, kind: "payment", amount: 1 } })).status()).toBe(403);
    expect((await (await request.get("/api/v1/home")).json()).owed).toBeNull();
  });
});
