import { describe, expect, it } from "vitest";
import type { Kline } from "./types";
import { activityLevel, describeVolume, pressureOf, summarizeVolume } from "./volume-summary";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1);

const k = (i: number, quoteVolume: number, buyShare = 0.5): Kline => ({
  time: T0 + i * DAY,
  closeTime: T0 + (i + 1) * DAY - 1,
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

  it("compares the last closed day with the prior average and paces today", () => {
    const bars = [...Array.from({ length: 20 }, (_, i) => k(i, 100)), k(20, 250, 0.6), k(21, 60)];
    const now = T0 + 21 * DAY + 6 * 3_600_000; // 6h into day 21
    const s = summarizeVolume(bars, now)!;
    expect(s.average).toBe(100);
    expect(s.ratio).toBe(2.5);
    expect(s.level).toBe("very busy");
    expect(s.pressure).toBe("buyers");
    expect(s.today?.volume).toBe(60);
    expect(s.todayPace).toBeCloseTo(2.4); // 60 in 6h → 240/day vs 100
    expect(describeVolume(s)).toBe(
      "Trading was very busy yesterday (2.5× the 20-day average), and buyers were more aggressive (60% of volume).",
    );
  });

  it("returns null without enough history and skips pace early in the day", () => {
    expect(summarizeVolume([k(0, 1)], T0 + 5 * DAY)).toBeNull();
    const bars = [k(0, 100), k(1, 100), k(2, 100), k(3, 10)];
    const s = summarizeVolume(bars, T0 + 3 * DAY + 3_600_000)!;
    expect(s.todayPace).toBeNull();
    expect(describeVolume(s)).toBe(
      "Trading was about normal yesterday, and buyers and sellers were evenly matched.",
    );
  });
});
