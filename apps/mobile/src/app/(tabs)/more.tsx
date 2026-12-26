import { useEffect, useState } from "react";
import { Alert } from "react-native";
import { router } from "expo-router";
import { ROLES, type Perm, type Role } from "@site/shared";
import { useSession } from "../../lib/session";
import { onOutboxChange, pending } from "../../lib/outbox";
import { registerPush } from "../../lib/push";
import { Btn, Card, Choice, H, Row, Screen, T } from "../../ui";

const LINKS: { href: string; label: string; perm?: Perm }[] = [
  { href: "/daily", label: "Daily updates", perm: "daily.view" },
  { href: "/issues", label: "Problems", perm: "issues.view" },
  { href: "/purchases", label: "Purchases", perm: "purchases.view" },
  { href: "/reminders", label: "Reminders" },
  { href: "/inbox", label: "Inbox", perm: "review" },
  { href: "/docs", label: "Docs", perm: "docs.view" },
  { href: "/excel", label: "Excel sheets", perm: "docs.view" },
  { href: "/site", label: "Site status", perm: "daily.view" },
  { href: "/tools", label: "Measure & tools", perm: "daily.view" },
  { href: "/agent", label: "AI helper", perm: "agent" },
];

export default function More() {
  const { me, t, can, signOut, setLocale } = useSession();
  const [waiting, setWaiting] = useState(pending().length);
  useEffect(() => onOutboxChange(() => setWaiting(pending().length)), []);
  return (
    <Screen>
      <Card>
        <H>{me?.name}</H>
        <T mute>{ROLES[me?.role as Role] ?? me?.role}{me?.hideMoney ? ", money hidden" : ""}</T>
        <Choice value={me?.locale ?? "te"} options={[["te", "తెలుగు"], ["en", "English"]]} onChange={setLocale} />
      </Card>
      <Row title={`Sync${waiting ? ` (${waiting} waiting)` : ""}`} sub={waiting ? "Saved on this phone, not sent yet" : "Everything is sent"} tone={waiting ? "wait" : "ok"} onPress={() => router.push("/sync")} />
      {LINKS.filter((l) => !l.perm || can(l.perm)).map((l) => <Row key={l.href} title={t(l.label)} onPress={() => router.push(l.href as never)} />)}
      <Btn kind="plain" label="Turn on alerts" onPress={async () => { const msg = await registerPush().catch((e) => (e as Error).message); Alert.alert("Alerts", msg ?? "Alerts are on for this phone."); }} />
      <Btn kind="danger" label={t("Sign out")} onPress={() => Alert.alert(t("Sign out"), waiting ? `${waiting} items are not sent yet and will be lost.` : "Sign out of this phone?", [{ text: "Cancel" }, { text: t("Sign out"), style: "destructive", onPress: signOut }])} />
    </Screen>
  );
}
