"use client";
import { useEffect, useState } from "react";
import { fcmOff, fcmOn } from "@/lib/fcm";

export function RegisterSW() {
  useEffect(() => { if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") navigator.serviceWorker.register("/sw.js").catch(() => {}); }, []);
  return null;
}

type BIP = Event & { prompt: () => Promise<void> };
const send = async (method: string, body: object) => {
  const r = await fetch("/api/v1/push/subscribe", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error("Alerts were not saved.");
};
const b64 = (s: string) => Uint8Array.from(atob((s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** On More: install the web app, and turn on alerts in this browser. */
export function PwaCard() {
  const [install, setInstall] = useState<BIP | null>(null);
  const [push, setPush] = useState<"off" | "on" | "blocked" | "none" | "busy">("none");
  const [ios, setIos] = useState(false);
  useEffect(() => {
    const h = (e: Event) => { e.preventDefault(); setInstall(e as BIP); };
    window.addEventListener("beforeinstallprompt", h);
    const standalone = matchMedia("(display-mode: standalone)").matches;
    setIos(/iphone|ipad/i.test(navigator.userAgent) && !standalone);
    if ("PushManager" in window && "serviceWorker" in navigator)
      navigator.serviceWorker.getRegistration().then(async (r) => setPush(Notification.permission === "denied" ? "blocked" : (await r?.pushManager.getSubscription()) ? "on" : r ? "off" : "none"));
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);

  async function enable() {
    setPush("busy");
    try {
      const r = await navigator.serviceWorker.ready;
      const { publicKey, web } = await (await fetch("/api/v1/push/subscribe")).json();
      const deviceName = navigator.userAgent.slice(0, 80);
      if (web) {
        const token = await fcmOn(web, r);
        await send("POST", { kind: "fcm", token, deviceName });
        localStorage.setItem("fcm", token); // what to remove when turned off
      } else {
        const j = (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(publicKey) })).toJSON();
        await send("POST", { kind: "webpush", endpoint: j.endpoint, keys: j.keys, deviceName });
      }
      setPush("on");
    } catch { setPush(Notification.permission === "denied" ? "blocked" : "off"); }
  }
  async function disable() {
    setPush("busy");
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      const fcm = localStorage.getItem("fcm");
      if (sub || fcm) await send("DELETE", { endpoint: fcm ?? sub!.endpoint });
      const { web } = fcm ? await (await fetch("/api/v1/push/subscribe")).json() : { web: null };
      if (web) await fcmOff(web).catch(() => {}); // the server has already forgotten this browser
      localStorage.removeItem("fcm");
      await sub?.unsubscribe();
      setPush("off");
    } catch { setPush("on"); }
  }

  if (!install && !ios && push === "none") return null;
  return (
    <div className="card stack">
      {install && <><p style={{ margin: 0 }}>Install Site Diary on this phone or computer: opens like an app, works with a weak signal.</p>
        <button className="btn blue" onClick={async () => { await install.prompt(); setInstall(null); }}>Install app</button></>}
      {ios && <p className="note" style={{ margin: 0 }}>iPhone: tap Share, then “Add to Home Screen”. Alerts work after that.</p>}
      {push === "off" && <button className="btn" onClick={enable}>Turn on alerts in this browser</button>}
      {push === "busy" && <button className="btn" disabled>Turning on…</button>}
      {push === "on" && <div className="row" style={{ padding: 0 }}><div className="main"><div className="t">Alerts are on here</div></div><button className="btn sm" onClick={disable}>Turn off</button></div>}
      {push === "blocked" && <p className="note" style={{ margin: 0 }}>Alerts are blocked for this site. Allow notifications in the browser settings.</p>}
    </div>
  );
}
