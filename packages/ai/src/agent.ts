import { chat, type Message, type ToolCall, type Usage } from "./openrouter";

/** A capability an agent may use. Features register these; the agent only gets the tools the user is allowed. */
export type Tool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema
  run: (args: Record<string, unknown>) => Promise<unknown>;
};

export type AgentResult = Usage & { text: string; toolsUsed: string[] };

export async function runAgent(opts: {
  apiKey: string;
  model: string;
  system: string;
  messages: Message[];
  tools: Tool[];
  maxSteps?: number;
  /** Run the calls of one step at the same time. Only for tools whose order does not matter. */
  parallel?: boolean;
  /** Sees every tool result, before it is shortened for the model. */
  onTool?: (name: string, out: unknown) => void;
  fetchImpl?: typeof fetch;
}): Promise<AgentResult> {
  const convo: Message[] = [{ role: "system", content: opts.system }, ...opts.messages];
  const total: AgentResult = { text: "", toolsUsed: [], tokens: 0, cost: 0 };
  const toolSpec = opts.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));

  for (let step = 0; step < (opts.maxSteps ?? 6); step++) {
    const { message, usage } = await chat(opts.apiKey, { model: opts.model, messages: convo, ...(toolSpec.length ? { tools: toolSpec } : {}) }, opts.fetchImpl);
    total.tokens += usage.tokens;
    total.cost += usage.cost;
    convo.push({ role: "assistant", content: message.content, tool_calls: message.tool_calls });
    if (!message.tool_calls?.length) return { ...total, text: message.content ?? "" };

    const run = async (call: ToolCall) => {
      const tool = opts.tools.find((t) => t.name === call.function.name);
      let out: unknown;
      try {
        out = tool ? await tool.run(JSON.parse(call.function.arguments || "{}")) : { error: `Unknown tool ${call.function.name}` };
      } catch (e) {
        out = { error: e instanceof Error ? e.message : String(e) };
      }
      opts.onTool?.(call.function.name, out);
      return { role: "tool" as const, tool_call_id: call.id, content: (JSON.stringify(out) ?? "null").slice(0, 20000) };
    };
    total.toolsUsed.push(...message.tool_calls.map((c) => c.function.name));
    if (opts.parallel) convo.push(...await Promise.all(message.tool_calls.map(run)));
    else for (const call of message.tool_calls) convo.push(await run(call));
  }
  return { ...total, text: "I couldn't finish that in a few steps. Try a narrower question." };
}
