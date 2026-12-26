import { runAgent, AIError, type Message, type Tool } from "@site/ai";
import { db, designMessages, agentRuns, designAssets, eq, and, gte, ne, desc, sql } from "@site/db";
import { getAI } from "../settings";
import { today } from "@site/shared";
import { ROOMS, room as findRoom, area, size, roomNeeds, roomItems, L } from "./layout";
import { describe, PALETTES, TILE_SIZES, FINISHES, PATTERNS, SpecError } from "./spec";
import { checkRoom, OPEN_PLAN } from "./checks";
import { currentSpecs, currentSpec, history, addVersion, specOf, limit, LimitError, messages } from "./store";

/* The design studio's own agents. They see only the house layout and design tables: no money, bills, people or site records. */

type Ctx = { ip: string; author: string; userId: number | null; proposals: { room: string; id: number; version: number }[]; maxProposals: number };
const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object", properties, required });
const roomArg = { type: "string", description: "room id, e.g. bed1, liv, kit, cbath (see list_rooms)" };

function need(id: unknown) {
  const r = findRoom(String(id));
  if (!r) throw new Error(`Unknown room "${id}". Call list_rooms for ids.`);
  return r;
}

export function tools(c: Ctx): Tool[] {
  return [
    { name: "list_rooms", description: "All rooms with id, unit (2BHK ours / 1BHK rent / common), floor, size, area and the design in use now.", parameters: obj(),
      run: async () => { const cur = await currentSpecs(); return ROOMS.map((r) => ({ id: r.id, name: r.name, unit: r.unit, floor: (L.levelNames as Record<string, string>)[r.lv], kind: r.kind, size: r.dims, sizeWithWalls: `${size(r).ns}' N-S × ${size(r).ew}' E-W`, sft: area(r), version: cur[r.id].version, design: describe(cur[r.id].spec) })); } },
    { name: "get_room", description: "One room in full: size, design in use, doors/windows, furniture, bath fittings, electrical points, pipes, what to buy, rule checks, and which other rooms share its floor or wall colour.",
      parameters: obj({ room: roomArg }, ["room"]),
      run: async (a) => {
        const r = need(a.room), all = await currentSpecs(), s = all[r.id].spec, it = roomItems(r), n = roomNeeds(r, s);
        const specs = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.spec]));
        return {
          id: r.id, name: r.name, unit: r.unit, level: r.lv, sft: area(r), size: r.dims, sizeWithWalls: size(r), version: all[r.id].version, design: s,
          openings: it.openings.map((o) => `${o.id} ${o.name} ${o.w}'×${o.h}' (${o.spec})`),
          furniture: it.furniture.map((f) => f.label), fittings: it.fixtures.map((f) => f.label), points: n.points, pipes: it.pipes.map((p) => p.label),
          buy: { floorSft: n.buySft, tiles: n.tiles, paintSft: n.paintSft, paintLitres: n.paintLitres, skirtingFt: n.skirtingFt, wallTileSft: n.dadoSft },
          checks: checkRoom(r, s, specs),
          sameFloor: ROOMS.filter((o) => o.id !== r.id && all[o.id].spec.floor.color === s.floor.color && all[o.id].spec.floor.name === s.floor.name).map((o) => o.id),
          sameWalls: ROOMS.filter((o) => o.id !== r.id && all[o.id].spec.walls.color === s.walls.color).map((o) => o.id),
          openPlanWith: OPEN_PLAN.find((p) => p.includes(r.id))?.find((x) => x !== r.id) ?? null,
        };
      } },
    { name: "room_history", description: "Every saved version and AI proposal for a room, newest first.", parameters: obj({ room: roomArg }, ["room"]),
      run: async (a) => (await history(need(a.room).id)).slice(0, 20).map((v) => ({ version: v.version, status: v.status, author: v.author, note: v.note, at: v.createdAt, design: describe(specOf(v)) })) },
    { name: "list_assets", description: "Tiles, marbles, paints, palettes and inspiration photos the family uploaded. Use their id as assetId in a proposal.",
      parameters: obj({ kind: { type: "string", enum: ["tile", "marble", "paint", "palette", "inspiration"] } }),
      run: async (a) => (await db.select().from(designAssets).where(a.kind ? eq(designAssets.kind, String(a.kind)) : undefined).orderBy(desc(designAssets.id)).limit(60))
        .map(({ id, kind, name, color, data, author }) => ({ id, kind, name, color, data: data ? JSON.parse(data) : null, author })) },
    { name: "palettes", description: "Ready-made colour themes (walls, feature wall, floor).", parameters: obj(), run: async () => PALETTES },
    { name: "check_house", description: "Rule checks for every room at once plus open-plan floor consistency.", parameters: obj(),
      run: async () => { const all = await currentSpecs(); const specs = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.spec]));
        return ROOMS.map((r) => ({ room: r.id, name: r.name, findings: checkRoom(r, specs[r.id], specs) })).filter((x) => x.findings.length); } },
    { name: "propose_design", description: `Save a design PROPOSAL for a room (a new version marked proposal; the family must press Apply). Send only what changes.
floor: {name, color #RRGGBB, size one of ${Object.keys(TILE_SIZES).join("/")}, finish ${FINISHES.join("/")}, pattern ${PATTERNS.join("/")}, grout #RRGGBB, assetId}
walls: {name, color}; feature: {side N/S/E/W, name, color, assetId} or null; dado (wall tiles): {name, color, height ft, size, assetId} or null; ceiling: {name, color}.`,
      parameters: obj({ room: roomArg, changes: { type: "object", description: "partial design" }, note: { type: "string", description: "why, in one line" } }, ["room", "changes", "note"]),
      run: async (a) => {
        if (c.proposals.length >= c.maxProposals) return { error: `Only ${c.maxProposals} proposal(s) per answer.` };
        const r = need(a.room);
        try {
          const v = await addVersion({ roomId: r.id, spec: a.changes, status: "proposal", note: String(a.note ?? ""), author: "AI designer", ip: null });
          c.proposals.push({ room: r.id, id: v.id, version: v.version });
          return { saved: `proposal v${v.version} for ${r.name}`, design: describe(specOf(v)), note: "Not applied yet: the family will see an Apply button." };
        } catch (e) { if (e instanceof SpecError) return { error: e.message }; throw e; }
      } },
  ];
}

