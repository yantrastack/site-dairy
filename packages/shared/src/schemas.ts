import { z } from "zod";
import { LEDGER_KINDS } from "./money";

/** Every API body is parsed with one of these, on the server. The app uses the same ones to check forms before queueing them. */
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-10");
const hhmm = z.string().regex(/^\d{2}:\d{2}$/, "Use a time like 08:30");
const text = (max = 2000) => z.string().trim().max(max).nullish().transform((v) => v || null);
const id = z.number().int().positive();
const geo = { lat: z.number().min(-90).max(90).nullish(), lng: z.number().min(-180).max(180).nullish() };

export const LoginInput = z.object({ identifier: z.string().trim().min(1).max(120), password: z.string().min(1).max(200), deviceName: z.string().trim().max(80).optional() });

export const DailyInput = z.object({
  date: ymd.optional(), stageId: id.nullish(), weather: text(120), done: text(), notDone: text(), planTomorrow: text(), materialsUsed: text(),
  progress: z.number().int().min(0).max(100).nullish(),
});

export const AttendanceInput = z.object({
  workerId: id, date: ymd.optional(), what: z.enum(["in", "out", "set", "absent"]),
  inTime: hhmm.nullish(), outTime: hhmm.nullish(), half: z.boolean().optional(), wage: z.number().int().min(0).nullish(),
  /** Time it happened on site, for marks queued while offline. */
  at: hhmm.optional(), method: z.enum(["tap", "beacon", "gps", "qr"]).optional(), onSite: z.boolean().nullish(), ...geo,
});

export const WorkerInput = z.object({ name: z.string().trim().min(1).max(80), trade: z.string().trim().max(40).optional(), phone: text(20), dailyWage: z.number().int().min(0).optional() });
export const WorkerPatch = z.object({ trade: z.string().trim().max(40).optional(), phone: text(20), dailyWage: z.number().int().min(0).optional(), active: z.boolean().optional() });

export const IssueInput = z.object({ title: z.string().trim().min(1).max(200), details: text(), severity: z.enum(["high", "medium", "low"]).default("medium"), assignedTo: text(80) });
export const IssuePatch = z.object({ status: z.enum(["open", "resolved"]) });

export const PurchaseInput = z.object({ item: z.string().trim().min(1).max(120), qty: z.number().positive(), unit: z.string().trim().max(20).default("nos"), neededBy: ymd.nullish(), note: text(500) });
export const PurchasePatch = z.object({ to: z.enum(["approved", "ordered", "delivered", "cancelled"]), dealer: text(80), rate: z.number().min(0).nullish(), receivedQty: z.number().min(0).nullish() });

export const LedgerInput = z.object({
  contactId: id, kind: z.enum(LEDGER_KINDS), amount: z.number().int().positive(), billId: id.nullish(), date: ymd.optional(),
  mode: text(20), source: z.enum(["own", "loan", "family"]).default("own"), note: text(200),
});

export const UploadIntent = z.object({ folder: z.string().max(20), name: z.string().trim().min(1).max(200), mime: z.string().max(100), size: z.number().int().positive() });
export const UploadComplete = z.object({
  key: z.string().max(200), title: text(120), takenAt: z.string().datetime({ offset: true }).nullish(), durationS: z.number().min(0).nullish(),
  linkType: z.enum(["daily", "issue", "purchase", "measurement"]).nullish(), linkId: id.nullish(), room: text(40), tags: text(200), versionOf: id.nullish(), ...geo,
});

export const MeasurementInput = z.object({ room: text(40), label: z.string().trim().min(1).max(80), valueMm: z.number().int().positive().max(1_000_000), method: z.enum(["tape", "ar", "laser"]).default("tape"), note: text(200) });

/** Rings at a time, or (on the phone) on reaching or leaving a place. */
export const ReminderInput = z.object({
  title: z.string().trim().min(1).max(200), dueAt: z.string().datetime({ offset: true }).nullish(),
  place: z.object({ name: z.string().trim().min(1).max(80), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), on: z.enum(["arrive", "leave"]) }).nullish(),
}).refine((r) => !r.dueAt !== !r.place, "Choose a time or a place.");
export const ReminderPatch = z.union([z.object({ done: z.boolean() }), ReminderInput]);

/** `replaces`: the address this phone or browser was registered with before, so one device never gets an alert twice. */
const replaces = z.string().max(1000).nullish();
export const PushSubscribe = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("expo"), token: z.string().min(10).max(200), deviceName: text(80), replaces }),
  z.object({ kind: z.literal("fcm"), token: z.string().min(10).max(1000), deviceName: text(80), replaces }),
  z.object({ kind: z.literal("webpush"), endpoint: z.url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }), deviceName: text(80) }),
]);

export const Heartbeat = z.object({ uptimeS: z.number().int().min(0), camera: z.enum(["up", "down"]).nullish(), rssi: z.number().int().nullish() });
export const DeviceInput = z.object({ kind: z.enum(["esp32", "beacon", "camera"]), name: z.string().trim().min(1).max(60) });

/** One message to the AI chat. `messages` is what phones with an older app still send. */
export const ChatTurn = z.object({ chatId: id.nullish(), text: z.string().trim().max(4000).default(""), documentIds: z.array(id).max(5).default([]) })
  .refine((t) => t.text || t.documentIds.length, "Type a message or add a file.");
export const DraftAction = z.object({ action: z.enum(["save", "drop"]) });
export const AgentTurn = z.object({ messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(4000) })).min(1).max(30) });

export type Infer<T extends z.ZodType> = z.infer<T>;
export { z };
