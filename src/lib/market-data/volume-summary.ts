/**
 * Plain-language volume summary per day, week or month: how busy trading is
 * versus normal, and whether buyers or sellers were more aggressive (taker buy
 * share of volume). Weeks start Monday 00:00 UTC and months on the 1st (Binance).
 */
import type { Timeframe } from "./timeframes";
import type { Kline } from "./types";

export type VolumePeriod = "day" | "week" | "month";

export interface VolumePeriodConfig {
  timeframe: Timeframe;
  /** Closed periods averaged to define "normal". */
  avg: number;
  /** Closed periods in the buyer-share figure. */
  recent: number;
  /** Bars drawn. */
  shown: number;
  /** "Yesterday" / "Last week" / "Last month". */
  lastLabel: string;
  /** "yesterday" / "last week" / "last month" (inside a sentence). */
  lastWord: string;
  /** "Today" / "This week" / "This month". */
  currentLabel: string;
  /** Buyer-share label, short enough for a 320px phone. */
  recentLabel: string;
  /** Singular / plural unit, for the average name and screen-reader text. */
  unit: [string, string];
}

export const VOLUME_PERIODS: Record<VolumePeriod, VolumePeriodConfig> = {
  day: {
    timeframe: "1D",
    avg: 20,
    recent: 5,
    recentLabel: "Buyers, 5 days",
    shown: 30,
    lastLabel: "Yesterday",
    lastWord: "yesterday",
    currentLabel: "Today",
    unit: ["day", "days"],
  },
  week: {
    timeframe: "1W",
    avg: 12,
    recent: 4,
    recentLabel: "Buyers, 4 wks",
    shown: 26,
    lastLabel: "Last week",
    lastWord: "last week",
    currentLabel: "This week",
    unit: ["week", "weeks"],
  },
  month: {
    timeframe: "1M",
    avg: 6,
    recent: 3,
    recentLabel: "Buyers, 3 mos",
    shown: 12,
    lastLabel: "Last month",
    lastWord: "last month",
    currentLabel: "This month",
    unit: ["month", "months"],
  },
};

/** Before this share of the current period has passed, a projection is too noisy to show. */
const MIN_PACE_ELAPSED = 0.08;

export type ActivityLevel = "very quiet" | "quiet" | "normal" | "busy" | "very busy";
export type Pressure = "buyers" | "sellers" | "balanced";

export interface VolumeBar {
  time: number;
  /** Quote volume (USDT). */
  volume: number;
  /** Share of volume from aggressive buys, 0–1 (0.5 when unknown). */
  buyShare: number;
  /** The current period, still open. */
  partial: boolean;
}

export interface VolumeSummary {
  period: VolumePeriod;
  bars: VolumeBar[];
  /** Average of the closed periods before the last closed one. */
  average: number;
  /** How many periods that average covers (fewer than configured for young listings). */
  averageOver: number;
  lastClosed: VolumeBar;
  /** lastClosed.volume / average. */
  ratio: number;
  level: ActivityLevel;
  pressure: Pressure;
  /** Buy share over the last `recent` closed periods. */
  buyShareRecent: number;
  current: VolumeBar | null;
  /** Current period's volume projected to a full period, vs average (null early in the period). */
  pace: number | null;
}

export function activityLevel(ratio: number): ActivityLevel {
  if (ratio < 0.5) return "very quiet";
  if (ratio < 0.8) return "quiet";
  if (ratio <= 1.25) return "normal";
  if (ratio <= 2) return "busy";
  return "very busy";
}

export function pressureOf(buyShare: number): Pressure {
  return buyShare > 0.52 ? "buyers" : buyShare < 0.48 ? "sellers" : "balanced";
}

const toBar = (k: Kline, now: number): VolumeBar => ({
  time: k.time,
  volume: k.quoteVolume,
  buyShare: k.takerBuyVolume !== undefined && k.volume > 0 ? k.takerBuyVolume / k.volume : 0.5,
  partial: k.closeTime >= now,
});

/** Needs klines of the period's timeframe, oldest first; null with fewer than 3 closed periods. */
export function summarizeVolume(
  klines: Kline[],
  period: VolumePeriod = "day",
  now = Date.now(),
): VolumeSummary | null {
  const cfg = VOLUME_PERIODS[period];
  const bars = klines.map((k) => toBar(k, now));
  const closed = bars.filter((b) => !b.partial);
  const lastClosed = closed.at(-1);
  const prior = closed.slice(-cfg.avg - 1, -1).filter((b) => b.volume > 0);
  if (!lastClosed || prior.length < 2) return null;
  const average = prior.reduce((a, b) => a + b.volume, 0) / prior.length;
  const ratio = average > 0 ? lastClosed.volume / average : 1;

  const recent = closed.slice(-cfg.recent);
  const recentVol = recent.reduce((a, b) => a + b.volume, 0);
  const buyShareRecent =
    recentVol > 0 ? recent.reduce((a, b) => a + b.volume * b.buyShare, 0) / recentVol : 0.5;

  const lastKline = klines.at(-1);
  const current = bars.at(-1)?.partial ? bars.at(-1)! : null;
  let pace: number | null = null;
  if (current && lastKline && average > 0) {
    const length = lastKline.closeTime + 1 - lastKline.time; // real length: months vary
    const elapsed = (now - current.time) / length;
    if (elapsed >= MIN_PACE_ELAPSED) pace = current.volume / elapsed / average;
  }

  return {
    period,
    bars,
    average,
    averageOver: prior.length,
    lastClosed,
    ratio,
    level: activityLevel(Math.round(ratio * 10) / 10), // match the 1-decimal ratio shown
    pressure: pressureOf(lastClosed.buyShare),
    buyShareRecent,
    current,
    pace,
  };
}

/** One sentence a non-trader can read. */
export function describeVolume(s: VolumeSummary): string {
  const cfg = VOLUME_PERIODS[s.period];
  const avgName = `${s.averageOver}-${cfg.unit[0]} average`;
  const busy =
    s.level === "normal"
      ? `Trading was about normal ${cfg.lastWord}`
      : `Trading was ${s.level} ${cfg.lastWord} (${s.ratio.toFixed(1)}× the ${avgName})`;
  const share = s.pressure === "buyers" ? s.lastClosed.buyShare : 1 - s.lastClosed.buyShare;
  const who =
    s.pressure === "balanced"
      ? "buyers and sellers were evenly matched"
      : `${s.pressure} were more aggressive (${Math.round(share * 100)}% of volume)`;
  return `${busy}, and ${who}.`;
}
