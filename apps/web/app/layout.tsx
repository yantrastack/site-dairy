import type { Metadata, Viewport } from "next";
import { Anek_Telugu, Noto_Sans, Noto_Sans_Telugu, Inter, IBM_Plex_Sans, Figtree, DM_Sans } from "next/font/google";
import { cookies } from "next/headers";
import { getUser } from "@/lib/auth";
import { getTheme } from "@/lib/settings";
import { themeCss, tokens, hex } from "@site/shared";
import { RegisterSW } from "@/components/pwa";
import "./globals.css";

// Every font Settings → Theme offers. Only the one the theme uses is downloaded; Telugu always uses Noto Sans Telugu.
const noto = Noto_Sans({ subsets: ["latin"], axes: ["wdth"], variable: "--font-noto", display: "swap" });
const notoTe = Noto_Sans_Telugu({ subsets: ["telugu"], variable: "--font-noto-te", display: "swap" });
const anek = Anek_Telugu({ subsets: ["latin", "telugu"], axes: ["wdth"], variable: "--font-anek", display: "swap", preload: false });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap", preload: false });
const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-plex", display: "swap", preload: false });
const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree", display: "swap", preload: false });
const dm = DM_Sans({ subsets: ["latin"], variable: "--font-dm", display: "swap", preload: false });
const fontVars = [noto, notoTe, anek, inter, plex, figtree, dm].map((f) => f.variable).join(" ");

export const metadata: Metadata = {
  title: { default: "Site Diary", template: "%s · Site Diary" },
  description: "Our house build: daily updates, bills, quotes, permissions and money.",
  manifest: "/manifest.webmanifest",
  robots: { index: false, follow: false },
  icons: { apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Site Diary", statusBarStyle: "default" },
};
export async function generateViewport(): Promise<Viewport> {
  const t = await getTheme();
  return { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: hex(tokens(t, t.mode === "dark").bg) };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [user, jar, theme] = await Promise.all([getUser(), cookies(), getTheme()]);
  const mode = jar.get("theme")?.value;
  return (
    <html lang={user?.locale === "te" ? "te" : "en"} data-theme={mode === "dark" || mode === "light" ? mode : undefined} className={fontVars}>
      <head><style id="site-theme" dangerouslySetInnerHTML={{ __html: themeCss(theme) }} /></head>
      <body>{children}<RegisterSW /></body>
    </html>
  );
}
