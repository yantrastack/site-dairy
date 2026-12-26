import { useState } from "react";
import { Alert } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { LedgerInput, fmtDate, inr } from "@site/shared";
import { api, newKey } from "../../lib/api";
import { useSession } from "../../lib/session";
import { Btn, Card, Choice, Err, Field, H, Loading, Row, Screen, T } from "../../ui";

type Entry = { id: number; date: string; kind: string; amount: number; mode: string | null; note: string | null; billId: number | null };
type Bill = { id: number; billNo: string | null; date: string; total: number; paid: number };
type K = { contact: { id: number; name: string; phone: string | null }; balance: number; entries: Entry[]; bills: Bill[] };

/** A dealer's khata. Payment goes straight to the server (never queued): the server refuses paying more than a bill's due. */
export default function Khata() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["khata", id], queryFn: () => api<K>(`/contacts/${id}/ledger`) });
  const [amount, setAmount] = useState(""), [mode, setMode] = useState<"UPI" | "Cash" | "Bank">("UPI"), [billId, setBillId] = useState<string>("");
  const [busy, setBusy] = useState(false), [err, setErr] = useState<unknown>(null);
  const [key, setKey] = useState(newKey());
  const open = q.data?.bills.filter((b) => b.paid < b.total) ?? [];

  async function pay() {
    const r = LedgerInput.safeParse({ contactId: Number(id), kind: "payment", amount: Math.round(Number(amount)), billId: billId ? Number(billId) : null, mode, source: "own" });
    if (!r.success) return setErr(new Error("Enter the amount in rupees."));
    setBusy(true); setErr(null);
    try {
      await api("/ledger", { method: "POST", body: r.data, key }); // same key if the person taps twice
      setAmount(""); setKey(newKey());
      await q.refetch(); qc.invalidateQueries({ queryKey: ["dues"] });
      Alert.alert("Saved", `${inr(r.data.amount)} paid to ${q.data?.contact.name}.`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <Screen refreshing={q.isRefetching} onRefresh={q.refetch}>
      <Stack.Screen options={{ title: q.data?.contact.name ?? "Khata" }} />
      <Err error={q.error} />
      {q.isLoading && <Loading />}
      {q.data && <>
        <Card><H>{q.data.balance > 0 ? `We owe ${inr(q.data.balance)}` : q.data.balance < 0 ? `Advance ${inr(-q.data.balance)}` : "Settled"}</H>{q.data.contact.phone && <T mute>{q.data.contact.phone}</T>}</Card>
        {can("money.write") && <Card>
          <H>Record a payment</H>
          <Field label="Amount ₹" value={amount} onChangeText={setAmount} keyboardType="number-pad" />
          <Choice value={mode} options={[["UPI", "UPI"], ["Cash", "Cash"], ["Bank", "Bank"]]} onChange={setMode} />
          {open.length > 0 && <Choice value={billId} options={[["", "No bill"], ...open.map((b) => [String(b.id), `${b.billNo ?? "Bill"}: ${inr(b.total - b.paid)} due`] as [string, string])]} onChange={setBillId} />}
          <Err error={err} />
          <Btn label="Save payment" onPress={pay} busy={busy} disabled={!amount} />
        </Card>}
        {q.data.entries.map((e) => <Row key={e.id} title={`${e.kind === "purchase" ? "Bought" : e.kind === "payment" ? "Paid" : e.kind === "advance" ? "Advance" : e.kind} ${inr(e.amount)}`} sub={[fmtDate(e.date, true), e.mode, e.note].filter(Boolean).join(" · ")} tone={e.kind === "purchase" ? "wait" : "ok"} />)}
      </>}
    </Screen>
  );
}
