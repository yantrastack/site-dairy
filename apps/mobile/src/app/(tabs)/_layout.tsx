import { Tabs } from "expo-router";
import { Text, type ColorValue } from "react-native";
import { useSession } from "../../lib/session";
import { useC } from "../../theme";

const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ fontSize: 20, color }}>{glyph}</Text>;

/** Tabs by role: site people see attendance and Add first; money people get Money. Hidden tabs keep their route but no button. */
export default function TabsLayout() {
  const { can, t } = useSession();
  const C = useC();
  const header = { headerStyle: { backgroundColor: C.card }, headerTintColor: C.ink, headerTitleStyle: { fontWeight: "700" as const }, headerShadowVisible: false };
  return (
    <Tabs screenOptions={{ ...header, tabBarActiveTintColor: C.link, tabBarInactiveTintColor: C.mute, tabBarStyle: { backgroundColor: C.card, borderTopColor: C.line }, sceneStyle: { backgroundColor: C.bg }, tabBarLabelStyle: { fontSize: 12, fontWeight: "600" } }}>
      <Tabs.Screen name="index" options={{ title: t("Today"), tabBarIcon: icon("⌂") }} />
      <Tabs.Screen name="workers" options={{ title: t("Attendance"), tabBarIcon: icon("✓"), href: can("attendance.view") ? undefined : null }} />
      <Tabs.Screen name="add" options={{ title: t("Add"), tabBarIcon: icon("+"), href: can("docs.upload") || can("daily.write") ? undefined : null }} />
      <Tabs.Screen name="money" options={{ title: t("Money"), tabBarIcon: icon("₹"), href: can("money") ? undefined : null }} />
      <Tabs.Screen name="more" options={{ title: t("More"), tabBarIcon: icon("≡") }} />
    </Tabs>
  );
}
