import Link from "next/link";
import { ctx } from "@/lib/ctx";
import { AppBar } from "@/components/appbar";
import { Icon } from "@/components/icons";
import { getStages, getToday, getDues, pendingPermits, inboxCount, purchasesWaiting, dayNumber } from "@/lib/queries";
import { getWeather } from "@/lib/weather";
import { inr, fmtDate, initials } from "@site/shared";

export default async function Home() {
  const { t, can, locale } = await ctx();
  const [stages, day, td, weather, dues, permits, inbox, waiting] = await Promise.all([
    getStages(), dayNumber(), getToday(), getWeather(),
    can("money") ? getDues() : [], can("permits.view") ? pendingPermits() : [],
    can("review") ? inboxCount() : 0, can("purchases.approve") ? purchasesWaiting() : [],
  ]);
  const now = stages.find((s) => s.status === "now") ?? stages.find((s) => s.status === "todo");
  const next = now && stages.find((s) => s.position > now.position && s.status === "todo");
  const done = stages.filter((s) => s.status === "done").length;
  const owing = dues.filter((d) => d.owed > 0).slice(0, 3);
  const toApprove = waiting.filter((p) => p.status === "requested");
  const lines = (s: string | null | undefined) => (s ?? "").split(/\n+/).map((x) => x.trim()).filter(Boolean);

  return (<>
    <AppBar title={t("Home")} locale={locale} />
    <main>
      <div className="home">
        <section className="hero a-hero">
          <div className="top">
            <div><div className="day">{day ? (locale === "te" ? `${day}వ ${t("Day")}` : `Day ${day}`) : "G+1"}</div>
              <div className="stage">{now?.name ?? "All stages done"}</div></div>
            {now?.status === "now" && <div className="pct"><b>{now.progress}%</b>of this stage</div>}
          </div>
          <div className="steps" aria-hidden="true">{stages.map((s) => <i key={s.id} className={s.status} style={s.status === "now" ? { "--p": `${s.progress}%` } as React.CSSProperties : undefined} />)}</div>
          <div className="foot"><span>Stage {now?.position ?? stages.length} of {stages.length}, {done} done</span>{next && <span>{t("Next")}: {next.name}</span>}</div>
        </section>

        <div className="sec a-today">
          <div className="sec-h"><h2>{t("Today")}</h2><span className="chip c-mute">{fmtDate(td.date, true)}{weather ? `, ${weather.now.temp}°C ${weather.now.label}` : ""}</span></div>
          <div className="list">
            {lines(td.log?.done).map((l, i) => <div key={"d" + i} className="row"><span className="ico ok"><Icon name="check" /></span><div className="main"><div className="t">{l}</div></div></div>)}
            {lines(td.log?.notDone).map((l, i) => <div key={"n" + i} className="row"><span className="ico bad"><Icon name="x" /></span><div className="main"><div className="t">{l}</div></div></div>)}
            {lines(td.log?.planTomorrow).slice(0, 2).map((l, i) => <div key={"p" + i} className="row"><span className="ico"><Icon name="clock" /></span><div className="main"><div className="t">{l}</div><div className="m">{t("Plan for tomorrow")}</div></div></div>)}
            {!td.log && <div className="empty">No update for today yet.{can("daily.write") && <><br /><Link className="more-link" href="/app/daily/new">{t("Add today's update")}</Link></>}</div>}
            {weather && weather.days[1]?.rainChance >= 60 && <div className="row"><span className="ico wait"><Icon name="alert" /></span><div className="main"><div className="t">Rain likely tomorrow ({weather.days[1].rainChance}%)</div><div className="m">Plan cover for fresh concrete and cement bags.</div></div></div>}
          </div>
        </div>

        <div className="sec a-needs">
          <div className="sec-h"><h2>{t("Needs you")}</h2></div>
          <div className="list">
            {inbox > 0 && <Link className="row" href="/app/inbox"><span className="ico wait"><Icon name="inbox" /></span><div className="main"><div className="t">{inbox} upload{inbox > 1 ? "s" : ""} to check</div><div className="m">Bills and photos sent from site</div></div><span className="chip c-wait">{t("Open")}</span></Link>}
            {toApprove.map((p) => <Link key={"pu" + p.id} className="row" href="/app/purchases"><span className="ico wait"><Icon name="cart" /></span><div className="main"><div className="t">Approve: {p.item}, {p.qty} {p.unit}</div><div className="m">{p.neededBy ? `Needed by ${fmtDate(p.neededBy, true)}` : "Requested"}</div></div></Link>)}
            {owing.map((d) => <Link key={"c" + d.id} className="row" href={`/app/money/${d.id}`}><span className="ico bad"><Icon name="money" /></span><div className="main"><div className="t">{d.name}</div><div className="m">Last bill {fmtDate(d.last, true)}</div></div><div className="amt">{inr(d.owed)}</div></Link>)}
            {td.openIssues.filter((i) => i.severity === "high").map((i) => <Link key={"i" + i.id} className="row" href="/app/issues"><span className="ico bad"><Icon name="alert" /></span><div className="main"><div className="t">{i.title}</div><div className="m">{i.assignedTo ? `With ${i.assignedTo}` : "Not assigned"}</div></div></Link>)}
            {permits.slice(0, 3).map((p) => <Link key={"p" + p.id} className="row" href="/app/permits"><span className="ico"><Icon name="permit" /></span><div className="main"><div className="t">{p.name}</div><div className="m">{p.authority}{p.appliedOn ? `, applied ${fmtDate(p.appliedOn, true)}` : ""}</div></div><span className={`chip ${p.status === "Applied" ? "c-wait" : "c-mute"}`}>{t(p.status)}</span></Link>)}
            {!inbox && !toApprove.length && !owing.length && !permits.length && !td.openIssues.some((i) => i.severity === "high") && <div className="empty">Nothing waiting on you.</div>}
          </div>
        </div>

        <div className="sec a-workers">
          <div className="sec-h"><h2>{t("Workers on site")}</h2><span className="chip c-blue">{td.present.length}</span></div>
          <Link className="list" href={can("attendance.view") ? "/app/workers" : "/app"} style={{ display: "block" }}>
            {td.present.length ? (
              <div className="faces">{td.present.slice(0, 8).map((w) => <span key={w.id} title={w.name}>{initials(w.name)}</span>)}
                <p>{td.present.map((w) => w.name).slice(0, 3).join(", ")}{td.present.length > 3 ? ` +${td.present.length - 3}` : ""}<br />First in at {td.present.find((w) => w.inTime)?.inTime ?? "—"}</p></div>
            ) : <div className="empty">No one marked in yet today.</div>}
          </Link>
        </div>
      </div>
    </main>
  </>);
}
