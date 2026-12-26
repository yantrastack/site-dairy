import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.DATABASE_URL = ":memory:";
const web = vi.fn(async (_sub: unknown, _payload: string) => ({}));
vi.mock("web-push", () => ({ sendNotification: web, generateVAPIDKeys: () => ({ publicKey: "p", privateKey: "k" }) }));
const hdrs = new Map<string, string>();
vi.mock("next/headers", () => ({ headers: async () => ({ get: (k: string) => hdrs.get(k) ?? null }), cookies: async () => ({ get: () => undefined }) }));

const { db, users, reminders, pushSubscriptions, eq } = await import("@site/db");
const { migrate } = await import("../../../packages/db/node_modules/drizzle-orm/libsql/migrator.js");
const { crossing, metres, parseSpot, ReminderInput, REMINDER_MAX } = await import("@site/shared");
const { addReminder, editReminder, listReminders, deleteReminder, sendDueReminders, setReminderDone } = await import("./reminders");
const { hasFirebase, firebaseWeb, sendFcm } = await import("./firebase");
const { createAppToken } = await import("./auth");
const subscribe = await import("../app/api/v1/push/subscribe/route");

const MIN = 6e4, at = (ms: number) => new Date(Date.now() + ms);
let om: typeof users.$inferSelect, ravi: typeof users.$inferSelect;
beforeAll(async () => {
  process.env.VAPID_PUBLIC_KEY = "p"; process.env.VAPID_PRIVATE_KEY = "k";
  await migrate(db, { migrationsFolder: path.join(import.meta.dirname, "../../../packages/db/drizzle") });
  [om, ravi] = await db.insert(users).values([{ name: "Om", email: "o@x.in", passwordHash: "x", role: "owner" }, { name: "Ravi", phone: "9000000001", passwordHash: "x", role: "mason" }]).returning();
});
beforeEach(async () => { web.mockClear(); await db.delete(reminders); await db.delete(pushSubscriptions); });

const call = async (h: (r: Request) => Promise<Response>, user: typeof om, method: string, body: object) => {
  hdrs.set("authorization", `Bearer ${await createAppToken(user.id, null)}`);
  return h(new Request("http://x/api/v1/push/subscribe", { method, body: JSON.stringify(body) }));
};

