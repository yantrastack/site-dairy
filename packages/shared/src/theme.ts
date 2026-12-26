/**
 * Site-wide theme, using the options of shadcn's theme builder (ui.shadcn.com/create):
 * a theme (primary) color, a base grey, a font and a radius. The owner picks them on
 * Settings → Theme; this turns them into the CSS variables globals.css already uses.
 * Colors are oklch values from the Tailwind v4 palette that shadcn themes use.
 */

// [light L, C, H, dark L, C, H, dark text on it]
type Hue = readonly [number, number, number, number, number, number, boolean];
export const THEMES = {
  neutral: null,
  amber: [0.769, 0.188, 70.08, 0.828, 0.189, 84.43, true],
  blue: [0.546, 0.245, 262.88, 0.623, 0.214, 259.82, false],
  cyan: [0.609, 0.126, 221.72, 0.715, 0.143, 215.22, false],
  emerald: [0.596, 0.145, 163.23, 0.696, 0.17, 162.48, false],
  fuchsia: [0.591, 0.293, 322.9, 0.667, 0.295, 322.15, false],
  green: [0.627, 0.194, 149.21, 0.723, 0.219, 149.58, false],
  indigo: [0.511, 0.262, 276.97, 0.585, 0.233, 277.12, false],
  lime: [0.768, 0.233, 130.85, 0.841, 0.238, 128.85, true],
  orange: [0.646, 0.222, 41.12, 0.705, 0.213, 47.6, false],
  pink: [0.592, 0.249, 0.58, 0.656, 0.241, 354.31, false],
  purple: [0.558, 0.288, 302.32, 0.627, 0.265, 303.9, false],
  red: [0.577, 0.245, 27.33, 0.637, 0.237, 25.33, false],
  rose: [0.586, 0.253, 17.59, 0.645, 0.246, 16.44, false],
  sky: [0.588, 0.158, 241.97, 0.685, 0.169, 237.32, false],
  teal: [0.6, 0.118, 184.7, 0.704, 0.14, 182.5, false],
  violet: [0.541, 0.281, 293.01, 0.606, 0.25, 292.72, false],
  yellow: [0.795, 0.184, 86.05, 0.852, 0.199, 91.94, true],
} as const satisfies Record<string, Hue | null>;

// [chroma, hue] of the greys
export const BASES = { neutral: [0, 0], stone: [0.006, 56], zinc: [0.006, 286], mauve: [0.012, 320], olive: [0.012, 115], mist: [0.01, 215], taupe: [0.012, 40] } as const;

/** CSS variable each font is loaded into (see app/layout.tsx). Telugu always falls back to Noto Sans Telugu. */
export const FONTS = {
  "Noto Sans": "--font-noto", "Anek Telugu": "--font-anek", Inter: "--font-inter", "IBM Plex Sans": "--font-plex", Figtree: "--font-figtree", "DM Sans": "--font-dm",
} as const;

/** shadcn radius values; corners across the app scale against Default. */
export const RADII = { None: 0, Small: 0.3, Medium: 0.5, Default: 0.625, Large: 0.75, "Extra large": 1 } as const;

export const MODES = { light: "Light", dark: "Dark", system: "Follow the phone" } as const;

export type Theme = { theme: keyof typeof THEMES; base: keyof typeof BASES; font: keyof typeof FONTS; radius: keyof typeof RADII; mode: keyof typeof MODES };
export const DEFAULT_THEME: Theme = { theme: "amber", base: "stone", font: "Noto Sans", radius: "Default", mode: "light" };

const pick = <T extends object>(o: T, v: unknown, d: keyof T) => (typeof v === "string" && Object.hasOwn(o, v) ? (v as keyof T) : d);

/** Reads a saved or submitted theme; anything unknown falls back to the default, so a bad value never breaks the page. */
export function parseTheme(raw: unknown): Theme {
  let o: Record<string, unknown> = {};
  if (typeof raw === "string") { try { o = JSON.parse(raw) ?? {}; } catch { /* default */ } } else if (raw && typeof raw === "object") o = raw as Record<string, unknown>;
  const d = DEFAULT_THEME;
  return { theme: pick(THEMES, o.theme, d.theme), base: pick(BASES, o.base, d.base), font: pick(FONTS, o.font, d.font), radius: pick(RADII, o.radius, d.radius), mode: pick(MODES, o.mode, d.mode) };
}

