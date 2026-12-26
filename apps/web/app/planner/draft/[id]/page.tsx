import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlannerEditor } from "@site/planner/editor";
import { can } from "@site/shared";
import { requireUser } from "@/lib/auth";
import { getDraft, parseData } from "@/lib/drafts";
import { draftScene } from "@/lib/planner";
import "../../planner.css";
import { askPlanner, planHistory, plannerChat, rebuildPlan, restorePlan, savePlan } from "../../actions";

export const metadata: Metadata = { title: "3D draft" };
export const dynamic = "force-dynamic";

/** The 3D view of a drawing sent in the chat. Only a look: the house plan changes when the person taps "Use as our 3D plan" on the card. */
export default async function Draft({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("agent");
  const row = await getDraft(user, Number((await params).id));
  if (!row || row.kind !== "plan" || !can(user, "review")) notFound();
  return <PlannerEditor initial={await draftScene(parseData(row), row.documentId)} version={0} signedIn={user.name} draft={`/app/agent${row.chatId ? `?chat=${row.chatId}` : ""}`}
    actions={{ save: savePlan, ask: askPlanner, history: planHistory, restore: restorePlan, rebuild: rebuildPlan, chat: plannerChat }} />;
}
