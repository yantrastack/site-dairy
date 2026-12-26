import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";
import { dataDir } from "@site/db";
import { DXF, IFC } from "@site/shared";
import { hmac } from "./settings";

const KEY_RE = /^[a-z]+\/\d{4}-\d{2}\/[A-Za-z0-9._-]+$/;
export const validKey = (k: string) => KEY_RE.test(k) && !k.includes("..");

export function newKey(folder: string, filename: string) {
  const ext = (path.extname(filename).toLowerCase().match(/^\.[a-z0-9]{1,5}$/)?.[0]) ?? "";
  return `${folder.replace(/[^a-z]/g, "") || "misc"}/${new Date().toISOString().slice(0, 7)}/${crypto.randomBytes(9).toString("base64url")}${ext}`;
}

// Backblaze B2 over its S3 API. Needs a bucket-scoped application key: the master key is refused by S3.
function b2() {
  const { B2_REGION: region, B2_KEY_ID: id, B2_APP_KEY: secret, B2_BUCKET: bucket } = process.env;
  if (!region || !id || !secret || !bucket) return null;
  return { client: new AwsClient({ accessKeyId: id, secretAccessKey: secret, service: "s3", region }), base: `https://s3.${region}.backblazeb2.com/${bucket}` };
}

const localPath = (key: string) => path.join(dataDir(), "uploads", key);

export async function putFile(key: string, bytes: Uint8Array<ArrayBuffer>, mime: string) {
  if (!validKey(key)) throw new Error("Bad file key");
  const remote = b2();
  if (remote) {
    const res = await remote.client.fetch(`${remote.base}/${key}`, { method: "PUT", body: bytes, headers: { "Content-Type": mime } });
    if (!res.ok) throw new Error(`Upload failed (${res.status})`);
    return;
  }
  if (process.env.VERCEL) throw new Error("File storage is not set up. Add the B2_* settings in Vercel.");
  await fs.mkdir(path.dirname(localPath(key)), { recursive: true });
  await fs.writeFile(localPath(key), bytes);
}

export async function getFile(key: string): Promise<Uint8Array | null> {
  if (!validKey(key)) return null;
  const remote = b2();
  if (remote) {
    const res = await remote.client.fetch(`${remote.base}/${key}`);
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  }
  try { return new Uint8Array(await fs.readFile(localPath(key))); } catch { return null; }
}

export async function deleteFile(key: string) {
  if (!validKey(key)) return;
  const remote = b2();
  if (remote) { await remote.client.fetch(`${remote.base}/${key}`, { method: "DELETE" }); return; }
  await fs.rm(localPath(key), { force: true });
}

/**
 * A short-lived URL the phone or browser uses to PUT or GET a file directly, so big files never pass through Vercel.
 * With B2 it is an S3 presigned URL; locally it points at /api/v1/uploads/local, signed with the app secret. Local URLs are relative.
 */
export async function signedUrl(key: string, method: "PUT" | "GET", seconds: number) {
  if (!validKey(key)) throw new Error("Bad file key");
  const remote = b2();
  if (remote) {
    const u = new URL(`${remote.base}/${key}`);
    u.searchParams.set("X-Amz-Expires", String(seconds));
    return (await remote.client.sign(u.toString(), { method, aws: { signQuery: true } })).url;
  }
  const e = Date.now() + seconds * 1000;
  return `/api/v1/uploads/local/${key}?m=${method}&e=${e}&s=${hmac(`${method}:${key}:${e}`)}`;
}

export function localSigOk(key: string, method: string, e: string, s: string) {
  return validKey(key) && Number(e) > Date.now() && s.length === 32 && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(hmac(`${method}:${key}:${e}`)));
}

/** Size and first 16 bytes of a stored file, to check an upload is what it claims to be. */
export async function statFile(key: string): Promise<{ size: number; head: Uint8Array } | null> {
  if (!validKey(key)) return null;
  const remote = b2();
  if (remote) {
    const res = await remote.client.fetch(`${remote.base}/${key}`, { headers: { Range: "bytes=0-15" } });
    if (!res.ok) return null;
    const size = Number(res.headers.get("content-range")?.split("/")[1] ?? res.headers.get("content-length"));
    return { size, head: new Uint8Array(await res.arrayBuffer()).slice(0, 16) };
  }
  try {
    const f = await fs.open(localPath(key));
    try { const buf = Buffer.alloc(16); await f.read(buf, 0, 16, 0); return { size: (await f.stat()).size, head: new Uint8Array(buf) }; } finally { await f.close(); }
  } catch { return null; }
}

/** Does the start of the file match its type? Stops a renamed .exe from being stored as a photo. */
export function sniff(head: Uint8Array, mime: string) {
  const ascii = (a: number, b: number) => String.fromCharCode(...head.slice(a, b));
  if (mime === "image/jpeg") return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (mime === "image/png") return ascii(1, 4) === "PNG";
  if (mime === "image/webp") return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
  if (mime === "application/pdf") return ascii(0, 4) === "%PDF";
  if (mime.endsWith("spreadsheetml.sheet")) return head[0] === 0x50 && head[1] === 0x4b; // zip
  if (mime.startsWith("video/") || mime === "image/heic" || mime === "image/heif") return ascii(4, 8) === "ftyp";
  if (mime === DXF) return /^\s*(0|999)\s/.test(ascii(0, 16)); // text DXF starts with group code 0 (or a 999 comment)
  if (mime === IFC) return ascii(0, 16).trimStart().startsWith("ISO-10303-21");
  return false;
}

export { UPLOAD_MIME as ALLOWED_MIME } from "@site/shared";
export const MAX_BYTES = 10 * 1024 * 1024;
