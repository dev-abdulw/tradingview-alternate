/**
 * Incremental account sync, run from the browser in small server calls (works
 * on serverless hosts with short request limits) and cached on this device.
 *
 * Binance has no "all my trades" endpoint: trades are per symbol. So we query
 * every pair that involves a coin you hold or moved (balances, Converts,
 * deposits, withdrawals, previously seen trades). "Deep scan" additionally
 * checks every pair against the common quotes, to find coins that were bought
 * and fully sold without ever being deposited (resumable, paced).
 *
 * Pacing follows the usage Binance reports on each response (IP weight, limit
 * 6000/min; account weight for Convert = 3000 and withdrawal history = 18000),
 * and backs off on 429 with Binance's Retry-After.
 */
import type { PriceTable } from "./prices";
import type { Balance, Convert, P2POrder, Trade, Transfer, UsedWeight } from "./types";

const DAY = 86_400_000;
export const COMMON_QUOTES = ["USDT", "BUSD", "FDUSD", "USDC", "TUSD", "BTC", "ETH", "BNB"] as const;

export type SymbolInfo = { base: string; quote: string };
export type SymbolMap = Map<string, SymbolInfo>;

export type SyncState = {
  version: 1;
  /**
   * Which kinds of history this cache contains. When a new kind is added (dust,
   * rewards, P2P…), older caches are re-synced right away instead of showing
   * numbers without it.
   */
  dataVersion?: number;
  /** Earliest date synced for Convert / deposit / withdrawal history. */
  historyStart: number;
  trades: Trade[];
  /** symbol → next fromId to request. */
  cursors: Record<string, number>;
  /** Symbols checked with no trades found → when (ms). Re-checked when stale. */
  scanned: Record<string, number>;
  converts: Convert[];
  transfers: Transfer[];
  convertsTo: number;
  depositsTo: number;
  withdrawalsTo: number;
  /** Optional: caches from before dust/rewards were synced don't have them (start from historyStart). */
  dustTo?: number;
  rewardsTo?: number;
  /** P2P orders (money in / out in local currency) and the Funding wallet. */
  p2p?: P2POrder[];
  p2pTo?: number;
  funding?: Balance[];
  balances: Balance[];
  syncedAt: number | null;
  prices: PriceTable;
};

/** Bump when sync starts reading a new kind of history. 2 = dust, rewards, P2P, Funding wallet. */
export const DATA_VERSION = 2;

export const emptyState = (historyStart: number): SyncState => ({
  version: 1,
  dataVersion: DATA_VERSION,
  historyStart,
  trades: [],
  cursors: {},
  scanned: {},
  converts: [],
  transfers: [],
  convertsTo: historyStart,
  depositsTo: historyStart,
  withdrawalsTo: historyStart,
  dustTo: historyStart,
  rewardsTo: historyStart,
  p2p: [],
  p2pTo: historyStart,
  funding: [],
  balances: [],
  syncedAt: null,
  prices: {},
});

export type Progress = { phase: string; done: number; total: number; detail?: string };

export class PortfolioApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "PortfolioApiError";
  }
}

export type Api = <T>(
  action: string,
  params?: Record<string, string | number>,
  signal?: AbortSignal,
) => Promise<{ data: T; weight: UsedWeight }>;

