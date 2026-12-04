"use client";

import { create } from "zustand";
import { portfolioCache } from "@/lib/portfolio/cache";
import { priceNeeds } from "@/lib/portfolio/pnl";
import { loadPrices } from "@/lib/portfolio/prices";
import {
  DATA_VERSION,
  emptyState,
  fetchAllSymbols,
  PortfolioApiError,
  runSync,
  type Progress,
  type SymbolMap,
  type SyncState,
} from "@/lib/portfolio/sync";
import { statusSchema, type PortfolioStatus } from "@/lib/portfolio/types";

const YEAR = 365 * 86_400_000;
const SYMBOLS_TTL = 7 * 86_400_000;

type State = {
  status: PortfolioStatus | null;
  statusError: string | null;
  /** Cached account history (null until loaded from this device or synced). */
  data: SyncState | null;
  syncing: boolean;
  progress: Progress | null;
  error: string | null;
  init(): Promise<void>;
  login(password: string): Promise<string | null>;
  logout(): Promise<void>;
  sync(mode?: "quick" | "deep"): Promise<void>;
  cancel(): void;
  /** Change how far back Convert/deposit/withdrawal history goes (re-syncs). */
  setHistoryYears(years: number): Promise<void>;
};

let controller: AbortController | null = null;
const cacheKey = (demo: boolean) => `state:${demo ? "demo" : "live"}`;

async function symbolMap(signal?: AbortSignal): Promise<SymbolMap> {
  const cache = portfolioCache();
  const hit = await cache.get<{ at: number; list: [string, { base: string; quote: string }][] }>("symbols");
  if (hit && Date.now() - hit.at < SYMBOLS_TTL) return new Map(hit.list);
  const map = await fetchAllSymbols(signal);
  await cache.set("symbols", { at: Date.now(), list: [...map] });
  return map;
}

/** ~120 most-traded USD pairs right now (public data, cached a day), for the popular-pairs check. */
async function popularSymbols(symbols: SymbolMap, signal?: AbortSignal): Promise<string[]> {
  const cache = portfolioCache();
  const hit = await cache.get<{ at: number; list: string[] }>("popular");
  if (hit && Date.now() - hit.at < 86_400_000) return hit.list;
  try {
    const res = await fetch(
      "https://data-api.binance.vision/api/v3/ticker/24hr?type=MINI",
      signal ? { signal } : {},
    );
    const rows = (await res.json()) as { symbol: string; quoteVolume: string }[];
    const usd = new Set(["USDT", "FDUSD", "USDC"]);
    const list = rows
      .filter((r) => usd.has(symbols.get(r.symbol)?.quote ?? ""))
      .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
      .slice(0, 120)
      .map((r) => r.symbol);
    await cache.set("popular", { at: Date.now(), list });
    return list;
  } catch {
    return []; // optional: the sync still covers everything you hold or moved
  }
}

export const usePortfolio = create<State>()((set, get) => ({
  status: null,
  statusError: null,
  data: null,
  syncing: false,
  progress: null,
  error: null,

  async init() {
    try {
      const res = await fetch("/api/portfolio/status", { cache: "no-store" });
      const status = statusSchema.parse(await res.json());
      set({ status, statusError: null });
      if (status.authenticated) {
        const data = await portfolioCache().get<SyncState>(cacheKey(status.demo));
        set({ data: data ?? null });
        // First visit on this device, or stale: fetch what's new.
        // Also when the cache predates a kind of history the app now reads (e.g. P2P).
        const outdated = (data?.dataVersion ?? 1) < DATA_VERSION;
        if (!data || !data.syncedAt || outdated || Date.now() - data.syncedAt > 10 * 60_000)
          void get().sync("quick");
      }
    } catch {
      set({ statusError: "Couldn’t reach the server." });
    }
  },

  async login(password) {
    const res = await fetch("/api/portfolio/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      return body?.error ?? "Sign-in failed.";
    }
    await get().init();
    return null;
  },

  async logout() {
    get().cancel();
    await fetch("/api/portfolio/logout", { method: "POST" });
    // Signing out also forgets this device's copy of the account data.
    await portfolioCache().clear();
    set({ data: null, progress: null, error: null });
    await get().init();
  },

  async sync(mode = "quick") {
    const status = get().status;
    if (!status?.authenticated || get().syncing) return;
    controller = new AbortController();
    const signal = controller.signal;
    set({ syncing: true, error: null, progress: { phase: "Preparing", done: 0, total: 1 } });
    const key = cacheKey(status.demo);
    const cache = portfolioCache();
    try {
      const symbols = await symbolMap(signal);
      const start = get().data ?? emptyState(Date.now() - 2 * YEAR);
      const popular = await popularSymbols(symbols, signal);
      const synced = await runSync(start, {
        symbols,
        popular,
        mode,
        signal,
        onProgress: (progress) => set({ progress }),
        // Save progress so an interrupted sync resumes, but don't show half-synced,
        // not-yet-priced numbers: the screen keeps the last complete result.
        checkpoint: async (s) => {
          await cache.set(key, s);
        },
      });
      set({ progress: { phase: "Pricing history", done: 0, total: 1 } });
      await loadPrices(priceNeeds(synced), synced.prices, {
        signal,
        onProgress: (done, total) => set({ progress: { phase: "Pricing history", done, total } }),
      });
      // New objects: loadPrices fills the table in place, and the dashboard only
      // recomputes when `data` changes identity. Reusing the object showed P&L from before prices loaded.
      const final: SyncState = { ...synced, prices: { ...synced.prices } };
      await cache.set(key, final);
      set({ data: final, progress: null });
    } catch (e) {
      if (signal.aborted) set({ progress: null });
      else if (e instanceof PortfolioApiError && e.status === 401) await get().init();
      else set({ error: e instanceof Error ? e.message : "Sync failed." });
    } finally {
      set({ syncing: false });
      controller = null;
    }
  },

  cancel() {
    controller?.abort(new DOMException("Cancelled", "AbortError"));
  },

  async setHistoryYears(years) {
    const status = get().status;
    if (!status) return;
    const cur = get().data;
    // Going further back means re-reading the windowed histories from the new start.
    const historyStart = Date.now() - years * YEAR;
    const next = cur
      ? {
          ...cur,
          historyStart,
          convertsTo: historyStart,
          depositsTo: historyStart,
          withdrawalsTo: historyStart,
          dustTo: historyStart,
          rewardsTo: historyStart,
          p2pTo: historyStart,
        }
      : emptyState(historyStart);
    await portfolioCache().set(cacheKey(status.demo), next);
    set({ data: next });
    await get().sync("quick");
  },
}));
