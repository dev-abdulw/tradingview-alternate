/**
 * Plain-language daily volume summary: how busy trading is versus normal, and
 * whether buyers or sellers were more aggressive (taker buy share of volume).
 */
import type { Kline } from "./types";

export const AVG_DAYS = 20;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type ActivityLevel = "very quiet" | "quiet" | "normal" | "busy" | "very busy";
export type Pressure = "buyers" | "sellers" | "balanced";

export interface VolumeDay {
  time: number;
  /** Quote volume (USDT). */
  volume: number;
  /** Share of volume from aggressive buys, 0–1 (0.5 when unknown). */
  buyShare: number;
  /** Today's candle, still open. */
  partial: boolean;
}

export interface VolumeSummary {
  days: VolumeDay[];
  /** Average of the closed days before the last closed day. */
  average: number;
  lastClosed: VolumeDay;
  /** lastClosed.volume / average. */
  ratio: number;
  level: ActivityLevel;
  pressure: Pressure;
  /** Buy share over the last 5 closed days. */
  buyShare5: number;
  today: VolumeDay | null;
  /** Today's volume extrapolated to a full day, vs average (null in the first 2h of the UTC day). */
  todayPace: number | null;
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

const toDay = (k: Kline, now: number): VolumeDay => ({
  time: k.time,
  volume: k.quoteVolume,
  buyShare: k.takerBuyVolume !== undefined && k.volume > 0 ? k.takerBuyVolume / k.volume : 0.5,
  partial: k.closeTime >= now,
});

/** Needs daily klines, oldest first; returns null with fewer than 3 closed days. */
export function summarizeVolume(klines: Kline[], now = Date.now()): VolumeSummary | null {
  const days = klines.map((k) => toDay(k, now));
  const closed = days.filter((d) => !d.partial);
  const lastClosed = closed.at(-1);
  const prior = closed.slice(-AVG_DAYS - 1, -1).filter((d) => d.volume > 0);
  if (!lastClosed || prior.length < 2) return null;
  const average = prior.reduce((a, d) => a + d.volume, 0) / prior.length;
  const ratio = average > 0 ? lastClosed.volume / average : 1;

  const last5 = closed.slice(-5);
  const vol5 = last5.reduce((a, d) => a + d.volume, 0);
  const buyShare5 = vol5 > 0 ? last5.reduce((a, d) => a + d.volume * d.buyShare, 0) / vol5 : 0.5;

  const today = days.at(-1)?.partial ? days.at(-1)! : null;
  const elapsed = today ? now - today.time : 0;
  const todayPace =
    today && elapsed >= 2 * HOUR && average > 0 ? today.volume / (elapsed / DAY) / average : null;

  return {
    days,
    average,
    lastClosed,
    ratio,
    level: activityLevel(Math.round(ratio * 10) / 10), // match the 1-decimal ratio shown
    pressure: pressureOf(lastClosed.buyShare),
    buyShare5,
    today,
    todayPace,
  };
}

/** One sentence a non-trader can read. */
export function describeVolume(s: VolumeSummary): string {
  const busy =
    s.level === "normal"
      ? "Trading was about normal yesterday"
      : `Trading was ${s.level} yesterday (${s.ratio.toFixed(1)}× the ${AVG_DAYS}-day average)`;
  const who =
    s.pressure === "balanced"
      ? "buyers and sellers were evenly matched"
      : `${s.pressure} were more aggressive (${Math.round((s.pressure === "buyers" ? s.lastClosed.buyShare : 1 - s.lastClosed.buyShare) * 100)}% of volume)`;
  return `${busy}, and ${who}.`;
}
