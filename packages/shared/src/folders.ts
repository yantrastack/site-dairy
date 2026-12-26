import { can, type Perm, type Who } from "./permissions";

/** Document folders. `read` = which AI reader fills in the database from the upload. Icons are names from the web's icon set. */
export const FOLDERS = [
  { id: "permits", label: "Permissions", icon: "permit", hint: "Approvals & status", read: "permit", key: true },
  { id: "bills", label: "Bills", icon: "bill", hint: "AI reads amounts", read: "bill", key: true, perm: "money" },
  { id: "quotes", label: "Quotes", icon: "quote", hint: "Builder & mastri quotes", read: "quote" },
  { id: "plans", label: "Plans & drawings", icon: "plan" },
  { id: "designs", label: "Designs", icon: "design" },
  { id: "loan", label: "Loan papers", icon: "loan", perm: "loan.view" },
  { id: "photos", label: "Site photos", icon: "photo" },
  { id: "camera", label: "Site camera", icon: "photo", hint: "Snapshots from the site camera" },
  { id: "sheets", label: "Excel sheets", icon: "docs" },
  { id: "warranties", label: "Warranties", icon: "shield" },
  // Files sent in the AI chat wait here until they are read and moved. Needs money, because one of them may be a bill.
  { id: "chat", label: "Sent in chat", icon: "docs", perm: "money" },
] as const satisfies readonly { id: string; label: string; icon: string; hint?: string; read?: "bill" | "permit" | "quote"; key?: boolean; perm?: Perm }[];

export type FolderId = (typeof FOLDERS)[number]["id"];
export const folder = (id: string) => FOLDERS.find((f) => f.id === id);
export const folderPerm = (id: string): Perm | undefined => (folder(id) as { perm?: Perm } | undefined)?.perm;
/** Bills need money, loan papers need loan.view; other folders are open to anyone who can see docs. */
export const canSeeFolder = (user: Who, id: string) => { const p = folderPerm(id); return !p || can(user, p); };
export const readerFor = (id: string) => (folder(id) as { read?: "bill" | "permit" | "quote" } | undefined)?.read;

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** CAD files: browsers and phones give them no type (or a random one), so the name decides. */
export const DXF = "application/dxf", IFC = "application/x-step";
export const mimeOf = (name: string, type: string) => (/\.dxf$/i.test(name) ? DXF : /\.ifc$/i.test(name) ? IFC : type);
export const UPLOAD_MIME = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf", XLSX, "video/mp4", "video/quicktime", DXF, IFC];
/** Photos, PDFs and sheets up to 10 MB; videos up to 200 MB (they go straight to storage, never through the server). */
export const maxBytes = (mime: string) => (mime.startsWith("video/") ? 200 : 10) * 1024 * 1024;
