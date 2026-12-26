import { useEffect, useState } from "react";
import { Alert, ScrollView, TextInput, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { File, Paths } from "expo-file-system";
import * as XLSX from "xlsx";
import { signed } from "../lib/files";
import { enqueue, keepLocal } from "../lib/outbox";
import { useSession } from "../lib/session";
import { useC } from "../theme";
import { Btn, Card, Choice, Err, H, Screen, T } from "../ui";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_ROWS = 300, MAX_COLS = 20;

/**
 * Open an .xlsx (from the phone or the Docs folder), edit cell values, save it back to the "Excel sheets" folder or share it.
 * shortcut: values only; formulas show their last result and formatting is kept by SheetJS but not editable here. Use desktop Excel for layout work.
 */
export default function Excel() {
  const C = useC();
  const { key } = useLocalSearchParams<{ key?: string }>();
  const { can } = useSession();
  const [wb, setWb] = useState<XLSX.WorkBook | null>(null);
  const [name, setName] = useState("sheet.xlsx");
  const [sheet, setSheet] = useState("");
  const [, bump] = useState(0);
  const [err, setErr] = useState<unknown>(null);

  const load = (b64: string, n: string) => { const w = XLSX.read(b64, { type: "base64" }); setWb(w); setSheet(w.SheetNames[0]); setName(n); };
  useEffect(() => {
    if (!key) return;
    (async () => {
      try {
        const s = await signed(key);
        const f = await File.downloadFileAsync(s.url, new File(Paths.cache, `${Date.now()}.xlsx`));
        load(await f.base64(), `${s.title}.xlsx`);
      } catch (e) { setErr(e); }
    })();
  }, [key]);

  async function openLocal() {
    const r = await DocumentPicker.getDocumentAsync({ type: [XLSX_MIME, "application/vnd.ms-excel", "text/csv"], copyToCacheDirectory: true });
    if (r.canceled) return;
    try { load(await new File(r.assets[0].uri).base64(), r.assets[0].name); } catch (e) { setErr(e); }
  }
  function blank() {
    const w = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet([["Item", "Qty", "Unit", "Rate", "Amount"]]), "Sheet1");
    setWb(w); setSheet("Sheet1"); setName(`sheet-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }
  function writeFile() {
    const out = new File(Paths.cache, name.replace(/[^\w.-]/g, "_").replace(/(\.xlsx)?$/i, ".xlsx"));
    if (out.exists) out.delete();
    out.create();
    out.write(XLSX.write(wb!, { type: "base64", bookType: "xlsx" }), { encoding: "base64" });
    return out;
  }
  function saveToApp() {
    const f = writeFile();
    const local = keepLocal(f.uri, f.name);
    enqueue({ label: `Sheet ${f.name}`, files: [{ uri: local, name: f.name, mime: XLSX_MIME, size: new File(local).size ?? 0, folder: "sheets", title: f.name.replace(/\.xlsx$/, "") }] });
    Alert.alert("Saved", "Saved to Docs → Excel sheets (uploads when online).");
  }

  const ws = wb && sheet ? wb.Sheets[sheet] : null;
  const range = ws?.["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
  const rows = Math.min(range.e.r + 2, MAX_ROWS), cols = Math.min(range.e.c + 2, MAX_COLS);
  function setCell(r: number, c: number, v: string) {
    if (!ws) return;
    const ref = XLSX.utils.encode_cell({ r, c });
    const n = Number(v);
    if (v === "") delete ws[ref];
    else ws[ref] = v.trim() !== "" && !Number.isNaN(n) ? { t: "n", v: n } : { t: "s", v };
    const e = { r: Math.max(range.e.r, r), c: Math.max(range.e.c, c) };
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e });
    bump((x) => x + 1);
  }
  return (
    <Screen>
      <Stack.Screen options={{ title: wb ? name : "Excel" }} />
      <Err error={err} />
      {!wb && <Card><H>Open a sheet</H><T mute>Open an Excel file from this phone, or from Docs → a file → “Open in sheet editor”.</T>
        <Btn label="Open from phone" onPress={openLocal} /><Btn kind="plain" label="New blank sheet" onPress={blank} /></Card>}
      {wb && <>
        {wb.SheetNames.length > 1 && <Choice value={sheet} options={wb.SheetNames.map((n) => [n, n] as [string, string])} onChange={setSheet} />}
        <ScrollView horizontal style={{ backgroundColor: C.card, borderRadius: 12 }}>
          <View>
            <View style={{ flexDirection: "row" }}>{Array.from({ length: cols }, (_, c) => <T key={c} mute>{"      " + XLSX.utils.encode_col(c) + "       "}</T>)}</View>
            {Array.from({ length: rows }, (_, r) => (
              <View key={r} style={{ flexDirection: "row" }}>
                {Array.from({ length: cols }, (_, c) => {
                  const cell = ws?.[XLSX.utils.encode_cell({ r, c })];
                  return <TextInput key={`${sheet}${r}:${c}`} accessibilityLabel={`${XLSX.utils.encode_col(c)}${r + 1}`} defaultValue={cell ? String(cell.w ?? cell.v ?? "") : ""} onEndEditing={(e) => setCell(r, c, e.nativeEvent.text)}
                    style={{ width: 96, height: 40, borderWidth: 0.5, borderColor: C.line, paddingHorizontal: 6, fontSize: 14, color: C.ink, fontWeight: r === 0 ? "700" : "400" }} />;
                })}
              </View>
            ))}
          </View>
        </ScrollView>
        {range.e.r + 1 > MAX_ROWS && <T mute>Showing the first {MAX_ROWS} rows.</T>}
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {can("docs.upload") && <Btn label="Save to app" onPress={saveToApp} />}
          <Btn kind="plain" label="Share / open in Excel" onPress={() => Sharing.shareAsync(writeFile().uri, { mimeType: XLSX_MIME, UTI: "org.openxmlformats.spreadsheetml.sheet" }).catch(setErr)} />
          <Btn kind="plain" label="Close" onPress={() => setWb(null)} />
        </View>
      </>}
    </Screen>
  );
}
