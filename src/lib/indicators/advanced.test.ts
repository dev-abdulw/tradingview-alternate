import { describe, expect, it } from "vitest";
import ref from "./__fixtures__/btcusdt-1h-advanced.json";
import base from "./__fixtures__/btcusdt-1h-reference.json";
import { atr, cvd, dmi, mfi, obv, stochRsi, supertrend } from "./advanced";
import { source, type Bar, type Series } from "./indicators";

const bars = base.bars as Bar[];
const close = source(bars, "close");

function expectSeries(actual: readonly (number | null)[], expected: (number | null)[], tol = 1e-8) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((v, i) => {
    const e = expected[i];
    if (e === null || e === undefined) expect(v, `index ${i}`).toBeNull();
    else
      expect(Math.abs((v as number) - e), `index ${i}: ${v} vs ${e}`).toBeLessThan(
        tol * Math.max(1, Math.abs(e)),
      );
  });
}

describe("advanced indicators match an independent reference (real BTCUSDT 1h data)", () => {
  it("ATR(14)", () => expectSeries(atr(bars, 14), ref.atr14));
  it("Supertrend(10, 3) line and direction", () => {
    const st = supertrend(bars, 10, 3);
    expectSeries(st.line, ref.supertrend);
    expect(st.direction).toEqual(ref.supertrendDir);
  });
  it("Stoch RSI(14, 14, 3, 3)", () => {
    const s = stochRsi(close, 14, 14, 3, 3);
    expectSeries(s.k, ref.stochK);
    expectSeries(s.d, ref.stochD);
  });
  it("DMI / ADX(14)", () => {
    const d = dmi(bars, 14);
    expectSeries(d.plus, ref.plusDI);
    expectSeries(d.minus, ref.minusDI);
    expectSeries(d.adx, ref.adx);
  });
  it("OBV", () => expectSeries(obv(bars), ref.obv));
  it("MFI(14)", () => expectSeries(mfi(bars, 14), ref.mfi));
});

describe("behaviour on synthetic data", () => {
  const trend = (n: number, step: number): Bar[] =>
    Array.from({ length: n }, (_, i) => {
      const c = 100 + i * step;
      return { time: i * 3_600_000, open: c - step / 2, high: c + 1, low: c - 1, close: c, volume: 10 };
    });

  it("Supertrend reads a steady rise as an uptrend with the line below price", () => {
    const b = trend(60, 2);
    const st = supertrend(b, 10, 3);
    expect(st.direction.at(-1)).toBe(1);
    expect(st.line.at(-1)!).toBeLessThan(b.at(-1)!.close);
  });

  it("ADX is high and +DI leads in a steady rise; oscillators stay in range", () => {
    const b = trend(80, 2);
    const d = dmi(b, 14);
    expect(d.adx.at(-1)!).toBeGreaterThan(40);
    expect(d.plus.at(-1)!).toBeGreaterThan(d.minus.at(-1)!);
    // Running sums can drift by ~1e-12 past the bounds; that's float noise, not a bug.
    const inRange = (s: Series) => s.every((v) => v === null || (v >= -1e-9 && v <= 100 + 1e-9));
    expect(inRange(mfi(bars, 14))).toBe(true);
    expect(inRange(stochRsi(close, 14, 14, 3, 3).k)).toBe(true);
  });

  it("OBV adds volume on up closes and subtracts on down closes", () => {
    const b: Bar[] = [10, 11, 10, 10, 12].map((c, i) => ({
      time: i,
      open: c,
      high: c,
      low: c,
      close: c,
      volume: 5,
    }));
    expect(obv(b)).toEqual([0, 5, 0, 0, 5]);
  });
});

describe("cumulative volume delta", () => {
  it("adds aggressive buys and subtracts aggressive sells, candle by candle", () => {
    const bars = [
      { volume: 10, takerBuyVolume: 7 }, // +4
      { volume: 10, takerBuyVolume: 2 }, // −6
      { volume: 4, takerBuyVolume: 4 }, // +4
    ];
    expect(cvd(bars)).toEqual([4, -2, 2]);
  });
  it("is empty until candles carry the buy/sell split", () => {
    expect(cvd([{ volume: 5 }, { volume: 5, takerBuyVolume: 5 }])).toEqual([null, 5]);
  });
});
