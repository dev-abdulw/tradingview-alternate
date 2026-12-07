/**
 * Plain-English readings for indicators at a bar ("Overbought", "Uptrend",
 * "Volume 2.3× average · heavy selling"). Pure functions over the same series
 * the chart draws, so the words always match the lines.
 *
 * Series order per kind matches ChartController.compute():
 *   sma/ema/vwap/rsi/atr/mfi: [line] · bb: [basis, upper, lower] · macd: [hist, macd, signal]
 *   supertrend: [up, down] · stochrsi: [k, d] · adx: [adx, +DI, −DI] · obv: [obv, obvEma]
 */
import type { Series } from "@/lib/indicators/indicators";
import type { Kline } from "@/lib/market-data/types";
import type { IndicatorKind } from "./indicator-config";

export type Tone = "up" | "down" | "neutral" | "warn";
export type Reading = { text: string; tone: Tone };

/** How many bars back a cross still counts as "just happened". */
const RECENT = 3;

const num = (v: number | null | undefined): v is number => v !== null && v !== undefined;
const at = (s: Series | undefined, i: number) => (s && i >= 0 ? (s[i] ?? null) : null);

/** Bars since `a − b` last changed sign (null if it hasn't within `RECENT`). */
function barsSinceCross(a: Series | ((j: number) => number | null), b: Series | number, i: number) {
  const A = (j: number) => (typeof a === "function" ? a(j) : at(a, j));
  const B = (j: number) => (typeof b === "number" ? b : at(b, j));
  const diff = (j: number) => {
    const x = A(j);
    const y = B(j);
    return num(x) && num(y) ? x - y : null;
  };
  const now = diff(i);
  if (!num(now) || now === 0) return null;
  for (let k = 1; k <= RECENT; k++) {
    const before = diff(i - k);
    if (!num(before)) return null;
    if (Math.sign(before) !== Math.sign(now) && before !== 0) return k - 1;
  }
  return null;
}

/** Average of the last `n` defined values up to i (inclusive). */
function trailingMean(s: Series, i: number, n: number) {
  let sum = 0;
  let count = 0;
  for (let j = i; j >= 0 && count < n; j--) {
    const v = s[j];
    if (num(v)) {
      sum += v;
      count++;
    }
  }
  return count >= Math.min(n, 10) ? sum / count : null;
}

