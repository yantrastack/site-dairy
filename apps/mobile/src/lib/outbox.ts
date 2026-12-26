import * as SQLite from "expo-sqlite";
import { File, Directory, Paths } from "expo-file-system";
import * as Network from "expo-network";
import { api, ApiError, newKey } from "./api";

/**
 * Offline outbox. Every save from the phone is a job: an optional JSON request, then files linked to what it created.
 * Jobs run in order; each request carries an Idempotency-Key, and progress is saved after every file, so a retry never doubles anything.
 */
export type LocalFile = { uri: string; name: string; mime: string; size: number; folder: string; title?: string | null; lat?: number | null; lng?: number | null; takenAt?: string | null; durationS?: number | null };
export type Job = { label: string; request?: { method: string; path: string; body: unknown }; files: LocalFile[]; linkType?: "daily" | "issue" | "purchase" | "measurement"; resultId?: number; done: number };
export type Row = { id: number; key: string; job: Job; tries: number; error: string | null; createdAt: number };

const db = SQLite.openDatabaseSync("outbox.db");
db.execSync(`create table if not exists outbox (id integer primary key autoincrement, key text not null, job text not null, tries integer not null default 0, error text, created_at integer not null)`);

const listeners = new Set<() => void>();
export const onOutboxChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const changed = () => listeners.forEach((f) => f());

/** Captured files are copied into the app's own storage first, so they survive until uploaded and stay on the phone after. */
export const captures = () => { const d = new Directory(Paths.document, "captures"); if (!d.exists) d.create(); return d; };
export function keepLocal(uri: string, name: string) {
  const dest = new File(captures(), `${Date.now()}-${name.replace(/[^\w.-]/g, "_")}`);
  new File(uri).copy(dest);
  return dest.uri;
}

export function enqueue(job: Omit<Job, "done">) {
  db.runSync("insert into outbox (key, job, created_at) values (?, ?, ?)", newKey(), JSON.stringify({ ...job, done: 0 }), Date.now());
  changed();
  void flush();
}

export const pending = (): Row[] => db.getAllSync<{ id: number; key: string; job: string; tries: number; error: string | null; created_at: number }>("select * from outbox order by id")
  .map((r) => ({ id: r.id, key: r.key, job: JSON.parse(r.job), tries: r.tries, error: r.error, createdAt: r.created_at }));
export const remove = (id: number) => { db.runSync("delete from outbox where id = ?", id); changed(); };
const save = (r: Row) => db.runSync("update outbox set job = ?, tries = ?, error = ? where id = ?", JSON.stringify(r.job), r.tries, r.error, r.id);

export async function upload(f: LocalFile, linkType?: Job["linkType"], linkId?: number): Promise<{ id: number }> {
  const it = await api<{ key: string; url: string; headers: Record<string, string> }>("/uploads/intent", { method: "POST", body: { folder: f.folder, name: f.name, mime: f.mime, size: f.size } });
  // shortcut: one PUT per file (videos up to 200 MB); switch to multipart if site uploads of big videos keep failing on 4G.
  const res = await new File(f.uri).upload(it.url, { httpMethod: "PUT", headers: it.headers });
  if (res.status < 200 || res.status >= 300) throw new ApiError(res.status >= 500 ? 503 : 0, "UPLOAD", `Upload failed (${res.status})`);
  return api("/uploads/complete", { method: "POST", body: { key: it.key, title: f.title ?? null, room: null, tags: null, lat: f.lat ?? null, lng: f.lng ?? null, takenAt: f.takenAt ?? null,
    durationS: f.durationS ?? null, linkType: linkId ? linkType : null, linkId: linkId ?? null } });
}

let running: Promise<void> | null = null;
/** Send everything waiting. Safe to call any time; one run at a time. Stops at the first job that can't go yet, to keep order. */
export function flush() {
  running ??= (async () => {
    try {
      if ((await Network.getNetworkStateAsync()).isInternetReachable === false) return; // unknown (null) still tries
      for (const r of pending()) {
        if (r.error && r.tries >= 5) continue; // refused by the server: waits on the Sync screen for the person to delete or retry
        try {
          if (r.job.request && r.job.resultId == null) {
            const out = await api<{ id?: number }>(r.job.request.path, { method: r.job.request.method, body: r.job.request.body, key: r.key });
            r.job.resultId = out?.id ?? 0;
            save(r);
          }
          while (r.job.done < r.job.files.length) {
            await upload(r.job.files[r.job.done], r.job.linkType, r.job.resultId || undefined);
            r.job.done++;
            save(r);
          }
          remove(r.id);
        } catch (e) {
          const err = e instanceof ApiError ? e : new ApiError(0, "X", String(e));
          r.tries++; r.error = err.message;
          if (err.permanent) r.tries = Math.max(r.tries, 5);
          save(r); changed();
          if (!err.permanent) break; // offline or server down: try again later, in order
        }
      }
    } finally { running = null; }
  })();
  return running;
}

export function retry(id: number) { db.runSync("update outbox set tries = 0, error = null where id = ?", id); changed(); void flush(); }

/** Keep trying when the connection comes back. */
export function startOutbox() {
  const sub = Network.addNetworkStateListener((s) => { if (s.isInternetReachable !== false) void flush(); });
  const t = setInterval(() => void flush(), 60_000);
  void flush();
  return () => { sub.remove(); clearInterval(t); };
}
