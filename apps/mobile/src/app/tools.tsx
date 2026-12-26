import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { Stack } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Accelerometer, Magnetometer } from "expo-sensors";
import { MeasurementInput } from "@site/shared";
import { api } from "../lib/api";
import { enqueue } from "../lib/outbox";
import { useSession } from "../lib/session";
import { useC } from "../theme";
import { Btn, Card, Choice, Err, Field, H, Row, Screen, T } from "../ui";

const DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** Phone sensors as site tools: compass (Vastu facing), spirit level, and a log of tape measurements per room. */
export default function Tools() {
  const { can } = useSession();
  const [tool, setTool] = useState<"compass" | "level" | "tape">("compass");
  return (
    <Screen>
      <Stack.Screen options={{ title: "Measure & tools" }} />
      <Choice value={tool} options={[["compass", "Compass"], ["level", "Level"], ["tape", "Measurements"]]} onChange={setTool} />
      {tool === "compass" && <Compass />}
      {tool === "level" && <Level />}
      {tool === "tape" && <Tape canWrite={can("daily.write")} />}
    </Screen>
  );
}

function Compass() {
  const C = useC();
  const [deg, setDeg] = useState<number | null>(null);
  useEffect(() => {
    Magnetometer.setUpdateInterval(200);
    const sub = Magnetometer.addListener(({ x, y }) => { const a = (Math.atan2(y, x) * 180) / Math.PI; setDeg(Math.round((90 - a + 360) % 360)); });
    return () => sub.remove();
  }, []);
  return (
    <Card style={{ alignItems: "center" }}>
      <Text style={{ fontSize: 64, fontWeight: "800", color: C.ink }} accessibilityLiveRegion="polite">{deg == null ? "…" : `${deg}°`}</Text>
      <H>{deg == null ? "No compass on this phone" : `Facing ${DIRS[Math.round(deg / 45) % 8]}`}</H>
      <T mute>Hold the phone flat, top edge pointing the way you face. Keep away from steel rods and the meter box; they pull the needle. Wave the phone in a figure 8 to calibrate.</T>
    </Card>
  );
}

function Level() {
  const C = useC();
  const [a, setA] = useState({ x: 0, y: 0 });
  useEffect(() => { Accelerometer.setUpdateInterval(100); const sub = Accelerometer.addListener(({ x, y, z }) => setA({ x: (Math.atan2(x, Math.hypot(y, z)) * 180) / Math.PI, y: (Math.atan2(y, Math.hypot(x, z)) * 180) / Math.PI })); return () => sub.remove(); }, []);
  const flat = Math.abs(a.x) < 0.5 && Math.abs(a.y) < 0.5;
  return (
    <Card style={{ alignItems: "center" }}>
      <View style={{ width: 200, height: 200, borderRadius: 100, borderWidth: 2, borderColor: flat ? C.ok : C.line, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: flat ? C.ok : C.hivis, transform: [{ translateX: Math.max(-86, Math.min(86, -a.x * 8)) }, { translateY: Math.max(-86, Math.min(86, a.y * 8)) }] }} />
      </View>
      <H>{flat ? "Level ✓" : `${Math.abs(a.x).toFixed(1)}° × ${Math.abs(a.y).toFixed(1)}°`}</H>
      <T mute>Lay the phone on the surface (sill, slab, tile). A phone level is good to about half a degree: check with a real level before plastering.</T>
    </Card>
  );
}

type M = { id: number; room: string | null; label: string; valueMm: number; method: string; by: string | null };
function Tape({ canWrite }: { canWrite: boolean }) {
  const q = useQuery({ queryKey: ["measurements"], queryFn: () => api<M[]>("/measurements") });
  const [room, setRoom] = useState(""), [label, setLabel] = useState(""), [ft, setFt] = useState(""), [inch, setInch] = useState("");
  const [err, setErr] = useState<string | null>(null);
  function save() {
    const mm = Math.round((Number(ft || 0) * 12 + Number(inch || 0)) * 25.4);
    const r = MeasurementInput.safeParse({ room, label, valueMm: mm, method: "tape" });
    if (!r.success) return setErr("Add what you measured and the length.");
    enqueue({ label: `${label}: ${ft}'${inch}"`, request: { method: "POST", path: "/measurements", body: r.data }, files: [] });
    setLabel(""); setFt(""); setInch(""); setErr(null); setTimeout(() => q.refetch(), 2000);
  }
  const show = (mm: number) => { const i = mm / 25.4; return `${Math.floor(i / 12)}' ${Math.round(i % 12)}" (${(mm / 1000).toFixed(2)} m)`; };
  return (<>
    {canWrite && <Card>
      <Field label="Room" value={room} onChangeText={setRoom} placeholder="Bedroom 1" />
      <Field label="What" value={label} onChangeText={setLabel} placeholder="Window opening width" />
      <View style={{ flexDirection: "row", gap: 8 }}><View style={{ flex: 1 }}><Field label="Feet" value={ft} onChangeText={setFt} keyboardType="number-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Inches" value={inch} onChangeText={setInch} keyboardType="decimal-pad" /></View></View>
      <Err error={err} />
      <Btn label="Save measurement" onPress={save} />
    </Card>}
    {q.data?.map((m) => <Row key={m.id} title={`${m.label}: ${show(m.valueMm)}`} sub={[m.room, m.by].filter(Boolean).join(" · ")} />)}
  </>);
}
