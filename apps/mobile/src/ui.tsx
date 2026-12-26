import { useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, TextInput, type TextInputProps, type ViewStyle } from "react-native";
import { Spinner, Text, XStack, YStack, styled } from "tamagui";
import { useC, useLook } from "./theme";

/** The app's building blocks, on Tamagui with the website's theme (Tailwind-style props: bg="card", color="ink", p="4"; colors in theme.tsx). */
/** `endKey`: go to the bottom each time this changes (a chat with a new message). */
export function Screen({ children, refreshing, onRefresh, bg, endKey }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; bg?: string; endKey?: string }) {
  const C = useC(), view = useRef<React.ComponentRef<typeof ScrollView>>(null), at = useRef(endKey);
  return <ScrollView ref={view} onContentSizeChange={() => { if (at.current !== endKey) { at.current = endKey; view.current?.scrollToEnd({ animated: false }); } }} style={{ backgroundColor: bg ?? C.bg }} contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 48 }} keyboardShouldPersistTaps="handled"
    refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.mute} /> : undefined}>{children}</ScrollView>;
}

const CardBox = styled(YStack, { bg: "card", p: 16, gap: 10, borderWidth: 1, borderColor: "line" });
export const Card = ({ children, style }: { children: ReactNode; style?: ViewStyle }) => <CardBox rounded={18 * useLook().rk} style={style}>{children}</CardBox>;

/** Text in the theme font. */
export const Txt = (p: React.ComponentProps<typeof Text>) => <Text fontFamily={useLook().font} color="ink" {...p} />;
export const H = ({ children }: { children: ReactNode }) => <Txt fontSize={18} fontWeight="700" role="heading">{children}</Txt>;
export const T = ({ children, mute, bold }: { children: ReactNode; mute?: boolean; bold?: boolean }) =>
  <Txt fontSize={mute ? 14 : 16} color={mute ? "mute" : "ink"} fontWeight={bold ? "700" : "400"}>{children}</Txt>;

export function Row({ title, sub, right, onPress, tone }: { title: string; sub?: string | null; right?: ReactNode; onPress?: () => void; tone?: "ok" | "bad" | "wait" }) {
  const { rk } = useLook();
  return (
    <XStack items="center" gap={12} bg="card" px={16} py={14} rounded={14 * rk} minH={56} borderWidth={1} borderColor="line"
      {...(onPress && { role: "button" as const, onPress, opacity: "1 press:0.6" })}>
      {tone && <YStack width={10} height={10} rounded={5} bg={tone} />}
      <YStack flex={1}><Txt fontSize={16} fontWeight="600">{title}</Txt>{!!sub && <Txt fontSize={14} color="mute">{sub}</Txt>}</YStack>
      {right}
    </XStack>
  );
}

const KIND = { blue: ["primary", "onPrimary", "primary"], plain: ["card", "ink", "line"], danger: ["bad", "#fff", "bad"], yellow: ["hivis", "onHivis", "hivis"] } as const;
export function Btn({ label, onPress, kind = "blue", busy, small, disabled }: { label: string; onPress: () => void; kind?: keyof typeof KIND; busy?: boolean; small?: boolean; disabled?: boolean }) {
  const [bg, fg, border] = KIND[kind], off = disabled || busy, { rk } = useLook();
  return (
    <XStack role="button" aria-disabled={off} disabled={off} onPress={off ? undefined : onPress} bg={bg} borderWidth={1} borderColor={border}
      rounded={(small ? 10 : 14) * rk} minH={small ? 40 : 48} px={small ? 12 : 18} py={small ? 8 : 14} items="center" justify="center"
      opacity={disabled ? 0.6 : "1 press:0.7"}>
      {busy ? <Spinner color={fg} /> : <Txt fontSize={small ? 14 : 16} fontWeight="700" color={fg}>{label}</Txt>}
    </XStack>
  );
}

// RN TextInput (not Tamagui Input): screens pass onChangeText and other TextInputProps.
export function Field({ label, style, ...p }: TextInputProps & { label: string }) {
  const { font, rk } = useLook(), C = useC();
  const [focus, setFocus] = useState(false);
  return (
    <YStack gap={4}>
      <Txt fontSize={14} fontWeight="600" color="mute">{label}</Txt>
      <TextInput accessibilityLabel={label} placeholderTextColor={C.mute} {...p}
        onFocus={(e) => { setFocus(true); p.onFocus?.(e); }} onBlur={(e) => { setFocus(false); p.onBlur?.(e); }}
        style={[{ borderWidth: 1, borderColor: focus ? C.primary : C.line, borderRadius: 12 * rk, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16, color: C.ink, backgroundColor: C.card,
          fontFamily: font === "body" ? "NotoSans_400Regular" : undefined }, p.multiline && { minHeight: 72, textAlignVertical: "top" }, style]} />
    </YStack>
  );
}

const PillBox = styled(XStack, { borderWidth: 1, borderColor: "line", px: 12, py: 6, self: "flex-start" });
const Pill = (p: React.ComponentProps<typeof PillBox>) => <PillBox rounded={useLook().rk ? 99 : 0} {...p} />;
export function Choice<V extends string>({ value, options, onChange }: { value: V; options: [V, string][]; onChange: (v: V) => void }) {
  return <XStack flexWrap="wrap" gap={8}>{options.map(([v, l]) => {
    const on = v === value;
    return <Pill key={v} role="radio" aria-checked={on} onPress={() => onChange(v)} bg={on ? "primary" : "card"} borderColor={on ? "primary" : "line"} opacity="1 press:0.7">
      <Txt fontWeight="600" color={on ? "onPrimary" : "ink"}>{l}</Txt></Pill>;
  })}</XStack>;
}

export const Chip = ({ label, tone }: { label: string; tone?: "ok" | "bad" | "wait" }) =>
  <Pill borderColor={tone ? tone : "line"} bg={tone ? `${tone}Soft` as const : "card"}><Txt fontWeight="600" fontSize={13} color={tone ? tone : "mute"}>{label}</Txt></Pill>;
export const Empty = ({ children }: { children: ReactNode }) => <Txt fontSize={14} color="mute" text="center" p={16}>{children}</Txt>;
export const Err = ({ error }: { error: unknown }) => error ? <Txt color="bad" fontWeight="600" role="alert">{error instanceof Error ? error.message : String(error)}</Txt> : null;
export const Loading = () => <ActivityIndicator style={{ margin: 24 }} />;
