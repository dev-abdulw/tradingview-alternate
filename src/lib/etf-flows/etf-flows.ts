/**
 * US spot crypto ETF net flows (CryptoETF API, free key, server-side only).
 * Shared by the route handler (validation) and the client (summary maths).
 */
import { z } from "zod";

/** Coins that have US spot ETFs tracked by the provider (`/v1/tickers`). */
export const ETF_ASSETS = [
  "BTC",
  "ETH",
  "SOL",
  "XRP",
  "HYP",
  "DOGE",
  "LINK",
  "AVAX",
  "HBAR",
  "LTC",
  "BNB",
  "DOT",
  "SUI",
  "NEAR",
  "TRX",
  "ZEC",
] as const;
export type EtfAsset = (typeof ETF_ASSETS)[number];

export function etfAssetFor(base: string | undefined): EtfAsset | null {
  const b = base?.toUpperCase();
  return (ETF_ASSETS as readonly string[]).includes(b ?? "") ? (b as EtfAsset) : null;
}

export const etfFlowsSchema = z.object({
  symbol: z.string(),
  days: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), netFlowUsdM: z.number() })),
  updatedAt: z.string(),
});
export type EtfFlows = z.infer<typeof etfFlowsSchema>;

export interface EtfFlowDay {
  date: string;
  /** Net flow in USD (not millions). */
  usd: number;
}

export interface EtfFlowSummary {
  days: EtfFlowDay[];
  latest: EtfFlowDay | null;
  last5: number;
  total: number;
  /** Consecutive trading days with the latest day's sign (0 when the latest day is flat). */
  streak: number;
}

const isWeekend = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 || d === 6;
};

/**
 * Trading days only: weekends are dropped (the feed reports them as 0), and so is
 * today while it's still 0 — US funds report after the close, so that's "not yet
 * reported", not "no flow".
 */
export function summarizeEtfFlows(
  flows: EtfFlows,
  today = new Date().toISOString().slice(0, 10),
): EtfFlowSummary {
  const days = flows.days
    .filter((d) => !isWeekend(d.date) && !(d.date >= today && d.netFlowUsdM === 0))
    .map((d) => ({ date: d.date, usd: d.netFlowUsdM * 1e6 }));
  const latest = days.at(-1) ?? null;
  const sum = (xs: EtfFlowDay[]) => xs.reduce((a, d) => a + d.usd, 0);
  let streak = 0;
  const sign = Math.sign(latest?.usd ?? 0);
  if (sign !== 0) {
    for (let i = days.length - 1; i >= 0 && Math.sign(days[i]!.usd) === sign; i--) streak++;
  }
  return { days, latest, last5: sum(days.slice(-5)), total: sum(days), streak };
}
