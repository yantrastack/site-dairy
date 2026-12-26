import Link from "next/link";
import type { Metadata } from "next";
import { db, designVersions, desc } from "@site/db";
import { getUser } from "@/lib/auth";
import { ROOMS, area, size, room as findRoom } from "@/lib/design/layout";
import { checkRoom } from "@/lib/design/checks";
import { currentSpecs, assets, assetUrl, messages, specOf } from "@/lib/design/store";
import { ThemeToggle } from "@/components/theme-toggle";
import { NameField } from "./name";
import { DesignChat } from "./chat";
import { AssetForm } from "./upload";

export const metadata: Metadata = { title: "Design studio" };

const GROUPS = [["2BHK", "Our 2BHK"], ["1BHK", "1BHK for rent"], ["Common", "Common & outside"]] as const;

export default async function DesignHome() {
  const [user, cur, lib, chat, recent] = await Promise.all([
    getUser(), currentSpecs(), assets(), messages("house"),
    db.select().from(designVersions).orderBy(desc(designVersions.id)).limit(12),
  ]);
  const specs = Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, v.spec]));
  return (
    <>
      <header className="dz-head">
        <div><h1>House design studio</h1><p className="note">Every room in 3D. Try colours, tiles and marble, upload your own, and ask the AI designer. Every change is kept.</p></div>
        <div className="dz-acts"><NameField signedIn={user?.name ?? null} />{user && <Link className="pill" href="/app">Site Diary</Link>}<ThemeToggle /></div>
      </header>

      {GROUPS.map(([unit, title]) => (
        <section key={unit} className="stack" style={{ gap: 8 }}>
          <h2 className="dz-h2">{title}</h2>
          <div className="dz-grid">
            {ROOMS.filter((r) => r.unit === unit).map((r) => {
              const s = cur[r.id].spec, warns = checkRoom(r, s, specs).filter((c) => c.level === "warn").length, sz = size(r);
              return (
                <Link key={r.id} href={`/design/${r.id}`} className="dz-room">
                  <div className="dz-swatch" style={{ background: s.walls.color }}><span style={{ background: s.floor.color }} />{s.feature && <b style={{ background: s.feature.color }} />}</div>
                  <div className="t">{r.name}</div>
                  <div className="m">{sz.ns}′ × {sz.ew}′ · {area(r)} sft · {r.lv === "ff" ? "first floor" : r.lv === "roof" ? "terrace" : "ground"}</div>
                  <div className="m">{s.floor.name}</div>
                  <div className="dz-tags"><span className="chip c-mute">v{cur[r.id].version}</span>{warns > 0 && <span className="chip c-wait">⚠ {warns}</span>}</div>
                </Link>
              );
            })}
          </div>
        </section>
      ))}

      <div className="dz-cols">
        <section className="card stack">
          <h2>Ask the designer</h2>
          <DesignChat thread="house" initial={chat} suggestions={["Which colours suit a west-facing house?", "Same floor everywhere or different per room?", "Best tiles for the rented 1BHK, low cost and durable"]} />
        </section>
        <section className="card stack">
          <h2>Recent changes</h2>
          {recent.length ? <ol className="dz-hist">{recent.map((v) => (
            <li key={v.id} className={v.status === "proposal" ? "prop" : ""}>
              <div><Link href={`/design/${v.roomId}#history`}><b>{findRoom(v.roomId)?.name ?? v.roomId} v{v.version}</b></Link> {v.status === "proposal" && <span className="chip c-wait">AI proposal</span>} <small>{v.author}</small></div>
              <div className="dz-sw">{[specOf(v).floor.color, specOf(v).walls.color].map((c, i) => <i key={i} style={{ background: c }} />)}<small>{v.note ?? ""}</small></div>
            </li>
          ))}</ol> : <p className="note">No changes yet. Open a room to start.</p>}
        </section>
      </div>

      <section className="card stack" id="library">
        <h2>Library: tiles, marble, paints, palettes</h2>
        {lib.length > 0 && <div className="dz-lib">{lib.map((a) => {
          const data = a.data ? (JSON.parse(a.data) as { colors?: string[]; size?: string; notes?: string }) : null, url = assetUrl(a.fileKey);
          return (
            <figure key={a.id}>
              {url ? <img src={url} alt={a.name} loading="lazy" /> : <div className="dz-sw big">{(data?.colors ?? [a.color ?? "#ccc"]).map((c) => <i key={c} style={{ background: c }} />)}</div>}
              <figcaption><b>{a.name}</b><small>{a.kind}{data?.size ? ` · ${data.size}` : ""} · {a.author}</small>{data?.notes && <small>{data.notes}</small>}</figcaption>
            </figure>
          );
        })}</div>}
        <details open={!lib.length}><summary className="pill">+ Add a tile, marble, paint or photo</summary><div style={{ marginTop: 12 }}><AssetForm /></div></details>
      </section>
      <p className="note">Room sizes come from the architect&apos;s drawing ({ROOMS.length} rooms). The detailed plan with wiring and plumbing is in docs/house-design.html.</p>
    </>
  );
}
