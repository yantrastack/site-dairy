"use client";
import Link from "next/link";
import { useState } from "react";
import { roomSize, wallsFromRooms, type Floor } from "@site/planner/plan";
import type { DraftView } from "@/lib/draft-types";

/** Something the chat understood, waiting for a tap. */
export function DraftCard({ card, t, onChange, onEdit }: { card: DraftView; t: (s: string) => string; onChange: (d: DraftView) => void; onEdit: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function act(action: "save" | "drop") {
    setBusy(true); setError("");
    try {
      const r = await fetch(`/api/v1/drafts/${card.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const j = await r.json();
      if (r.ok) onChange(j); else setError(j.error?.message ?? "Something went wrong. Try again.");
    } catch { setError("No connection. Try again."); } finally { setBusy(false); }
  }
  const open = card.status === "open";
  return (
    <section className={`draft ${card.status}`} aria-label={t(card.title)}>
      <h3>{t(card.title)}{card.status === "saved" && <span className="chip c-ok">{t("Saved")}</span>}{card.status === "dropped" && <span className="chip c-mute">{t("Not saved")}</span>}</h3>
      {card.plan?.floors.map((f) => <FlatPlan key={f.name} floor={f} />)}
      <dl className="kv">{card.rows.map(([k, v], i) => <div key={i} style={{ display: "contents" }}><dt>{t(k)}</dt><dd>{v}</dd></div>)}</dl>
      {card.items.length > 0 && <ul className="lines">{card.items.map((i, n) => <li key={n}><span>{i.name}<small>{[i.qty, i.rate && `× ${i.rate}`].filter(Boolean).join(" ")}</small></span><b>{i.amount}</b></li>)}</ul>}
      {open && card.missing.map((m) => <div key={m} className="check warn">{m}</div>)}
      {open && card.warnings.map((m) => <div key={m} className="note" style={{ margin: 0 }}>⚠ {m}</div>)}
      {error && <div className="err" role="alert">{error}</div>}
      <div className="acts">
        {open && <button className="btn sm go" disabled={busy || card.missing.length > 0} onClick={() => act("save")}>{t(card.saveLabel)}</button>}
        {open && card.kind === "plan" && card.url && <Link className="btn sm" href={card.url}>{t("See in 3D")}</Link>}
        {open && <button className="btn sm" disabled={busy} onClick={onEdit}>{t("Edit")}</button>}
        {open && <button className="btn sm" disabled={busy} onClick={() => act("drop")}>{t("Don't save")}</button>}
        {card.status === "saved" && card.url && <Link className="more-link" href={card.url}>{t("Open")}</Link>}
      </div>
    </section>
  );
}

/** The rooms seen from above, with sizes, to compare with the paper before trusting the 3D. */
function FlatPlan({ floor }: { floor: Floor }) {
  const walls = floor.walls.length ? floor.walls : wallsFromRooms(floor.rooms);
  const xs = [...floor.rooms.flatMap((r) => [r.x0, r.x1]), ...walls.flatMap((w) => [w.x1, w.x2])], ys = [...floor.rooms.flatMap((r) => [r.y0, r.y1]), ...walls.flatMap((w) => [w.y1, w.y2])];
  const [x, y, w, h] = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) - Math.min(...xs) + 2, Math.max(...ys) - Math.min(...ys) + 2];
  const px = Math.max(w, h) / 45; // text size in feet, so labels look alike on small and big plans
  return (
    <figure className="flat"><figcaption>{floor.name}</figcaption>
      <svg viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label={`${floor.name}: ${floor.rooms.map((r) => `${r.name} ${roomSize(r)}`).join(", ")}`}>
        {floor.rooms.map((r, i) => <rect key={i} x={r.x0} y={r.y0} width={r.x1 - r.x0} height={r.y1 - r.y0} className="room" />)}
        {walls.map((w, i) => <line key={i} x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} strokeWidth={w.t} className="wall" />)}
        {floor.openings.map((o, i) => <circle key={i} cx={o.x} cy={o.y} r={px / 2.5} className={o.kind} />)}
        {floor.rooms.map((r, i) => { const s = Math.min(px, (r.x1 - r.x0) / (Math.max(r.name.length, 9) * 0.56)); return (
          <text key={i} x={(r.x0 + r.x1) / 2} y={(r.y0 + r.y1) / 2} fontSize={s} textAnchor="middle"><tspan>{r.name}</tspan><tspan x={(r.x0 + r.x1) / 2} dy="1.2em" opacity=".7">{roomSize(r)}</tspan></text>); })}
      </svg>
    </figure>
  );
}
