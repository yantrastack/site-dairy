import { useState } from "react";
import { Alert, View } from "react-native";
import { Image } from "expo-image";
import { FOLDERS } from "@site/shared";
import { pick, pickDocument } from "../../lib/capture";
import { enqueue, type LocalFile } from "../../lib/outbox";
import { useSession } from "../../lib/session";
import { Btn, Card, Choice, Field, H, Screen, T } from "../../ui";

/** Photo, video or file → saved on the phone at once, then sent to the cloud (now, or when back online). */
export default function Add() {
  const { t } = useSession();
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [folder, setFolder] = useState<string>("photos");
  const [title, setTitle] = useState("");
  const folders = FOLDERS.filter((f) => f.id !== "camera" && f.id !== "chat").map((f) => [f.id, f.label] as [string, string]);

  async function take(src: "camera" | "video" | "gallery" | "file") {
    try {
      const got = src === "file" ? await pickDocument(folder) : await pick(src, folder);
      if (src === "video") setFolder("photos");
      setFiles((f) => [...f, ...got]);
    } catch (e) { Alert.alert("Could not add", (e as Error).message); }
  }
  function send() {
    enqueue({ label: title || `${files.length} file(s) to ${folder}`, files: files.map((f) => ({ ...f, folder, title: title || null })) });
    setFiles([]); setTitle("");
    Alert.alert("Saved", "Saved on this phone. It uploads now, or when the phone is back online (see More → Sync).");
  }
  return (
    <Screen>
      <Card>
        <H>{t("Add")}</H>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Btn label={`📷 ${t("Take photo")}`} onPress={() => take("camera")} />
          <Btn label="🎥 Video" onPress={() => take("video")} />
          <Btn kind="plain" label="Gallery" onPress={() => take("gallery")} />
          <Btn kind="plain" label="PDF / Excel" onPress={() => take("file")} />
        </View>
      </Card>
      {files.length > 0 && <Card>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {files.map((f) => f.mime.startsWith("image/") ? <Image key={f.uri} source={{ uri: f.uri }} style={{ width: 96, height: 96, borderRadius: 10 }} accessibilityLabel={f.name} />
            : <T key={f.uri}>{f.mime.startsWith("video/") ? "🎥" : "📄"} {f.name} ({Math.round(f.size / 1024)} KB)</T>)}
        </View>
        {files.some((f) => f.lat) && <T mute>📍 Location saved with the photo</T>}
        <T bold>Folder</T>
        <Choice value={folder} options={folders} onChange={setFolder} />
        <Field label="Title (optional)" value={title} onChangeText={setTitle} />
        <Btn label={`Send ${files.length}`} onPress={send} />
        <Btn kind="plain" label="Clear" onPress={() => setFiles([])} />
      </Card>}
    </Screen>
  );
}
