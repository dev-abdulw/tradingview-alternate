"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchPerpCatalog, perpFor } from "@/lib/market-data/binance/analytics";
import { useInstrument, useTicker } from "@/lib/market-data/hooks";
import { parseSymbolKey } from "@/lib/market-data/symbol-key";
import type { SymbolKey } from "@/lib/market-data/types";
import { analyzeBook, autoBigTradeUsd, restDepth } from "@/lib/order-flow/order-flow";
import { useFlowPrefs } from "./flow-feeds";

const HOUR = 3_600_000;

/** The coin's USDⓈ-M perpetual (for liquidations), or null when there isn't one. */
export function usePerpSymbol(key: SymbolKey): string | null {
  const instrument = useInstrument(key);
  const catalog = useQuery({
    queryKey: ["signals", "perps"],
    queryFn: ({ signal }) => fetchPerpCatalog(signal),
    staleTime: 6 * HOUR,
    gcTime: Infinity,
  });
  return instrument && catalog.data ? perpFor(instrument, catalog.data) : null;
}

/** What counts as a "big" trade for this coin: your choice, or scaled to its daily volume. */
export function useBigTradeMin(key: SymbolKey): { min: number; auto: boolean } {
  const pref = useFlowPrefs((s) => s.minUsd);
  const quoteVolume = useTicker(key)?.quoteVolume;
  return pref === "auto" ? { min: autoBigTradeUsd(quoteVolume), auto: true } : { min: pref, auto: false };
}

/**
 * Order book snapshot with walls found. 1000 levels (Binance weight 50 per call)
 * reach about ±1% for big coins, so walls are looked for within ±1% in 0.05%
 * bands. Refreshed every 20 s (≈150 weight/min), shared by everything showing it.
 */
export function useOrderBook(key: SymbolKey, enabled: boolean) {
  const { symbol } = parseSymbolKey(key);
  return useQuery({
    queryKey: ["order-book", symbol],
    queryFn: async ({ signal }) => {
      const res = await fetch(`https://data-api.binance.vision/api/v3/depth?symbol=${symbol}&limit=1000`, {
        signal,
      });
      if (!res.ok) throw new Error(`Order book HTTP ${res.status}`);
      const book = restDepth.parse(await res.json());
      return analyzeBook(book.bids, book.asks, { rangePct: 1, bucketPct: 0.05 });
    },
    enabled,
    refetchInterval: 20_000,
    staleTime: 15_000,
  });
}
