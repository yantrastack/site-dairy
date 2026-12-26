import { describe, it, expect } from "vitest";
import { toolsFor } from "./agent-tools";
import type { User } from "@site/db";

const u = (role: string, hideMoney = false) => ({ id: 1, name: "x", role, hideMoney, locale: "en" }) as User;

describe("toolsFor", () => {
  it("never gives money tools to people who can't see money", () => {
    const names = toolsFor(u("watchman", true)).map((t) => t.name);
    expect(names).not.toContain("dealer_dues");
    expect(names).not.toContain("search_bills");
    expect(names).not.toContain("home_loan");
    expect(names).toContain("site_today");
  });
  it("hides money tools from family with hideMoney on", () => {
    expect(toolsFor(u("family", true)).map((t) => t.name)).not.toContain("spend_summary");
  });
  it("gives the owner every tool", () => {
    expect(toolsFor(u("owner")).map((t) => t.name)).toEqual(expect.arrayContaining(["dealer_dues", "search_bills", "quotes", "account", "advances_given", "pending"]));
  });
});
