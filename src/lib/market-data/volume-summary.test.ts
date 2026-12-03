import { describe, expect, it } from "vitest";
import type { Kline } from "./types";
import { activityLevel, describeVolume, pressureOf, summarizeVolume } from "./volume-summary";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 10, 1);

const bar = (start: number, length: number, quoteVolume: number, buyShare = 0.5): Kline => ({
  time: start,
  closeTime: start + length - 1,
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  volume: 100,
  quoteVolume,
  trades: 1,
  takerBuyVolume: 100 * buyShare,
  final: true,
});
const day = (i: number, v: number, buy = 0.5) => bar(T0 + i * DAY, DAY, v, buy);

describe("volume summary", () => {
  it("labels activity and pressure", () => {
    expect(activityLevel(0.3)).toBe("very quiet");
    expect(activityLevel(1)).toBe("normal");
    expect(activityLevel(1.6)).toBe("busy");
    expect(activityLevel(3)).toBe("very busy");
    expect(pressureOf(0.6)).toBe("buyers");
    expect(pressureOf(0.4)).toBe("sellers");
    expect(pressureOf(0.5)).toBe("balanced");
  });

  it("daily: compares the last closed day with the prior average and paces today", () => {
    const bars = [...Array.from({ length: 20 }, (_, i) => day(i, 100)), day(20, 250, 0.6), day(21, 60)];
    const s = summarizeVolume(bars, "day", T0 + 21 * DAY + 6 * HOUR)!;
    expect(s.average).toBe(100);
    expect(s.ratio).toBe(2.5);
    expect(s.level).toBe("very busy");
    expect(s.pressure).toBe("buyers");
    expect(s.current?.volume).toBe(60);
    expect(s.pace).toBeCloseTo(2.4); // 60 in 6h → 240/day vs 100
    expect(describeVolume(s)).toBe(
      "Trading was very busy yesterday (2.5× the 20-day average), and buyers were more aggressive (60% of volume).",
    );
  });

  it("weekly: uses a 12-week average and paces by the share of the week elapsed", () => {
    const WEEK = 7 * DAY;
    const bars = [
      ...Array.from({ length: 13 }, (_, i) => bar(T0 + i * WEEK, WEEK, 700)),
      bar(T0 + 13 * WEEK, WEEK, 350, 0.4),
      bar(T0 + 14 * WEEK, WEEK, 300),
    ];
    const s = summarizeVolume(bars, "week", T0 + 14 * WEEK + 2 * DAY)!; // 2 of 7 days in
    expect(s.averageOver).toBe(12);
    expect(s.ratio).toBe(0.5);
    expect(s.level).toBe("quiet");
    expect(s.pace).toBeCloseTo(1.5); // 300 in 2/7 week → 1050 vs 700
    expect(describeVolume(s)).toBe(
      "Trading was quiet last week (0.5× the 12-week average), and sellers were more aggressive (60% of volume).",
    );
  });

  it("monthly: averages what history exists and skips pace early in the month", () => {
    const M = 30 * DAY;
    const bars = [bar(T0, M, 100), bar(T0 + M, M, 100), bar(T0 + 2 * M, M, 100), bar(T0 + 3 * M, M, 5)];
    const s = summarizeVolume(bars, "month", T0 + 3 * M + DAY)!; // 1 of 30 days in
    expect(s.averageOver).toBe(2);
    expect(s.pace).toBeNull();
    expect(describeVolume(s)).toBe(
      "Trading was about normal last month, and buyers and sellers were evenly matched.",
    );
  });

  it("returns null without enough history", () => {
    expect(summarizeVolume([day(0, 1)], "day", T0 + 5 * DAY)).toBeNull();
  });
});
