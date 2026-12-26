import type { FirebaseWeb } from "./firebase";

/** Browser side of Firebase alerts. The SDK is loaded only when the owner set Firebase up; our own sw.js shows the alerts. */
async function messaging(web: FirebaseWeb) {
  const [{ initializeApp }, m] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
  return { m, msg: m.getMessaging(initializeApp(web.config)) };
}

/** Registers this browser and returns its Firebase installation ID, the address alerts are sent to. */
export async function fcmOn(web: FirebaseWeb, sw: ServiceWorkerRegistration) {
  // Firebase reuses any push subscription it finds, and one made with our own Web Push key would never receive its messages.
  await (await sw.pushManager.getSubscription())?.unsubscribe();
  const { m, msg } = await messaging(web);
  return new Promise<string>((resolve, reject) => {
    m.onRegistered(msg, resolve);
    m.register(msg, { vapidKey: web.vapidKey, serviceWorkerRegistration: sw }).catch(reject);
  });
}

export async function fcmOff(web: FirebaseWeb) {
  const { m, msg } = await messaging(web);
  await m.unregister(msg);
}
