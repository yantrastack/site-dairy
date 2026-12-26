import { describe, expect, it } from "vitest";
import { amountsIn, calc, dropAmounts, hideRupees, numbersIn, unbacked } from "./rupees";

describe("amounts in text", () => {
  it("reads Indian, Telugu and mixed ways of writing money", () => {
    const v = (t: string) => amountsIn(t).map((a) => a.value);
    expect(v("₹1,17,000 and Rs. 500 and 1.5 lakh")).toEqual([117000, 500, 150000]);
    expect(v("మేస్త్రికి 25 వేలు ఇచ్చాం, మొత్తం 2 లక్షలు")).toEqual([25000, 200000]);
    expect(v("mastri ki 25k icham, 40 velu balance, 300 రూపాయలు")).toEqual([25000, 40000, 300]);
    expect(v("12 mm TMT, 50 bags, 26 Dec 2026, 20 kg")).toEqual([]);
  });
  it("lets through only amounts that came from the records", () => {
    const known = numbersIn({ owed: 58500, list: [{ total: 117250 }], note: "paid 25k" });
    expect(unbacked("We owe ₹58,500 of ₹1.17 lakh; ₹25,000 paid.", known)).toEqual([]);
    const bad = unbacked("We owe ₹58,900.", known);
    expect(bad.map((a) => a.value)).toEqual([58900]);
    expect(dropAmounts("We owe ₹58,900.", bad)).toBe("We owe (amount not confirmed).");
    expect(unbacked("5 thousand bricks came", known)).toEqual([]);
  });
  it("hides money but keeps quantities", () => { expect(hideRupees("50 bags for ₹18,500, 2 లక్షలు")).toBe("50 bags for (amount hidden), (amount hidden)"); });
});

describe("calc", () => {
  it("works out sums in the right order", () => { expect(calc("₹1,000 + 2 × (300 - 50) / 5")).toBe(1100); expect(calc("-5+7")).toBe(2); });
  it("refuses anything else", () => { for (const x of ["process.exit()", "2**3", "1/0", "(1", ""]) expect(() => calc(x)).toThrow(); });
});
