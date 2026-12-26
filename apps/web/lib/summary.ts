import type { User } from "@site/db";
import { can } from "@site/shared";
import { getToday, getStages, getDues, dayNumber } from "./queries";
import { getWeather } from "./weather";
import { findGaps } from "./gaps";
import { inr, fmtDate } from "@site/shared";

/** The day in a few lines, for /today on Telegram and the evening message. Money lines only for people who may see money. */
export async function daySummary(user: User) {
  const [td, stages, day, w] = await Promise.all([getToday(), getStages(), dayNumber(), getWeather()]);
  const s = stages.find((x) => x.status === "now");
  const out: string[] = [`🏗 ${day ? `Day ${day}, ` : ""}${fmtDate(td.date)}`];
  if (s) out.push(`Stage ${s.position}/${stages.length}: ${s.name} (${s.progress}%)`);
  if (td.log?.done) out.push(`\n✅ Done:\n${td.log.done}`);
  if (td.log?.notDone) out.push(`\n❌ Not done:\n${td.log.notDone}`);
  if (td.log?.planTomorrow) out.push(`\n📋 Tomorrow:\n${td.log.planTomorrow}`);
  if (!td.log) out.push("\nNo daily update added today.");
  out.push(`\n👷 On site: ${td.present.length}${td.present.length ? ` (${td.present.map((p) => p.name).join(", ")})` : ""}`);
  if (td.openIssues.length) out.push(`⚠️ Open problems: ${td.openIssues.length}${td.openIssues.some((i) => i.severity === "high") ? ` — urgent: ${td.openIssues.filter((i) => i.severity === "high").map((i) => i.title).join("; ")}` : ""}`);
  if (w?.days[1]) out.push(`🌦 Tomorrow: ${w.days[1].label}, ${w.days[1].min}–${w.days[1].max}°C, rain ${w.days[1].rainChance}%`);
  const gaps = await findGaps(user);
  if (gaps.length) out.push(`\n📌 Pending:\n${gaps.slice(0, 8).map((g) => `• ${g.what}`).join("\n")}${gaps.length > 8 ? `\n• and ${gaps.length - 8} more` : ""}`);
  if (can(user, "money")) { const owed = (await getDues()).filter((d) => d.owed > 0).reduce((a, d) => a + d.owed, 0); if (owed) out.push(`💰 Owe dealers: ${inr(owed)}`); }
  return out.join("\n");
}

export async function duesText(user: User) {
  if (!can(user, "money")) return "Money is hidden for your role.";
  const d = (await getDues()).filter((x) => x.owed > 0);
  return d.length ? "💰 We owe:\n" + d.map((x) => `• ${x.name}: ${inr(x.owed)}`).join("\n") + `\nTotal ${inr(d.reduce((a, x) => a + x.owed, 0))}` : "All dealers are paid. 🎉";
}
