import { createRequire } from "node:module";
import path from "node:path";
import DxfParser, { type IDxf, type IEntity, type IInsertEntity, type ILineEntity, type ILwpolylineEntity, type IMtextEntity, type ITextEntity } from "dxf-parser";
import { withPascal, type Scene } from "./pascal";
import { parseSize, toScene, union, wallsFromRooms, type Floor, type Opening, type Plan, type Side, type Wall } from "./plan";

/* CAD files → our simple plan (DXF) or straight to a 3D scene (IFC), and plan → 3D scene. */

export type DxfAnswer = { units?: "mm" | "cm" | "m" | "in" | "ft"; wallLayer?: string; floorName?: string; north?: Side };
export type DxfResult = { plan: Plan; ask: null } | { plan: null; ask: { field: "units" | "wallLayer"; question: string; options: string[] } };

const PER_FOOT = { mm: 304.8, cm: 30.48, m: 0.3048, in: 12, ft: 1 };
const INSUNITS: Record<number, keyof typeof PER_FOOT> = { 1: "in", 2: "ft", 4: "mm", 5: "cm", 6: "m" };
const WALL = /wall|brick|masonry/i, WINDOW = /win|glaz|vent/i;

type Seg = { v: boolean; at: number; a: number; b: number };

export class CadError extends Error {}

/**
 * Reads walls, rooms and openings from a DXF floor plan. Works on straight walls that run along the sheet, drawn as two lines
 * (their faces), with room names as text inside the rooms. Asks when the file does not say its units or which layer has walls.
 */
