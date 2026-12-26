"use client";
import { useEffect, useRef, useState } from "react";
import { tr } from "@site/i18n";
import type { ChatEvent, ChatMsg, DraftView } from "@/lib/draft-types";
import { Icon } from "@/components/icons";
import { shrink } from "@/components/file-input";
import { attach } from "./actions";
import { DraftCard } from "./card";
import { record } from "./voice";

type File_ = { key: number; name: string; id?: number };

export function Chat({ id, initial, suggestions, locale, canUpload }: { id: number | null; initial: ChatMsg[]; suggestions: string[]; locale: string; canUpload: boolean }) {
  const t = tr(locale);
  const [chatId, setChatId] = useState(id), [msgs, setMsgs] = useState(initial);
  const [waiting, setWaiting] = useState<{ text: string; files: string[]; step: string } | null>(null);
  const [files, setFiles] = useState<File_[]>([]), [error, setError] = useState(""), [mic, setMic] = useState<"on" | "busy" | null>(null);
  const box = useRef<HTMLTextAreaElement>(null), end = useRef<HTMLDivElement>(null), stop = useRef<(() => Promise<Blob>) | null>(null);
  useEffect(() => { if (msgs.length || waiting) end.current?.scrollIntoView({ block: "end" }); }, [msgs.length, waiting]);

  async function add(list: FileList | null) {
    const all = Array.from(list ?? []), room = 5 - files.length;
    setError(all.length > room ? t("Only 5 files can go in one message. Send the rest after this.") : "");
    for (const f of all.slice(0, room)) {
      const key = Date.now() + Math.random();
      setFiles((x) => [...x, { key, name: f.name }]);
      const fd = new FormData();
      fd.set("file", await shrink(f));
      const r = await attach(fd).catch(() => ({ error: "The file did not go through. Files must be under 10 MB. Try again." }));
      if ("error" in r) { setError(r.error); setFiles((x) => x.filter((y) => y.key !== key)); } else setFiles((x) => x.map((y) => (y.key === key ? { ...y, id: r.id } : y)));
    }
  }

  async function send(text: string) {
    const q = text.trim(), ready = files.flatMap((f) => f.id ?? []);
    if ((!q && !ready.length) || waiting || ready.length !== files.length) return;
    setWaiting({ text: q, files: files.map((f) => f.name), step: "" }); setError("");
    if (box.current) { box.current.value = ""; box.current.style.height = ""; }
    let answered = false;
    try {
      const res = await fetch("/api/v1/agent", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" }, body: JSON.stringify({ chatId, text: q, documentIds: ready }) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message ?? "Something went wrong. Try again.");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let rest = ""; ;) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = (rest + value).split("\n"); rest = lines.pop()!;
        for (const e of lines.filter(Boolean).map((l) => JSON.parse(l) as ChatEvent)) {
          if ("step" in e) setWaiting((w) => w && { ...w, step: e.step });
          else if ("error" in e) throw new Error(e.error);
          else {
            answered = true;
            setChatId(e.chatId); setFiles([]);
            window.history.replaceState(null, "", `/app/agent?chat=${e.chatId}`);
            const newer = new Set(e.reply.drafts.map((d) => d.id)); // an updated card moves down to the newest message
            setMsgs((m) => [...m.map((x) => ({ ...x, drafts: x.drafts.filter((d) => !newer.has(d.id)) })), e.user, e.reply]);
          }
        }
      }
      if (!answered) throw new Error("The answer did not arrive. Open this chat again in a minute.");
    } catch (e) {
      setError(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "No connection. Your message was not sent.");
      if (box.current && !answered) box.current.value = q;
    } finally { setWaiting(null); }
  }

  async function voice() {
    setError("");
    if (mic === "on") {
      setMic("busy");
      try {
        const res = await fetch("/api/v1/voice", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: await stop.current!() });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error?.message);
        if (box.current) { box.current.value = `${box.current.value} ${j.text}`.trim(); box.current.focus(); }
      } catch (e) { setError((e instanceof Error && e.message) || "I couldn't hear that. Try again or type it."); }
      setMic(null);
    } else try { stop.current = await record(); setMic("on"); } catch { setError("Allow the microphone in the browser to speak."); }
  }

  const change = (d: DraftView) => setMsgs((m) => m.map((x) => ({ ...x, drafts: x.drafts.map((y) => (y.id === d.id ? d : y)) })));
  const edit = (d: DraftView) => { if (box.current) { box.current.value = `${t(d.title)}: `; box.current.focus(); } };

  return (
    <div className="stack">
      <div className="chat" aria-live="polite">
        {!msgs.length && !waiting && <div className="msg ai">{t("Send a bill, paper, drawing or photo, or ask anything in Telugu or English. I ask when something is missing, and nothing is saved until you tap Save.")}</div>}
        {msgs.map((m) => <div key={m.id} className={`turn ${m.role === "user" ? "me" : "ai"}`}>
          {m.files.map((f) => <a key={f.id} href={f.url} target="_blank" className="att">{f.mime.startsWith("image/") ? <img src={f.url} alt={f.title} /> : <><Icon name="file" />{f.title}</>}</a>)}
          {m.text && <div className={`msg ${m.role === "user" ? "me" : "ai"}`}>{m.text}{m.agents.length > 0 && <small>{m.agents.map(t).join(", ")}</small>}</div>}
          {m.drafts.map((d) => <DraftCard key={d.id} card={d} t={t} onChange={change} onEdit={() => edit(d)} />)}
          {m.sources.length > 0 && <div className="srcline">{t("From")}: {m.sources.map((s) => <a key={s.url} href={s.url}>{t(s.label)}</a>)}</div>}
        </div>)}
        {waiting && <>
          <div className="turn me">{waiting.files.map((f) => <span key={f} className="att"><Icon name="file" />{f}</span>)}{waiting.text && <div className="msg me">{waiting.text}</div>}</div>
          <div className="msg ai" role="status"><span className="dots"><i /><i /><i /></span>{waiting.step && <small>{waiting.step}…</small>}</div>
        </>}
        {error && <div className="err" role="alert">{error}</div>}
        <div ref={end} />
      </div>
      {!msgs.length && !waiting && <div className="sugs">{suggestions.map((s) => <button key={s} type="button" onClick={() => send(s)}>{s}</button>)}</div>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(box.current?.value ?? ""); }}>
        {files.length > 0 && <div className="picked">{files.map((f) => <span key={f.key} className="pill">{f.id ? <Icon name="check" /> : <span className="dots"><i /><i /><i /></span>}<span className="nm">{f.name}</span><button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((y) => y.key !== f.key))}><Icon name="x" /></button></span>)}</div>}
        {canUpload && <label className="btn ic"><Icon name="plus" /><input type="file" multiple aria-label={t("Add photo or file")} accept="image/*,application/pdf,.xlsx,.dxf,.ifc,video/mp4" disabled={!!waiting} onChange={(e) => { void add(e.currentTarget.files); e.currentTarget.value = ""; }} /></label>}
        <textarea autoCorrect="off" spellCheck={false} ref={box} rows={1} placeholder={t("Ask anything…")} aria-label="Message" onInput={(e) => { e.currentTarget.style.height = "auto"; e.currentTarget.style.height = `${e.currentTarget.scrollHeight + 3}px`; }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(e.currentTarget.value); } }} />
        <button type="button" className={`btn ic ${mic === "on" ? "danger" : ""}`} disabled={mic === "busy" || !!waiting} onClick={voice} aria-label={mic === "on" ? "Stop and write what I said" : "Speak"}><Icon name={mic === "on" ? "check" : "mic"} /></button>
        <button className="btn blue ic" disabled={!!waiting || files.some((f) => !f.id)} aria-label="Send"><Icon name="send" /></button>
      </form>
    </div>
  );
}
