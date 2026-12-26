import { ctx } from "@/lib/ctx";
import { NAV, GROUPS } from "@/lib/nav";
import { Nav } from "@/components/nav";
import type { IconName } from "@/components/icons";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { t, can, user } = await ctx();
  const allowed = NAV.filter((n) => !n.perm || can(n.perm));
  const pick = (href: string) => allowed.find((n) => n.href === href);
  const item = (n: { href: string; label: string; icon: IconName }) => ({ href: n.href, label: t(n.label), icon: n.icon });
  // Phone tabs: Home, Docs (or Daily), Add, Money (or Daily/Workers), More
  const second = pick("/app/docs") ?? pick("/app/daily") ?? pick("/app/issues")!;
  const fourth = [pick("/app/money"), pick("/app/daily"), pick("/app/workers"), pick("/app/issues")].find((n) => n && n.href !== second.href);
  const short = (n: { href: string; label: string; icon: IconName }) => ({ ...item(n), label: t(n.href === "/app/daily" ? "Daily" : n.label) });
  const phone = [
    { href: "/app", label: t("Home"), icon: "home" as const },
    short(second ?? { href: "/app/more", label: "More", icon: "more" }),
    short(fourth ?? { href: "/app/more", label: "More", icon: "more" }),
    { href: "/app/more", label: t("More"), icon: "more" as const },
  ];
  const groups = (Object.keys(GROUPS) as (keyof typeof GROUPS)[])
    .map((g) => ({ name: GROUPS[g], items: allowed.filter((n) => n.group === g).map(item) }))
    .filter((g) => g.items.length);
  return (
    <>
      <div className="shell">{children}</div>
      <Nav phone={phone} groups={groups} addLabel={t("Add")} brand="Site Diary" sub={`${user.name}`} />
    </>
  );
}
