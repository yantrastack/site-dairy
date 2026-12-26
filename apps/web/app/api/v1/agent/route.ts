import { AgentTurn, ChatTurn } from "@site/shared";
import { route, body, fail } from "@/lib/api";
import { ask, chatHistory, converse, listChats } from "@/lib/agent";
import { SaveError } from "@/lib/save";
import type { ChatEvent } from "@/lib/draft-types";

export const maxDuration = 300; // reading a drawing and asking two specialists can take a minute

/** ?chat=ID: that conversation. Without it: this person's conversations, newest first. */
export const GET = route("agent", async (user, req) => {
  const id = Number(new URL(req.url).searchParams.get("chat"));
  if (!id) return listChats(user);
  return (await chatHistory(user, id)) ?? fail(404, "NOT_FOUND", "That chat was not found.");
});

/** One message. Answers with one JSON reply, or with one JSON line per step when the caller accepts application/x-ndjson. */
export const POST = route("agent", async (user, req) => {
  const raw = await req.clone().json().catch(() => null) as { messages?: unknown } | null;
  if (raw?.messages) { // phones with an older app
    const { messages } = await body(req, AgentTurn), last = messages.filter((m) => m.role === "user").at(-1);
    if (!last) throw new SaveError("Type a message.");
    const r = await ask(user, last.content, "app");
    return { text: r.reply.text, cost: r.cost, tools: r.reply.agents, chatId: r.chatId };
  }
  const { chatId, text, documentIds } = await body(req, ChatTurn);
  const input = { chatId, text, documentIds, channel: req.headers.get("authorization") ? "app" as const : "web" as const };
  if (!req.headers.get("accept")?.includes("application/x-ndjson")) return converse(user, input);
  const line = new TextEncoder();
  return new Response(new ReadableStream({
    async start(out) {
      const say = (e: ChatEvent) => { try { out.enqueue(line.encode(JSON.stringify(e) + "\n")); } catch { /* the page was closed; the answer is still saved in the chat */ } };
      const beat = setInterval(() => { try { out.enqueue(line.encode("\n")); } catch { /* closed */ } }, 15_000); // phones drop a line that is silent for a minute
      try { const { chatId, user: u, reply } = await converse(user, input, (step) => say({ step })); say({ chatId, user: u, reply }); }
      catch (e) { if (!(e instanceof SaveError)) console.error(e); say({ error: e instanceof SaveError ? e.message : "Something went wrong. Try again." }); }
      clearInterval(beat);
      try { out.close(); } catch { /* already closed */ }
    },
  }), { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "private, no-store", "X-Accel-Buffering": "no" } });
});
