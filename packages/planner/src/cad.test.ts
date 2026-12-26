import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildPlan, CadError, readDxf, readIfc } from "./cad";
import { fromBoxes, checkPlan, feet, parseSize, roomSize, toScene, wallsFromRooms, type Plan } from "./plan";

const dxf = fs.readFileSync(path.join(import.meta.dirname, "../seed/sample-plan.dxf"), "utf8");

describe("plan", () => {
  it("reads and writes feet and inches", () => {
    expect(parseSize(`13'8"x12'4½"`)).toEqual([13 + 8 / 12, 12 + 4.5 / 12]);
    expect(parseSize("14'X12'")).toEqual([14, 12]);
    expect(parseSize("3.048m x 6.096 m")!.map((n) => Math.round(n * 100) / 100)).toEqual([10, 20]);
    expect(parseSize("Kitchen")).toBeNull();
    expect([feet(13.375), feet(14), feet(0.5), feet(10 + 0.5 / 12)]).toEqual([`13'4½"`, "14'", `0'6"`, `10'½"`]);
  });
  it("shares one wall between two rooms", () => {
    const walls = wallsFromRooms([{ name: "A", x0: 0, y0: 0, x1: 10, y1: 10 }, { name: "B", x0: 10.5, y0: 0, x1: 20, y1: 10 }]);
    expect(walls).toHaveLength(5); // left, middle, right, one long top, one long bottom
  });
  it("turns the sheet so that north is up", () => {
    const [x, z] = toScene("left")(0, 10); // the left edge of this sheet is north, its bottom is west
    expect([Math.sign(x), z]).toEqual([-1, 0]);
  });
  it("points out sizes that disagree and rooms that overlap", () => {
    const p: Plan = { title: "", north: null, floors: [{ name: "GF", walls: [], openings: [], rooms: [
      { name: "Hall", size: `15'x12'`, x0: 0, y0: 0, x1: 12, y1: 15 }, { name: "Kitchen", size: `10'x10'`, x0: 10, y0: 0, x1: 22, y1: 10 }] }] };
    expect(checkPlan(p)).toHaveLength(2);
  });
});

describe("dxf", () => {
  it("finds every room to the inch, with walls, doors and windows", () => {
    const r = readDxf(dxf);
    const f = r.plan!.floors[0]!;
    expect(Object.fromEntries(f.rooms.map((x) => [x.name, roomSize(x)]))).toEqual({
      HALL: `15' × 17'4½"`, KITCHEN: `14' × 9'`, BATH: `6' × 8'`, UTILITY: `7'7½" × 8'`, "BEDROOM 1": `10' × 11'`, "BEDROOM 2": `19' × 11'`,
    });
    expect(f.rooms.every((x) => x.size)).toBe(true);
    expect(f.openings.filter((o) => o.kind === "door")).toHaveLength(6);
    expect(f.openings.filter((o) => o.kind === "window")).toHaveLength(3);
    expect(checkPlan(r.plan!)).toEqual([]);
  });
  it("asks for the units and the wall layer when the file does not say", () => {
    expect(readDxf(dxf.replace("$INSUNITS\n70\n1", "$INSUNITS\n70\n0")).ask?.field).toBe("units");
    const renamed = dxf.replaceAll("\nWALL\n", "\nA-01\n");
    expect(readDxf(renamed).ask).toMatchObject({ field: "wallLayer", options: ["A-01", "WINDOW"] });
    expect(readDxf(renamed, { wallLayer: "a-01" }).plan!.floors[0]!.rooms).toHaveLength(6);
  });
  it("explains a file it cannot read", () => { expect(() => readDxf("hello")).toThrow(CadError); });
  it("becomes an editable 3D scene", async () => {
    const out = await buildPlan({ ...readDxf(dxf).plan!, north: "up" });
    expect(out).toMatchObject({ rooms: 6, openings: 9, skipped: [] });
    const zones = Object.values(out.scene.nodes).filter((n) => (n as { type: string }).type === "zone").map((n) => (n as { name: string }).name).sort();
    expect(zones).toEqual(["BATH", "BEDROOM 1", "BEDROOM 2", "HALL", "KITCHEN", "UTILITY"]);
  });
});

describe("plan from a picture", () => {
  it("scales marked rooms by their printed sizes, on every floor of the sheet", () => {
    // 1 unit across = 0.2 ft, 1 unit down = 0.1 ft; the kitchen's size is printed the other way round and one mark is a little off
    const { floors, scaled } = fromBoxes([{ name: "FF", rooms: [{ name: "Hall", size: "20'x12'", box: [100, 50, 220, 150] }, { name: "Kitchen", size: "8'x10'", box: [100, 155, 182, 204] }, { name: "Bed", size: null, box: [225, 50, 325, 110] }] }, { name: "GF", rooms: [{ name: "Shop", size: null, box: [500, 500, 600, 600] }] }]);
    expect(scaled).toBe(true);
    const [hall, kit, bed] = floors[0]!.rooms, dims = (r: { x0: number; x1: number; y0: number; y1: number }) => [r.x1 - r.x0, r.y1 - r.y0].map((n) => +n.toFixed(1));
    expect([dims(hall!), dims(kit!)]).toEqual([[20, 12], [10, 8]]);
    expect(dims(bed!)[0]).toBeCloseTo(12, 0);
    expect(dims(floors[1]!.rooms[0]!)[1]).toBeCloseTo(10, 0);
    expect(kit!.x0 - hall!.x1).toBeGreaterThan(0);
    expect(fromBoxes([{ name: "FF", rooms: [{ name: "Hall", size: null, box: [0, 0, 10, 10] }, { name: "bad", size: null, box: [5, 5, 5, 5] }] }])).toMatchObject({ scaled: false, floors: [{ rooms: [{ name: "Hall" }] }] });
  });
});

describe("ifc", () => {
  it("brings walls and rooms back from an IFC file", async () => {
    const { exportSceneToIfc } = await import("@pascal-app/ifc-converter/export");
    const { scene } = await buildPlan({ ...readDxf(dxf).plan!, north: "up" });
    const back = await readIfc(new TextEncoder().encode(exportSceneToIfc({ nodes: scene.nodes } as never)));
    expect(back.rooms).toEqual(expect.arrayContaining(["HALL", "BEDROOM 1", "BEDROOM 2"]));
    expect(back.walls).toBeGreaterThanOrEqual(8);
  });
  it("explains a file it cannot read", async () => { await expect(readIfc(new TextEncoder().encode("nope"))).rejects.toBeInstanceOf(CadError); });
});
