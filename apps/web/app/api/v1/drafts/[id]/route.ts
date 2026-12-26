import { revalidatePath } from "next/cache";
import { DraftAction } from "@site/shared";
import { route, body } from "@/lib/api";
import { dropDraft, saveDraft } from "@/lib/drafts";

/** The person tapped Save or Don't save on a card. Permission and details are checked again here. */
export const POST = route("agent", async (user, req, p) => {
  const { action } = await body(req, DraftAction);
  const card = action === "save" ? await saveDraft(user, Number(p.id)) : await dropDraft(user, Number(p.id));
  revalidatePath("/app", "layout");
  return card;
});
