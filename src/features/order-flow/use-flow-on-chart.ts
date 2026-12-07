"use client";

import { useEffect, useMemo } from "react";
import type { ChartController, FlowMarker, WallLine } from "@/features/chart/chart-controller";
import { useSettings } from "@/features/settings/settings-store";
import { formatVolume } from "@/lib/market-data/precision";
import type { SymbolKey } from "@/lib/market-data/types";
import type { Liquidation, TakerOrder } from "@/lib/order-flow/order-flow";
import { useFlowData, useFlowPrefs, useOrderFlowFeeds } from "./flow-feeds";
import { useBigTradeMin, useOrderBook, usePerpSymbol } from "./use-order-flow";

/** At most this many trade markers, newest kept (the chart stays readable). */
const MAX_TRADE_MARKERS = 80;
/** Liquidations smaller than this aren't marked on the chart (still listed in the Flow tab). */
const MIN_LIQ_MARKER_USD = 10_000;

const EMPTY_ORDERS: TakerOrder[] = [];
const EMPTY_LIQS: Liquidation[] = [];

/** Big trades and liquidations as chart markers, and order-book walls as dotted lines. */
export function useFlowOnChart(
  controller: ChartController,
  symbol: SymbolKey,
  /** In multi-chart layouts only the active chart polls the order book. */
  isActive: boolean,
) {
  const showTrades = useFlowPrefs((s) => s.showTrades);
  const showLiquidations = useFlowPrefs((s) => s.showLiquidations);
  const showWalls = useFlowPrefs((s) => s.showWalls);
  const locale = useSettings((s) => s.numberFormat);
  const perp = usePerpSymbol(symbol);
  useOrderFlowFeeds(showTrades || showLiquidations ? symbol : null, showLiquidations ? perp : null);
  const { min } = useBigTradeMin(symbol);
  const orders = useFlowData((s) => s.orders[symbol] ?? EMPTY_ORDERS);
  const liqs = useFlowData((s) => s.liquidations[symbol] ?? EMPTY_LIQS);
  const book = useOrderBook(symbol, showWalls && isActive);

  const markers = useMemo<FlowMarker[]>(() => {
    const out: FlowMarker[] = [];
    if (showTrades) {
      for (const o of orders.filter((x) => x.usd >= min).slice(-MAX_TRADE_MARKERS)) {
        out.push({
          id: `t${o.id}`,
          time: o.time,
          kind: o.side,
          label: `$${formatVolume(o.usd, locale)}`,
          size: o.usd >= min * 4 ? 2 : 1,
        });
      }
    }
    if (showLiquidations) {
      liqs
        .filter((l) => l.usd >= MIN_LIQ_MARKER_USD)
        .forEach((l, i) =>
          out.push({
            id: `l${l.time}-${i}`,
            time: l.time,
            kind: l.positions === "longs" ? "liq-long" : "liq-short",
            label: `${l.positions === "longs" ? "Longs" : "Shorts"} liq $${formatVolume(l.usd, locale)}`,
            size: 1,
          }),
        );
    }
    return out;
  }, [orders, liqs, min, showTrades, showLiquidations, locale]);

  useEffect(() => controller.setFlowMarkers(markers), [controller, markers]);

  const walls = useMemo<WallLine[]>(
    () =>
      showWalls && isActive && book.data
        ? book.data.walls.map((w) => ({
            price: w.price,
            side: w.side,
            label: `${w.side === "bid" ? "Buy" : "Sell"} wall $${formatVolume(w.usd, locale)}`,
          }))
        : [],
    [showWalls, isActive, book.data, locale],
  );
  useEffect(() => controller.setWallLines(walls), [controller, walls]);
}
