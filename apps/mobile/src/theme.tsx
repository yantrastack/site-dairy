import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import * as SecureStore from "expo-secure-store";
import { useFonts, NotoSans_400Regular, NotoSans_600SemiBold, NotoSans_700Bold, NotoSans_800ExtraBold } from "@expo-google-fonts/noto-sans";
import { createFont, createTamagui, TamaguiProvider, useTheme } from "tamagui";
import { replaceTheme } from "@tamagui/theme";
import { defaultConfig } from "@tamagui/config/v5";
import { DEFAULT_THEME, RADII, parseTheme, tokens, hex, type Theme } from "@site/shared";
import { loadAuth } from "./lib/api";

const mix = (a: string, b: string, k: number) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * k + parseInt(b.slice(i, i + 2), 16) * (1 - k)).toString(16).padStart(2, "0")).join("");

/** The web theme (Settings → Theme) as Tamagui theme values: same colors, corner scale and font as the website. */
function look(t: Theme, dark: boolean) {
  const v = tokens(t, dark), h = (k: string) => hex(v[k]);
  return {
    background: h("bg"), color: h("ink"), borderColor: h("line"), placeholderColor: h("muted"),
    bg: h("bg"), card: h("surface"), card2: h("surface-2"), ink: h("ink"), mute: h("muted"), line: h("line"),
    primary: h("blue-2"), onPrimary: h("on-blue-2"), soft: mix(h("blue-2"), h("surface"), dark ? 0.22 : 0.14),
    hero: h("blue"), onHero: h("on-blue"), link: h("link"), hivis: h("hivis"), onHivis: h("hivis-ink"),
    ok: h("done"), okSoft: h("done-soft"), bad: h("alert"), badSoft: h("alert-soft"), wait: h("wait"), waitSoft: h("wait-soft"),
  };
}

const face = { 400: { normal: "NotoSans_400Regular" }, 500: { normal: "NotoSans_400Regular" }, 600: { normal: "NotoSans_600SemiBold" }, 700: { normal: "NotoSans_700Bold" }, 800: { normal: "NotoSans_800ExtraBold" } };
const scale = { size: { 1: 12, 2: 13, 3: 14, 4: 16, 5: 18, 6: 22, 7: 30 }, lineHeight: { 1: 16, 2: 18, 3: 20, 4: 22, 5: 24, 6: 28, 7: 36 }, weight: { 4: "400", 6: "600", 7: "700" } };
const noto = createFont({ family: "NotoSans_400Regular", face, ...scale });
const system = createFont({ family: "System", ...scale });

const config = createTamagui({
  ...defaultConfig,
  fonts: { ...defaultConfig.fonts, body: noto, heading: noto, system },
  themes: { ...defaultConfig.themes, light: { ...defaultConfig.themes.light, ...look(DEFAULT_THEME, false) }, dark: { ...defaultConfig.themes.dark, ...look(DEFAULT_THEME, true) } },
});
type Conf = typeof config;
declare module "tamagui" { interface TamaguiCustomConfig extends Conf {} }

// shortcut: only Noto Sans is bundled in the app; other web fonts use the phone's own font. Add their @expo-google-fonts package to bundle more.
const LookCtx = createContext({ font: "body" as "body" | "system", rk: 1 });
/** Font token and corner scale (like the web's --rk: corner * rk). */
export const useLook = () => useContext(LookCtx);

/** Plain colors for places outside Tamagui (navigation headers, tab bar). */
export function useC() {
  const t = useTheme();
  return new Proxy({} as Record<keyof ReturnType<typeof look>, string>, { get: (_, k: string) => t[k]?.val });
}

/** Loads the last theme from the phone, then the current one from the server, and keeps the app in step with the website. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  const [t, setT] = useState<Theme | null>(null);
  const [fonts] = useFonts({ NotoSans_400Regular, NotoSans_600SemiBold, NotoSans_700Bold, NotoSans_800ExtraBold });
  const apply = (next: Theme) => {
    replaceTheme({ name: "light", theme: look(next, false) });
    replaceTheme({ name: "dark", theme: look(next, true) });
    setT(next);
  };
  useEffect(() => {
    (async () => {
      apply(parseTheme(await SecureStore.getItemAsync("theme")));
      const { server } = await loadAuth();
      const r = await fetch(`${server}/api/v1/theme`); // offline: keep the saved theme
      if (!r.ok) return;
      const next = parseTheme(await r.json());
      apply(next);
      await SecureStore.setItemAsync("theme", JSON.stringify(next));
    })().catch(() => {});
  }, []);
  const mode = t?.mode ?? DEFAULT_THEME.mode;
  const name = mode === "system" ? (scheme === "dark" ? "dark" : "light") : mode;
  if (!t || !fonts) return null;
  // A new theme remounts the app once, so every screen picks up the new values.
  return <TamaguiProvider config={config} defaultTheme={name} key={name + JSON.stringify(t)}>
    <LookCtx.Provider value={{ font: t.font === "Noto Sans" ? "body" : "system", rk: RADII[t.radius] / RADII.Default }}>{children}</LookCtx.Provider></TamaguiProvider>;
}
