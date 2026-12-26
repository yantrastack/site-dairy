import { describe, it, expect } from "vitest";
import { parseTheme, themeCss, tokens, hex, DEFAULT_THEME } from "@site/shared";

describe("theme", () => {
  it("falls back to the default for missing or unknown values", () => {
    expect(parseTheme(null)).toEqual(DEFAULT_THEME);
    expect(parseTheme("not json")).toEqual(DEFAULT_THEME);
    expect(parseTheme('{"theme":"toString","font":"Comic Sans","radius":"Large","mode":"dark"}')).toEqual({ ...DEFAULT_THEME, radius: "Large", mode: "dark" });
  });

  it("keeps known choices", () => {
    const t = { theme: "blue", base: "zinc", font: "Inter", radius: "Medium", mode: "system" } as const;
    expect(parseTheme(JSON.stringify(t))).toEqual(t);
  });

  it("puts dark text on light-ink themes and white on the others", () => {
    expect(tokens(DEFAULT_THEME, false)["on-blue-2"]).not.toBe("oklch(0.985 0 0)");
    expect(tokens({ ...DEFAULT_THEME, theme: "blue" }, false)["on-blue-2"]).toBe("oklch(0.985 0 0)");
  });

  it("only follows the phone's dark setting in system mode", () => {
    expect(themeCss(DEFAULT_THEME)).not.toContain("prefers-color-scheme");
    expect(themeCss({ ...DEFAULT_THEME, mode: "system" })).toContain("prefers-color-scheme");
    expect(themeCss({ ...DEFAULT_THEME, radius: "None" })).toContain("--rk:0");
  });

  it("converts oklch to hex", () => {
    expect(hex("oklch(1 0 0)")).toBe("#ffffff");
    expect(hex("oklch(0 0 0)")).toBe("#000000");
    const amber = hex("oklch(0.769 0.188 70.08)"); // Tailwind amber-500
    expect(parseInt(amber.slice(1, 3), 16)).toBeGreaterThan(0xf0);
    expect(parseInt(amber.slice(5, 7), 16)).toBeLessThan(0x20);
  });
});
