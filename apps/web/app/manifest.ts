import type { MetadataRoute } from "next";
import { getTheme } from "@/lib/settings";
import { tokens, hex } from "@site/shared";

// Read the theme per request: the build must not need the database, and a new theme must not wait for a deploy.
export const dynamic = "force-dynamic";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const t = await getTheme(), c = tokens(t, t.mode === "dark");
  return { id: "/app", name: "Site Diary", short_name: "Site Diary", start_url: "/app", scope: "/", display: "standalone", background_color: hex(c.bg), theme_color: hex(c.bg),
    icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" }, { src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
    shortcuts: [{ name: "Daily update", url: "/app/daily/new" }, { name: "Attendance", url: "/app/workers" }, { name: "Add photo or bill", url: "/app/add" }] };
}