export function readDxf(source: string, answer: DxfAnswer = {}): DxfResult {
  let dxf: IDxf | null;
  try { dxf = new DxfParser().parseSync(source); } catch { dxf = null; }
  if (!dxf?.entities?.length) throw new CadError("This DXF could not be read. Save it again from AutoCAD as “AutoCAD 2010 DXF” (text, not binary).");
  const entities = dxf.entities;

  const units = answer.units ?? INSUNITS[Number(dxf.header?.["$INSUNITS"])];
  if (!units) return { plan: null, ask: { field: "units", question: "Which unit is this drawing in?", options: Object.keys(PER_FOOT) } };
  const k = 1 / PER_FOOT[units];

  const lined = [...new Set(entities.filter((e) => e.type === "LINE" || e.type === "LWPOLYLINE" || e.type === "POLYLINE").map((e) => e.layer))];
  const layers = answer.wallLayer ? lined.filter((l) => l.toLowerCase() === answer.wallLayer!.toLowerCase()) : lined.filter((l) => WALL.test(l));
  if (!layers.length) return { plan: null, ask: { field: "wallLayer", question: "Which layer has the walls?", options: lined.slice(0, 20) } };

  // DXF y runs up; our plans run down.
  const raw = entities.filter((e) => layers.includes(e.layer)).flatMap(lines).map(([p, q]) => [p[0] * k, -p[1] * k, q[0] * k, -q[1] * k] as const);
  const segs = raw.flatMap(([x1, y1, x2, y2]): Seg[] =>
    Math.abs(x1 - x2) < 0.02 && Math.abs(y1 - y2) > 0.05 ? [{ v: true, at: (x1 + x2) / 2, a: Math.min(y1, y2), b: Math.max(y1, y2) }]
      : Math.abs(y1 - y2) < 0.02 && Math.abs(x1 - x2) > 0.05 ? [{ v: false, at: (y1 + y2) / 2, a: Math.min(x1, x2), b: Math.max(x1, x2) }] : []);
  if (segs.length < 4) throw new CadError(`Layer “${layers.join(", ")}” has no straight walls. Tell me the layer that has the walls: ${lined.join(", ")}.`);
  const minX = Math.min(...segs.map((s) => (s.v ? s.at : s.a))), minY = Math.min(...segs.map((s) => (s.v ? s.a : s.at)));
  for (const s of segs) { const [da, dl] = s.v ? [minX, minY] : [minY, minX]; s.at -= da; s.a -= dl; s.b -= dl; }

  // Lines on the same track. Close small gaps (another wall joins there) and gaps that both faces of a wall share (a door or window), so rooms do not leak into each other.
  const track = (v: boolean) => {
    const m = new Map<number, [number, number][]>();
    for (const s of segs.filter((s) => s.v === v)) {
      const key = [...m.keys()].find((x) => Math.abs(x - s.at) < 0.03) ?? s.at;
      (m.get(key) ?? m.set(key, []).get(key)!).push([s.a, s.b]);
    }
    const T = [...m].map(([at, list]) => ({ v, at, real: union(list, 0.03), closed: [] as [number, number][] })).sort((p, q) => p.at - q.at);
    for (const t of T) {
      const small = union(t.real, 1.3), twins = T.filter((o) => isWall(o.at - t.at)).flatMap((o) => gaps(o.real));
      t.closed = union([...small, ...gaps(small).filter(([a, b]) => b - a <= 8 && twins.some(([c, d]) => Math.min(b, d) - Math.max(a, c) >= 1.4))], 0.03);
    }
    return T;
  };
  const V = track(true), H = track(false);

  // Rooms: cut the sheet into cells along every wall line, then join neighbours with no wall line between them.
  const xs = V.map((t) => t.at), ys = H.map((t) => t.at), nx = xs.length - 1, ny = ys.length - 1;
  const hit = (list: [number, number][], a: number, b: number) => list.some(([p, q]) => p <= (a + b) / 2 && q >= (a + b) / 2);
  const seen = new Map<number, number>(); // cell → room number
  const flood = (start: number, id: number) => {
    const todo = [start], cells: number[] = [];
    let open = false;
    while (todo.length) {
      const c = todo.pop()!;
      if (seen.has(c)) continue;
      seen.set(c, id); cells.push(c);
      const i = c % nx, j = Math.floor(c / nx);
      const go = (wall: boolean, inside: boolean, n: number) => { if (wall) return; if (!inside) open = true; else todo.push(n); };
      go(hit(V[i]!.closed, ys[j]!, ys[j + 1]!), i > 0, c - 1);
      go(hit(V[i + 1]!.closed, ys[j]!, ys[j + 1]!), i < nx - 1, c + 1);
      go(hit(H[j]!.closed, xs[i]!, xs[i + 1]!), j > 0, c - nx);
      go(hit(H[j + 1]!.closed, xs[i]!, xs[i + 1]!), j < ny - 1, c + nx);
    }
    return { cells, open };
  };
  const labels = entities.flatMap((e) => {
    if (e.type !== "TEXT" && e.type !== "MTEXT") return [];
    const t = e as ITextEntity & IMtextEntity, at = e.type === "TEXT" ? t.startPoint : t.position;
    const text = clean(t.text ?? "");
    return at && (/\p{L}{2}/u.test(text) || parseSize(text)) ? [{ text, x: at.x * k - minX, y: -at.y * k - minY }] : [];
  });
  const rooms: Floor["rooms"] = [], used = new Map<number, number>();
  for (const l of labels) {
    const i = xs.findIndex((x, n) => l.x >= x && l.x < (xs[n + 1] ?? -1)), j = ys.findIndex((y, n) => l.y >= y && l.y < (ys[n + 1] ?? -1));
    if (i < 0 || j < 0) continue;
    const c = j * nx + i, before = seen.get(c);
    if (before !== undefined) { // a second line of text in the same room: its size, or the other half of an open-plan name
      const r = rooms[used.get(before) ?? -1];
      if (r && parseSize(l.text)) r.size = l.text; else if (r && parseSize(r.name)) { r.size = r.name; r.name = l.text; } else if (r && !r.name.includes(l.text)) r.name = `${r.name} / ${l.text}`.slice(0, 60);
      continue;
    }
    const { cells, open } = flood(c, seen.size + 1);
    if (open) continue; // text outside the house
    used.set(seen.get(c)!, rooms.length);
    const ci = cells.map((c) => c % nx), cj = cells.map((c) => Math.floor(c / nx));
    rooms.push({ name: l.text.slice(0, 60), size: null, x0: r2(xs[Math.min(...ci)]!), y0: r2(ys[Math.min(...cj)]!), x1: r2(xs[Math.max(...ci) + 1]!), y1: r2(ys[Math.max(...cj) + 1]!) });
  }
  if (!rooms.length) throw new CadError("I found walls but no room names inside them. Add the room names as text in the drawing, or send the PDF.");

  // Walls: two faces 3 to 15 inches apart that run side by side.
  const pair = (T: typeof V): Wall[] => T.flatMap((p, i) => T.slice(i + 1).filter((q) => isWall(q.at - p.at)).flatMap((q) => {
    const t = q.at - p.at, at = r2((p.at + q.at) / 2);
    return p.closed.flatMap(([a, b]) => q.closed.flatMap(([c, d]) => {
      const s = Math.max(a, c), e = Math.min(b, d);
      if (e - s < 0.5) return [];
      return [p.v ? { x1: at, y1: s, x2: at, y2: e, t: r2(t) } : { x1: s, y1: at, x2: e, y2: at, t: r2(t) }];
    }));
  }));
  const up = pair(V), across = pair(H);
  // Each end reaches the middle of the wall it meets.
  const meet = (end: number, others: number[]) => r2(others.filter((o) => Math.abs(o - end) <= 0.8).sort((p, q) => Math.abs(p - end) - Math.abs(q - end))[0] ?? end);
  const walls = [...up.map((w) => ({ ...w, y1: meet(w.y1, across.map((o) => o.y1)), y2: meet(w.y2, across.map((o) => o.y1)) })),
    ...across.map((w) => ({ ...w, x1: meet(w.x1, up.map((o) => o.x1)), x2: meet(w.x2, up.map((o) => o.x1)) }))];

  // Openings: the same gap in both faces of a wall. What is drawn there says whether it is a window.
  const marks = entities.filter((e) => WINDOW.test(e.layer) || WINDOW.test((e as IInsertEntity).name ?? "")).flatMap(points).map(([x, y]) => [x * k - minX, -y * k - minY] as const);
  const openings: Opening[] = [];
  for (const T of [V, H]) for (const [i, p] of T.entries()) for (const q of T.slice(i + 1)) {
    if (!isWall(q.at - p.at)) continue;
    for (const [a, b] of gaps(p.real)) for (const [c, d] of gaps(q.real)) {
      const s = Math.max(a, c), e = Math.min(b, d);
      if (e - s < 1.4 || e - s > 8) continue;
      const mid = (s + e) / 2, at = (p.at + q.at) / 2;
      const kind = marks.some(([x, y]) => { const [n, l] = p.v ? [x, y] : [y, x]; return Math.abs(n - at) < 1 && l > s - 0.3 && l < e + 0.3; }) ? "window" : "door";
      openings.push({ x: r2(p.v ? at : mid), y: r2(p.v ? mid : at), w: r2(e - s), kind });
    }
  }
  return { plan: { title: "", north: answer.north ?? null, floors: [{ name: answer.floorName ?? "Ground floor", rooms, walls: walls.length ? walls : wallsFromRooms(rooms), openings }] }, ask: null };
}

