import { expect, test } from "@playwright/test";
import { appLogin, ENGINEER, PNG, stateFile, WATCHMAN } from "./helpers";

test("the phone app uploads a photo in two steps and it waits for the owner", async ({ request, browser }) => {
  const auth = await appLogin(request, WATCHMAN);
  const intent = await (await request.post("/api/v1/uploads/intent", { headers: auth, data: { folder: "photos", name: "gate.png", mime: "image/png", size: PNG.length } })).json();
  const complete = () => request.post("/api/v1/uploads/complete", { headers: auth, data: { key: intent.key, title: "Gate at night" } });
  expect((await complete()).status()).toBe(400); // nothing sent yet

  const put = (url: string) => request.put(url, { headers: intent.headers, data: PNG });
  expect((await put(intent.url.replace(/s=[^&]+/, `s=${"0".repeat(32)}`))).status()).toBe(403);
  expect((await put(intent.url)).status()).toBe(200);
  const doc = await (await complete()).json();
  expect(doc.status).toBe("review");
  expect((await (await complete()).json()).id).toBe(doc.id); // a retry makes no second copy

  const owner = await (await browser.newContext({ storageState: stateFile("owner") })).newPage();
  await owner.goto("/app/inbox");
  await owner.getByRole("link", { name: /Gate at night/ }).click();
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner).toHaveURL(/\/app\/inbox$/);
  await expect(owner.getByText("Gate at night")).toHaveCount(0);
  await owner.goto("/app/docs/photos");
  await expect(owner.getByRole("link", { name: "Gate at night" })).toBeVisible();
});

test("a problem sent from the phone shows on the web, and signing out kills the token", async ({ request, browser }) => {
  const auth = await appLogin(request, ENGINEER);
  expect((await request.post("/api/v1/issues", { headers: auth, data: { title: "" } })).status()).toBe(400);
  expect((await request.post("/api/v1/issues", { headers: auth, data: { title: "Pump not working", severity: "low" } })).status()).toBe(200);
  const owner = await (await browser.newContext({ storageState: stateFile("owner") })).newPage();
  await owner.goto("/app/issues");
  await expect(owner.locator(".row").filter({ hasText: "Pump not working" })).toContainText(ENGINEER.name);

  await request.post("/api/v1/auth/logout", { headers: auth });
  expect((await request.get("/api/v1/home", { headers: auth })).status()).toBe(401);
});
