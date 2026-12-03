import { describe, expect, it } from "vitest";
import { etfAssetFor, summarizeEtfFlows } from "./etf-flows";

const flows = (days: [string, number][]) => ({
  symbol: "BTC",
  updatedAt: "2026-12-03T00:00:00Z",
  days: days.map(([date, netFlowUsdM]) => ({ date, netFlowUsdM })),
});

describe("ETF flows", () => {
  it("maps symbols with a US spot ETF", () => {
    expect(etfAssetFor("btc")).toBe("BTC");
    expect(etfAssetFor("PEPE")).toBeNull();
    expect(etfAssetFor(undefined)).toBeNull();
  });

  it("drops weekends and today's unreported zero, then sums and counts the streak", () => {
    const s = summarizeEtfFlows(
      flows([
        ["2026-11-26", 10], // Thu
        ["2026-11-27", -5], // Fri
        ["2026-11-28", 0], // Sat
        ["2026-11-29", 0], // Sun
        ["2026-11-30", -20], // Mon
        ["2026-12-01", -30], // Tue
        ["2026-12-02", 40], // Wed
        ["2026-12-03", 0], // today, not reported yet
      ]),
      "2026-12-03",
    );
    expect(s.days.map((d) => d.date)).toEqual([
      "2026-11-26",
      "2026-11-27",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
    ]);
    expect(s.latest).toEqual({ date: "2026-12-02", usd: 40e6 });
    expect(s.last5).toBe(-5e6);
    expect(s.streak).toBe(1);
  });

  it("counts an outflow streak", () => {
    const s = summarizeEtfFlows(
      flows([
        ["2026-12-01", 5],
        ["2026-12-02", -1],
        ["2026-12-03", -2],
      ]),
      "2026-12-04",
    );
    expect(s.streak).toBe(2);
    expect(s.latest?.usd).toBe(-2e6);
  });
});
