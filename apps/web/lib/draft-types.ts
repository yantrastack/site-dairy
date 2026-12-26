import type { Plan } from "@site/planner/plan";

/* What a card in the chat looks like. Types only, shared by the server and the chat screen. */
export type DraftKind = "bill" | "payment" | "advance" | "return" | "purchase" | "permit" | "quote" | "daily" | "issue" | "plan";
export type DraftView = {
  id: number; kind: DraftKind; title: string; status: "open" | "saving" | "saved" | "dropped";
  rows: [string, string][];
  items: { name: string; qty: string; rate: string; amount: string }[];
  /** Questions still open: Save stays off until they are answered. */
  missing: string[];
  /** Worth a second look, but does not stop Save. */
  warnings: string[];
  documentId: number | null; url: string | null; saveLabel: string; plan: Plan | null;
};
export type ChatMsg = { id: number; role: "user" | "assistant"; text: string; files: { id: number; title: string; mime: string; url: string }[]; drafts: DraftView[]; sources: { label: string; url: string }[]; agents: string[] };
/** Lines of the reply stream. */
export type ChatEvent = { step: string } | { chatId: number; user: ChatMsg; reply: ChatMsg } | { error: string; chatId?: number };