describe("reminders", () => {
  it("needs a time or a place, not both and not neither", () => {
    const place = { name: "Site", lat: 17.9, lng: 79.5, on: "arrive" }, dueAt = at(MIN).toISOString();
    expect(ReminderInput.safeParse({ title: "x", dueAt }).success).toBe(true);
    expect(ReminderInput.safeParse({ title: "x", place }).success).toBe(true);
    expect(ReminderInput.safeParse({ title: "x", dueAt, place }).success).toBe(false);
    expect(ReminderInput.safeParse({ title: "x" }).success).toBe(false);
  });
  it("belong to one person: nobody else can see, change or delete them", async () => {
    const r = await addReminder(om, { title: "Water slab", dueAt: at(MIN).toISOString() });
    expect((await listReminders(ravi)).open).toEqual([]);
    await expect(setReminderDone(ravi, r.id, true)).rejects.toThrow("not found");
    await expect(editReminder(ravi, r.id, { title: "x", dueAt: at(MIN).toISOString() })).rejects.toThrow("not found");
    await deleteReminder(ravi, r.id);
    expect((await listReminders(om)).open).toHaveLength(1);
    await setReminderDone(om, r.id, true);
    const l = await listReminders(om);
    expect([l.open.length, l.done.length]).toEqual([0, 1]);
  });
  it("stops at what a phone can hold", async () => {
    await db.insert(reminders).values(Array.from({ length: REMINDER_MAX.place }, () => ({ userId: om.id, title: "x", place: "Site", lat: 1, lng: 1, on: "arrive" as const, updatedAt: new Date() })));
    const place = { name: "Site", lat: 1, lng: 1, on: "leave" as const };
    await expect(addReminder(om, { title: "one more", place })).rejects.toThrow("Finish or delete");
    const timed = await addReminder(om, { title: "timed", dueAt: at(MIN).toISOString() });
    await expect(editReminder(om, timed.id, { title: "now a place", place })).rejects.toThrow("Finish or delete");
  });
  it("pushes once when due, only to devices that will not ring by themselves", async () => {
    const r = await addReminder(om, { title: "Call dealer", dueAt: at(-MIN).toISOString() });
    await db.insert(pushSubscriptions).values([
      { userId: om.id, kind: "webpush", endpoint: "https://push/browser", keys: "{}" },
      { userId: om.id, kind: "webpush", endpoint: "https://push/phone-that-has-it", keys: "{}", remindersAt: r.updatedAt },
      { userId: om.id, kind: "webpush", endpoint: "https://push/phone-with-old-list", keys: "{}", remindersAt: new Date(r.updatedAt.getTime() - 1) },
      { userId: ravi.id, kind: "webpush", endpoint: "https://push/someone-else", keys: "{}" },
    ]);
    expect(await sendDueReminders()).toBe(1);
    expect(web.mock.calls.map(([s]) => (s as { endpoint: string }).endpoint).sort()).toEqual(["https://push/browser", "https://push/phone-with-old-list"]);
    expect(JSON.parse(web.mock.calls[0][1])).toMatchObject({ title: "⏰ Call dealer", url: "/app/reminders" });
    expect(await sendDueReminders()).toBe(0);
    await editReminder(om, r.id, { title: "Call dealer", dueAt: at(-MIN / 2).toISOString() }); // a new time rings again
    expect(await sendDueReminders()).toBe(1);
  });
  it("does not push what is done, still to come, a place, or over a day late", async () => {
    await db.insert(pushSubscriptions).values({ userId: om.id, kind: "webpush", endpoint: "https://push/b", keys: "{}" });
    const done = await addReminder(om, { title: "done", dueAt: at(-MIN).toISOString() });
    await setReminderDone(om, done.id, true);
    await addReminder(om, { title: "later", dueAt: at(MIN).toISOString() });
    await addReminder(om, { title: "old", dueAt: at(-25 * 60 * MIN).toISOString() });
    await addReminder(om, { title: "place", place: { name: "Site", lat: 1, lng: 1, on: "arrive" } });
    expect(await sendDueReminders()).toBe(0);
  });
});

describe("registering a device", () => {
  it("keeps one row per device, and forgets whose reminders it holds when someone else signs in", async () => {
    await call(subscribe.POST, om, "POST", { kind: "expo", token: "ExponentPushToken[1]" });
    await call(subscribe.POST, om, "POST", { kind: "fcm", token: "abc:APA91-one", replaces: "ExponentPushToken[1]" });
    await call(subscribe.PATCH, om, "PATCH", { endpoint: "abc:APA91-one", remindersAt: new Date().toISOString() });
    await call(subscribe.POST, om, "POST", { kind: "fcm", token: "abc:APA91-one" });
    let rows = await db.select().from(pushSubscriptions);
    expect(rows.map((r) => [r.kind, r.endpoint, !!r.remindersAt])).toEqual([["fcm", "abc:APA91-one", true]]);
    await call(subscribe.POST, ravi, "POST", { kind: "fcm", token: "abc:APA91-one" });
    rows = await db.select().from(pushSubscriptions);
    expect(rows.map((r) => [r.userId, r.remindersAt])).toEqual([[ravi.id, null]]);
  });
});

