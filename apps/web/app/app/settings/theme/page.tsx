import { ctx } from "@/lib/ctx";
import { getTheme } from "@/lib/settings";
import { AppBar } from "@/components/appbar";
import { ThemeForm } from "./theme-form";

export const metadata = { title: "Theme" };

export default async function ThemePage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const { t, locale } = await ctx("settings");
  const [theme, sp] = await Promise.all([getTheme(), searchParams]);
  return (<>
    <AppBar title={t("Theme")} locale={locale} back="/app/settings" />
    <main className="stack">
      {sp.ok && <div className="okmsg" role="status">{sp.ok}</div>}
      <p className="note" style={{ margin: 0 }}>Colors, font and corners for the website and the phone app, for everyone. The options match shadcn’s theme builder (ui.shadcn.com/create). Changes show here as you pick; Save makes them live.</p>
      <ThemeForm current={theme} />
    </main>
  </>);
}
