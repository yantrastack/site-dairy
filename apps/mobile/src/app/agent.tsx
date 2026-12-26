import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Linking, Platform, Text, View } from "react-native";
import { Stack } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, getServer, stream } from "../lib/api";
import { pick, pickDocument } from "../lib/capture";
import { upload } from "../lib/outbox";
import { useSession } from "../lib/session";
import { useC } from "../theme";
import { Btn, Card, Chip, Err, Field, Loading, Row, Screen, T, Txt } from "../ui";

/* Same shapes as apps/web/lib/draft-types.ts. */
type Draft = { id: number; kind: string; title: string; status: "open" | "saving" | "saved" | "dropped"; rows: [string, string][]; items: { name: string; qty: string; rate: string; amount: string }[]; missing: string[]; warnings: string[]; saveLabel: string };
type Msg = { id: number; role: "user" | "assistant"; text: string; files: { id: number; title: string }[]; drafts: Draft[]; agents: string[] };
type Line = { step: string } | { chatId: number; user: Msg; reply: Msg } | { error: string };
type Chat = { id: number; title: string };

export default function Agent() {
  const { t, can } = useSession(), qc = useQueryClient();
  const chats = useQuery({ queryKey: ["chats"], queryFn: () => api<Chat[]>("/agent") });
  const [chatId, setChatId] = useState<number | null>(null), [msgs, setMsgs] = useState<Msg[] | null>(null), [old, setOld] = useState(false);
  const [text, setText] = useState(""), [files, setFiles] = useState<{ id: number; name: string }[]>([]);
  const [asked, setAsked] = useState<string | null>(null), [step, setStep] = useState(""), [adding, setAdding] = useState(false), [err, setErr] = useState<unknown>(null);

  async function open(id: number | null) {
    setOld(false); setErr(null); setChatId(id); setFiles([]);
    if (!id) return setMsgs([]);
    setMsgs(null);
    try { setMsgs(await api<Msg[]>(`/agent?chat=${id}`)); } catch (e) { setErr(e); setMsgs([]); }
  }
  // Carry on the last chat when the screen opens.
  useEffect(() => { if (msgs === null && !chatId) { if (chats.data) void open(chats.data[0]?.id ?? null); else if (chats.error) { setErr(chats.error); setMsgs([]); } } }, [chats.data, chats.error]);

  async function add(src: "camera" | "gallery" | "file") {
    setErr(null);
    try {
      const got = src === "file" ? await pickDocument("chat", true) : await pick(src, "chat"), room = 5 - files.length;
      if (got.length > room) setErr(new Error(t("Only 5 files can go in one message. Send the rest after this.")));
      setAdding(true);
      for (const f of got.slice(0, room)) { const { id } = await upload(f); setFiles((x) => [...x, { id, name: f.name }]); }
    } catch (e) { setErr(e); } finally { setAdding(false); }
  }
  async function send() {
    const q = text.trim(), sent = files;
    setText(""); setFiles([]); setAsked(q || sent.map((f) => f.name).join(", ")); setStep(""); setErr(null);
    let done = false;
    try {
      await stream<Line>("/agent", { chatId, text: q, documentIds: sent.map((f) => f.id) }, (e) => {
        if ("step" in e) setStep(e.step);
        else if ("error" in e) throw new ApiError(400, "CHAT", e.error);
        else {
          done = true;
          const newer = new Set(e.reply.drafts.map((d) => d.id));
          setChatId(e.chatId); setMsgs((m) => [...(m ?? []).map((x) => ({ ...x, drafts: x.drafts.filter((d) => !newer.has(d.id)) })), e.user, e.reply]);
        }
      });
      if (!done) throw new Error("The answer did not arrive. Open this chat again in a minute.");
    } catch (e) { setErr(e); if (!done) { setText(q); setFiles(sent); } }
    finally { setAsked(null); void chats.refetch(); }
  }
  async function act(d: Draft, action: "save" | "drop") {
    try {
      const n = await api<Draft>(`/drafts/${d.id}`, { method: "POST", body: { action } });
      setMsgs((m) => (m ?? []).map((x) => ({ ...x, drafts: x.drafts.map((y) => (y.id === n.id ? n : y)) })));
      if (action === "save") void qc.invalidateQueries();
    } catch (e) { Alert.alert(t("Not saved"), (e as Error).message); }
  }

  const busy = asked !== null;
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <Screen endKey={`${msgs?.at(-1)?.id ?? ""} ${busy}`}>
        <Stack.Screen options={{ title: t("AI helper") }} />
        {!!chats.data?.length && !busy && <View style={{ flexDirection: "row", gap: 8 }}><Btn small kind="plain" label={t("New chat")} onPress={() => open(null)} /><Btn small kind="plain" label={t("Old chats")} onPress={() => setOld(!old)} /></View>}
        {old && chats.data?.map((c) => <Row key={c.id} title={c.title} onPress={() => open(c.id)} />)}
        {msgs === null && <Loading />}
        {msgs?.length === 0 && !busy && <T mute>{t("Send a bill, paper, drawing or photo, or ask anything in Telugu or English. I ask when something is missing, and nothing is saved until you tap Save.")}</T>}
        {msgs?.map((m) => <View key={m.id} style={{ gap: 8 }}><Bubble me={m.role === "user"} text={[...m.files.map((f) => `📎 ${f.title}`), m.text].filter(Boolean).join("\n")} note={m.agents.map(t).join(", ")} />{m.drafts.map((d) => <DraftCard key={d.id} d={d} act={act} edit={() => setText(`${t(d.title)}: `)} />)}</View>)}
        {busy && <><Bubble me text={asked} /><T mute>{step || t("Thinking…")}</T></>}
        <Err error={err} />
        {files.map((f) => <Row key={f.id} title={f.name} right={<Btn small kind="plain" label={t("Remove")} onPress={() => setFiles((x) => x.filter((y) => y.id !== f.id))} />} />)}
        {/* Autocorrect turns Telugu in English letters into other words ("Avunu" became "Acini"). */}
        <Field label={t("Message")} value={text} onChangeText={setText} multiline autoCorrect={false} spellCheck={false} />
        {can("docs.upload") && <View style={{ flexDirection: "row", gap: 8 }}>
          <Btn small kind="plain" label={`📷 ${t("Take photo")}`} busy={adding} disabled={busy} onPress={() => add("camera")} />
          <Btn small kind="plain" label={t("Gallery")} disabled={busy || adding} onPress={() => add("gallery")} />
          <Btn small kind="plain" label={t("File")} disabled={busy || adding} onPress={() => add("file")} />
        </View>}
        <Btn label={t("Send")} busy={busy} onPress={send} disabled={adding || msgs === null || (!text.trim() && !files.length)} />
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Bubble({ me, text, note }: { me: boolean; text: string; note?: string }) {
  const C = useC();
  return <View style={{ alignSelf: me ? "flex-end" : "flex-start", maxWidth: "90%", gap: 4 }}>
    <View style={{ backgroundColor: me ? C.primary : C.card, borderColor: me ? C.primary : C.line, borderWidth: 1, borderRadius: 14, padding: 12 }}><Text selectable style={{ fontSize: 16, color: me ? C.onPrimary : C.ink }}>{text}</Text></View>
    {!!note && <T mute>{note}</T>}
  </View>;
}

/** Something the chat understood, waiting for a tap. */
function DraftCard({ d, act, edit }: { d: Draft; act: (d: Draft, a: "save" | "drop") => Promise<void>; edit: () => void }) {
  const { t } = useSession();
  const [busy, setBusy] = useState(false);
  const go = async (a: "save" | "drop") => { setBusy(true); await act(d, a); setBusy(false); };
  return (
    <Card>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}><T bold>{t(d.title)}</T>{d.status === "saved" ? <Chip label={t("Saved")} tone="ok" /> : d.status === "dropped" ? <Chip label={t("Not saved")} /> : null}</View>
      {d.rows.map(([k, v], i) => <View key={i} style={{ flexDirection: "row", gap: 12 }}><View style={{ width: 96 }}><T mute>{t(k)}</T></View><View style={{ flex: 1 }}><T>{v}</T></View></View>)}
      {d.items.map((x, i) => <T key={i} mute>{[x.name, [x.qty, x.rate && `× ${x.rate}`].filter(Boolean).join(" "), x.amount].filter(Boolean).join(" · ")}</T>)}
      {d.status === "open" && <>
        {d.missing.map((m) => <Txt key={m} color="wait" fontWeight="600">{m}</Txt>)}
        {d.warnings.map((m) => <T key={m} mute>⚠ {m}</T>)}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Btn small label={t(d.saveLabel)} busy={busy} disabled={d.missing.length > 0} onPress={() => go("save")} />
          {d.kind === "plan" && <Btn small kind="plain" label={t("See in 3D")} onPress={() => Linking.openURL(`${getServer()}/planner/draft/${d.id}`)} />}
          <Btn small kind="plain" label={t("Edit")} disabled={busy} onPress={edit} />
          <Btn small kind="plain" label={t("Don't save")} disabled={busy} onPress={() => go("drop")} />
        </View>
      </>}
    </Card>
  );
}
