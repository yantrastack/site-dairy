import { db, documents, uploadIntents, eq, type User, type Doc } from "@site/db";
import { putFile, newKey, ALLOWED_MIME, MAX_BYTES, getFile, signedUrl, statFile, sniff } from "./storage";
import { getAI } from "./settings";
import { readerFor, folder as findFolder, canSeeFolder, can, maxBytes, mimeOf, type Infer, type UploadIntent, type UploadComplete } from "@site/shared";
import { audit } from "./audit";
import { readPaper } from "./read";

export class UploadError extends Error {}
const ONLY = (name: string) => /\.dwg$/i.test(name) ? "DWG files can't be opened here. Ask the architect to save it as DXF or PDF." : "Only photos (JPG, PNG, WEBP, HEIC), PDFs, Excel sheets, videos and DXF or IFC drawings can be added.";

/** Store one file and its document row. Uploads from people marked "needs review", and anything the AI must read, wait in the inbox. */
export async function saveUpload(user: User, file: File, folder: string, opts: { title?: string; room?: string | null; tags?: string | null; linkType?: string; linkId?: number } = {}) {
  if (!(file instanceof File) || file.size === 0) throw new UploadError("Choose a photo or PDF first.");
  if (file.size > MAX_BYTES) throw new UploadError("That file is over 10 MB. Take the photo again or choose a smaller PDF.");
  const mime = mimeOf(file.name, file.type || "application/octet-stream");
  if (!ALLOWED_MIME.includes(mime)) throw new UploadError(ONLY(file.name));
  const key = newKey(folder, file.name);
  await putFile(key, new Uint8Array(await file.arrayBuffer()), mime);
  const status = readerFor(folder) || user.needsReview ? "review" : "ok";
  const [doc] = await db.insert(documents).values({
    folder, title: opts.title || file.name.replace(/\.\w+$/, "").slice(0, 120) || "Upload", fileKey: key, mime, size: file.size,
    room: opts.room ?? null, tags: opts.tags ?? null, status, linkType: opts.linkType ?? null, linkId: opts.linkId ?? null, uploadedBy: user.id,
  }).returning();
  await audit(user.id, "upload", "document", doc.id, { folder });
  return doc;
}

/** Run the AI reader for bills, permission papers and quotes. Saves the result (or the error) on the document; never touches bills/permits itself. */
export async function readDocument(doc: Doc) {
  const kind = readerFor(doc.folder);
  if (!kind) return doc;
  const ai = await getAI();
  let extracted: string | null = null, extractError: string | null = null;
  try {
    if (!ai.apiKey) throw new Error("AI reading is off: add an OpenRouter key in Settings. You can still type the details.");
    const bytes = await getFile(doc.fileKey);
    if (!bytes) throw new Error("The file could not be found.");
    extracted = JSON.stringify(await readPaper(kind, { name: doc.title, mime: doc.mime, base64: Buffer.from(bytes).toString("base64") }, doc.uploadedBy));
    await audit(doc.uploadedBy, "ai_read", "document", doc.id, { kind });
  } catch (e) {
    extractError = e instanceof Error ? e.message : String(e);
  }
  const [updated] = await db.update(documents).set({ extracted, extractError }).where(eq(documents.id, doc.id)).returning();
  return updated;
}

/** Step 1 of a direct upload: check the request and hand out a signed PUT URL valid for 15 minutes. */
export async function startUpload(user: User, i: Infer<typeof UploadIntent>) {
  if (!can(user, "docs.upload")) throw new UploadError("You are not allowed to add files.");
  const f = findFolder(i.folder);
  // Anyone who may use the chat can send a file there; the folder itself stays hidden from people without money access.
  if (!f || f.id === "camera" || (f.id === "chat" ? !can(user, "agent") : !canSeeFolder(user, f.id))) throw new UploadError("Pick a folder you can add to.");
  i = { ...i, mime: mimeOf(i.name, i.mime) };
  if (!ALLOWED_MIME.includes(i.mime)) throw new UploadError(ONLY(i.name));
  if (i.size > maxBytes(i.mime)) throw new UploadError(`That file is over ${maxBytes(i.mime) / 1048576} MB.`);
  const key = newKey(f.id, i.name);
  await db.insert(uploadIntents).values({ key, userId: user.id, folder: f.id, name: i.name, mime: i.mime, size: i.size, expiresAt: new Date(Date.now() + 15 * 6e4) });
  return { key, url: await signedUrl(key, "PUT", 15 * 60), method: "PUT" as const, headers: { "Content-Type": i.mime } };
}

/** Step 2: the file is in storage. Check it is the size and type promised, then create the document (once, even if retried). */
export async function finishUpload(user: User, c: Infer<typeof UploadComplete>, source = "app") {
  const it = await db.select().from(uploadIntents).where(eq(uploadIntents.key, c.key)).get();
  if (!it || it.userId !== user.id) throw new UploadError("That upload was not started here.");
  if (it.documentId) return (await db.select().from(documents).where(eq(documents.id, it.documentId)).get())!;
  const st = await statFile(it.key);
  if (!st) throw new UploadError("The file has not arrived yet. Try again.");
  if (st.size > maxBytes(it.mime) || st.size === 0 || !sniff(st.head, it.mime)) throw new UploadError("That file is not a valid photo, PDF, sheet or video.");
  const status = it.folder !== "chat" && (readerFor(it.folder) || user.needsReview) ? "review" : "ok"; // the chat decides after reading it
  const [doc] = await db.insert(documents).values({
    folder: it.folder, title: c.title || it.name.replace(/\.\w+$/, "").slice(0, 120) || "Upload", fileKey: it.key, mime: it.mime, size: st.size,
    room: c.room, tags: c.tags, status, linkType: c.linkType ?? null, linkId: c.linkId ?? null, uploadedBy: user.id,
    lat: c.lat ?? null, lng: c.lng ?? null, takenAt: c.takenAt ? new Date(c.takenAt) : null, durationS: c.durationS ?? null, versionOf: c.versionOf ?? null, source,
  }).returning();
  await db.update(uploadIntents).set({ documentId: doc.id }).where(eq(uploadIntents.key, it.key));
  await audit(user.id, "upload", "document", doc.id, { folder: it.folder, source });
  return doc;
}
