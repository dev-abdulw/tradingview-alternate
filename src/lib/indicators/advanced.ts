/**
 * More indicators, following TradingView's Pine built-ins so values match:
 *  - ATR:        rma(true range), first TR = high − low (ta.atr)
 *  - Supertrend: hl2 ± factor·ATR with ratcheting bands (ta.supertrend)
 *  - Stoch RSI:  sma(stoch(rsi), K), D = sma(K) (built-in "Stoch RSI")
 *  - DMI / ADX:  Wilder's +DI / −DI and ADX (built-in "DMI")
 *  - OBV:        cumulative signed volume (ta.obv), plus an EMA to read its direction
 *  - MFI:        volume-weighted RSI of hlc3 (ta.mfi)
 */
import { rma, rsi, sma, type Bar, type Series } from "./indicators";

const isNum = (v: number | null | undefined): v is number => v !== null && v !== undefined;

/** True range per bar. `firstBar` = high − low (ta.tr(true)) or null (ta.tr(false)). */
export function trueRange(bars: readonly Bar[], firstBar: "range" | "null" = "range"): Series {
  return bars.map((b, i) => {
    const prev = bars[i - 1];
    if (!prev) return firstBar === "range" ? b.high - b.low : null;
    return Math.max(b.high - b.low, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close));
  });
}

export const atr = (bars: readonly Bar[], length: number): Series => rma(trueRange(bars), length);

/**
 * Supertrend. Returns the line and its direction (1 = uptrend, line below price;
 * −1 = downtrend, line above price). Pine's own sign is the opposite.
 */
export function supertrend(
  bars: readonly Bar[],
  length: number,
  factor: number,
): { line: Series; direction: (1 | -1 | null)[] } {
  const a = atr(bars, length);
  const line: Series = new Array(bars.length).fill(null);
  const direction: (1 | -1 | null)[] = new Array(bars.length).fill(null);
  let prevUpper = 0;
  let prevLower = 0;
  let prevLine: number | null = null;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const v = a[i];
    if (!isNum(v)) continue;
    const mid = (b.high + b.low) / 2;
    let upper = mid + factor * v;
    let lower = mid - factor * v;
    const prevClose = bars[i - 1]?.close ?? b.close;
    lower = lower > prevLower || prevClose < prevLower ? lower : prevLower;
    upper = upper < prevUpper || prevClose > prevUpper ? upper : prevUpper;
    let dir: 1 | -1;
    if (!isNum(a[i - 1]))
      dir = -1; // Pine starts in a downtrend (its direction = 1)
    else if (prevLine === prevUpper) dir = b.close > upper ? 1 : -1;
    else dir = b.close < lower ? -1 : 1;
    const st = dir === 1 ? lower : upper;
    line[i] = st;
    direction[i] = dir;
    prevUpper = upper;
    prevLower = lower;
    prevLine = st;
  }
  return { line, direction };
}

/** 100·(x − lowest)/(highest − lowest) over `length` defined values; null when flat. */
function stoch(values: Series, length: number): Series {
  return values.map((v, i) => {
    if (!isNum(v) || i < length - 1) return null;
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - length + 1; j <= i; j++) {
      const x = values[j];
      if (!isNum(x)) return null;
      hi = Math.max(hi, x);
      lo = Math.min(lo, x);
    }
    return hi === lo ? null : (100 * (v - lo)) / (hi - lo);
  });
}

export function stochRsi(
  values: readonly number[],
  rsiLength: number,
  stochLength: number,
  smoothK: number,
  smoothD: number,
): { k: Series; d: Series } {
  const k = sma(stoch(rsi(values, rsiLength), stochLength), smoothK);
  return { k, d: sma(k, smoothD) };
}

/** Wilder's DMI: +DI, −DI and ADX (ADX smoothing = length). */
export function dmi(bars: readonly Bar[], length: number): { adx: Series; plus: Series; minus: Series } {
  const plusDM: Series = [null];
  const minusDM: Series = [null];
  for (let i = 1; i < bars.length; i++) {
    const up = bars[i]!.high - bars[i - 1]!.high;
    const down = bars[i - 1]!.low - bars[i]!.low;
    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
  }
  const tr = rma(trueRange(bars, "null"), length);
  const sp = rma(plusDM, length);
  const sm = rma(minusDM, length);
  const plus: Series = bars.map((_, i) => {
    const t = tr[i];
    const p = sp[i];
    return isNum(t) && isNum(p) && t !== 0 ? (100 * p) / t : null;
  });
  const minus: Series = bars.map((_, i) => {
    const t = tr[i];
    const m = sm[i];
    return isNum(t) && isNum(m) && t !== 0 ? (100 * m) / t : null;
  });
  const dx: Series = plus.map((p, i) => {
    const m = minus[i];
    if (!isNum(p) || !isNum(m)) return null;
    const sum = p + m;
    return Math.abs(p - m) / (sum === 0 ? 1 : sum);
  });
  const adx = rma(dx, length).map((v) => (isNum(v) ? 100 * v : null));
  return { adx, plus, minus };
}

/** On-balance volume, starting at 0. */
export function obv(bars: readonly Bar[]): Series {
  let acc = 0;
  return bars.map((b, i) => {
    const prev = bars[i - 1];
    if (prev) acc += b.close > prev.close ? b.volume : b.close < prev.close ? -b.volume : 0;
    return acc;
  });
}

/** Money flow index on hlc3. */
export function mfi(bars: readonly Bar[], length: number): Series {
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const out: Series = new Array(bars.length).fill(null);
  for (let i = length; i < bars.length; i++) {
    let up = 0;
    let down = 0;
    for (let j = i - length + 1; j <= i; j++) {
      const flow = tp[j]! * bars[j]!.volume;
      if (tp[j]! > tp[j - 1]!) up += flow;
      else if (tp[j]! < tp[j - 1]!) down += flow;
    }
    out[i] = down === 0 ? 100 : up === 0 ? 0 : 100 - 100 / (1 + up / down);
  }
  return out;
}

/**
 * Cumulative volume delta from candles: each candle's delta = aggressive buy
 * volume − aggressive sell volume = 2 × takerBuy − volume (base units), summed.
 * Null until the first candle that carries the buy/sell split.
 */
export function cvd(bars: readonly { volume: number; takerBuyVolume?: number }[]): Series {
  let acc: number | null = null;
  return bars.map((b) => {
    if (b.takerBuyVolume === undefined) return acc;
    acc = (acc ?? 0) + (2 * b.takerBuyVolume - b.volume);
    return acc;
  });
}
