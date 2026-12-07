import { describe, expect, it } from "vitest";
import type { Kline } from "@/lib/market-data/types";
import { readIndicator, readVolume } from "./indicator-readings";

const k = (close: number, opts: Partial<Kline> = {}): Kline => ({
  time: 0,
  closeTime: 0,
  open: close,
  high: close,
  low: close,
  close,
  volume: 100,
  quoteVolume: 100,
  trades: 1,
  final: true,
  ...opts,
});
const bars = (closes: number[]) => closes.map((c, i) => k(c, { time: i }));

describe("indicator readings in plain words", () => {
  it("RSI zones", () => {
    const b = bars([1]);
    expect(readIndicator("rsi", [[75]], b, 0)).toEqual({ text: "Overbought · may dip", tone: "warn" });
    expect(readIndicator("rsi", [[25]], b, 0)?.text).toBe("Oversold · may bounce");
    expect(readIndicator("rsi", [[55]], b, 0)).toEqual({ text: "Buyers have momentum", tone: "up" });
    expect(readIndicator("rsi", [[45]], b, 0)?.tone).toBe("down");
    expect(readIndicator("rsi", [[null]], b, 0)).toBeNull();
  });

  it("moving average: a fresh cross beats the trend label", () => {
    const closes = [10, 10, 10, 10, 10, 9, 12];
    const line = [10, 10, 10, 10, 10, 10, 10.5];
    expect(readIndicator("ema", [line], bars(closes), 6)).toEqual({
      text: "Just crossed above ↑",
      tone: "up",
    });
    const rising = [1, 2, 3, 4, 5, 6, 7, 8];
    const above = rising.map((x) => x + 5);
    expect(readIndicator("sma", [rising], bars(above), 7)?.text).toBe("Price above · uptrend");
  });

  it("MACD crossover and fading momentum", () => {
    const b = bars([1, 1, 1]);
    // macd − signal goes from negative to positive at the last bar.
    const hist = [-1, -0.5, 0.3];
    const macd = [0, 0.5, 1.3];
    const signal = [1, 1, 1];
    expect(readIndicator("macd", [hist, macd, signal], b, 2)).toEqual({
      text: "Bullish crossover ↑",
      tone: "up",
    });
    const fading = [2, 2, 2, 2, 1.5];
    const m = [5, 5, 5, 5, 5];
    const s = [3, 3, 3, 3, 3.5];
    expect(readIndicator("macd", [fading, m, s], bars([1, 1, 1, 1, 1]), 4)?.text).toBe("Bullish, but fading");
  });

  it("Supertrend flip and steady trend", () => {
    const up = [null, null, 5, 5, 5, 5, 5];
    const down = [6, 6, null, null, null, null, null];
    const b = bars([5, 5, 7, 7, 7, 7, 7]);
    expect(readIndicator("supertrend", [up, down], b, 2)?.text).toBe("Just turned up ↑");
    expect(readIndicator("supertrend", [up, down], b, 6)).toEqual({
      text: "Uptrend · support",
      tone: "up",
    });
  });

  it("ADX strength and direction", () => {
    const b = bars([1]);
    expect(readIndicator("adx", [[15], [20], [10]], b, 0)?.text).toBe("No clear trend · choppy");
    expect(readIndicator("adx", [[30], [25], [10]], b, 0)).toEqual({ text: "Strong uptrend", tone: "up" });
    expect(readIndicator("adx", [[45], [10], [30]], b, 0)).toEqual({
      text: "Very strong downtrend",
      tone: "down",
    });
  });

  it("Bollinger: outside the bands reads as stretched", () => {
    const b = bars([110]);
    expect(readIndicator("bb", [[100], [105], [95]], b, 0)?.text).toBe("Above band · stretched");
  });
});

describe("volume reading", () => {
  const avg = [100, 100];
  it("compares with the average and names who drove the candle", () => {
    const b = [k(1), k(10, { open: 9, volume: 250 })];
    expect(readVolume(b, avg, 1)).toEqual({ text: "2.5× avg · heavy buying", tone: "up" });
    const sell = [k(1), k(10, { open: 11, volume: 150 })];
    expect(readVolume(sell, avg, 1)).toEqual({ text: "1.5× avg · selling", tone: "down" });
    expect(readVolume([k(1), k(1, { volume: 40 })], avg, 1)?.text).toBe("Very quiet");
  });

  it("says 'so far' for the candle that's still open", () => {
    const b = [k(1), k(10, { open: 9, volume: 250, final: false })];
    expect(readVolume(b, avg, 1)?.text).toBe("2.5× avg so far · heavy buying");
    expect(readVolume([k(1), k(1, { volume: 40, final: false })], avg, 1)?.text).toBe("Low so far");
  });
});

describe("CVD reading", () => {
  const series = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));
  it("names who drives the move and flags divergences", () => {
    const up = bars(series(21, (i) => 100 + i));
    const down = bars(series(21, (i) => 120 - i));
    const rising = series(21, (i) => i * 10);
    const falling = series(21, (i) => -i * 10);
    expect(readIndicator("cvd", [rising], up, 20)).toEqual({ text: "Buyers driving the rise", tone: "up" });
    expect(readIndicator("cvd", [falling], down, 20)).toEqual({
      text: "Sellers driving the drop",
      tone: "down",
    });
    expect(readIndicator("cvd", [falling], up, 20)).toEqual({ text: "Rally on weak buying ⚠", tone: "warn" });
    expect(readIndicator("cvd", [rising], down, 20)?.text).toBe("Dip being bought ⚠");
  });
});
