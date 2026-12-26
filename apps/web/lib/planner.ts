import { db, plannerVersions, documents, desc, eq, type PlannerVersion } from "@site/db";
import { buildHouse, buildPlan, readIfc, withPascal, CadError, type Layout, type Plan, type Scene } from "@site/planner";
import { getFile } from "./storage";
import { L } from "./design/layout";

/* The 3D planner's history. Append-only: the database refuses updates and deletes, so a change is a new version. */

export const layout = L as unknown as Layout;
export const sceneOf = (v: PlannerVersion) => JSON.parse(v.scene) as Scene;
export const latest = () => db.select().from(plannerVersions).orderBy(desc(plannerVersions.version)).limit(1).get();
export const versions = () =>
  db.select({ id: plannerVersions.id, version: plannerVersions.version, source: plannerVersions.source, note: plannerVersions.note, author: plannerVersions.author, cost: plannerVersions.cost, createdAt: plannerVersions.createdAt })
    .from(plannerVersions).orderBy(desc(plannerVersions.version)).limit(100);
export const version = (id: number) => db.select().from(plannerVersions).where(eq(plannerVersions.id, id)).get();

/** A save based on an older version than the latest: someone (or the AI) changed the plan meanwhile. */
export class ConflictError extends Error {
  constructor(public latest: number) { super(`The plan changed to version ${latest} while you were editing. Reload the page to see it; your last change was not saved.`); }
}

type New = {
  scene: Scene; source: "drawing" | "editor" | "ai" | "restore"; note?: string; author: string; ip?: string | null; basedOn?: number; tokens?: number; cost?: number;
  /** The version the change was made on; refused with ConflictError when it is no longer the latest. */
  base?: number;
};

/** Saves a scene as the next version, unless it is the same as the latest. */
export async function addVersion(v: New): Promise<PlannerVersion> {
  const json = JSON.stringify(v.scene);
  for (let tries = 0; ; tries++) {
    const last = await latest();
    if (v.base !== undefined && (last?.version ?? 0) !== v.base) throw new ConflictError(last?.version ?? 0);
    if (last && last.scene === json) return last;
    try {
      const [row] = await db.insert(plannerVersions).values({
        version: (last?.version ?? 0) + 1, scene: json, source: v.source, note: v.note?.slice(0, 500) ?? null, author: v.author,
        ip: v.ip ?? null, basedOn: v.basedOn ?? null, tokens: v.tokens ?? 0, cost: v.cost ?? 0,
      }).returning();
      return row!;
    } catch (e) {
      if (tries >= 3) throw e; // another save took this version number: read again and retry
    }
  }
}

/** The house built fresh from docs/house-design.html (via layout.json), with what could not be placed. */
export async function fromDrawing() {
  const { scene, report } = await withPascal(null, async (s) => ({ report: await buildHouse(s, layout), scene: s.scene() }));
  const note = `Built from docs/house-design.html: ${report.walls} walls, ${report.columns} columns, ${report.rooms} rooms, ${report.openings} doors and windows, ${report.items} furniture pieces, ${report.pipes} pipes.`
    + (report.skipped.length ? ` Not placed (${report.skipped.length}): ${report.skipped.join("; ")}` : "");
  return { scene, note };
}

/** The plan in use: the latest version, or the house built from the drawing on first visit. */
export async function current(): Promise<PlannerVersion> {
  return (await latest()) ?? addVersion({ ...(await fromDrawing()), source: "drawing", author: "Architect's drawing" });
}

/** A scene sent from the browser: the shape Pascal saves, and not huge. Pascal checks the nodes themselves when it loads them. */
export function parseScene(raw: unknown): Scene | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Scene;
  if (!s.nodes || typeof s.nodes !== "object" || Array.isArray(s.nodes) || !Array.isArray(s.rootNodeIds)) return null;
  if (!s.rootNodeIds.every((id) => typeof id === "string" && id in s.nodes)) return null;
  if (JSON.stringify(s).length > 5_000_000) return null;
  return { nodes: s.nodes, rootNodeIds: s.rootNodeIds, collections: s.collections ?? {}, materials: s.materials ?? {}, ...(s.installedPlugins ? { installedPlugins: s.installedPlugins } : {}) };
}

/** The 3D scene of a drawing sent in the chat, built fresh each time: from its rooms and walls, or from the IFC file itself. */
export async function draftScene(d: { plan?: Plan | null; ifc?: unknown }, documentId: number | null): Promise<Scene> {
  if (d.plan) return (await buildPlan(d.plan)).scene;
  const doc = documentId ? await db.select().from(documents).where(eq(documents.id, documentId)).get() : null;
  const bytes = doc && (await getFile(doc.fileKey));
  if (!bytes) throw new CadError("The drawing file is missing. Send it again.");
  return (await readIfc(bytes)).scene;
}