/** Two faces this far apart (feet) are one wall: 3 to 15 inches. */
const isWall = (d: number) => Math.abs(d) >= 0.25 && Math.abs(d) <= 1.25;
const r2 = (n: number) => Math.round(n * 100) / 100;
const gaps = (list: [number, number][]) => list.slice(1).map((s, i) => [list[i]![1], s[0]] as [number, number]);
const clean = (t: string) => t.replace(/\\P/g, " ").replace(/\\[A-Za-z][^;\\]*;/g, "").replace(/%%[a-z]/gi, "").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
type P = [number, number];
function lines(e: IEntity): [P, P][] {
  const v = (e as ILineEntity | ILwpolylineEntity).vertices ?? [];
  const out = v.slice(1).map((q, i) => [[v[i]!.x, v[i]!.y], [q.x, q.y]] as [P, P]);
  if ((e as ILwpolylineEntity).shape && v.length > 2) out.push([[v.at(-1)!.x, v.at(-1)!.y], [v[0]!.x, v[0]!.y]]);
  return out;
}
const points = (e: IEntity): P[] => (e.type === "INSERT" ? [[(e as IInsertEntity).position.x, (e as IInsertEntity).position.y]] : lines(e).map(([p, q]) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as P));

function contains(poly: P[], [x, y]: P) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Builds the plan as an editable Pascal scene. Storeys are 10 ft floor to floor: a plan does not show heights. */
export function buildPlan(plan: Plan): Promise<{ scene: Scene; walls: number; rooms: number; openings: number; skipped: string[] }> {
  return withPascal(null, async (s) => {
    const at = toScene(plan.north), skipped: string[] = [], n = { walls: 0, rooms: 0, openings: 0 };
    const M = 0.3048, storey = 10 * M;
    const listed = (await s.call("list_levels", {})) as { levels: { id: string }[] };
    for (const [i, f] of plan.floors.entries()) {
      let levelId = listed.levels[0]!.id;
      if (i === 0) await s.call("apply_patch", { patches: [{ op: "update", id: levelId, data: { name: f.name, height: storey } }] });
      else levelId = String((await s.call("add_level", { name: f.name, height: storey })).levelId);
      const walls: (Wall & { id: string })[] = [];
      for (const w of f.walls.length ? f.walls : wallsFromRooms(f.rooms)) {
        const out = await s.call("add_wall", { levelId, start: at(w.x1, w.y1), end: at(w.x2, w.y2), thickness: w.t * M, height: storey - 0.15 });
        if (out.wallId) { walls.push({ ...w, id: String(out.wallId) }); n.walls++; } else skipped.push(`a wall on ${f.name}: ${String(out.message ?? out.error).slice(0, 100)}`);
      }
      // Pascal already made a nameless room inside every closed loop of walls: name those, and add only the open ones.
      const { zones = [] } = (await s.call("get_zones", { levelId })) as { zones?: { id: string; polygon: [number, number][] }[] };
      const named = new Set<string>();
      for (const r of f.rooms) {
        const z = zones.find((z) => !named.has(z.id) && contains(z.polygon, at((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)));
        if (z) { named.add(z.id); await s.call("apply_patch", { patches: [{ op: "update", id: z.id, data: { name: r.name } }] }); n.rooms++; continue; }
        const out = await s.call("set_zone", { levelId, label: r.name, polygon: [at(r.x0, r.y0), at(r.x1, r.y0), at(r.x1, r.y1), at(r.x0, r.y1)] });
        if (out.error || out.code) skipped.push(`${r.name}: ${String(out.message ?? out.error ?? out.code).slice(0, 100)}`); else n.rooms++;
      }
      for (const o of f.openings) {
        const w = walls.find((w) => (w.x1 === w.x2 ? Math.abs(o.x - w.x1) < 0.3 && o.y > Math.min(w.y1, w.y2) && o.y < Math.max(w.y1, w.y2) : Math.abs(o.y - w.y1) < 0.3 && o.x > Math.min(w.x1, w.x2) && o.x < Math.max(w.x1, w.x2)));
        if (!w) { skipped.push(`a ${o.kind} on ${f.name}: no wall there`); continue; }
        const t = Math.hypot(o.x - w.x1, o.y - w.y1) / Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
        const out = await s.call(o.kind === "door" ? "add_door" : "add_window", { wallId: w.id, t, width: o.w * M, height: (o.kind === "door" ? 7 : 4) * M, ...(o.kind === "window" ? { sillHeight: 3 * M } : {}) });
        if (out.error || out.code) skipped.push(`a ${o.kind} on ${f.name}: ${String(out.message ?? out.error ?? out.code).slice(0, 100)}`); else n.openings++;
      }
    }
    return { scene: s.scene(), ...n, skipped };
  });
}

/** IFC (BIM) → scene, with Pascal's own converter. */
export async function readIfc(bytes: Uint8Array): Promise<{ scene: Scene; rooms: string[]; walls: number }> {
  const { convertIfcToPascal } = await import("@pascal-app/ifc-converter");
  const wasm = createRequire(path.join(process.cwd(), "package.json")).resolve("web-ifc/web-ifc-node.wasm");
  let scene: Scene;
  try { scene = (await convertIfcToPascal(bytes, undefined, { locateWasmFile: () => wasm })) as unknown as Scene; }
  catch (e) { throw new CadError(`This IFC file could not be read: ${e instanceof Error ? e.message : String(e)}`); }
  const nodes = Object.values(scene.nodes) as { type: string; name?: string }[];
  const walls = nodes.filter((n) => n.type === "wall").length;
  if (!nodes.some((n) => ["wall", "slab", "imported-mesh", "column"].includes(n.type))) throw new CadError("This IFC file has no walls or slabs in it.");
  return { scene, walls, rooms: nodes.filter((n) => n.type === "zone").map((n) => n.name ?? "Room") };
}
