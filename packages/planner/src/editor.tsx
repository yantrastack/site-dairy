"use client";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { applySceneGraphToEditor, builtinPlugin, Editor, loadPlugin, useEditor, type SceneGraph } from "./pascal-editor";
import { Download, History, MessageSquare } from "lucide-react";
import type { Scene } from "./pascal";

type Saved = { error?: string; version?: number; scene?: Scene };
export type PlannerActions = {
  save: (scene: Scene, name: string, base: number) => Promise<Saved>;
  ask: (text: string, scene: Scene | null, name: string, base: number) => Promise<Saved & { text?: string; tools?: string[] }>;
  history: () => Promise<{ id: number; version: number; source: string; note: string | null; author: string; cost: number; createdAt: string | null }[]>;
  restore: (id: number, name: string) => Promise<Saved>;
  rebuild: (name: string) => Promise<Saved>;
  chat: () => Promise<{ id: number; role: string; text: string; author: string | null }[]>;
};

let plugin: Promise<unknown> | null = null;

/* The name a change is signed with: same key as the design studio, so it is typed once per browser. */
const KEY = "design-name";
const listeners = new Set<() => void>();
function useName() {
  const name = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => localStorage.getItem(KEY) ?? "", () => "");
  return [name, (v: string) => { localStorage.setItem(KEY, v.slice(0, 40)); listeners.forEach((l) => l()); }] as const;
}

// Pascal saves on every edit; the server keeps a version per save, so edits are batched.
const SAVE_EVERY_MS = 20_000;