const ok = (l: number, c: number, h: number) => `oklch(${+l.toFixed(3)} ${+c.toFixed(3)} ${+h.toFixed(2)})`;
const SAFETY_YELLOW: Hue = THEMES.amber; // highlight for the neutral theme, so "Now" still stands out on the hero

/** The app's variables for one mode. Names predate the theme: --blue is the hero, --blue-2 the primary, --hivis the highlight. */
export function tokens(t: Theme, dark: boolean): Record<string, string> {
  const [bc, bh] = BASES[t.base];
  const g = (l: number, k = 1) => ok(l, bc * k, bh);
  const hue = THEMES[t.theme] as Hue | null;
  const tone = (h: Hue) => (dark ? ok(h[3], h[4], h[5]) : ok(h[0], h[1], h[2]));
  const ink = (h: Hue) => (h[6] ? ok(0.28, 0.07, h[2]) : "oklch(0.985 0 0)");
  const primary = hue ? tone(hue) : dark ? g(0.922) : g(0.205);
  const onPrimary = hue ? ink(hue) : dark ? g(0.205) : g(0.985, 0.4);
  const hi = hue ?? SAFETY_YELLOW;
  return {
    bg: dark ? g(0.145) : g(0.97), surface: dark ? g(0.205) : "oklch(1 0 0)", "surface-2": dark ? g(0.245) : g(0.985),
    line: dark ? g(0.3) : g(0.922), ink: dark ? g(0.985, 0.4) : g(0.145), muted: dark ? g(0.72) : g(0.5),
    blue: dark ? g(0.25) : g(0.24), "on-blue": g(0.985, 0.4),
    "blue-2": primary, "on-blue-2": onPrimary,
    "blue-soft": `color-mix(in oklab, ${primary} ${dark ? 22 : 14}%, ${dark ? g(0.205) : "oklch(1 0 0)"})`,
    // text in the primary color: light-ink themes (amber, yellow, lime) need a deeper shade to read on white
    link: hue && hue[6] && !dark ? ok(0.5, hue[1] * 0.75, hue[2] - 12) : primary,
    hivis: tone(hi), "hivis-ink": ink(hi),
    done: dark ? "#4CC488" : "#1E8E5A", "done-soft": dark ? "#14342A" : "#E3F4EB",
    alert: dark ? "#FF6B6B" : "#D23C3C", "alert-soft": dark ? "#3A1A22" : "#FBE7E7",
    wait: dark ? "#F0B343" : "#B86E00", "wait-soft": dark ? "#3A2D12" : "#FFF2D9",
  };
}

/** The <style> the root layout injects. A device's light/dark toggle (data-theme) still wins over the site default. */
export function themeCss(t: Theme) {
  const block = (sel: string, dark: boolean) => `${sel}{${Object.entries(tokens(t, dark)).map(([k, v]) => `--${k}:${v}`).join(";")};color-scheme:${dark ? "dark" : "light"}}`;
  const base = `:root{--font:var(${FONTS[t.font]}),var(--font-noto-te),system-ui,-apple-system,"Segoe UI",sans-serif;--rk:${RADII[t.radius] / RADII.Default}}`;
  const light = block(":root", false), dark = block(":root[data-theme=dark]", true);
  if (t.mode === "light") return base + light + dark;
  if (t.mode === "dark") return base + block(":root:not([data-theme=light])", true) + block(":root[data-theme=light]", false);
  return base + light + `@media (prefers-color-scheme:dark){${block(":root:not([data-theme=light])", true)}}` + dark;
}

/** oklch() → #rrggbb, for places that need plain hex (browser bar color, PWA manifest). */
export function hex(color: string) {
  const m = /oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(color);
  if (!m) return color;
  const [L, C, H] = m.slice(1).map(Number), a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s];
  return "#" + lin.map((v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))).toString(16).padStart(2, "0")).join("");
}
