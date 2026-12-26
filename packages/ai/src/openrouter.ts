export type Part =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "file"; file: { filename: string; file_data: string } }
  | { type: "input_audio"; input_audio: { data: string; format: string } };

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type Message =
  | { role: "system" | "user"; content: string | Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type Usage = { tokens: number; cost: number };

export class AIError extends Error {}

const OPENROUTER = "https://openrouter.ai/api/v1";

/** Where AI calls go. One owner, one setting, so it is kept here and refreshed by the app's getAI() before each use. */
const at: { url: string; blocked: string | null } = { url: OPENROUTER, blocked: null };
/** `url`: another OpenAI-style server, e.g. Ollama on this computer. `blocked`: why AI is paused (monthly limit reached). */
export function configure(c: { url?: string | null; blocked?: string | null }) {
  at.url = c.url?.replace(/\/+$/, "") || OPENROUTER;
  at.blocked = c.blocked ?? null;
}

/** Our papers go only to companies that neither train on them nor store them. */
const PRIVATE = { data_collection: "deny", zdr: true };

async function post(path: string, apiKey: string, body: Record<string, unknown>, fetchImpl: typeof fetch) {
  if (at.blocked) throw new AIError(at.blocked);
  if (!apiKey) throw new AIError("No OpenRouter API key. Add one in Settings → AI.");
  const own = at.url !== OPENROUTER;
  const res = await fetchImpl(`${at.url}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", ...(own ? {} : { "X-Title": "Site Diary" }) },
    body: JSON.stringify(own ? body : { ...body, provider: PRIVATE, usage: { include: true } }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    const text = (await res.text()).slice(0, 300);
    if (/data policy/i.test(text)) throw new AIError(`${body.model} has no provider that promises not to store our papers. Pick another model in Settings → AI.`);
    throw new AIError(`${own ? "The AI server" : "OpenRouter"} ${res.status}: ${text}`);
  }
  return res.json();
}

/** OpenAI-compatible chat call. Asks OpenRouter to include token usage and cost. */
export async function chat(apiKey: string, body: Record<string, unknown>, fetchImpl: typeof fetch = fetch) {
  const data = (await post("/chat/completions", apiKey, body, fetchImpl)) as {
    choices?: { message: { content: string | null; tool_calls?: ToolCall[] } }[];
    usage?: { total_tokens?: number; cost?: number };
    error?: { message: string };
  };
  if (data.error) throw new AIError(data.error.message);
  const message = data.choices?.[0]?.message;
  if (!message) throw new AIError("The model returned no answer.");
  return { message, usage: { tokens: data.usage?.total_tokens ?? 0, cost: data.usage?.cost ?? 0 } };
}

/** Turns texts into number lists that are close together when the meaning is close. Same order as the input. */
export async function embed(opts: { apiKey: string; model: string; input: string[]; fetchImpl?: typeof fetch }): Promise<{ vectors: number[][]; usage: Usage }> {
  const data = (await post("/embeddings", opts.apiKey, { model: opts.model, input: opts.input, ...(/qwen3-embedding/.test(opts.model) ? { dimensions: 1024 } : {}) }, opts.fetchImpl ?? fetch)) as {
    data?: { index: number; embedding: number[] }[]; usage?: { total_tokens?: number; cost?: number }; error?: { message: string };
  };
  if (data.error || data.data?.length !== opts.input.length) throw new AIError(data.error?.message ?? "The embedding model returned no answer.");
  return { vectors: [...data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding), usage: { tokens: data.usage?.total_tokens ?? 0, cost: data.usage?.cost ?? 0 } };
}

export type ModelInfo = { id: string; name: string; inputs: string[] };

export async function listModels(fetchImpl: typeof fetch = fetch): Promise<ModelInfo[]> {
  const res = await fetchImpl(`${OPENROUTER}/models`);
  if (!res.ok) throw new AIError(`Could not load models (${res.status}).`);
  const { data } = (await res.json()) as { data: { id: string; name: string; architecture?: { input_modalities?: string[] } }[] };
  return data.filter((m) => !m.id.endsWith(":batch")).map((m) => ({ id: m.id, name: m.name, inputs: m.architecture?.input_modalities ?? ["text"] }));
}
