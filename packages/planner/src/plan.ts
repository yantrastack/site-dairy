/** A floor plan in feet, whatever it was read from (CAD, PDF, photo). x runs right and y runs down the sheet. Safe in the browser. */
export type Side = "up" | "down" | "left" | "right";
export type Room = { name: string; x0: number; y0: number; x1: number; y1: number; size?: string | null };
export type Wall = { x1: number; y1: number; x2: number; y2: number; t: number };
export type Opening = { x: number; y: number; w: number; kind: "door" | "window" };
export type Floor = { name: string; rooms: Room[]; walls: Wall[]; openings: Opening[] };
export type Plan = { title: string; north: Side | null; floors: Floor[] };

const round = (n: number, d = 100) => Math.round(n * d) / d;

/** 13.375 → 13'4½" */
export function feet(ft: number) {
  const half = Math.round(ft * 24), whole = Math.floor(half / 24), inch = (half - whole * 24) / 2;
  return `${whole}'${inch ? `${Math.floor(inch) || (inch % 1 ? "" : 0)}${inch % 1 ? "½" : ""}"` : ""}`;
}
export const roomSize = (r: Room) => `${feet(r.x1 - r.x0)} × ${feet(r.y1 - r.y0)}`;

/** Lengths written in a printed size such as 13'8"x12'4½" or 4.1m x 3.7m, in feet. */
export function parseSize(s: string | null | undefined): [number, number] | null {
  if (!s) return null;
  const parts = s.replace(/[’′]/g, "'").replace(/[”″]|''/g, '"').split(/\s*[x×X*]\s*/);
  if (parts.length !== 2) return null;
  const one = (p: string) => {
    const metric = p.match(/^\s*(\d+(?:\.\d+)?)\s*(mm|cm|m)\b/i);
    if (metric) return Number(metric[1]) * ({ mm: 0.001, cm: 0.01, m: 1 } as Record<string, number>)[metric[2]!.toLowerCase()]! / 0.3048;
    const m = p.match(/^\s*(\d+(?:\.\d+)?)\s*'\s*-?\s*(?:(\d+(?:\.\d+)?)?\s*(½|1\/2)?\s*"?)?/);
    return m ? Number(m[1]) + (Number(m[2] ?? 0) + (m[3] ? 0.5 : 0)) / 12 : null;
  };
  const [a, b] = [one(parts[0]!), one(parts[1]!)];
  return a && b ? [a, b] : null;
}

/**
 * Rooms marked on a picture of the sheet ([top, left, bottom, right] in any page unit) → feet.
 * The printed sizes give the scale, the same for every floor on the sheet; `scaled` is false when none is printed and the sizes are only a guess.
 */
export function fromBoxes(floors: { name: string; rooms: { name: string; size: string | null; box: number[] }[] }[]): { floors: Floor[]; scaled: boolean } {
  const ok = floors.map((f) => ({ name: f.name, rooms: f.rooms.filter(({ box: b }) => b.length === 4 && b.every(Number.isFinite) && b[2]! > b[0]! && b[3]! > b[1]!) })).filter((f) => f.rooms.length);
  const wide = (b: number[]) => b[3]! - b[1]!, high = (b: number[]) => b[2]! - b[0]!;
  // A printed size may be width × height or the other way round: keep the scale most rooms agree on.
  const ways = ok.flatMap((f) => f.rooms).flatMap((r) => { const s = parseSize(r.size); return s ? [[s, [s[1], s[0]]].map(([w, h]) => [w! / wide(r.box), h! / high(r.box)] as const)] : []; });
  const near = (a: readonly [number, number], b: readonly [number, number]) => Math.max(Math.abs(Math.log(a[0] / b[0])), Math.abs(Math.log(a[1] / b[1])));
  const agree = (c: readonly [number, number]) => ways.flatMap((w) => { const best = near(w[0]!, c) <= near(w[1]!, c) ? w[0]! : w[1]!; return near(best, c) < 0.25 ? [best] : []; });
  const best = ways.flat().map(agree).sort((a, b) => b.length - a.length)[0] ?? [];
  const mid = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
  const guess = 30 / Math.max(1, ...ok.map((f) => Math.max(...f.rooms.map((r) => r.box[3]!)) - Math.min(...f.rooms.map((r) => r.box[1]!)))); // shortcut: a 30-foot-wide house when nothing is printed; the card says so
  const [sx, sy] = best.length ? [mid(best.map((b) => b[0])), mid(best.map((b) => b[1]))] : [guess, guess];
  return { scaled: best.length > 0, floors: ok.map((f) => {
    const left = Math.min(...f.rooms.map((r) => r.box[1]!)) * sx, top = Math.min(...f.rooms.map((r) => r.box[0]!)) * sy;
    return { name: f.name, walls: [], openings: [], rooms: f.rooms.map((r) => {
      let w = wide(r.box) * sx, h = high(r.box) * sy;
      const cx = r.box[1]! * sx + w / 2 - left, cy = r.box[0]! * sy + h / 2 - top, s = parseSize(r.size);
      const fits = s && [s, [s[1], s[0]] as [number, number]].map((x) => [x, near(x, [w, h])] as const).sort((a, b) => a[1] - b[1])[0]!;
      if (fits && fits[1] < 0.4) [w, h] = fits[0]; // the print is exact, the mark on the picture is not
      return { name: r.name, size: r.size, x0: round(cx - w / 2), y0: round(cy - h / 2), x1: round(cx + w / 2), y1: round(cy + h / 2) };
    }) };
  }) };
}

/** Walls between and around rooms, when the drawing gave us only the rooms. Edges less than `gap` apart are one wall. */
export function wallsFromRooms(rooms: Room[], gap = 1.1): Wall[] {
  const cluster = (vals: number[]) => {
    const sorted = [...vals].sort((a, b) => a - b), groups: number[][] = [];
    for (const v of sorted) { const g = groups.at(-1); if (g && v - g[0]! <= gap) g.push(v); else groups.push([v]); }
    return (v: number) => { const g = groups.find((g) => v >= g[0]! && v <= g.at(-1)!)!; return round((g[0]! + g.at(-1)!) / 2); };
  };
  const X = cluster(rooms.flatMap((r) => [r.x0, r.x1])), Y = cluster(rooms.flatMap((r) => [r.y0, r.y1]));
  const lines = new Map<string, [number, number][]>();
  const add = (k: string, a: number, b: number) => { if (b - a > 0.1) (lines.get(k) ?? lines.set(k, []).get(k)!).push([a, b]); };
  for (const r of rooms) {
    const [x0, x1, y0, y1] = [X(r.x0), X(r.x1), Y(r.y0), Y(r.y1)];
    add(`v${x0}`, y0, y1); add(`v${x1}`, y0, y1); add(`h${y0}`, x0, x1); add(`h${y1}`, x0, x1);
  }
  return [...lines].flatMap(([k, segs]) => {
    const at = Number(k.slice(1));
    return union(segs, 0.01).map(([a, b]) => (k[0] === "v" ? { x1: at, y1: a, x2: at, y2: b, t: 0.5 } : { x1: a, y1: at, x2: b, y2: at, t: 0.5 }));
  });
}

/** Joins ranges that touch, overlap, or are at most `gap` apart. */
export function union(segs: [number, number][], gap: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of [...segs].sort((p, q) => p[0] - q[0])) {
    const last = out.at(-1);
    if (last && a - last[1] <= gap) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}

/** What a person should look at before trusting this plan: sizes that disagree with the print, overlaps, impossible rooms. */
export function checkPlan(p: Plan): string[] {
  const out: string[] = [];
  for (const f of p.floors) {
    for (const r of f.rooms) {
      const w = r.x1 - r.x0, h = r.y1 - r.y0, said = parseSize(r.size);
      if (w < 2 || h < 2) out.push(`${f.name}, ${r.name}: only ${roomSize(r)}. Is that right?`);
      else if (said && Math.min(Math.hypot(w - said[0], h - said[1]), Math.hypot(w - said[1], h - said[0])) > 0.35) out.push(`${f.name}, ${r.name}: the drawing says ${r.size}, but I placed it as ${roomSize(r)}.`);
    }
    for (const [i, a] of f.rooms.entries()) for (const b of f.rooms.slice(i + 1)) {
      const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      const inside = ox * oy > 0.9 * Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)); // a bath or pooja drawn inside a bigger room
      if (ox > 0.75 && oy > 0.75 && !inside) out.push(`${f.name}: ${a.name} and ${b.name} overlap by ${feet(Math.min(ox, oy))}.`);
    }
  }
  return out;
}

/** Sheet feet → Pascal metres [X, Z], turned so that north is always up (−Z). */
export function toScene(north: Side | null): (x: number, y: number) => [number, number] {
  const m = (ft: number) => round(ft * 0.3048, 1000);
  switch (north) {
    case "down": return (x, y) => [m(-x), m(-y)];
    case "left": return (x, y) => [m(-y), m(x)];
    case "right": return (x, y) => [m(y), m(-x)];
    default: return (x, y) => [m(x), m(y)];
  }
}