/** Browser client for /api/portfolio/<action>. */
export const portfolioApi: Api = async (action, params = {}, signal) => {
  const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`/api/portfolio/${action}${q.size ? `?${q}` : ""}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...(signal ? { signal } : {}),
  });
  const body = (await res.json().catch(() => null)) as { error?: string; retryAfter?: number } | null;
  if (!res.ok) throw new PortfolioApiError(body?.error ?? `HTTP ${res.status}`, res.status, body?.retryAfter);
  return body as never;
};

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });

export type SyncOptions = {
  symbols: SymbolMap;
  /** "deep" also scans every pair against the common quotes. */
  mode: "quick" | "deep";
  api?: Api;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
  /** Called with the partial state so long syncs survive a reload. */
  checkpoint?: (s: SyncState) => Promise<void>;
  /**
   * Popular pairs to check even if you don't hold the coin now: catches coins
   * bought and fully sold. Each is re-checked at most once a day.
   */
  popular?: string[];
};

/** Pairs worth querying: both sides are coins you've touched, or one side is a common quote. */
export function candidateSymbols(state: SyncState, symbols: SymbolMap, extraAssets: string[] = []): string[] {
  const touched = new Set<string>(extraAssets);
  for (const b of state.balances) touched.add(b.asset);
  for (const c of state.converts) {
    touched.add(c.fromAsset);
    touched.add(c.toAsset);
  }
  for (const x of state.transfers) touched.add(x.asset);
  for (const t of state.trades) {
    touched.add(t.base);
    touched.add(t.quote);
  }
  const quotes = new Set<string>(COMMON_QUOTES);
  const out = new Set(Object.keys(state.cursors));
  for (const [s, { base, quote }] of symbols) {
    if (touched.has(base) && (quotes.has(quote) || touched.has(quote))) out.add(s);
  }
  return [...out].sort();
}

/** Every pair against the common quotes that a deep scan hasn't covered yet. */
export function deepScanSymbols(state: SyncState, symbols: SymbolMap): string[] {
  const quotes = new Set<string>(COMMON_QUOTES);
  return [...symbols]
    .filter(
      ([s, { quote }]) =>
        quotes.has(quote) && state.scanned[s] === undefined && state.cursors[s] === undefined,
    )
    .map(([s]) => s)
    .sort();
}

const dedupe = <T>(items: T[], key: (x: T) => string) => [...new Map(items.map((x) => [key(x), x])).values()];

export async function runSync(initial: SyncState, opts: SyncOptions): Promise<SyncState> {
  const api = opts.api ?? portfolioApi;
  const sleep = opts.sleep ?? defaultSleep;
  const now = (opts.now ?? Date.now)();
  const { signal } = opts;
  const s: SyncState = structuredClone(initial);

  /** Call with retry on rate limits; slows down as reported weight rises. */
  const call = async <T>(action: string, params: Record<string, string | number>) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await api<T>(action, params, signal);
        // Adaptive pacing from the usage Binance reports (no fixed waits):
        // IP weight resets each minute (limit 6000); account (UID) weight is used by
        // Convert (3000) and withdrawal history (18000) calls.
        if ((r.weight.ip ?? 0) > 4800) await sleep(20_000, signal);
        if ((r.weight.uid ?? 0) > 150_000) await sleep(60_000, signal);
        return r.data;
      } catch (e) {
        if (e instanceof PortfolioApiError && e.status === 429 && attempt < 3) {
          opts.onProgress?.({ phase: "Waiting for Binance rate limit", done: 0, total: 0 });
          await sleep((e.retryAfter ?? 60) * 1000, signal);
          continue;
        }
        throw e;
      }
    }
  };

  // 1) Balances.
  opts.onProgress?.({ phase: "Balances", done: 0, total: 1 });
  s.balances = await call<Balance[]>("balances", {});

  // 2) Windowed histories. Re-check the last 7 days each time (deposits confirm late).
  const windows = async (
    from: number,
    maxDays: number,
    phase: string,
    fetchWindow: (start: number, end: number) => Promise<void>,
  ) => {
    const start0 = Math.max(s.historyStart, from - 7 * DAY);
    const total = Math.max(1, Math.ceil((now - start0) / (maxDays * DAY)));
    let i = 0;
    for (let start = start0; start < now; start += maxDays * DAY) {
      const end = Math.min(now, start + maxDays * DAY - 1);
      opts.onProgress?.({ phase, done: i++, total });
      await fetchWindow(start, end);
    }
  };
  await windows(s.convertsTo, 30, "Convert history", async (start, end) => {
    const list = await call<Convert[]>("converts", { start, end });
    s.converts = dedupe([...s.converts, ...list], (c) => c.orderId);
  });
  s.convertsTo = now;
  await windows(s.depositsTo, 89, "Deposits", async (start, end) => {
    const list = await call<Transfer[]>("deposits", { start, end });
    s.transfers = dedupe([...s.transfers, ...list], (x) => `${x.kind}:${x.id}`);
  });
  s.depositsTo = now;
  await windows(s.withdrawalsTo, 89, "Withdrawals", async (start, end) => {
    const list = await call<Transfer[]>("withdrawals", { start, end });
    s.transfers = dedupe([...s.transfers, ...list], (x) => `${x.kind}:${x.id}`);
  });
  s.withdrawalsTo = now;
  // "Convert small balances to BNB/USDT" and coins credited by Binance (Launchpool,
  // airdrops, distributions): without them, BNB spent on fees often looks unexplained.
  await windows(s.dustTo ?? s.historyStart, 99, "Small-balance conversions", async (start, end) => {
    const list = await call<Convert[]>("dust", { start, end });
    s.converts = dedupe([...s.converts, ...list], (c) => c.orderId);
  });
  s.dustTo = now;
  await windows(s.rewardsTo ?? s.historyStart, 179, "Rewards & airdrops", async (start, end) => {
    const list = await call<Transfer[]>("rewards", { start, end });
    s.transfers = dedupe([...s.transfers, ...list], (x) => `${x.kind}:${x.id}`);
  });
  s.rewardsTo = now;
  // Money in and out through P2P (buying USDT with local currency is the usual way in).
  await windows(s.p2pTo ?? s.historyStart, 30, "P2P orders", async (start, end) => {
    for (const side of ["BUY", "SELL"] as const) {
      const list = await call<P2POrder[]>("p2p", { side, start, end });
      s.p2p = dedupe([...(s.p2p ?? []), ...list], (o) => o.id);
    }
  });
  s.p2pTo = now;
  s.funding = await call<Balance[]>("funding", {});
  await opts.checkpoint?.(s);

  // 3) Trades per symbol (incremental by trade id).
  const fetchSymbol = async (symbol: string) => {
    const info = opts.symbols.get(symbol);
    if (!info) return;
    let fromId = s.cursors[symbol] ?? 0;
    for (;;) {
      let page: Trade[];
      try {
        page = await call<Trade[]>("trades", { symbol, base: info.base, quote: info.quote, fromId });
      } catch (e) {
        // One odd pair (unknown to the account endpoint, unusual name…) must not stop the sync.
        if (e instanceof PortfolioApiError && e.status === 400) {
          s.scanned[symbol] = now;
          return;
        }
        throw e;
      }
      if (page.length) {
        s.trades.push(...page);
        fromId = Math.max(...page.map((t) => t.id)) + 1;
        s.cursors[symbol] = fromId;
      } else if (s.cursors[symbol] === undefined) {
        s.scanned[symbol] = now;
      }
      if (page.length < 1000) break;
    }
  };
  const popular = (opts.popular ?? []).filter(
    (sym) => opts.symbols.has(sym) && s.cursors[sym] === undefined && now - (s.scanned[sym] ?? 0) > DAY,
  );
  const list = [
    ...candidateSymbols(s, opts.symbols),
    ...popular,
    ...(opts.mode === "deep" ? deepScanSymbols(s, opts.symbols) : []),
  ];
  const unique = [...new Set(list)];
  for (let i = 0; i < unique.length; i++) {
    opts.onProgress?.({
      phase: opts.mode === "deep" ? "Deep scan: trades" : "Trades",
      done: i,
      total: unique.length,
      detail: unique[i],
    });
    await fetchSymbol(unique[i]!);
    if (i % 25 === 24) await opts.checkpoint?.(s);
  }
  s.trades = dedupe(s.trades, (t) => `${t.symbol}#${t.id}`).sort((a, b) => a.time - b.time);
  s.syncedAt = now;
  s.dataVersion = DATA_VERSION;
  opts.onProgress?.({ phase: "Done", done: 1, total: 1 });
  return s;
}

/** Full Binance symbol list, delisted pairs included (old trades can be on them). */
export async function fetchAllSymbols(signal?: AbortSignal): Promise<SymbolMap> {
  const res = await fetch(
    "https://data-api.binance.vision/api/v3/exchangeInfo?permissions=SPOT&showPermissionSets=false",
    {
      ...(signal ? { signal } : {}),
    },
  );
  if (!res.ok) throw new Error(`Symbol list HTTP ${res.status}`);
  const body = (await res.json()) as { symbols: { symbol: string; baseAsset: string; quoteAsset: string }[] };
  return new Map(body.symbols.map((x) => [x.symbol, { base: x.baseAsset, quote: x.quoteAsset }]));
}
