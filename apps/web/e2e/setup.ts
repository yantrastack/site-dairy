import { expect, test } from "@playwright/test";
import { addPerson, ENGINEER, OWNER, signIn, stateFile, WATCHMAN } from "./helpers";

test("first visit: the owner account needs the setup code and can be made only once", async ({ page }) => {
  await page.goto("/login");
  await expect(page).toHaveURL(/\/setup$/);

  const create = async (code: string) => {
    await page.getByLabel("Setup code").fill(code);
    await page.getByLabel("Your name").fill("Test Owner");
    await page.getByLabel("Email").fill(OWNER.id);
    await page.getByLabel("Password").fill(OWNER.password);
    await page.getByRole("button", { name: "Create owner account" }).click();
  };
  await create("wrong");
  await expect(page.locator(".err")).toHaveText("Wrong setup code.");
  await create("e2e-setup-code");
  await expect(page).toHaveURL(/\/app$/);
  await page.context().storageState({ path: stateFile("owner") });

  await page.context().clearCookies();
  await page.goto("/setup");
  await expect(page).toHaveURL(/\/login$/);
});

test("the owner adds an engineer and a watchman, and both can sign in", async ({ browser }) => {
  const owner = await (await browser.newContext({ storageState: stateFile("owner") })).newPage();
  for (const [who, person] of [["engineer", ENGINEER], ["watchman", WATCHMAN]] as const) {
    await addPerson(owner, person);
    const page = await (await browser.newContext()).newPage();
    await signIn(page, person);
    await expect(page).toHaveURL(/\/app$/);
    await page.context().storageState({ path: stateFile(who) });
  }
});
