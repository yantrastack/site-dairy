import { db, auditLog, agentRuns } from "@site/db";

export async function audit(userId: number | null, action: string, entity: string, entityId?: number | null, detail?: unknown, d: typeof db = db) {
  await d.insert(auditLog).values({ userId, action, entity, entityId: entityId ?? null, detail: detail === undefined ? null : JSON.stringify(detail) });
}

/** Every AI call that costs money is logged here: Settings shows the total and the monthly limit is counted from it. */
export const logRun = (userId: number | null, agent: string, r: Omit<typeof agentRuns.$inferInsert, "userId" | "agent">) => db.insert(agentRuns).values({ userId, agent, ...r });
