import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import * as SecureStore from "expo-secure-store";
import * as Device from "expo-device";
import type { Perm } from "@site/shared";
import { tr } from "@site/i18n";
import { api, loadAuth, saveAuth, getServer, setSignedOutHandler } from "./api";
import { unregisterPush } from "./push";
import { clearReminders } from "./reminders";

export type Me = { id: number; name: string; role: string; locale: "en" | "te"; hideMoney: boolean; perms: Perm[] };
type Ctx = { me: Me | null; ready: boolean; signIn: (server: string, identifier: string, password: string) => Promise<void>; signOut: () => Promise<void>;
  setLocale: (l: "en" | "te") => Promise<void>; can: (p: Perm) => boolean; t: (s: string) => string };

const C = createContext<Ctx>(null as never);
export const useSession = () => useContext(C);

/** Holds the signed-in person. Works offline: the last known profile is kept with the token in the phone's secure storage. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);

  const keep = async (m: Me | null) => { setMe(m); if (m) await SecureStore.setItemAsync("me", JSON.stringify(m)); else await SecureStore.deleteItemAsync("me"); };
  const signOut = async () => { await unregisterPush(); await api("/auth/logout", { method: "POST" }).catch(() => {}); await saveAuth(getServer(), null); await keep(null); await clearReminders(); };

  useEffect(() => {
    setSignedOutHandler(() => { saveAuth(getServer(), null); keep(null); void clearReminders(); });
    (async () => {
      const { token } = await loadAuth();
      const cached = await SecureStore.getItemAsync("me");
      if (token && cached) setMe(JSON.parse(cached));
      setReady(true);
      if (token) api<Me>("/me").then(keep).catch(() => {}); // refresh role/permissions when online
    })();
  }, []);

  const value: Ctx = {
    me, ready, signOut,
    signIn: async (server, identifier, password) => {
      await saveAuth(server, null);
      const r = await api<{ token: string; user: Me }>("/auth/login", { method: "POST", body: { identifier, password, deviceName: Device.deviceName ?? Device.modelName ?? undefined } });
      await saveAuth(server, r.token);
      await keep(r.user);
    },
    setLocale: async (locale) => { if (me) await keep({ ...me, locale }); await api("/me", { method: "PATCH", body: { locale } }).catch(() => {}); },
    can: (p) => !!me && me.perms.includes(p), // the server decides; the list came with sign-in
    t: tr(me?.locale ?? "te"),
  };
  return <C.Provider value={value}>{children}</C.Provider>;
}
