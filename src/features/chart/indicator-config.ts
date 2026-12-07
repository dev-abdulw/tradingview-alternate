import type { Source } from "@/lib/indicators/indicators";

export const INDICATOR_KINDS = [
  "sma",
  "ema",
  "bb",
  "vwap",
  "supertrend",
  "rsi",
  "macd",
  "stochrsi",
  "adx",
  "atr",
  "obv",
  "mfi",
  "cvd",
] as const;
export type IndicatorKind = (typeof INDICATOR_KINDS)[number];

/** Indicator colors are design-token names (resolved per theme), never raw hex. */
export const INDICATOR_COLORS = [
  "accent",
  "warning",
  "flag-violet",
  "flag-orange",
  "flag-green",
  "flag-red",
  "chip-crypto",
  "text-secondary",
] as const;
export type IndicatorColor = (typeof INDICATOR_COLORS)[number];

export type IndicatorParams = {
  length?: number;
  source?: Source;
  mult?: number;
  fast?: number;
  slow?: number;
  signal?: number;
  /** Stoch RSI %K smoothing. */
  k?: number;
  /** Stoch RSI %D smoothing. */
  d?: number;
};

export type IndicatorConfig = {
  id: string;
  kind: IndicatorKind;
  visible: boolean;
  color: IndicatorColor;
  params: IndicatorParams;
};

export type IndicatorGroup = "trend" | "momentum" | "volume" | "volatility";

export type IndicatorMeta = {
  name: string;
  short: string;
  pane: "overlay" | "own";
  group: IndicatorGroup;
  defaults: IndicatorParams;
  color: IndicatorColor;
  fields: (keyof IndicatorParams)[];
  /** Per-indicator field labels where the generic one would mislead. */
  labels?: Partial<Record<keyof IndicatorParams, string>>;
  /** How legend values are formatted. */
  format: "price" | "fixed" | "volume";
  /** Dashed guide levels in the indicator's pane. */
  levels?: number[];
  /** What it does, in plain words (the ⓘ tooltip). */
  about: string;
  /** How to read it. */
  read: string;
};

/** Order flow: aggressive buying minus selling, added up. */
const CVD_META_DEF: IndicatorMeta = {
  name: "Cumulative volume delta (order flow)",
  short: "CVD",
  pane: "own",
  group: "volume",
  defaults: {},
  color: "flag-green",
  fields: [],
  format: "volume",
  about:
    "Adds up, candle by candle, how much was bought with market orders minus how much was sold with them: who is pushing, buyers or sellers.",
  read: "CVD rising with price = buyers are driving the move. Price rising while CVD falls = the rally runs on weak buying (a warning). Price falling while CVD rises = dips are being bought.",
};

export const INDICATOR_META: Record<IndicatorKind, IndicatorMeta> = {
  sma: {
    name: "Simple moving average",
    short: "SMA",
    pane: "overlay",
    group: "trend",
    defaults: { length: 20, source: "close" },
    color: "flag-orange",
    fields: ["length", "source"],
    format: "price",
    about:
      "The average price of the last N candles, drawn as a smooth line. It filters out noise to show the trend.",
    read: "Price above the line and the line rising = uptrend. Price below and falling = downtrend. Price crossing the line often marks a change.",
  },
  ema: {
    name: "Exponential moving average",
    short: "EMA",
    pane: "overlay",
    group: "trend",
    defaults: { length: 21, source: "close" },
    color: "accent",
    fields: ["length", "source"],
    format: "price",
    about: "Like the simple average, but recent candles count more, so it reacts faster to new moves.",
    read: "Price holding above the EMA = buyers in control; below = sellers. Pullbacks to a rising EMA are often bought.",
  },
  bb: {
    name: "Bollinger Bands",
    short: "BB",
    pane: "overlay",
    group: "volatility",
    defaults: { length: 20, source: "close", mult: 2 },
    color: "flag-violet",
    fields: ["length", "source", "mult"],
    format: "price",
    about:
      "A middle average with a band above and below that widens when price swings a lot and narrows when it's calm.",
    read: "Touching the upper band = stretched up; lower band = stretched down. Very narrow bands (a squeeze) often come before a big move.",
  },
  vwap: {
    name: "VWAP (session)",
    short: "VWAP",
    pane: "overlay",
    group: "volume",
    defaults: { source: "hlc3" },
    color: "warning",
    fields: ["source"],
    format: "price",
    about:
      "The average price paid today, weighted by how much traded at each price. It resets every day at 00:00 UTC.",
    read: "Price above VWAP = today's buyers are in profit and in control; below = sellers are. Best on intraday timeframes.",
  },
  supertrend: {
    name: "Supertrend",
    short: "Supertrend",
    pane: "overlay",
    group: "trend",
    defaults: { length: 10, mult: 3 },
    color: "accent",
    fields: ["length", "mult"],
    labels: { length: "ATR length", mult: "Multiplier" },
    format: "price",
    about:
      "A trailing line that follows price at a distance based on volatility. It flips sides when the trend changes.",
    read: "Green line below price = uptrend (the line acts as support). Red line above price = downtrend (resistance). A flip is a trend-change signal.",
  },
  rsi: {
    name: "Relative strength index",
    short: "RSI",
    pane: "own",
    group: "momentum",
    defaults: { length: 14, source: "close" },
    color: "flag-violet",
    fields: ["length", "source"],
    format: "fixed",
    levels: [70, 30],
    about: "Measures how strong recent up moves are versus down moves, on a 0–100 scale.",
    read: "Above 70 = overbought (may cool off). Below 30 = oversold (may bounce). Above 50 = buyers have momentum; below 50 = sellers do.",
  },
  macd: {
    name: "MACD",
    short: "MACD",
    pane: "own",
    group: "momentum",
    defaults: { fast: 12, slow: 26, signal: 9, source: "close" },
    color: "accent",
    fields: ["fast", "slow", "signal", "source"],
    format: "price",
    about:
      "Compares a fast and a slow average to show momentum. The bars show the gap between the MACD line and its signal line.",
    read: "MACD crossing above its signal line = bullish; below = bearish. Growing bars = momentum building; shrinking bars = fading.",
  },
  stochrsi: {
    name: "Stochastic RSI",
    short: "Stoch RSI",
    pane: "own",
    group: "momentum",
    defaults: { length: 14, k: 3, d: 3, source: "close" },
    color: "accent",
    fields: ["length", "k", "d", "source"],
    labels: { length: "Length" },
    format: "fixed",
    levels: [80, 20],
    about: "RSI of RSI: where RSI sits within its own recent range. Faster and more sensitive than RSI.",
    read: "Above 80 = overbought, below 20 = oversold. The fast line (%K) crossing the slow line (%D) hints at a short-term turn.",
  },
  adx: {
    name: "ADX / DMI (trend strength)",
    short: "ADX",
    pane: "own",
    group: "trend",
    defaults: { length: 14 },
    color: "text-secondary",
    fields: ["length"],
    format: "fixed",
    levels: [25],
    about:
      "ADX measures how strong the trend is, not its direction. +DI and −DI show whether buyers or sellers are pushing.",
    read: "ADX under 20 = no real trend (choppy). Above 25 = strong trend. +DI above −DI = the trend is up; below = down.",
  },
  atr: {
    name: "Average true range (volatility)",
    short: "ATR",
    pane: "own",
    group: "volatility",
    defaults: { length: 14 },
    color: "flag-orange",
    fields: ["length"],
    format: "price",
    about: "The average size of a candle's move, including gaps. It measures volatility, not direction.",
    read: "Higher ATR = bigger swings, so use wider stops. Rising ATR often comes with breakouts; falling ATR with quiet ranges.",
  },
  obv: {
    name: "On-balance volume",
    short: "OBV",
    pane: "own",
    group: "volume",
    defaults: {},
    color: "chip-crypto",
    fields: [],
    format: "volume",
    about:
      "A running total that adds volume on up candles and subtracts it on down candles, showing whether money flows in or out.",
    read: "OBV rising (above its average line) = buying volume dominates. Price rising while OBV falls is a warning the move is weak.",
  },
  mfi: {
    name: "Money flow index",
    short: "MFI",
    pane: "own",
    group: "volume",
    defaults: { length: 14 },
    color: "flag-green",
    fields: ["length"],
    format: "fixed",
    levels: [80, 20],
    about: "Like RSI, but weighted by volume: it measures buying versus selling pressure on a 0–100 scale.",
    read: "Above 80 = overbought with heavy buying. Below 20 = oversold with heavy selling. Above 50 = money flowing in.",
  },
  cvd: CVD_META_DEF,
};

