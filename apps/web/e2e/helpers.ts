import path from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** Test-only sign-ins, created by setup.ts in the throwaway database. */
export const OWNER = { id: "owner@site.test", password: "e2e-owner-pass" };
export const ENGINEER = { name: "Kiran", role: "engineer", id: "9000000002", password: "2468" };
export const WATCHMAN = { name: "Narsimha", role: "watchman", id: "9000000001", password: "4321" };

export const stateFile = (who: "owner" | "engineer" | "watchman") => path.join(import.meta.dirname, "../.e2e", `${who}.json`);

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

export async function signIn(page: Page, who: { id: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel(/Phone or email/).fill(who.id);
  await page.getByLabel(/Password or PIN/).fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** The owner adds someone in Settings → People. */
export async function addPerson(page: Page, p: { name: string; role: string; id: string; password: string }) {
  await page.goto("/app/settings");
  await page.getByText("Add a person").click();
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Add", exact: true }) });
  await form.getByLabel("Name").fill(p.name);
  await form.getByLabel("Role").selectOption(p.role);
  await form.getByLabel("Phone").fill(p.id);
  await form.getByLabel(/^PIN/).fill(p.password);
  await form.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("status")).toContainText(`${p.name} added`);
}

/** How many pixels the page is wider than the screen. */
export const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Pick a photo. Retried because a file chosen before React has started is ignored. */
export async function attachPhoto(page: Page, name: string) {
  await expect(async () => {
    await page.getByLabel("Choose file").setInputFiles({ name, mimeType: "image/png", buffer: PNG });
    await expect(page.getByText(`${name} (`)).toBeVisible({ timeout: 1000 });
  }).toPass();
}

/** Sign in the way the phone app does; returns the headers for later calls. */
export async function appLogin(request: APIRequestContext, who: { id: string; password: string }) {
  const r = await request.post("/api/v1/auth/login", { data: { identifier: who.id, password: who.password, deviceName: "e2e phone" } });
  expect(r.status()).toBe(200);
  return { Authorization: `Bearer ${(await r.json()).token}` };
}
