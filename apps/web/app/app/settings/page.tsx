import Link from "next/link";
import { db, users, agentRuns, sessions, siteDevices, asc, desc, eq, gte, sql } from "@site/db";
import { fmtWhen } from "@site/shared";
import { listModels } from "@site/ai";
import { ctx } from "@/lib/ctx";
import { getAI, getSetting, mask, DEFAULT_MODELS } from "@/lib/settings";
import { ROLES } from "@site/shared";
import { AppBar } from "@/components/appbar";
import { Submit } from "@/components/submit";
import { saveAI, saveTelegram, saveProject, addUser, updateUser, setDevice, signOutPhone } from "./actions";
import { DeviceForm } from "./device-form";

export default async function Settings({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { t, locale, user: me } = await ctx("settings");
  const sp = await searchParams;
  const [devices, phones] = await Promise.all([db.select().from(siteDevices),
    db.select({ id: sessions.id, device: sessions.deviceName, seen: sessions.lastSeenAt, name: users.name }).from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(eq(sessions.client, "app")).orderBy(desc(sessions.lastSeenAt))]);
  const [ai, rawKey, web, tgUser, start, site, people, models, usage] = await Promise.all([
    getAI(), getSetting("openrouter_key"), getSetting("web_search"), getSetting("telegram_username"), getSetting("start_date"), getSetting("site_location"),
    db.select().from(users).orderBy(asc(users.id)), listModels().catch(() => []),
    db.select({ runs: sql<number>`count(*)`, cost: sql<number>`coalesce(sum(${agentRuns.cost}),0)` }).from(agentRuns).where(gte(agentRuns.createdAt, new Date(Date.now() - 30 * 864e5))).get(),
  ]);
  const vision = models.filter((m) => m.inputs.includes("image"));
  const audio = models.filter((m) => m.inputs.includes("audio"));
  const msg = sp.ok ? <div className="okmsg" role="status">{sp.ok}</div> : sp.error ? <div className="err" role="alert">{sp.error}</div> : null;
  return (<>
    <AppBar title={t("Settings")} locale={locale} />
    <main className="stack">
      {msg}
      <section className="card stack" id="ai">
        <h2 style={{ fontSize: 19 }}>AI</h2>
        <p className="note" style={{ margin: 0 }}>One key from openrouter.ai runs the helper, the file reader and voice notes. This month: ${ai.spent.toFixed(2)} of ${ai.limit}. Last 30 days: {usage?.runs ?? 0} AI calls, ${Number(usage?.cost ?? 0).toFixed(2)}.</p>
        <form action={saveAI} className="form">
          <div><label htmlFor="key">API key {rawKey ? `(saved ${mask(rawKey)})` : process.env.OPENROUTER_API_KEY ? "(from environment)" : "(not set)"}</label>
            <input id="key" name="openrouter_key" type="password" autoComplete="off" placeholder={rawKey ? "Leave empty to keep" : "sk-or-…"} /></div>
          {rawKey && <label className="check-row"><input type="checkbox" name="clear_key" value="1" /> Remove saved key</label>}
          <div><label htmlFor="al">Monthly limit in US dollars (AI stops when it is reached)</label><input id="al" name="ai_limit" inputMode="decimal" defaultValue={ai.limit} /></div>
          <div><label htmlFor="mc">Main helper model (talks to you)</label><input id="mc" name="model_chat" list="m-all" defaultValue={ai.chat} placeholder={DEFAULT_MODELS.chat} /></div>
          <div><label htmlFor="mh">Specialists model (looks things up)</label><input id="mh" name="model_helper" list="m-all" defaultValue={ai.helper} placeholder={DEFAULT_MODELS.helper} /></div>
          <div><label htmlFor="mv">Reading model (bills, papers, photos; must read images)</label><input id="mv" name="model_vision" list="m-vision" defaultValue={ai.vision} placeholder={DEFAULT_MODELS.vision} /></div>
          <div><label htmlFor="mv2">Second reading model (plans, and bills that fail the checks)</label><input id="mv2" name="model_vision2" list="m-vision" defaultValue={ai.vision2} placeholder={DEFAULT_MODELS.vision2} /></div>
          <div><label htmlFor="ms">Voice model (Telugu voice notes; must take audio)</label><input id="ms" name="model_speech" list="m-audio" defaultValue={ai.speech} placeholder={DEFAULT_MODELS.speech} /></div>
          <details><summary>Use another AI server</summary>
            <div className="stack" style={{ marginTop: 10 }}>
              <p className="note" style={{ margin: 0 }}>For open models on your own computer, e.g. Ollama at http://localhost:11434/v1. Works only when BuildDiary runs on that computer. Then type that server’s model names above. Leave empty for OpenRouter.</p>
              <div><label htmlFor="au">AI address</label><input id="au" name="ai_url" inputMode="url" defaultValue={ai.url ?? ""} placeholder="http://localhost:11434/v1" /></div>
              <div><label htmlFor="me">Search model (embeddings)</label><input id="me" name="model_embed" defaultValue={ai.embed} placeholder={DEFAULT_MODELS.embed} /></div>
            </div></details>
          <datalist id="m-all">{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist>
          <datalist id="m-vision">{vision.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist>
          <datalist id="m-audio">{audio.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist>
          <label className="check-row"><input type="checkbox" name="web_search" value="1" defaultChecked={web === "1"} /> Let the helper search the web for market prices (costs a little more)</label>
          <Submit className="btn blue">{t("Save")}</Submit>
        </form>
      </section>

      <section className="card stack" id="telegram">
        <h2 style={{ fontSize: 19 }}>Telegram bot</h2>
        <p className="note" style={{ margin: 0 }}>{tgUser ? <>Connected to <b>@{tgUser}</b>. Each person links their own chat from More → Connect Telegram.</> : "Create a bot with @BotFather, paste its token here. Works once the app is on https (after deploy)."}</p>
        <form action={saveTelegram} className="form">
          <div><label htmlFor="tt">Bot token</label><input id="tt" name="telegram_token" type="password" autoComplete="off" placeholder="123456:ABC…" /></div>
          <Submit className="btn blue" pending="Connecting…">{tgUser ? "Reconnect" : "Connect"}</Submit>
        </form>
      </section>

      <Link href="/app/settings/theme" className="card row" style={{ textDecoration: "none" }}><div className="main"><div className="t">Theme</div><div className="m">Colors, font and corners for the website and the app</div></div><span className="more-link">Change</span></Link>

      <section className="card stack" id="project">
        <h2 style={{ fontSize: 19 }}>Project</h2>
        <form action={saveProject} className="form">
          <div><label htmlFor="sd">Work started on (for “Day 18”)</label><input id="sd" name="start_date" type="date" defaultValue={start ?? ""} /></div>
          <div><label htmlFor="sl">{t("Site location (for phone reminders “when I reach the site”)")}</label><input id="sl" name="site_location" defaultValue={site ?? ""} placeholder="17.97840, 79.59410" />
            <p className="note" style={{ margin: "4px 0 0" }}>{t("In Google Maps, press and hold on the site, then copy the two numbers.")}</p></div>
          <Submit className="btn">{t("Save")}</Submit>
        </form>
        <Link href="/app/stages" className="more-link">Edit stages and progress</Link>
      </section>

      <section className="card stack" id="devices">
        <h2>Site devices</h2>
        <p className="note">ESP32 boards at site: the watcher sends a heartbeat every minute (power and internet) and camera snapshots; the beacon proves people are on site. Firmware is in <code>apps/firmware</code>.</p>
        {devices.map((d) => (
          <form key={d.id} action={setDevice} className="row"><input type="hidden" name="id" value={d.id} />
            <div className="main"><div className="t">{d.name}</div><div className="m">{d.kind}, {d.status}{d.lastSeenAt ? `, last heard ${fmtWhen(d.lastSeenAt)}` : ""}</div></div>
            <button className="btn sm" name="off" value={d.status === "off" ? "0" : "1"}>{d.status === "off" ? "Turn on" : "Turn off"}</button>
            <button className="btn sm danger" name="delete" value="1">Delete</button>
          </form>))}
        <DeviceForm />
      </section>
      <section className="card stack" id="phones">
        <h2>Phones signed in</h2>
        {phones.map((p) => (
          <form key={p.id} action={signOutPhone} className="row"><input type="hidden" name="sid" value={p.id} />
            <div className="main"><div className="t">{p.name}</div><div className="m">{p.device ?? "Phone"}{p.seen ? `, last used ${fmtWhen(p.seen)}` : ""}</div></div>
            <button className="btn sm danger">Sign out</button>
          </form>))}
        {!phones.length && <div className="empty">No phones signed in to the app yet.</div>}
      </section>
      <section className="stack" id="people">
        <h2 style={{ fontSize: 19, margin: "8px 2px 0" }}>People & access</h2>
        <p className="note" style={{ margin: 0 }}>Roles are a starting point. Hide money: no ₹ anywhere for that person. Needs review: their uploads wait in the inbox.</p>
        {people.map((u) => (
          <details key={u.id} className="card">
            <summary><span>{u.name}<br /><span className="chip c-blue">{ROLES[u.role as keyof typeof ROLES] ?? u.role}</span> {!u.active && <span className="chip c-mute">Off</span>} {u.hideMoney && <span className="chip c-mute">No ₹</span>} {u.telegramChatId && <span className="chip c-ok">Telegram</span>}</span></summary>
            <form action={updateUser} className="form"><input type="hidden" name="id" value={u.id} />
              <p className="note" style={{ margin: 0 }}>Signs in with {u.phone ?? u.email}{u.id === me.id ? " (you)" : ""}</p>
              <div className="two"><div><label htmlFor={`r${u.id}`}>Role</label><select id={`r${u.id}`} name="role" defaultValue={u.role}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
                <div><label htmlFor={`a${u.id}`}>Access</label><select id={`a${u.id}`} name="active" defaultValue={u.active ? "1" : "0"}><option value="1">On</option><option value="0">Off</option></select></div></div>
              <label className="check-row"><input type="checkbox" name="hideMoney" value="1" defaultChecked={u.hideMoney} /> Hide money</label>
              <label className="check-row"><input type="checkbox" name="needsReview" value="1" defaultChecked={u.needsReview} /> Uploads need review</label>
              <div><label htmlFor={`p${u.id}`}>New PIN / password (optional)</label><input id={`p${u.id}`} name="password" type="password" autoComplete="new-password" /></div>
              <Submit className="btn sm blue">{t("Save")}</Submit>
            </form>
          </details>))}
        <details className="card"><summary>Add a person</summary>
          <form action={addUser} className="form">
            <div className="two"><div><label htmlFor="nn">Name</label><input id="nn" name="name" required /></div>
              <div><label htmlFor="nr">Role</label><select id="nr" name="role" defaultValue="mason">{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div></div>
            <div className="two"><div><label htmlFor="np">Phone</label><input id="np" name="phone" inputMode="tel" /></div><div><label htmlFor="ne">Email (optional)</label><input id="ne" name="email" type="email" /></div></div>
            <div><label htmlFor="npw">PIN (site workers, 4+ digits) or password (family, 8+)</label><input id="npw" name="password" type="password" autoComplete="new-password" required /></div>
            <Submit className="btn blue">Add</Submit>
          </form></details>
      </section>
    </main>
  </>);
}
