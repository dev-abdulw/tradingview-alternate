"use client";

import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { BinanceProvider } from "@/lib/market-data/binance/provider";
import { getProvider } from "@/lib/market-data/registry";
import { parseSymbolKey } from "@/lib/market-data/symbol-key";
import type { SymbolKey } from "@/lib/market-data/types";
import {
  groupTakerOrders,
  restAggTrades,
  toAggTrade,
  toLiquidation,
  wsAggTrade,
  wsForceOrder,
  type AggTrade,
  type Liquidation,
  type TakerOrder,
} from "@/lib/order-flow/order-flow";
import { storageKey, zustandStorage } from "@/lib/persistence/kv";

/** Orders smaller than this are dropped right away (the tape would be all noise). */
const KEEP_MIN_USD = 2_000;
const MAX_ORDERS = 3_000;
const MAX_LIQS = 300;
/** A market order's fills all share one match time; close an order after this much quiet. */
const CLOSE_AFTER_MS = 150;

type FlowState = {
  orders: Record<string, TakerOrder[]>;
  liquidations: Record<string, Liquidation[]>;
  /** When each feed started receiving (so "since" texts are honest). */
  since: Record<string, number>;
};

export const useFlowData = create<FlowState>()(() => ({ orders: {}, liquidations: {}, since: {} }));

export type BigTradeMin = "auto" | 10_000 | 50_000 | 100_000 | 250_000 | 1_000_000;

/** Order-flow display preferences (remembered). */
type FlowPrefs = {
  minUsd: BigTradeMin;
  showTrades: boolean;
  showLiquidations: boolean;
  showWalls: boolean;
};

export const useFlowPrefs = create<FlowPrefs & { set: (p: Partial<FlowPrefs>) => void }>()(
  persist(
    (set) => ({
      minUsd: "auto",
      showTrades: true,
      showLiquidations: true,
      showWalls: true,
      set: (p) => set(p),
    }),
    { name: storageKey("order-flow"), storage: createJSONStorage(() => zustandStorage) },
  ),
);

/* ------------------------------- big trades -------------------------------- */

type Feed = { refs: number; stop: () => void };
const tradeFeeds = new Map<string, Feed>();
const liqFeeds = new Map<string, Feed>();

function pushOrders(key: string, add: TakerOrder[]) {
  const big = add.filter((o) => o.usd >= KEEP_MIN_USD);
  if (!big.length) return;
  useFlowData.setState((s) => {
    const prev = s.orders[key] ?? [];
    const seen = new Set(prev.map((o) => o.id));
    const next = [...prev, ...big.filter((o) => !seen.has(o.id))].sort((a, b) => a.time - b.time);
    return { orders: { ...s.orders, [key]: next.slice(-MAX_ORDERS) } };
  });
}

function startTrades(key: SymbolKey): () => void {
  const { symbol } = parseSymbolKey(key);
  const provider = getProvider("binance:spot") as BinanceProvider;
  // The market order being built: fills of one order arrive within a few ms.
  let cur: TakerOrder | null = null;
  let lastFill = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const close = () => {
    timer = null;
    if (cur) pushOrders(key, [cur]);
    cur = null;
  };
  const add = (t: AggTrade) => {
    const side = t.buyerIsMaker ? "sell" : "buy";
    if (cur && cur.side === side && t.time === lastFill) {
      cur.qty += t.qty;
      cur.usd += t.qty * t.price;
      cur.price = cur.usd / cur.qty;
      cur.fills++;
    } else {
      if (cur) pushOrders(key, [cur]);
      cur = { id: t.id, time: t.time, side, qty: t.qty, usd: t.qty * t.price, price: t.price, fills: 1 };
    }
    lastFill = t.time;
    if (timer) clearTimeout(timer);
    timer = setTimeout(close, CLOSE_AFTER_MS);
  };
  const unsub = provider.subscribeStream(`${symbol.toLowerCase()}@aggTrade`, (data) => {
    const p = wsAggTrade.safeParse(data);
    if (p.success) add(toAggTrade(p.data));
  });
  useFlowData.setState((s) => ({ since: { ...s.since, [`t:${key}`]: Date.now() } }));
  // Backfill: the most recent 1000 trades (minutes for busy coins, longer for quiet ones).
  void fetch(`https://data-api.binance.vision/api/v3/aggTrades?symbol=${symbol}&limit=1000`)
    .then((r) => (r.ok ? r.json() : []))
    .then((rows: unknown) => {
      if (stopped) return;
      const parsed = restAggTrades.safeParse(rows);
      if (!parsed.success || !parsed.data.length) return;
      const trades = parsed.data.map(toAggTrade);
      pushOrders(key, groupTakerOrders(trades));
      useFlowData.setState((s) => ({ since: { ...s.since, [`t:${key}`]: trades[0]!.time } }));
    })
    .catch(() => {});
  return () => {
    stopped = true;
    unsub();
    if (timer) clearTimeout(timer);
  };
}

/* ------------------------------- liquidations ------------------------------ */

function startLiquidations(key: SymbolKey, perp: string): () => void {
  const provider = getProvider("binance:futures") as BinanceProvider;
  useFlowData.setState((s) => ({ since: { ...s.since, [`l:${key}`]: Date.now() } }));
  return provider.subscribeStream(`${perp.toLowerCase()}@forceOrder`, (data) => {
    const p = wsForceOrder.safeParse(data);
    if (!p.success) return;
    const liq = toLiquidation(p.data.o);
    useFlowData.setState((s) => ({
      liquidations: { ...s.liquidations, [key]: [...(s.liquidations[key] ?? []), liq].slice(-MAX_LIQS) },
    }));
  });
}

function retain(map: Map<string, Feed>, id: string, start: () => () => void): () => void {
  let f = map.get(id);
  if (!f) {
    f = { refs: 0, stop: start() };
    map.set(id, f);
  }
  f.refs++;
  return () => {
    const cur = map.get(id);
    if (!cur) return;
    if (--cur.refs <= 0) {
      cur.stop();
      map.delete(id);
    }
  };
}

/**
 * Keeps the live big-trade feed (and, when the coin has a perpetual, the
 * liquidation feed) running while mounted. Shared: several users of the same
 * symbol open one stream.
 */
export function useOrderFlowFeeds(key: SymbolKey | null, perp: string | null): void {
  useEffect(() => {
    if (!key) return;
    return retain(tradeFeeds, key, () => startTrades(key));
  }, [key]);
  useEffect(() => {
    if (!key || !perp) return;
    return retain(liqFeeds, `${key}|${perp}`, () => startLiquidations(key, perp));
  }, [key, perp]);
}