describe("firebase", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  it("is off without its settings, or with broken ones", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(hasFirebase()).toBe(false);
    process.env.FIREBASE_SERVICE_ACCOUNT = "{oops";
    expect(hasFirebase()).toBe(false);
    expect(err).toHaveBeenCalledOnce();
    err.mockRestore();
  });
  it("signs in once with the service account, sends every device its own shape, and drops uninstalled devices", async () => {
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: "test-project", client_email: "push@test", private_key: privateKey });
    expect(firebaseWeb()).toBeNull(); // phones can use it before the web values are set
    const f = vi.fn(async (url: string, _init: RequestInit) => url.includes("oauth2") ? Response.json({ access_token: "tok", expires_in: 3600 }) : Response.json({ name: "ok" }));
    vi.stubGlobal("fetch", f);
    await sendFcm("abc:APA91", { title: "T", body: "B", url: "/app/issues" });
    await sendFcm("fidOfABrowser", { title: "T", body: "B" });
    expect(f.mock.calls.map(([u]) => u)).toEqual(["https://oauth2.googleapis.com/token", ...Array(2).fill("https://fcm.googleapis.com/v1/projects/test-project/messages:send")]);
    const [head, claim, sig] = (f.mock.calls[0][1].body as URLSearchParams).get("assertion")!.split(".");
    expect(crypto.verify("RSA-SHA256", Buffer.from(`${head}.${claim}`), publicKey, Buffer.from(sig, "base64url"))).toBe(true);
    expect((f.mock.calls[1][1].headers as Record<string, string>).Authorization).toBe("Bearer tok");
    const [phone, browser] = [1, 2].map((i) => JSON.parse(f.mock.calls[i][1].body as string).message);
    expect(phone).toMatchObject({ token: "abc:APA91", android: { notification: { title: "T" }, data: { url: "/app/issues" } }, apns: { payload: { aps: { alert: { body: "B" } }, body: { url: "/app/issues" } } } });
    expect(browser).toMatchObject({ fid: "fidOfABrowser", webpush: { data: { title: "T", body: "B", url: "/app" } } });

    await db.insert(pushSubscriptions).values({ userId: om.id, kind: "fcm", endpoint: "gone:APA91" });
    await addReminder(om, { title: "x", dueAt: at(-MIN).toISOString() });
    f.mockImplementation(async () => Response.json({ error: { details: [{ errorCode: "UNREGISTERED" }] } }, { status: 404 }));
    await sendDueReminders();
    expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, om.id))).toEqual([]);
    vi.unstubAllGlobals();
  });
  it("the service worker shows both a Firebase message and a plain Web Push one", async () => {
    const on: Record<string, (e: unknown) => void> = {}, show = vi.fn(async () => {});
    vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, "../public/sw.js"), "utf8"), { self: { addEventListener: (k: string, f: (e: unknown) => void) => { on[k] = f; }, registration: { showNotification: show } } });
    for (const payload of [{ from: "1", data: { title: "T", body: "B", url: "/x" } }, { title: "T", body: "B", url: "/x" }]) on.push({ data: { json: () => payload }, waitUntil: () => {} });
    expect(show.mock.calls).toHaveLength(2);
    for (const c of show.mock.calls as unknown[][]) expect(c).toMatchObject(["T", { body: "B", data: { url: "/x" } }]);
  });
});

describe("places", () => {
  it("rings on a real crossing only, and once", () => {
    const run = (on: "arrive" | "leave", events: ("in" | "out")[], start?: "in" | "out") => {
      let was: Parameters<typeof crossing>[0] = start;
      return events.map((e) => { const c = crossing(was, e, on); was = c.next; return c.rings; });
    };
    expect(run("arrive", ["in"])).toEqual([false]); // first report while already there
    expect(run("arrive", ["out", "in", "out", "in"])).toEqual([false, true, false, false]);
    expect(run("arrive", ["in", "out", "in"], "in")).toEqual([false, false, true]); // set while standing there
    expect(run("leave", ["in", "in", "out"])).toEqual([false, false, true]);
    expect(run("leave", ["out"])).toEqual([false]);
  });
  it("reads coordinates and measures distance", () => {
    expect(parseSpot("17.97840, 79.59410")).toEqual({ lat: 17.9784, lng: 79.5941 });
    for (const bad of ["", null, "Warangal", "95, 10", "17.9 79.5"]) expect(parseSpot(bad)).toBeNull();
    expect(Math.round(metres({ lat: 17.9784, lng: 79.5941 }, { lat: 17.9794, lng: 79.5941 }))).toBe(111);
  });
});
