"use client";

import { useMemo } from "react";
import { useMarketSnapshot } from "@/lib/market-data/hooks";
import { computePnl, holdingsView, perCoin, realizedByDay, tradeStats } from "@/lib/portfolio/pnl";
import { priceAtFrom } from "@/lib/portfolio/prices";
import type { SyncState } from "@/lib/portfolio/sync";
import { isStable } from "@/lib/portfolio/types";

/** Everything the dashboard shows, derived from the cached history and live prices. */
export function usePortfolioView(data: SyncState | null) {
  const tickers = useMarketSnapshot(data !== null);

  // History-only results: stable across live price refreshes (so the chart isn't rebuilt).
  const history = useMemo(() => {
    if (!data) return null;
    const pnl = computePnl(data, priceAtFrom(data.prices));
    return { pnl, stats: tradeStats(pnl.realizations), byDay: realizedByDay(pnl.realizations) };
  }, [data]);

  return useMemo(() => {
    if (!data || !history) return null;
    const { pnl } = history;
    const last = (symbol: string) => tickers.get(`binance:spot:${symbol}`)?.last ?? null;
    const livePrice = (asset: string): number | null => {
      if (isStable(asset)) return 1;
      for (const q of ["USDT", "FDUSD", "USDC"]) {
        const p = last(asset + q);
        if (p !== null) return p;
      }
      const viaBtc = last(`${asset}BTC`);
      const btc = last("BTCUSDT");
      return viaBtc !== null && btc !== null ? viaBtc * btc : null;
    };

    const holdings = holdingsView(
      pnl.positions,
      data.balances.map((b) => ({ asset: b.asset, qty: b.free + b.locked })),
      livePrice,
    );
    const unrealized = holdings.reduce((a, h) => a + (h.unrealized ?? 0), 0);
    const value = holdings.reduce((a, h) => a + (h.value ?? 0), 0);
    const incompleteAssets = [
      ...new Set([
        ...[...pnl.positions.values()].filter((p) => p.incomplete).map((p) => p.asset),
        ...holdings.filter((h) => h.incomplete).map((h) => h.asset),
      ]),
    ].sort();
    return {
      pnl,
      holdings,
      coins: perCoin(pnl.positions, holdings),
      stats: history.stats,
      byDay: history.byDay,
      totals: {
        ...pnl.totals,
        unrealized,
        value,
        total: pnl.totals.realized + unrealized,
        unpricedHoldings: holdings.filter((h) => h.value === null).length,
      },
      incompleteAssets,
      pricesReady: tickers.size > 0,
    };
  }, [data, history, tickers]);
}

export type PortfolioView = NonNullable<ReturnType<typeof usePortfolioView>>;
