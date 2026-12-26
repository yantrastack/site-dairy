import { useState } from "react";
import { Alert, Linking, Platform, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { Stack } from "expo-router";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { ReminderInput, fmtWhen, type Spot } from "@site/shared";
import { api } from "../lib/api";
import { here } from "../lib/capture";
import { enqueue } from "../lib/outbox";
import { allowPlaces, offerExact, syncReminders, type Reminder } from "../lib/reminders";
import { useSession } from "../lib/session";
import { Btn, Card, Chip, Choice, Empty, Err, Field, H, Loading, Screen, T } from "../ui";

const TZ = "Asia/Kolkata"; // times are India time everywhere in the app, also on a relative's phone abroad
const nextHour = () => { const d = new Date(Date.now() + 36e5); d.setMinutes(0, 0, 0); return d; };

/** Date and time: one wheel on iPhone, two system dialogs on Android. */
function When({ value, onChange, t }: { value: Date; onChange: (d: Date) => void; t: (s: string) => string }) {
  if (Platform.OS === "ios") return <View style={{ alignItems: "flex-start" }}><DateTimePicker value={value} mode="datetime" minimumDate={new Date()} timeZoneName={TZ} onValueChange={(_, d) => onChange(d)} accessibilityLabel={t("Date and time")} /></View>;
  const open = (mode: "date" | "time") => DateTimePickerAndroid.open({ value, mode, timeZoneName: TZ, ...(mode === "date" && { minimumDate: new Date() }), onValueChange: (_, d) => onChange(d) });
  return <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}><T bold>{fmtWhen(value)}</T><Btn small kind="plain" label={t("Date")} onPress={() => open("date")} /><Btn small kind="plain" label={t("Time")} onPress={() => open("time")} /></View>;
}