/** `draft`: only a look at a drawing sent in the chat. Nothing is saved from here; the value is the way back. */
export function PlannerEditor({ initial, version, signedIn, actions, draft }: { initial: Scene; version: number; signedIn: string | null; actions: PlannerActions; draft?: string }) {
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState(draft ? "Draft, changes here are not saved" : `Version ${version}`);
  const [name] = useName();
  const pending = useRef<Scene | null>(null);
  const base = useRef(version); // the version on screen; the server refuses saves made on an older one
  // Pascal also autosaves its own tidy-ups after a load; only a click or key press in the editor is an edit.
  const touched = useRef(false);
  const nameRef = useRef(name);
  nameRef.current = signedIn ?? name;

  useEffect(() => {
    (plugin ??= loadPlugin(builtinPlugin)).then(() => setReady(true));
    document.body.classList.add("dark"); // Pascal's menus and tooltips portal to <body>
    return () => document.body.classList.remove("dark");
  }, []);

  const flush = async () => {
    const scene = pending.current;
    if (!scene) return;
    pending.current = null;
    const r = await actions.save(scene, nameRef.current, base.current);
    if (!r.error && r.version) base.current = r.version;
    setStatus(r.error ? `Not saved: ${r.error}` : `Saved · version ${r.version}`);
  };
  useEffect(() => {
    const t = setInterval(flush, SAVE_EVERY_MS);
    const leave = () => { void flush(); };
    window.addEventListener("pagehide", leave);
    return () => { clearInterval(t); window.removeEventListener("pagehide", leave); void flush(); };
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // Tabs keep one identity for the page's life, so their state (the chat) survives status updates.
  const tabs = useMemo(() => {
    const show = (scene: Scene, v?: number) => {
      pending.current = null;
      touched.current = false;
      if (v) { base.current = v; setStatus(`Version ${v}`); }
      applySceneGraphToEditor(scene as SceneGraph);
    };
    const takeEdits = () => { const scene = pending.current; pending.current = null; return { scene, base: base.current }; };
    return [
      { id: "planner-ai", label: "Planner AI", icon: <MessageSquare size={16} />, component: () => <Chat actions={actions} signedIn={signedIn} onScene={show} takeEdits={takeEdits} /> },
      { id: "planner-history", label: "History", icon: <History size={16} />, component: () => <Versions actions={actions} signedIn={signedIn} onScene={show} /> },
    ];
  }, [actions, signedIn]);

  // Pascal's own exporter: every node keeps its id as its glTF name, with our label ("D1 · 2BHK main door") in extras.label.
  const downloadModel = async () => {
    const exportModel = useEditor.getState().modelExport;
    if (!exportModel) return setStatus("The 3D view is still loading; try again in a moment.");
    setStatus("Making the 3D model…");
    try {
      await exportModel("glb", { download: true });
      setStatus(`${draft ? "Draft" : `Version ${base.current}`} · 3D model downloaded`);
    } catch (e) {
      setStatus(`3D model failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  if (!ready) return <div className="pl-loading">Loading the 3D planner…</div>;
  return (
    <div className="dark pl-root" onPointerDownCapture={() => { touched.current = true; }} onKeyDownCapture={() => { touched.current = true; }}>
      <Editor
        layoutVersion="v2"
        projectId="site-diary-house"
        onLoad={async () => initial as SceneGraph}
        onSave={async (scene) => { if (draft || !touched.current) return; pending.current = scene as Scene; setStatus("Unsaved changes…"); }}
        sidebarTabs={draft ? [] : tabs}
        columnTabId={draft ? undefined : "planner-ai"}
        pluginsMenuSection="Project"
        navbarSlot={<span className="pl-bar">
          {draft && <a className="pl-btn" href={draft}>Back to chat</a>}
          <span className="pl-status">{draft ? "" : "Our house · "}{status}</span>
          <button className="pl-btn pl-glb" onClick={downloadModel} title="The whole house as one .glb file, for Twinmotion, Unreal or Blender. Every part is named by its id.">
            <Download size={14} /> 3D model
          </button>
        </span>}
      />
    </div>
  );
}

function NameBox({ signedIn }: { signedIn: string | null }) {
  const [name, setName] = useName();
  if (signedIn) return <p className="pl-note">Signed in as {signedIn}</p>;
  return <input className="pl-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (shown in history)" maxLength={40} />;
}

function Chat({ actions, signedIn, onScene, takeEdits }: { actions: PlannerActions; signedIn: string | null; onScene: (s: Scene, v?: number) => void; takeEdits: () => { scene: Scene | null; base: number } }) {
  const [name] = useName();
  const [log, setLog] = useState<{ id: number | string; role: string; text: string; author?: string | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  useEffect(() => { actions.chat().then(setLog); }, [actions]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const q = text.trim();
    if (!q || busy) return;
    setBusy(true);
    setText("");
    setLog((l) => [...l, { id: `q${Date.now()}`, role: "user", text: q, author: signedIn ?? name }]);
    const edits = takeEdits();
    const r = await actions.ask(q, edits.scene, signedIn ?? name, edits.base);
    setBusy(false);
    if (r.scene) onScene(r.scene, r.version);
    setLog((l) => [...l, { id: `a${Date.now()}`, role: r.error ? "error" : "assistant", text: r.error ?? r.text ?? "", author: r.version ? `Planner AI · saved version ${r.version}` : "Planner AI" }]);
  };

  return (
    <div className="pl-panel">
      <NameBox signedIn={signedIn} />
      <div className="pl-log">
        {!log.length && <p className="pl-note">Ask anything about the house: “Make bedroom 1 floor Italian marble”, “Is the kitchen vastu-correct?”, “Add a window on the north wall of bedroom 2”, “How many sockets in the living room?”</p>}
        {log.map((m) => (
          <div key={m.id} className={`pl-msg pl-${m.role}`}>
            {m.author && <b>{m.author}</b>}
            <p>{m.text}</p>
          </div>
        ))}
        {busy && <p className="pl-note">Thinking and working in the plan…</p>}
      </div>
      <form onSubmit={send} className="pl-ask">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="Ask in Telugu or English" maxLength={2000}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
        <button disabled={busy || !text.trim()}>{busy ? "Working…" : "Ask"}</button>
      </form>
    </div>
  );
}

const SOURCE: Record<string, string> = { drawing: "From the drawing", editor: "Edited", ai: "AI change", restore: "Restored" };

function Versions({ actions, signedIn, onScene }: { actions: PlannerActions; signedIn: string | null; onScene: (s: Scene, v?: number) => void }) {
  const [name] = useName();
  const [rows, setRows] = useState<Awaited<ReturnType<PlannerActions["history"]>>>([]);
  const [msg, setMsg] = useState("");
  const load = () => actions.history().then(setRows);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const restore = async (id: number, v: number) => {
    if (!confirm(`Bring back version ${v}? It is saved as a new version; nothing is deleted.`)) return;
    const r = await actions.restore(id, signedIn ?? name);
    setMsg(r.error ?? `Version ${v} is back as version ${r.version}.`);
    if (r.scene) onScene(r.scene, r.version);
    void load();
  };
  const rebuild = async () => {
    if (!confirm("Build the house again from docs/house-design.html? It is saved as a new version; nothing is deleted.")) return;
    setMsg("Building from the drawing…");
    const r = await actions.rebuild(signedIn ?? name);
    setMsg(r.error ?? `Built from the drawing as version ${r.version}.`);
    if (r.scene) onScene(r.scene, r.version);
    void load();
  };
  return (
    <div className="pl-panel">
      <p className="pl-note">Every save and every AI change is a version. Old versions are never deleted.</p>
      <button className="pl-btn" onClick={rebuild}>Rebuild from the drawing</button>
      {msg && <p className="pl-note">{msg}</p>}
      <div className="pl-log">
        {rows.map((r, i) => (
          <div key={r.id} className="pl-msg">
            <b>v{r.version} · {SOURCE[r.source] ?? r.source} · {r.author}</b>
            <p>{r.note}</p>
            <small>{r.createdAt ? new Date(r.createdAt).toLocaleString("en-IN") : ""}{r.cost ? ` · $${r.cost.toFixed(3)}` : ""}</small>
            {i > 0 && <button onClick={() => restore(r.id, r.version)}>Bring back</button>}
          </div>
        ))}
      </div>
    </div>
  );
}