export function readIndicator(
  kind: IndicatorKind,
  values: Series[],
  bars: readonly Kline[],
  i: number,
): Reading | null {
  const bar = bars[i];
  if (!bar) return null;
  const close = (j: number) => bars[j]?.close ?? null;
  const v0 = at(values[0], i);

  switch (kind) {
    case "sma":
    case "ema": {
      if (!num(v0)) return null;
      const cross = barsSinceCross(close, values[0]!, i);
      const above = bar.close >= v0;
      if (cross !== null)
        return { text: above ? "Just crossed above ↑" : "Just crossed below ↓", tone: above ? "up" : "down" };
      const prev = at(values[0], i - 5);
      const rising = num(prev) && v0 > prev;
      if (above)
        return {
          text: rising ? "Price above · uptrend" : "Price above · line flat",
          tone: rising ? "up" : "neutral",
        };
      return {
        text: !rising ? "Price below · downtrend" : "Price below · line rising",
        tone: !rising ? "down" : "neutral",
      };
    }
    case "bb": {
      const upper = at(values[1], i);
      const lower = at(values[2], i);
      if (!num(v0) || !num(upper) || !num(lower) || upper === lower) return null;
      // Squeeze: band width at its narrowest in the last 120 bars.
      const width = (j: number) => {
        const u = at(values[1], j);
        const l = at(values[2], j);
        const m = at(values[0], j);
        return num(u) && num(l) && num(m) && m !== 0 ? (u - l) / m : null;
      };
      const w = width(i)!;
      let narrowest = true;
      let seen = 0;
      for (let j = i - 1; j >= Math.max(0, i - 120); j--) {
        const x = width(j);
        if (!num(x)) continue;
        seen++;
        if (x < w) {
          narrowest = false;
          break;
        }
      }
      const pos = (bar.close - lower) / (upper - lower);
      if (pos >= 1) return { text: "Above band · stretched", tone: "warn" };
      if (pos <= 0) return { text: "Below band · stretched", tone: "warn" };
      if (narrowest && seen >= 60) return { text: "Squeeze · move may come", tone: "warn" };
      if (pos > 0.8) return { text: "Near upper band", tone: "up" };
      if (pos < 0.2) return { text: "Near lower band", tone: "down" };
      return { text: "Inside the bands", tone: "neutral" };
    }
    case "vwap": {
      if (!num(v0)) return null;
      return bar.close >= v0
        ? { text: "Buyers lead today", tone: "up" }
        : { text: "Sellers lead today", tone: "down" };
    }
    case "supertrend": {
      const up = at(values[0], i);
      const down = at(values[1], i);
      if (!num(up) && !num(down)) return null;
      const isUp = num(up);
      let flipped = false;
      for (let k = 1; k <= RECENT; k++) {
        const wasUp = num(at(values[0], i - k));
        const wasDown = num(at(values[1], i - k));
        if ((isUp && wasDown) || (!isUp && wasUp)) flipped = true;
      }
      if (flipped)
        return {
          text: isUp ? "Just turned up ↑" : "Just turned down ↓",
          tone: isUp ? "up" : "down",
        };
      return isUp
        ? { text: "Uptrend · support", tone: "up" }
        : { text: "Downtrend · resistance", tone: "down" };
    }
    case "rsi": {
      if (!num(v0)) return null;
      if (v0 >= 70) return { text: "Overbought · may dip", tone: "warn" };
      if (v0 <= 30) return { text: "Oversold · may bounce", tone: "warn" };
      return v0 >= 50
        ? { text: "Buyers have momentum", tone: "up" }
        : { text: "Sellers have momentum", tone: "down" };
    }
    case "macd": {
      const hist = v0;
      const prev = at(values[0], i - 1);
      if (!num(hist)) return null;
      const cross = barsSinceCross(values[1]!, values[2]!, i);
      if (cross !== null)
        return hist >= 0
          ? { text: "Bullish crossover ↑", tone: "up" }
          : { text: "Bearish crossover ↓", tone: "down" };
      const growing = num(prev) && Math.abs(hist) > Math.abs(prev);
      if (hist >= 0)
        return {
          text: growing ? "Bullish · building" : "Bullish, but fading",
          tone: growing ? "up" : "neutral",
        };
      return {
        text: growing ? "Bearish · building" : "Bearish, but easing",
        tone: growing ? "down" : "neutral",
      };
    }
    case "stochrsi": {
      const k = v0;
      const d = at(values[1], i);
      if (!num(k)) return null;
      const cross = num(d) ? barsSinceCross(values[0]!, values[1]!, i) : null;
      const turningUp = num(d) && k >= d;
      if (k >= 80)
        return {
          text: cross !== null && !turningUp ? "Overbought · turning" : "Overbought",
          tone: "warn",
        };
      if (k <= 20)
        return { text: cross !== null && turningUp ? "Oversold · turning up" : "Oversold", tone: "warn" };
      if (!num(d)) return null;
      return turningUp ? { text: "Turning up", tone: "up" } : { text: "Turning down", tone: "down" };
    }
    case "adx": {
      const plus = at(values[1], i);
      const minus = at(values[2], i);
      if (!num(v0) || !num(plus) || !num(minus)) return null;
      const dir = plus >= minus ? "up" : "down";
      if (v0 < 20) return { text: "No clear trend · choppy", tone: "neutral" };
      if (v0 < 25) return { text: `Trend forming (${dir})`, tone: dir };
      if (v0 < 40) return { text: `Strong ${dir}trend`, tone: dir };
      return { text: `Very strong ${dir}trend`, tone: dir };
    }
    case "atr": {
      if (!num(v0) || bar.close === 0) return null;
      const avg = trailingMean(values[0]!, i - 1, 50);
      const pct = (v0 / bar.close) * 100;
      // Short enough for a phone legend: "~0.8%/candle · volatile".
      const move = `~${pct < 1 ? pct.toFixed(2) : pct.toFixed(1)}%/candle`;
      if (!num(avg) || avg === 0) return { text: move, tone: "neutral" };
      const r = v0 / avg;
      if (r >= 1.3) return { text: `${move} · volatile`, tone: "warn" };
      if (r <= 0.75) return { text: `${move} · calm`, tone: "neutral" };
      return { text: `${move} · normal`, tone: "neutral" };
    }
    case "obv": {
      const signal = at(values[1], i);
      if (!num(v0) || !num(signal)) return null;
      return v0 >= signal
        ? { text: "Volume flowing in", tone: "up" }
        : { text: "Volume flowing out", tone: "down" };
    }
    case "cvd": {
      // Compare the last 20 candles' price move with their order flow.
      const back = Math.max(0, i - 20);
      const c0 = at(values[0], back);
      if (!num(v0) || !num(c0) || i === back) return null;
      const p0 = bars[back]!.close;
      const pricePct = p0 > 0 ? (bar.close - p0) / p0 : 0;
      const flowUp = v0 > c0;
      if (Math.abs(pricePct) < 0.002)
        return flowUp
          ? { text: "Flat price · buyers absorbing", tone: "up" }
          : { text: "Flat price · sellers absorbing", tone: "down" };
      if (pricePct > 0 && flowUp) return { text: "Buyers driving the rise", tone: "up" };
      if (pricePct < 0 && !flowUp) return { text: "Sellers driving the drop", tone: "down" };
      if (pricePct > 0) return { text: "Rally on weak buying ⚠", tone: "warn" };
      return { text: "Dip being bought ⚠", tone: "warn" };
    }
    case "mfi": {
      if (!num(v0)) return null;
      if (v0 >= 80) return { text: "Overbought · heavy buys", tone: "warn" };
      if (v0 <= 20) return { text: "Oversold · heavy sells", tone: "warn" };
      return v0 >= 50
        ? { text: "Money flowing in", tone: "up" }
        : { text: "Money flowing out", tone: "down" };
    }
  }
}

/** Volume vs its average, and who drove the candle. */
export function readVolume(bars: readonly Kline[], average: Series, i: number): Reading | null {
  const bar = bars[i];
  const avg = at(average, i);
  if (!bar || !num(avg) || avg === 0) return null;
  const live = !bar.final;
  const r = bar.volume / avg;
  const side = bar.close >= bar.open ? "buying" : "selling";
  const soFar = live ? " so far" : "";
  const tone: Tone = side === "buying" ? "up" : "down";
  // Short enough to fit beside the volume on a 320px phone.
  if (r >= 2) return { text: `${r.toFixed(1)}× avg${soFar} · heavy ${side}`, tone };
  if (r >= 1.3) return { text: `${r.toFixed(1)}× avg${soFar} · ${side}`, tone };
  if (r <= 0.5) return { text: live ? "Low so far" : "Very quiet", tone: "neutral" };
  if (r <= 0.75) return { text: live ? "Below avg so far" : "Quiet", tone: "neutral" };
  return { text: `Normal${soFar}`, tone: "neutral" };
}
