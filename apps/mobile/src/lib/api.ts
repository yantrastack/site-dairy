import Constants from "expo-constants";
import { fetch as streamFetch } from "expo/fetch";
import * as SecureStore from "expo-secure-store";

/** Where the Next.js server is. Dev: the computer running Metro, port 3000. Production: EXPO_PUBLIC_API_URL, or what was typed on sign-in. */
export function defaultServer() {
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL;
  const host = Constants.expoConfig?.hostUri?.split(":")[0];
  return host ? `http://${host}:3000` : "";
}

let server = "", token: string | null = null;
let onSignedOut: () => void = () => {};

export async function loadAuth() {
  [server, token] = await Promise.all([SecureStore.getItemAsync("server").then((s) => s || defaultServer()), SecureStore.getItemAsync("token")]);
  return { server, token };
}
export async function saveAuth(s: string, t: string | null) {
  server = s.replace(/\/+$/, "");
  token = t;
  await SecureStore.setItemAsync("server", server);
  if (t) await SecureStore.setItemAsync("token", t); else await SecureStore.deleteItemAsync("token");
}
export const getServer = () => server;
export const setSignedOutHandler = (f: () => void) => { onSignedOut = f; };

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
  /** 4xx means the server will refuse it again; retrying won't help. Network errors and 5xx are worth retrying. */
  get permanent() { return this.status >= 400 && this.status < 500 && this.status !== 408 && this.status !== 429; }
}

/** JSON call to /api/v1. Throws ApiError; status 0 = no connection. */
export async function api<T = any>(path: string, init: { method?: string; body?: unknown; key?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${server}/api/v1${path}`, {
      method: init.method ?? "GET",
      headers: { Accept: "application/json", ...(init.body !== undefined && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }), ...(init.key && { "Idempotency-Key": init.key }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, "OFFLINE", "Can't reach the server. Check the internet or the server address.");
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) onSignedOut();
    throw new ApiError(res.status, j?.error?.code ?? "HTTP", j?.error?.message ?? `Server error ${res.status}`);
  }
  return j as T;
}

/** Like api(), but the server answers one JSON line at a time (used by the chat to show what it is doing). */
export async function stream<T>(path: string, body: unknown, onLine: (e: T) => void) {
  const res = await streamFetch(`${server}/api/v1${path}`, { method: "POST", headers: { Accept: "application/x-ndjson", "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
    .catch(() => { throw new ApiError(0, "OFFLINE", "Can't reach the server. Check the internet or the server address."); });
  if (!res.ok || !res.body) {
    if (res.status === 401 && token) onSignedOut();
    const j = await res.json().catch(() => null);
    throw new ApiError(res.status, j?.error?.code ?? "HTTP", j?.error?.message ?? `Server error ${res.status}`);
  }
  const reader = res.body.getReader(), text = new TextDecoder();
  for (let rest = ""; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = (rest + text.decode(value, { stream: true })).split("\n"); rest = lines.pop()!;
    for (const l of lines) if (l.trim()) onLine(JSON.parse(l) as T);
  }
}

export const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
