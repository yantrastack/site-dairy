import { useState } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { tr } from "@site/i18n";
import { useSession } from "../lib/session";
import { defaultServer } from "../lib/api";
import { useC } from "../theme";
import { Btn, Card, Err, Field, Screen, Txt } from "../ui";

export default function Login() {
  const { signIn } = useSession();
  const [server, setServer] = useState(defaultServer());
  const [id, setId] = useState(""), [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false), [err, setErr] = useState<unknown>(null);
  const [showServer, setShowServer] = useState(!defaultServer());
  const t = tr("te");
  const C = useC();
  async function go() {
    setBusy(true); setErr(null);
    try { await signIn(server.trim(), id.trim(), pw); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.hero }}>
      <StatusBar style="light" />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <Screen bg={C.hero}>
          <View style={{ paddingVertical: 32, gap: 6 }}>
            <Txt color="onHero" fontSize={30} fontWeight="800">Site Diary</Txt>
            <Txt color="onHero" opacity={0.8} fontSize={16}>{t("Sign in")} · Sign in</Txt>
          </View>
          <Card>
            <Field label="Phone or email" value={id} onChangeText={setId} autoCapitalize="none" autoComplete="username" keyboardType="email-address" textContentType="username" />
            <Field label="PIN or password" value={pw} onChangeText={setPw} secureTextEntry autoComplete="password" textContentType="password" onSubmitEditing={go} />
            {showServer ? <Field label="Server address" value={server} onChangeText={setServer} autoCapitalize="none" keyboardType="url" placeholder="https://your-app.vercel.app" />
              : <Txt color="mute" onPress={() => setShowServer(true)}>Server: {server} (change)</Txt>}
            <Err error={err} />
            <Btn label="Sign in" onPress={go} busy={busy} disabled={!id || !pw || !server} />
          </Card>
        </Screen>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