/** The volume pane isn't a configurable indicator, but it gets the same ⓘ explanation. */
export const VOLUME_INFO = {
  about: "How much traded in each candle. The line is the 20-candle average.",
  read: "Bars well above the line = unusual interest, which makes moves more meaningful. Green = the candle closed up, red = closed down. Low volume moves are easier to reverse.",
};

export const GROUP_LABEL: Record<IndicatorGroup, string> = {
  trend: "Trend",
  momentum: "Momentum",
  volume: "Volume",
  volatility: "Volatility",
};

export const PARAM_LABEL: Record<keyof IndicatorParams, string> = {
  length: "Length",
  source: "Source",
  mult: "Std dev",
  fast: "Fast",
  slow: "Slow",
  signal: "Signal",
  k: "%K smooth",
  d: "%D smooth",
};

export const paramLabel = (kind: IndicatorKind, field: keyof IndicatorParams) =>
  INDICATOR_META[kind].labels?.[field] ?? PARAM_LABEL[field];

/** "EMA 21 close" style label for legends. */
export function indicatorLabel(c: IndicatorConfig): string {
  const m = INDICATOR_META[c.kind];
  const p = c.params;
  const parts: (string | number | undefined)[] =
    c.kind === "macd"
      ? [p.fast, p.slow, p.signal, p.source]
      : c.kind === "bb"
        ? [p.length, p.mult, p.source]
        : c.kind === "supertrend"
          ? [p.length, p.mult]
          : c.kind === "stochrsi"
            ? [p.length, p.k, p.d]
            : [p.length, p.source];
  return [m.short, ...parts.filter((x) => x !== undefined)].join(" ");
}

/** Clamp user input to sane ranges so a typo can't freeze the chart. */
export function sanitizeParams(kind: IndicatorKind, p: IndicatorParams): IndicatorParams {
  const int = (v: number | undefined, min: number, max: number, d: number) =>
    v === undefined || !Number.isFinite(v) ? d : Math.min(max, Math.max(min, Math.round(v)));
  const d = INDICATOR_META[kind].defaults;
  const out: IndicatorParams = { ...d, ...p };
  if ("length" in d) out.length = int(p.length, 1, 500, d.length!);
  if ("fast" in d) out.fast = int(p.fast, 1, 200, d.fast!);
  if ("slow" in d) out.slow = int(p.slow, 2, 400, d.slow!);
  if ("signal" in d) out.signal = int(p.signal, 1, 200, d.signal!);
  if ("k" in d) out.k = int(p.k, 1, 50, d.k!);
  if ("d" in d) out.d = int(p.d, 1, 50, d.d!);
  if ("mult" in d) out.mult = Math.min(10, Math.max(0.1, Number.isFinite(p.mult) ? p.mult! : d.mult!));
  return out;
}
