import crypto from "node:crypto";
import type { Msg } from "./push";

/** Firebase Cloud Messaging over plain HTTP. Everything here is optional: without the environment values, alerts use Web Push and Expo. */
type Account = { project_id: string; client_email: string; private_key: string };

function fromEnv<T>(name: string, need: (keyof T)[]): T | null {
  const raw = process.env[name];
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as T;
    if (need.every((k) => v[k])) return v;
  } catch { /* reported below */ }
  console.error(`${name} is not the JSON from the Firebase console, so Firebase alerts are off.`);
  return null;
}
const account = () => fromEnv<Account>("FIREBASE_SERVICE_ACCOUNT", ["project_id", "client_email", "private_key"]);

/** Can this server send through Firebase? The phone app asks before registering there. */
export const hasFirebase = () => !!account();

/** What a browser needs to register with Firebase. These values are public by design. */
export type FirebaseWeb = { config: { apiKey: string; projectId: string; messagingSenderId: string; appId: string }; vapidKey: string };
export function firebaseWeb(): FirebaseWeb | null {
  const config = fromEnv<FirebaseWeb["config"]>("FIREBASE_WEB_CONFIG", ["apiKey", "projectId", "messagingSenderId", "appId"]);
  const vapidKey = process.env.FIREBASE_VAPID_KEY;
  return config && vapidKey && hasFirebase() ? { config, vapidKey } : null;
}

let access: { token: string; until: number; email: string } | null = null;
/** A one-hour Google access token, from a JWT signed with the service account's key. */
async function accessToken(a: Account) {
  if (access && access.email === a.client_email && access.until > Date.now()) return access.token;
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000), aud = "https://oauth2.googleapis.com/token";
  const claim = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({ iss: a.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud, iat, exp: iat + 3600 })}`;
  const assertion = `${claim}.${crypto.sign("RSA-SHA256", Buffer.from(claim), a.private_key).toString("base64url")}`;
  const res = await fetch(aud, { method: "POST", signal: AbortSignal.timeout(10000), body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  if (!res.ok) throw new Error(`Google refused the Firebase service account (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  access = { token: j.access_token, until: Date.now() + (j.expires_in - 300) * 1000, email: a.client_email };
  return access.token;
}

/** The same alert in the shape each kind of device shows by itself: sw.js reads webpush.data; expo-notifications reads android.data and apns body. */
export function fcmMessage(to: string, msg: Msg) {
  const { title, body } = msg, url = msg.url ?? "/app";
  return {
    [to.includes(":") ? "token" : "fid"]: to, // phones register a token ("…:…"), browsers a Firebase installation ID
    webpush: { headers: { TTL: "43200", Urgency: "high" }, data: { title, body, url } },
    android: { priority: "HIGH", ttl: "43200s", notification: { title, body, channel_id: "default" }, data: { url } },
    apns: { payload: { aps: { alert: { title, body }, sound: "default" }, body: { url } } },
  };
}

/** Throws { gone: true } when the app was uninstalled or the registration expired. */
export async function sendFcm(to: string, msg: Msg) {
  const a = account();
  if (!a) throw new Error("This device is registered with Firebase, but FIREBASE_SERVICE_ACCOUNT is not set.");
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, {
    method: "POST", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await accessToken(a)}` }, body: JSON.stringify({ message: fcmMessage(to, msg) }),
  });
  if (res.ok) return;
  const text = await res.text();
  if (res.status === 404 && text.includes("UNREGISTERED")) throw { gone: true };
  throw new Error(`Firebase refused the alert (${res.status}): ${text.slice(0, 200)}`);
}
