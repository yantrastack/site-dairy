import type { Perm } from "@site/shared";
import type { IconName } from "@/components/icons";

/** Every screen, once. Adding a feature = one line here + its folder under app/app. */
export type NavItem = { href: string; label: string; icon: IconName; perm?: Perm; group: "site" | "money" | "papers" | "tools" };
export const NAV: NavItem[] = [
  { href: "/app/daily", label: "Daily updates", icon: "daily", perm: "daily.view", group: "site" },
  { href: "/app/workers", label: "Workers", icon: "users", perm: "attendance.view", group: "site" },
  { href: "/app/issues", label: "Problems", icon: "alert", perm: "issues.view", group: "site" },
  { href: "/app/purchases", label: "Purchases", icon: "cart", perm: "purchases.view", group: "site" },
  { href: "/app/reminders", label: "Reminders", icon: "clock", group: "site" },
  { href: "/app/site", label: "Site status", icon: "globe", perm: "daily.view", group: "site" },
  { href: "/app/stages", label: "Stages", icon: "plan", perm: "stages.edit", group: "site" },
  { href: "/app/money", label: "Money", icon: "money", perm: "money", group: "money" },
  { href: "/app/bills", label: "Bills", icon: "bill", perm: "money", group: "money" },
  { href: "/app/loan", label: "Home loan", icon: "loan", perm: "loan.view", group: "money" },
  { href: "/app/docs", label: "Docs", icon: "docs", perm: "docs.view", group: "papers" },
  { href: "/app/permits", label: "Permissions", icon: "permit", perm: "permits.view", group: "papers" },
  { href: "/app/plan", label: "House plan", icon: "plan", perm: "daily.view", group: "papers" },
  { href: "/design", label: "Design studio", icon: "design", group: "papers" },
  { href: "/app/estimate", label: "Materials & cost", icon: "truck", perm: "quotes.view", group: "papers" },
  { href: "/app/quotes", label: "Quotes", icon: "quote", perm: "quotes.view", group: "papers" },
  { href: "/app/inbox", label: "Inbox", icon: "inbox", perm: "review", group: "tools" },
  { href: "/app/agent", label: "AI helper", icon: "spark", perm: "agent", group: "tools" },
  { href: "/app/settings", label: "Settings", icon: "gear", perm: "settings", group: "tools" },
  { href: "/app/settings/theme", label: "Theme", icon: "sun", perm: "settings", group: "tools" },
];
export const GROUPS = { site: "Site", money: "Money", papers: "Papers", tools: "Tools" } as const;
