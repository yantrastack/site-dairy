import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import Storage from "expo-sqlite/kv-store";
import { router } from "expo-router";
import { api } from "./api";

Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });

/** Ask to show alerts (the system asks the person only the first time). */
export async function askAlerts() {
  if (Platform.OS === "android") await Notifications.setNotificationChannelAsync("default", { name: "Site alerts", importance: Notifications.AndroidImportance.HIGH });
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** This phone's address on the server, once registered. */
export const pushToken = () => Storage.getItemSync("pushToken");

/** iPhones get their Firebase token from Firebase's own SDK; it is only in builds made with GoogleService-Info.plist. */
async function firebaseToken(): Promise<string> {
  if (Platform.OS === "android") return (await Notifications.getDevicePushTokenAsync()).data;
  const { getMessaging, getToken } = await import("@react-native-firebase/messaging");
  return getToken(getMessaging());
}

/**
 * Ask for alert permission and register this phone with the server: through Firebase when both the server and this build have it,
 * else with an Expo push token (needs an EAS project id: run `eas init` once). Without either, alerts from the server stay off and everything else works.
 */
export async function registerPush(): Promise<string | null> {
  if (!Device.isDevice) return "Alerts need a real phone (not a simulator).";
  const inBuild = Constants.expoConfig?.extra?.firebase?.[Platform.OS];
  const fcm = inBuild && (await api<{ firebase: boolean }>("/push/subscribe")).firebase;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!fcm && !projectId) return "Alerts are not set up yet: the owner must add Firebase to the app and the server.";
  if (!(await askAlerts())) return "Alerts are off. Allow notifications for Site Diary in phone settings.";
  const token = fcm ? await firebaseToken() : (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  await api("/push/subscribe", { method: "POST", body: { kind: fcm ? "fcm" : "expo", token, deviceName: Device.deviceName ?? Device.modelName ?? null, replaces: pushToken() } });
  Storage.setItemSync("pushToken", token);
  return null;
}

/** Before signing out: this phone must not get the person's alerts any more. */
export async function unregisterPush() {
  const endpoint = pushToken();
  if (!endpoint) return;
  await api("/push/subscribe", { method: "DELETE", body: { endpoint } }).catch(() => {});
  Storage.removeItemSync("pushToken");
}

/** Tapping an alert opens the matching screen (alerts carry web paths like /app/issues). */
export function routeAlerts() {
  const open = (url?: string) => {
    if (!url) return;
    const map: [RegExp, string][] = [[/^\/app\/issues/, "/issues"], [/^\/app\/site/, "/site"], [/^\/app\/purchases/, "/purchases"], [/^\/app\/review|^\/app\/inbox/, "/inbox"], [/^\/app\/daily/, "/daily"], [/^\/app\/reminders/, "/reminders"]];
    router.push((map.find(([re]) => re.test(url))?.[1] ?? "/") as never);
  };
  const last = Notifications.getLastNotificationResponse();
  if (last) open(last.notification.request.content.data?.url as string);
  const sub = Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data?.url as string));
  return () => sub.remove();
}
