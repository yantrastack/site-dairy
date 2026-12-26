import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { Reminder } from "@site/db";
import { ReminderInput, fmtWhen, nowTime, today } from "@site/shared";
import { ctx, str } from "@/lib/ctx";
import { requireUser } from "@/lib/auth";
import { addReminder, deleteReminder, editReminder, listReminders, setReminderDone } from "@/lib/reminders";
import { SaveError } from "@/lib/save";
import { formError } from "@/lib/api";
import { AppBar } from "@/components/appbar";
import { Icon } from "@/components/icons";
import { Submit } from "@/components/submit";

const fail = (msg: string, id: number): never => redirect(`/app/reminders?error=${encodeURIComponent(msg)}${id ? `&edit=${id}` : ""}`);

async function save(fd: FormData) {
  "use server";
  const user = await requireUser(), id = Number(fd.get("id")) || 0, when = str(fd, "when");
  // A place is chosen on the phone; here only its words can be changed. Times are India time, like everywhere in the app.
  const r = ReminderInput.safeParse({ title: str(fd, "title"), ...(fd.has("place") ? { place: JSON.parse(str(fd, "place")) } : { dueAt: when && `${when}:00+05:30` }) });
  if (!r.success) return fail(when || fd.has("place") ? formError(r.error) : "Choose a date and time.", id);
  if (r.data.dueAt && new Date(r.data.dueAt) <= new Date()) fail("Choose a time that is still to come.", id);
  try { await (id ? editReminder(user, id, r.data) : addReminder(user, r.data)); }
  catch (e) { if (e instanceof SaveError) fail(e.message, id); throw e; }
  revalidatePath("/app/reminders");
  redirect("/app/reminders?saved=1");
}

async function act(fd: FormData) {
  "use server";
  const user = await requireUser(), id = Number(fd.get("id")), what = str(fd, "what");
  try { await (what === "delete" ? deleteReminder(user, id) : setReminderDone(user, id, what === "done")); }
  catch (e) { if (e instanceof SaveError) fail(e.message, 0); throw e; }
  revalidatePath("/app/reminders");
  redirect("/app/reminders");
}

export default async function Reminders({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; edit?: string }> }) {
  const { user, t, locale } = await ctx();
  const sp = await searchParams;
  const { now, open, done } = await listReminders(user);
  const edit = open.find((r) => r.id === Number(sp.edit));
  const row = (r: Reminder) => {
    const late = !r.doneAt && !!r.dueAt && r.dueAt < now;
    return (
      <div key={r.id} className="row" style={{ flexWrap: "wrap" }}>
        <span className={`ico ${r.doneAt ? "ok" : late ? "bad" : "wait"}`}><Icon name={r.doneAt ? "check" : r.place ? "globe" : "clock"} /></span>
        <div className="main" style={{ minWidth: 130 }}><div className="t">{r.title}</div>
          <div className="m">{r.dueAt ? fmtWhen(r.dueAt) : `${t(r.on === "leave" ? "When I leave" : "When I reach")}: ${r.place}`}{late && `, ${t("time is over")}`}</div></div>
        <form action={act} style={{ display: "flex", gap: 6 }}><input type="hidden" name="id" value={r.id} />
          {!r.doneAt && <Link className="btn sm" href={`/app/reminders?edit=${r.id}`}>{t("Edit")}</Link>}
          <Submit className="btn sm" pending="…" name="what" value={r.doneAt ? "open" : "done"}>{t(r.doneAt ? "Reopen" : "Done")}</Submit>
          {r.doneAt && <Submit className="btn sm danger" pending="…" name="what" value="delete">{t("Delete")}</Submit>}
        </form>
      </div>);
  };
  return (<>
    <AppBar title={t("Reminders")} locale={locale} />
    <main className="stack">
      {sp.saved && <div className="okmsg" role="status">{t("Reminder saved.")}</div>}
      <details key={edit?.id ?? "new"} className="card" id="new" open={!!edit || !!sp.error || !open.length}><summary>{t(edit ? "Edit reminder" : "Add a reminder")}</summary>
        <form action={save} className="form">
          {sp.error && <div className="err" role="alert">{t(sp.error)}</div>}
          {edit && <input type="hidden" name="id" value={edit.id} />}
          <div><label htmlFor="title">{t("Remind me to")}</label><input id="title" name="title" required maxLength={200} defaultValue={edit?.title} placeholder={t("e.g. Water the slab")} /></div>
          {edit?.place ? <input type="hidden" name="place" value={JSON.stringify({ name: edit.place, lat: edit.lat, lng: edit.lng, on: edit.on })} />
            : <div><label htmlFor="when">{t("Date and time")}</label><input id="when" name="when" type="datetime-local" required min={`${today()}T${nowTime()}`} defaultValue={edit?.dueAt ? `${today(edit.dueAt)}T${nowTime(edit.dueAt)}` : undefined} /></div>}
          <Submit>{t("Save")}</Submit>
        </form>
        {edit && <form action={act} style={{ display: "flex", gap: 8, marginTop: 10 }}><input type="hidden" name="id" value={edit.id} />
          <Link className="btn sm" href="/app/reminders">{t("Cancel")}</Link><Submit className="btn sm danger" pending="…" name="what" value="delete">{t("Delete")}</Submit></form>}
      </details>
      <div className="list">{open.map(row)}{!open.length && <div className="empty">{t("No reminders yet.")}</div>}</div>
      <p className="note" style={{ margin: 0 }}>{t("Rings in the phone app, and in browsers where alerts are on.")} <Link className="more-link" href="/app/more">{t("More")}</Link></p>
      {done.length > 0 && <><div className="sec-h" style={{ marginTop: 12 }}><h2>{t("Done")}</h2></div><div className="list">{done.map(row)}</div></>}
    </main>
  </>);
}
