import { Alert, Platform } from "react-native";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import Storage from "expo-sqlite/kv-store";
import { PLACE_RADIUS_M, crossing, fmtWhen, metres, type Infer, type ReminderInput, type Side, type Spot } from "@site/shared";
import { api, ApiError } from "./api";
import { here } from "./capture";
import { pending } from "./outbox";
import { askAlerts, pushToken } from "./push";

/**
 * The phone rings its owner's reminders itself, so they work with no signal: times are handed to the system as scheduled alerts,
 * places as watched regions. syncReminders() makes the phone match the server and tells it so, or the server would push them too.
 */
export type Reminder = { id: number; title: string; dueAt: string | null; place: string | null; lat: number | null; lng: number | null; on: "arrive" | "leave" | null; doneAt: string | null; updatedAt: string };
type List = { now: string; site: Spot | null; open: Reminder[]; done: Reminder[] };

const PLACES = "reminder-places";
const read = <V,>(key: string): V | null => { const s = Storage.getItemSync(key); return s ? JSON.parse(s) : null; };
const write = (key: string, v: unknown) => Storage.setItemSync(key, JSON.stringify(v));

/** Added with no signal and still in the outbox: shown and rung like the rest. The minus keeps their ids apart. */
const waiting = (): Reminder[] => pending().filter((p) => p.job.request?.path === "/reminders").map((p) => {
  const r = p.job.request!.body as Infer<typeof ReminderInput>;
  return { id: -p.id, title: r.title, dueAt: r.dueAt ?? null, place: r.place?.name ?? null, lat: r.place?.lat ?? null, lng: r.place?.lng ?? null, on: r.place?.on ?? null, doneAt: null, updatedAt: new Date(p.createdAt).toISOString() };
});

const ring = (r: Reminder, trigger: Notifications.NotificationTriggerInput) => Notifications.scheduleNotificationAsync({
  identifier: `reminder-${r.id}`, trigger, content: { title: `⏰ ${r.title}`, body: r.dueAt ? fmtWhen(new Date(r.dueAt)) : `📍 ${r.place}`, sound: true, data: { url: "/app/reminders" } } });

/** An edited reminder is a new one to watch, so it can ring again. */
const placeKey = (r: Reminder) => `${r.id}:${r.updatedAt}`;
type Sides = Record<string, Side | "rang">;

TaskManager.defineTask<{ eventType: Location.GeofencingEventType; region: Location.LocationRegion }>(PLACES, async ({ data, error }) => {
  const key = data?.region?.identifier;
  const r = !error && [...waiting(), ...(read<List>("reminders")?.open ?? [])].find((x) => placeKey(x) === key);
  if (!key || !r || !r.on) return;
  const sides = read<Sides>("sides") ?? {};
  const { rings, next } = crossing(sides[key], data.eventType === Location.GeofencingEventType.Enter ? "in" : "out", r.on);
  write("sides", { ...sides, [key]: next });
  if (rings) await ring(r, Platform.OS === "android" ? { channelId: "default" } : null);
});

async function scheduleTimes(open: Reminder[]) {
  const want = open.filter((r) => r.dueAt && new Date(r.dueAt).getTime() > Date.now());
  const have = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(have.filter((n) => !want.some((r) => n.identifier === `reminder-${r.id}`)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
  for (const r of want) await ring(r, { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(r.dueAt!), channelId: "default" }); // same identifier: replaces the old one
}

async function stopPlaces() {
  if (await TaskManager.isTaskRegisteredAsync(PLACES)) await Location.stopGeofencingAsync(PLACES).catch(() => {}); // Android refuses once the permission is gone; nothing is watched then
}

/** False when places can't be watched because location is not allowed all the time. */
async function watchPlaces(open: Reminder[]) {
  const places = open.filter((r) => r.place);
  if (!places.length) { await stopPlaces(); return true; }
  if (!(await Location.getBackgroundPermissionsAsync()).granted) return false;
  const known = read<Sides>("sides") ?? {};
  const pos = places.some((r) => !known[placeKey(r)]) ? await here() : null;
  const latest = read<Sides>("sides") ?? {}; // the task may have written while we waited for the location
  const sides: Sides = {};
  for (const r of places) {
    const side = latest[placeKey(r)] ?? (pos ? (metres(pos, { lat: r.lat!, lng: r.lng! }) <= PLACE_RADIUS_M ? "in" : "out") : null);
    if (side) sides[placeKey(r)] = side;
  }
  write("sides", sides);
  const left = places.filter((r) => sides[placeKey(r)] !== "rang");
  if (left.length) await Location.startGeofencingAsync(PLACES, left.map((r) => ({ identifier: placeKey(r), latitude: r.lat!, longitude: r.lng!, radius: PLACE_RADIUS_M })));
  else await stopPlaces();
  return true;
}

let last: Promise<unknown> = Promise.resolve();
/** One at a time, so a sync and a sign-out never undo each other. */
function inTurn<V>(f: () => Promise<V>) { const p = last.then(f, f); last = p.catch(() => {}); return p; }

/** Get the list (the last known one when offline) and make the phone ring for it. */
export const syncReminders = () => inTurn(async () => {
  let list: List, fresh = true;
  try { list = await api<List>("/reminders"); write("reminders", list); }
  catch (e) {
    const old = read<List>("reminders") ?? { now: "", site: null, open: [], done: [] };
    if (!(e instanceof ApiError) || e.permanent) throw e;
    list = old; fresh = false;
  }
  const open = [...waiting(), ...list.open];
  const alerts = !open.length || (await askAlerts());
  await scheduleTimes(open);
  const places = await watchPlaces(open);
  const token = pushToken();
  if (fresh && token) await api("/push/subscribe", { method: "PATCH", body: { endpoint: token, remindersAt: list.now } }).catch(() => {});
  return { ...list, open, alerts, places };
});

/** Signed out: nothing of this person's may ring on this phone any more. */
export const clearReminders = () => inTurn(async () => {
  Storage.removeItemSync("reminders"); Storage.removeItemSync("sides");
  await Notifications.cancelAllScheduledNotificationsAsync();
  await stopPlaces();
});

/** Arriving and leaving are noticed with the app closed, which needs location "Always". */
export async function allowPlaces() {
  return (await Location.requestForegroundPermissionsAsync()).granted && (await Location.requestBackgroundPermissionsAsync()).granted;
}

/** Android 14+ rings scheduled alerts late (when the phone next wakes) until the person allows exact alarms. Asked once. */
export async function offerExact(t: (s: string) => string) {
  if (Platform.OS !== "android" || Storage.getItemSync("askedExact") || (await Notifications.getExactAlarmPermissionsAsync()).granted) return;
  Storage.setItemSync("askedExact", "1");
  Alert.alert(t("Ring exactly on time?"), t("Allow “Alarms & reminders” for this app, or reminders can come some minutes late."),
    [{ text: t("Not now") }, { text: t("Allow"), onPress: () => void Notifications.requestExactAlarmPermissionsAsync().catch(() => {}) }]);
}
