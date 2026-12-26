import { AIError, transcribe } from "@site/ai";
import { route } from "@/lib/api";
import { SaveError } from "@/lib/save";
import { getAI } from "@/lib/settings";
import { logRun } from "@/lib/audit";

/** A short WAV recording → its words. The recording is not kept. */
export const POST = route("agent", async (user, req) => {
  const bytes = Buffer.from(await req.arrayBuffer());
  if (bytes.length < 1000) throw new SaveError("I couldn't hear anything. Hold on a little longer.");
  if (bytes.length > 4_000_000 || bytes.subarray(0, 4).toString("latin1") !== "RIFF") throw new SaveError("Record less than 2 minutes at a time.");
  const ai = await getAI();
  try {
    const { text, usage } = await transcribe({ apiKey: ai.apiKey, model: ai.speech, base64: bytes.toString("base64"), format: "wav" });
    await logRun(user.id, "voice", { input: ai.speech, output: text, tokens: usage.tokens, cost: usage.cost });
    return { text };
  } catch (e) { if (e instanceof AIError) throw new SaveError(e.message); throw e; }
});
