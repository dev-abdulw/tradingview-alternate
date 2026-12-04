"use client";

import { useMemo } from "react";
import { useMarketSnapshot } from "@/lib/market-data/hooks";
import {
  accountValue,
  breakeven,
  computePnl,
  holdingsView,
  investment,
  perCoin,
  realizedByDay,
  tradeStats,
} from "@/lib/portfolio/pnl";
import { priceAtFrom } from "@/lib/portfolio/prices";
import type { SyncState } from "@/lib/portfolio/sync";
import { isStable } from "@/lib/portfolio/types";

/** Balances worth less than this are "small" and left out unless asked for. */
export const SMALL_BALANCE_USD = 1;

/** Everything the dashboard shows, derived from the cached history and live prices. */
export function usePortfolioView(data: SyncState | null, showSmall = false) {
  const tickers = useMarketSnapshot(data !== null);

  // History-only results: stable across live price refreshes (so the chart isn't rebuilt).
  const history = useMemo(() => {
    if (!data) return null;
    const pnl = computePnl(data, priceAtFrom(data.prices));
    return {
      pnl,
      stats: tradeStats(pnl.realizations),
      byDay: realizedByDay(pnl.realizations),
      invested: investment(data, priceAtFrom(data.prices)),
    };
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

    const all = holdingsView(
      pnl.positions,
      data.balances.map((b) => ({ asset: b.asset, qty: b.free + b.locked })),
      livePrice,
    );
    // Dust (worth under $1) is ignored: not listed, not in totals, not flagged.
    const isSmall = (h: (typeof all)[number]) => h.value !== null && h.value < SMALL_BALANCE_USD;
    const small = all.filter(isSmall);
    const holdings = showSmall ? all : all.filter((h) => !isSmall(h));
    const smallAssets = new Set(small.map((h) => h.asset));
    const unrealized = holdings.reduce((a, h) => a + (h.unrealized ?? 0), 0);
    const value = holdings.reduce((a, h) => a + (h.value ?? 0), 0);
    const incompleteAssets = [
      ...new Set([
        ...[...pnl.positions.values()].filter((p) => p.incomplete).map((p) => p.asset),
        ...holdings.filter((h) => h.incomplete).map((h) => h.asset),
      ]),
    ]
      .filter((a) => !smallAssets.has(a))
      .sort();
    // Everything you own on Binance now (Spot incl. dust + Funding wallet), for "money in vs now".
    const account = accountValue(data.balances, livePrice) + accountValue(data.funding ?? [], livePrice);
    const knownValue = holdings
      .filter((h) => !isStable(h.asset) && !h.incomplete && h.avgCost !== null && h.price !== null)
      .reduce((a, h) => a + (h.value ?? 0), 0);
    const hasInvestment = history.invested.inUsd > 0;
    const coins = perCoin(pnl.positions, holdings).filter(
      (c) => showSmall || !(smallAssets.has(c.asset) && Math.abs(c.total) < SMALL_BALANCE_USD),
    );
    return {
      pnl,
      holdings,
      coins,
      smallCount: small.length,
      breakeven: breakeven(
        holdings,
        pnl.totals.realized,
        hasInvestment ? { net: history.invested.net, otherValue: account - knownValue } : null,
      ),
      invested: hasInvestment
        ? { ...history.invested, account, result: account - history.invested.net }
        : null,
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
  }, [data, history, tickers, showSmall]);
}

export type PortfolioView = NonNullable<ReturnType<typeof usePortfolioView>>;
