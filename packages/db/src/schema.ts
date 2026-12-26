import { sqliteTable, integer, text, real, blob, uniqueIndex, index } from "drizzle-orm/sqlite-core";

const id = () => integer("id").primaryKey({ autoIncrement: true });
const createdAt = () => integer("created_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date());
const bool = (name: string, def = false) => integer(name, { mode: "boolean" }).notNull().default(def);

/* ---------- people & access ---------- */
export const users = sqliteTable("users", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").unique(),
  phone: text("phone").unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull(), // see apps/web/lib/permissions.ts
  locale: text("locale").notNull().default("en"),
  hideMoney: bool("hide_money"),
  needsReview: bool("needs_review"),
  active: bool("active", true),
  telegramChatId: text("telegram_chat_id"),
  telegramLinkCode: text("telegram_link_code"),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: integer("locked_until", { mode: "timestamp" }),
  createdAt: createdAt(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(), // sha256 of the cookie token, never the token itself
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  client: text("client").notNull().default("web"), // web | app
  deviceName: text("device_name"),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp" }),
  createdAt: createdAt(),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const auditLog = sqliteTable("audit_log", {
  id: id(),
  userId: integer("user_id"),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: integer("entity_id"),
  detail: text("detail"),
  createdAt: createdAt(),
});

/* ---------- project ---------- */
export const contacts = sqliteTable("contacts", {
  id: id(),
  name: text("name").notNull(),
  type: text("type").notNull().default("dealer"), // dealer | mastri | engineer | builder | other
  phone: text("phone"),
  gstin: text("gstin"),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const stages = sqliteTable("stages", {
  id: id(),
  position: integer("position").notNull(),
  name: text("name").notNull(),
  status: text("status").notNull().default("todo"), // todo | now | done
  progress: integer("progress").notNull().default(0),
});

export const documents = sqliteTable("documents", {
  id: id(),
  folder: text("folder").notNull(), // permits | bills | quotes | plans | designs | loan | photos | warranties
  title: text("title").notNull(),
  fileKey: text("file_key").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  room: text("room"),
  direction: text("direction"),
  tags: text("tags"),
  status: text("status").notNull().default("ok"), // ok | review | rejected
  extracted: text("extracted"), // JSON from the document reader agent
  extractError: text("extract_error"),
  text: text("text"), // what the file says or shows, written by the AI reader; searched by the chat
  linkType: text("link_type"), // bill | permit | quote | daily | issue | purchase | measurement
  linkId: integer("link_id"),
  lat: real("lat"),
  lng: real("lng"),
  takenAt: integer("taken_at", { mode: "timestamp" }),
  durationS: real("duration_s"), // videos
  versionOf: integer("version_of"), // an edited Excel sheet points at the document it was saved from
  source: text("source").notNull().default("web"), // web | app | camera | telegram
  uploadedBy: integer("uploaded_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("documents_folder_idx").on(t.folder), index("documents_link_idx").on(t.linkType, t.linkId)]);

/* ---------- money ---------- */
export const bills = sqliteTable("bills", {
  id: id(),
  contactId: integer("contact_id").notNull().references(() => contacts.id),
  billNo: text("bill_no").notNull(),
  date: text("date").notNull(), // YYYY-MM-DD
  stageId: integer("stage_id").references(() => stages.id),
  total: integer("total").notNull(), // whole rupees
  gst: integer("gst").notNull().default(0),
  paid: integer("paid").notNull().default(0),
  source: text("source").notNull().default("own"), // own | loan | family
  dueOn: text("due_on"),
  status: text("status").notNull().default("ok"), // ok | review
  documentId: integer("document_id").references(() => documents.id),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("bills_dealer_no_uq").on(t.contactId, t.billNo)]);

export const billItems = sqliteTable("bill_items", {
  id: id(),
  billId: integer("bill_id").notNull().references(() => bills.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  qty: real("qty").notNull(),
  unit: text("unit").notNull().default("nos"),
  rate: real("rate").notNull(),
  amount: integer("amount").notNull(),
});

/** One running account per dealer (khata). purchase adds to what we owe; payment / advance / return / credit_note reduce it. */
export const ledger = sqliteTable("ledger", {
  id: id(),
  contactId: integer("contact_id").notNull().references(() => contacts.id),
  date: text("date").notNull(),
  kind: text("kind").notNull(), // purchase | payment | advance | return | credit_note
  amount: integer("amount").notNull(), // always positive
  billId: integer("bill_id").references(() => bills.id, { onDelete: "set null" }),
  mode: text("mode"), // UPI | Bank | Cash
  source: text("source"), // own | loan | family (payments and advances only)
  note: text("note"),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("ledger_contact_idx").on(t.contactId)]);

export const loan = sqliteTable("loan", {
  id: id(),
  bank: text("bank").notNull(),
  sanctioned: integer("sanctioned").notNull(),
  rate: real("rate"),
  tenureYears: integer("tenure_years"),
  accountLast4: text("account_last4"),
});

export const tranches = sqliteTable("tranches", {
  id: id(),
  stage: text("stage").notNull(),
  amount: integer("amount").notNull(),
  status: text("status").notNull().default("planned"), // planned | requested | released
  releasedOn: text("released_on"),
  note: text("note"),
});

export const funding = sqliteTable("funding", {
  id: id(),
  source: text("source").notNull().unique(), // own | loan | family
  planned: integer("planned").notNull(),
});

/* ---------- site ---------- */
export const permits = sqliteTable("permits", {
  id: id(),
  name: text("name").notNull(),
  authority: text("authority"),
  refNo: text("ref_no"),
  status: text("status").notNull().default("Not started"), // Not started | Applied | Approved | Rejected
  appliedOn: text("applied_on"),
  approvedOn: text("approved_on"),
  expiresOn: text("expires_on"),
  fee: integer("fee").notNull().default(0),
  documentId: integer("document_id").references(() => documents.id),
  notes: text("notes"),
});

export const dailyLogs = sqliteTable("daily_logs", {
  id: id(),
  date: text("date").notNull(),
  stageId: integer("stage_id").references(() => stages.id),
  weather: text("weather"),
  done: text("done"),
  notDone: text("not_done"),
  planTomorrow: text("plan_tomorrow"),
  materialsUsed: text("materials_used"),
  status: text("status").notNull().default("ok"),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("daily_date_idx").on(t.date)]);

export const workers = sqliteTable("workers", {
  id: id(),
  name: text("name").notNull(),
  trade: text("trade").notNull(),
  dailyWage: integer("daily_wage").notNull().default(0),
  phone: text("phone"),
  active: bool("active", true),
});

export const attendance = sqliteTable("attendance", {
  id: id(),
  workerId: integer("worker_id").notNull().references(() => workers.id),
  date: text("date").notNull(),
  inTime: text("in_time"),
  outTime: text("out_time"),
  wage: integer("wage").notNull().default(0),
  method: text("method"), // tap | beacon | gps | qr
  lat: real("lat"),
  lng: real("lng"),
  onSite: integer("on_site", { mode: "boolean" }), // beacon seen or GPS inside the site, when the app could check
  markedBy: integer("marked_by").references(() => users.id),
}, (t) => [uniqueIndex("attendance_worker_date_uq").on(t.workerId, t.date)]);

export const issues = sqliteTable("issues", {
  id: id(),
  title: text("title").notNull(),
  details: text("details"),
  severity: text("severity").notNull().default("medium"), // high | medium | low
  status: text("status").notNull().default("open"), // open | resolved
  assignedTo: text("assigned_to"),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: createdAt(),
  resolvedAt: integer("resolved_at", { mode: "timestamp" }),
});

export const purchases = sqliteTable("purchases", {
  id: id(),
  item: text("item").notNull(),
  qty: real("qty").notNull(),
  unit: text("unit").notNull(),
  neededBy: text("needed_by"),
  dealer: text("dealer"),
  rate: real("rate"),
  status: text("status").notNull().default("requested"), // requested | approved | ordered | delivered | cancelled
  receivedQty: real("received_qty"),
  note: text("note"),
  requestedBy: integer("requested_by").references(() => users.id),
  approvedBy: integer("approved_by").references(() => users.id),
  createdAt: createdAt(),
});

export const quotes = sqliteTable("quotes", {
  id: id(),
  label: text("label").notNull(),
  contactName: text("contact_name"),
  date: text("date"),
  type: text("type").notNull().default("turnkey"), // turnkey | labour
  total: integer("total").notNull().default(0),
  areaSft: integer("area_sft").notNull().default(0),
  notes: text("notes"),
  documentId: integer("document_id").references(() => documents.id),
  createdAt: createdAt(),
});

export const quoteItems = sqliteTable("quote_items", {
  id: id(),
  quoteId: integer("quote_id").notNull().references(() => quotes.id, { onDelete: "cascade" }),
  code: text("code"),
  category: text("category").notNull(),
  item: text("item").notNull(),
  target: text("target"),
  spec: text("spec"),
  status: text("status").notNull().default("inc"), // inc | part | exc
  note: text("note"),
}, (t) => [index("quote_items_quote_idx").on(t.quoteId)]);

/* ---------- AI ---------- */
/** A conversation with the AI helper. Only the person who had it can open it. */
export const chats = sqliteTable("chats", {
  id: id(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(), // web | app | telegram
  title: text("title").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date()),
  createdAt: createdAt(),
}, (t) => [index("chats_user_idx").on(t.userId, t.updatedAt)]);

export const chatMessages = sqliteTable("chat_messages", {
  id: id(),
  chatId: integer("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  role: text("role").notNull(), // user | assistant
  text: text("text").notNull(),
  meta: text("meta"), // JSON: files sent, agents asked, sources used, drafts shown
  createdAt: createdAt(),
}, (t) => [index("chat_messages_chat_idx").on(t.chatId)]);

/** Something the chat understood but nobody has confirmed yet. It reaches the real tables only when a person taps Save. */
export const drafts = sqliteTable("drafts", {
  id: id(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: integer("chat_id").references(() => chats.id, { onDelete: "set null" }),
  kind: text("kind").notNull(), // see apps/web/lib/drafts.ts
  data: text("data").notNull(), // JSON
  documentId: integer("document_id").references(() => documents.id),
  status: text("status").notNull().default("open"), // open | saving | saved | dropped
  resultId: integer("result_id"),
  createdAt: createdAt(),
}, (t) => [index("drafts_status_idx").on(t.status)]);

/** Text the chat can search by meaning. Rebuilt from the real records at any time (lib/memory.ts), except notes, which live here. */
export const memory = sqliteTable("memory", {
  id: id(),
  source: text("source").notNull(), // doc | daily | issue | note
  refId: integer("ref_id").notNull(), // row in the source table; for notes, who wrote it
  part: integer("part").notNull().default(0), // long papers are split
  text: text("text").notNull(),
  perm: text("perm").notNull(), // who may find it: a permission from packages/shared
  model: text("model"), // embedding model; null = not embedded yet
  embedding: blob("embedding", { mode: "buffer" }), // little-endian float32, read by libSQL's vector_distance_cos
  createdAt: createdAt(),
}, (t) => [index("memory_source_idx").on(t.source, t.refId)]);

export const agentRuns = sqliteTable("agent_runs", {
  id: id(),
  userId: integer("user_id").references(() => users.id),
  agent: text("agent").notNull(),
  input: text("input"),
  output: text("output"),
  tools: text("tools"),
  tokens: integer("tokens").notNull().default(0),
  cost: real("cost").notNull().default(0), // USD as reported by OpenRouter
  error: text("error"),
  createdAt: createdAt(),
});

/* ---------- design studio (public /design). Append-only: nothing here is updated or deleted, a change is a new row. ---------- */
export const designVersions = sqliteTable("design_versions", {
  id: id(),
  roomId: text("room_id").notNull(), // id from apps/web/lib/design/layout.json
  version: integer("version").notNull(),
  status: text("status").notNull().default("saved"), // saved | proposal (AI suggestion, not applied)
  spec: text("spec").notNull(), // JSON, see apps/web/lib/design/spec.ts
  note: text("note"),
  author: text("author").notNull(),
  basedOn: integer("based_on"), // version id this was restored / applied from
  ip: text("ip"), // hashed, for rate limits only
  createdAt: createdAt(),
}, (t) => [uniqueIndex("design_versions_room_version").on(t.roomId, t.version)]);

export const designAssets = sqliteTable("design_assets", {
  id: id(),
  kind: text("kind").notNull(), // tile | marble | paint | palette | inspiration
  name: text("name").notNull(),
  color: text("color"), // main colour (#RRGGBB); for photos, the average colour
  fileKey: text("file_key"),
  data: text("data"), // JSON: palette colours, tile size, notes
  author: text("author").notNull(),
  ip: text("ip"),
  createdAt: createdAt(),
});

export const designMessages = sqliteTable("design_messages", {
  id: id(),
  thread: text("thread").notNull(), // room id, or "house"
  role: text("role").notNull(), // user | assistant | review
  text: text("text").notNull(),
  meta: text("meta"), // JSON: tools used, proposals made
  author: text("author"),
  ip: text("ip"),
  tokens: integer("tokens").notNull().default(0),
  cost: real("cost").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("design_messages_thread_idx").on(t.thread)]);

/* ---------- 3D house planner (public /planner, Pascal editor). Append-only: every save or AI change is a new version. ---------- */
export const plannerVersions = sqliteTable("planner_versions", {
  id: id(),
  version: integer("version").notNull().unique(),
  scene: text("scene").notNull(), // JSON: Pascal scene graph (nodes, rootNodeIds, materials, collections)
  source: text("source").notNull(), // drawing | editor | ai | restore
  note: text("note"),
  author: text("author").notNull(),
  basedOn: integer("based_on"), // version this was restored from
  ip: text("ip"), // hashed, for rate limits only
  tokens: integer("tokens").notNull().default(0),
  cost: real("cost").notNull().default(0),
  createdAt: createdAt(),
});

/* ---------- mobile app, push, uploads ---------- */
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: id(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // expo | webpush | fcm
  endpoint: text("endpoint").notNull().unique(), // Expo push token, Web Push endpoint URL, or Firebase token / installation ID
  keys: text("keys"), // JSON { p256dh, auth } for Web Push
  deviceName: text("device_name"),
  lastOkAt: integer("last_ok_at", { mode: "timestamp" }),
  remindersAt: integer("reminders_at", { mode: "timestamp_ms" }), // phones: rings its owner's reminders itself, as they were at this moment
  createdAt: createdAt(),
});

/** A person's own reminder. Either a time (dueAt), or a place their phone watches (place, lat, lng, on). */
export const reminders = sqliteTable("reminders", {
  id: id(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  dueAt: integer("due_at", { mode: "timestamp_ms" }),
  place: text("place"),
  lat: real("lat"),
  lng: real("lng"),
  on: text("on_what", { enum: ["arrive", "leave"] }),
  doneAt: integer("done_at", { mode: "timestamp_ms" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: createdAt(),
}, (t) => [index("reminders_user_idx").on(t.userId), index("reminders_due_idx").on(t.dueAt)]);

/** One row per alert per person, written before sending, so a retried cron never sends the same alert twice. */
export const notificationLog = sqliteTable("notification_log", {
  id: id(),
  userId: integer("user_id").notNull(),
  kind: text("kind").notNull(), // evening | issue | purchase | review | device | permit | reminder
  ref: text("ref").notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("notification_log_uq").on(t.userId, t.kind, t.ref)]);

/** Result of a write the app sent with an Idempotency-Key, so an offline retry gets the first answer instead of a second row. */
export const idempotencyKeys = sqliteTable("idempotency_keys", {
  key: text("key").notNull(),
  userId: integer("user_id").notNull(),
  status: integer("status").notNull(),
  response: text("response").notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("idempotency_keys_uq").on(t.userId, t.key)]);

/** A signed upload the server handed out. /uploads/complete only accepts keys listed here. */
export const uploadIntents = sqliteTable("upload_intents", {
  key: text("key").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  folder: text("folder").notNull(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  documentId: integer("document_id"),
  createdAt: createdAt(),
});

export const measurements = sqliteTable("measurements", {
  id: id(),
  room: text("room"),
  label: text("label").notNull(),
  valueMm: integer("value_mm").notNull(),
  method: text("method").notNull().default("tape"), // tape | ar | laser
  note: text("note"),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: createdAt(),
});

/* ---------- site devices (ESP32 boards, camera) ---------- */
export const siteDevices = sqliteTable("site_devices", {
  id: id(),
  kind: text("kind").notNull(), // esp32 | beacon | camera
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull().unique(), // sha256 of the device key; the key itself lives only on the board
  status: text("status").notNull().default("new"), // new | up | down | off
  camera: text("camera"), // up | down, as the watcher last saw it
  lastSeenAt: integer("last_seen_at", { mode: "timestamp" }),
  meta: text("meta"), // JSON: uptime, rssi
  createdAt: createdAt(),
});

export const deviceEvents = sqliteTable("device_events", {
  id: id(),
  deviceId: integer("device_id").notNull().references(() => siteDevices.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // boot | down | up | camera_down | camera_up
  detail: text("detail"),
  createdAt: createdAt(),
}, (t) => [index("device_events_device_idx").on(t.deviceId)]);