export default function Reminders() {
  const { t, me } = useSession();
  const q = useQuery({ queryKey: ["reminders", me?.id], queryFn: syncReminders });
  const [edit, setEdit] = useState<Reminder | null>(null);
  const [title, setTitle] = useState(""), [kind, setKind] = useState<"time" | "place">("time");
  const [when, setWhen] = useState(nextHour);
  const [on, setOn] = useState<"arrive" | "leave">("arrive"), [place, setPlace] = useState(""), [spot, setSpot] = useState<Spot | null>(null);
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);

  // Places to pick again: the site (set by the owner on the web), then every place used before.
  const site = q.data?.site;
  const spots = new Map<string, Spot>(site ? [[t("Site"), site]] : []);
  for (const r of [...(q.data?.open ?? []), ...(q.data?.done ?? [])]) if (r.place && !spots.has(r.place) && !(r.lat === site?.lat && r.lng === site?.lng)) spots.set(r.place, { lat: r.lat!, lng: r.lng! });

  function fill(r: Reminder | null) {
    setEdit(r); setErr(null); setTitle(r?.title ?? ""); setKind(r?.place ? "place" : "time"); setWhen(r?.dueAt ? new Date(r.dueAt) : nextHour());
    setOn(r?.on ?? "arrive"); setPlace(r?.place ?? ""); setSpot(r?.place ? { lat: r.lat!, lng: r.lng! } : null);
  }
  async function useHere() {
    setBusy(true);
    const pos = await here();
    setBusy(false);
    if (!pos) return setErr("Can't find where you are. Turn on location for this app.");
    setSpot(pos); setErr(null);
  }
  async function save() {
    if (kind === "time" && when <= new Date()) return setErr("Choose a time that is still to come.");
    if (kind === "place" && (!spot || !place.trim())) return setErr("Choose a place and give it a name.");
    const r = ReminderInput.safeParse({ title, ...(kind === "time" ? { dueAt: when.toISOString() } : { place: { ...spot, name: place, on } }) });
    if (!r.success) return setErr("Write what to remind you about.");
    if (kind === "place") await allowPlaces(); // when refused it is still saved; the screen says what to allow
    else await offerExact(t);
    if (!edit) enqueue({ label: `${t("Reminder")}: ${r.data.title}`, request: { method: "POST", path: "/reminders", body: r.data }, files: [] });
    else if (!(await send("PATCH", edit, r.data))) return;
    fill(null);
  }
  async function send(method: "PATCH" | "DELETE", r: Reminder, body?: object) {
    try { await api(`/reminders/${r.id}`, { method, body }); await q.refetch(); return true; }
    catch (e) { Alert.alert(t("Not saved"), (e as Error).message); return false; }
  }
  const remove = (r: Reminder) => Alert.alert(t("Delete this reminder?"), r.title, [{ text: t("Cancel") }, { text: t("Delete"), style: "destructive", onPress: () => { if (edit?.id === r.id) fill(null); void send("DELETE", r); } }]);

  const item = (r: Reminder) => {
    const late = !r.doneAt && !!r.dueAt && new Date(r.dueAt) < new Date();
    return (
      <Card key={r.id}>
        <T bold>{r.title}</T>
        <T mute>{r.dueAt ? fmtWhen(new Date(r.dueAt)) : `${t(r.on === "leave" ? "When I leave" : "When I reach")}: ${r.place}`}</T>
        {late && <Chip label={t("time is over")} tone="bad" />}
        {r.id < 0 ? <Chip label={t("Not sent yet, but it will ring")} tone="wait" /> : <View style={{ flexDirection: "row", gap: 8 }}>
          <Btn small kind="plain" label={t(r.doneAt ? "Reopen" : "Done")} onPress={() => void send("PATCH", r, { done: !r.doneAt })} />
          {!r.doneAt && <Btn small kind="plain" label={t("Edit")} onPress={() => fill(r)} />}
          <Btn small kind="plain" label={t("Delete")} onPress={() => remove(r)} />
        </View>}
      </Card>);
  };
  return (
    <Screen key={edit?.id} refreshing={q.isRefetching} onRefresh={q.refetch}>{/* key: Edit starts again at the top, where the form is */}
      <Stack.Screen options={{ title: t("Reminders") }} />
      {q.data && (!q.data.alerts || !q.data.places) && <Card>
        <T bold>{t(q.data.alerts ? "Place reminders are off: set location to “Always” for this app." : "Reminders can't ring: allow notifications for this app.")}</T>
        <Btn small kind="plain" label={t("Open phone settings")} onPress={() => void Linking.openSettings()} />
      </Card>}
      <Card>
        <H>{t(edit ? "Edit reminder" : "Add a reminder")}</H>
        <Field label={t("Remind me to")} value={title} onChangeText={setTitle} placeholder={t("e.g. Water the slab")} maxLength={200} />
        <Choice value={kind} options={[["time", t("At a time")], ["place", t("At a place")]]} onChange={setKind} />
        {kind === "time" ? <When value={when} onChange={setWhen} t={t} /> : <>
          <Choice value={on} options={[["arrive", t("When I reach")], ["leave", t("When I leave")]]} onChange={setOn} />
          {spots.size > 0 && <Choice value={spot ? place : ""} options={[...spots.keys()].map((n) => [n, n])} onChange={(n) => { setPlace(n); setSpot(spots.get(n)!); }} />}
          <Field label={t("Place name")} value={place} onChangeText={setPlace} maxLength={80} />
          <Btn kind="plain" label={`📍 ${t(spot ? "Location set. Use where I am now instead" : "Use where I am now")}`} onPress={useHere} busy={busy} />
        </>}
        <Err error={err && t(err)} />
        <Btn label={t("Save")} onPress={save} disabled={!title.trim()} />
        {edit && <Btn kind="plain" label={t("Cancel")} onPress={() => fill(null)} />}
      </Card>
      <Err error={q.error} />
      {q.isLoading && <Loading />}
      {q.data?.open.map(item)}
      {q.data && !q.data.open.length && <Empty>{t("No reminders yet.")}</Empty>}
      {!!q.data?.done.length && <><H>{t("Done")}</H>{q.data.done.map(item)}</>}
    </Screen>
  );
}