const HOUSE = `House: G+1 in Warangal, Telangana, plot 40'×55', road on the WEST. Stilt parking on the ground floor. First floor: our 2BHK (living, dining, pooja, kitchen, utility, 2 bedrooms, 3 baths) and a 1BHK for rent (living, kitchen, utility, lobby, bath, bedroom). Terrace above.
Hot climate (summer 42°C+), hard water, monsoon dust. Family prefers practical, easy-to-clean finishes; pooja room faces west.`;
const RULES = `Use the tools: never guess sizes, colours or what is in a room. Colours as #RRGGBB with a common paint/tile name (Asian Paints / Kajaria / Somany style names are fine as examples, say "or similar").
To change a design, call propose_design (it becomes a proposal the family can Apply). Never say a design was saved or applied.
Keep the 1BHK (rent) durable and neutral. Wet areas must be anti-skid. Open-plan rooms share a floor.
Reply short and practical, with bullet points. Reply in the language the person writes in (Telugu or English; keep material names in English).`;

export const DESIGN_AGENTS = {
  designer: { label: "Designer", maxProposals: 3, instructions: (focus: string | null) => `You are the interior designer for a family building their house. Today is ${today()}.
${HOUSE}
${focus ? `The person is looking at room "${focus}" right now; start from get_room for it.` : "The person is on the whole-house page."}
Answer questions about colours, tiles, marble, furniture, sizes and what each room needs. Suggest improvements and say why.
${RULES}` },
  reviewer: { label: "Room review", maxProposals: 1, instructions: () => `You review one room of a family's house design. Today is ${today()}.
${HOUSE}
Call get_room and room_history first. Then write:
1. What works (2-3 bullets)
2. Problems (sizes, safety, clearances, colour/tile/furniture clashes; include the rule checks that matter)
3. Improvements (specific: colour codes, tile size/finish, furniture size or position)
4. To buy (from get_room.buy, with quantities)
Make at most one propose_design with your best improvement.
${RULES}` },
  stylist: { label: "Whole-house check", maxProposals: 3, instructions: () => `You check the whole house design for one consistent theme. Today is ${today()}.
${HOUSE}
Call list_rooms and check_house first. Look at: colour harmony from room to room, open-plan floors matching, too many different tiles (harder to buy, more waste), the rented 1BHK being durable, wet areas anti-skid.
Write: overall theme in one line, what is consistent, what clashes (room by room), the 3 most useful changes. Propose up to 3 of them with propose_design.
${RULES}` },
} as const;
export type AgentName = keyof typeof DESIGN_AGENTS;

const HOURLY_PER_VISITOR = 20, DAILY_TOTAL = 300;

/** Run one of the design agents. The conversation comes from the database, not the browser, so it cannot be faked. */
export async function runDesignAgent(name: AgentName, opts: { thread: string; text: string; author: string; ip: string; userId: number | null }) {
  const def = DESIGN_AGENTS[name];
  const ai = await getAI();
  if (!ai.apiKey) return { error: "AI is off: the owner needs to add an OpenRouter key in Settings." };
  try {
    await limit(designMessages, opts.ip, HOURLY_PER_VISITOR, 60, "AI questions");
    const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(designMessages).where(and(ne(designMessages.role, "assistant"), gte(designMessages.createdAt, new Date(Date.now() - 864e5))));
    if (n >= DAILY_TOTAL) throw new LimitError("The design AI has answered enough for today. Try again tomorrow.");
  } catch (e) { if (e instanceof LimitError) return { error: e.message }; throw e; }

  const role = name === "designer" ? "user" : "review";
  const text = opts.text.slice(0, 2000);
  const past: Message[] = name === "designer"
    ? (await messages(opts.thread, 12)).filter((m) => m.role !== "review").map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.text }) as Message)
    : [];
  await db.insert(designMessages).values({ thread: opts.thread, role, text, author: opts.author, ip: opts.ip });

  const c: Ctx = { ip: opts.ip, author: opts.author, userId: opts.userId, proposals: [], maxProposals: def.maxProposals };
  const focus = findRoom(opts.thread) ? opts.thread : null;
  try {
    const r = await runAgent({ apiKey: ai.apiKey, model: ai.chat, system: def.instructions(focus), messages: [...past, { role: "user", content: text }], tools: tools(c), maxSteps: 8 });
    const meta = JSON.stringify({ agent: name, tools: r.toolsUsed, proposals: c.proposals });
    const [row] = await db.insert(designMessages).values({ thread: opts.thread, role: "assistant", text: r.text || "(no answer)", meta, author: def.label, tokens: r.tokens, cost: r.cost }).returning();
    await db.insert(agentRuns).values({ userId: opts.userId, agent: `design:${name}`, input: text, output: r.text, tools: r.toolsUsed.join(","), tokens: r.tokens, cost: r.cost });
    return { message: row };
  } catch (e) {
    await db.insert(agentRuns).values({ userId: opts.userId, agent: `design:${name}`, input: text, error: e instanceof Error ? e.message : String(e) });
    return { error: e instanceof AIError ? e.message : "The design AI failed. Try again in a minute." };
  }
}

