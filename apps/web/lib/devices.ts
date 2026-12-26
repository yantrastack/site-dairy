import crypto from "node:crypto";
import { db, siteDevices, deviceEvents, documents, eq, and, lt, ne, inArray, type User } from "@site/db";
import { can, type Infer, type DeviceInput, type Heartbeat } from "@site/shared";
import { putFile, newKey } from "./storage";
import { notifyRole } from "./push";
import { SaveError } from "./save";

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
/** No heartbeat for this long = power or internet down at site. */
export const DOWN_AFTER_MS = 5 * 6e4;

/** Register an ESP32 / beacon / camera. The key is shown once and only its hash is kept. */
export async function createDevice(user: User, d: Infer<typeof DeviceInput>) {
  if (!can(user, "settings")) throw new SaveError("Only the owner can add devices.");
  const key = "sd_" + crypto.randomBytes(24).toString("base64url");
  const [row] = await db.insert(siteDevices).values({ kind: d.kind, name: d.name, keyHash: sha(key) }).returning();
  return { device: row, key };
}

/** The device behind "Authorization: Device <key>", unless it was turned off. */
export async function deviceFrom(req: Request) {
  const h = req.headers.get("authorization") ?? "";
  if (!h.startsWith("Device ")) return null;
  const d = await db.select().from(siteDevices).where(eq(siteDevices.keyHash, sha(h.slice(7).trim()))).get();
  return d && d.status !== "off" ? d : null;
}

const event = (deviceId: number, kind: string, detail?: string) => db.insert(deviceEvents).values({ deviceId, kind, detail: detail ?? null });
const hhmm = (d: Date) => d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });

/** A heartbeat: logs boots (power came back), recoveries and camera changes, and alerts the owner and engineer. */
export async function heartbeat(d: typeof siteDevices.$inferSelect, hb: Infer<typeof Heartbeat>) {
  const now = new Date();
  if (hb.uptimeS < 120) {
    await event(d.id, "boot", d.lastSeenAt ? `Last heard ${hhmm(d.lastSeenAt)}` : undefined);
    if (d.lastSeenAt && now.getTime() - d.lastSeenAt.getTime() > DOWN_AFTER_MS)
      await notifyRole(["owner", "engineer"], "device", `${d.id}:boot:${now.getTime()}`, { title: `⚡ ${d.name} is back`, body: `Power or internet was off from ${hhmm(d.lastSeenAt)} to ${hhmm(now)}.`, url: "/app/site" });
  } else if (d.status === "down") {
    await event(d.id, "up");
    await notifyRole(["owner", "engineer"], "device", `${d.id}:up:${now.getTime()}`, { title: `✅ ${d.name} is back online`, body: `Back at ${hhmm(now)}.`, url: "/app/site" });
  }
  if (hb.camera && d.camera && hb.camera !== d.camera) {
    await event(d.id, `camera_${hb.camera}`);
    await notifyRole(["owner", "engineer"], "device", `${d.id}:cam:${hb.camera}:${now.getTime()}`,
      { title: hb.camera === "down" ? "📷 Site camera offline" : "📷 Site camera back", body: `${d.name} reports the camera ${hb.camera} at ${hhmm(now)}.`, url: "/app/site" });
  }
  await db.update(siteDevices).set({ status: "up", lastSeenAt: now, camera: hb.camera ?? d.camera, meta: JSON.stringify({ uptimeS: hb.uptimeS, rssi: hb.rssi ?? null }) }).where(eq(siteDevices.id, d.id));
}

/** Cron, every minute: devices that went quiet are marked down once, with one alert. */
export async function watchDevices() {
  const quiet = await db.select().from(siteDevices).where(and(inArray(siteDevices.status, ["up"]), lt(siteDevices.lastSeenAt, new Date(Date.now() - DOWN_AFTER_MS))));
  for (const d of quiet) {
    await db.update(siteDevices).set({ status: "down" }).where(and(eq(siteDevices.id, d.id), ne(siteDevices.status, "down")));
    await event(d.id, "down", `Last heard ${hhmm(d.lastSeenAt!)}`);
    await notifyRole(["owner", "engineer"], "device", `${d.id}:down:${d.lastSeenAt!.getTime()}`, { title: `⚠️ ${d.name} went quiet`, body: `No signal since ${hhmm(d.lastSeenAt!)}. Power cut or internet down at site?`, url: "/app/site" });
  }
  return quiet.length;
}

/** A camera snapshot the watcher pulled from the CCTV and posted as JPEG bytes. */
export async function saveSnapshot(d: typeof siteDevices.$inferSelect, bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length < 100 || bytes.length > 3 * 1048576 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new SaveError("Send one JPEG under 3 MB.");
  const now = new Date();
  const key = newKey("camera", "snap.jpg");
  await putFile(key, bytes, "image/jpeg");
  const [doc] = await db.insert(documents).values({ folder: "camera", title: `${d.name} ${now.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`, fileKey: key, mime: "image/jpeg",
    size: bytes.length, status: "ok", source: "camera", takenAt: now }).returning();
  return doc;
}
