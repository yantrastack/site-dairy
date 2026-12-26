import { useEffect } from "react";
import { AppState } from "react-native";
import { Stack, Redirect, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { SessionProvider, useSession } from "../lib/session";
import { onOutboxChange, startOutbox } from "../lib/outbox";
import { registerPush, routeAlerts } from "../lib/push";
import { syncReminders } from "../lib/reminders";
import { Loading } from "../ui";
import { ThemeProvider, useC } from "../theme";

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

const refreshReminders = () => void qc.invalidateQueries({ queryKey: ["reminders"] });

function Gate() {
  const { me, ready, t } = useSession();
  const seg = useSegments();
  const C = useC();
  useEffect(() => { if (me) { const stop = startOutbox(); const off = routeAlerts(); void registerPush().catch(() => {}).finally(refreshReminders); return () => { stop(); off(); }; } }, [me?.id]);
  useQuery({ queryKey: ["reminders", me?.id], queryFn: syncReminders, enabled: !!me }); // always mounted: fetching the list is what makes the phone ring
  useEffect(() => { const s = AppState.addEventListener("change", (a) => { if (a === "active") refreshReminders(); }); return () => s.remove(); }, []);
  useEffect(() => onOutboxChange(() => void qc.invalidateQueries()), []); // a queued save went out: show it
  if (!ready) return <Loading />;
  if (!me && seg[0] !== "login") return <Redirect href="/login" />;
  if (me && seg[0] === "login") return <Redirect href="/" />;
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: C.card }, headerTintColor: C.ink, headerTitleStyle: { fontWeight: "700" }, headerShadowVisible: false, contentStyle: { backgroundColor: C.bg }, headerBackTitle: t("Back") }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="login" options={{ headerShown: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={qc}>
      <ThemeProvider><SessionProvider><Gate /></SessionProvider></ThemeProvider>
      <StatusBar style="auto" />
    </QueryClientProvider>
  );
}
