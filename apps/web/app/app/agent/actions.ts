"use server";
import { can } from "@site/shared";
import { requireUser } from "@/lib/auth";
import { saveUpload, UploadError } from "@/lib/upload";

/** A file picked in the chat. It is stored now and read when the message is sent. */
export async function attach(fd: FormData): Promise<{ id: number; title: string } | { error: string }> {
  const user = await requireUser("agent");
  if (!can(user, "docs.upload")) return { error: "You are not allowed to add files." };
  try { const d = await saveUpload(user, fd.get("file") as File, "chat"); return { id: d.id, title: d.title }; }
  catch (e) { if (e instanceof UploadError) return { error: e.message }; throw e; }
}
