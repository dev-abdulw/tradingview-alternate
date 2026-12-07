/**
 * Historical USD prices for valuing trades, fees, Converts and deposits at the
 * time they happened. Uses hourly closes from Binance's public market data
 * (no key): ASSETUSDT, else ASSETBUSD (older/delisted pairs), else
 * ASSETBTC × BTCUSDT. Prices are cached per asset and hour.
 */
import { isStable } from "./types";

const HOUR = 3_600_000;
const BATCH = 1000; // klines per request
const API = "https://data-api.binance.vision/api/v3/klines";

export type Fetcher = (url: string, signal?: AbortSignal) => Promise<unknown>;

const defaultFetcher: Fetcher = async (url, signal) => {
  const res = await fetch(url, signal ? { signal } : {});
  if (res.status === 400) return []; // unknown symbol
  if (!res.ok) throw new Error(`Price history HTTP ${res.status}`);
  return res.json();
};

/** asset → hourBucket → USD close (null = looked up, no price). */
export type PriceTable = Record<string, Record<number, number | null>>;

const hourOf = (t: number) => Math.floor(t / HOUR);

async function hourlyCloses(
  symbol: string,
  fromHour: number,
  toHour: number,
  fetcher: Fetcher,
  signal?: AbortSignal,
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  for (let h = fromHour; h <= toHour; h += BATCH) {
    const url = `${API}?symbol=${symbol}&interval=1h&startTime=${h * HOUR}&limit=${BATCH}`;
    const rows = (await fetcher(url, signal)) as [number, string, string, string, string][] | unknown;
    if (!Array.isArray(rows) || rows.length === 0) {
      if (h === fromHour) return out; // pair doesn't exist (or no data at all)
      continue;
    }
    for (const r of rows as [number, string, string, string, string][]) out.set(hourOf(r[0]), Number(r[4]));
  }
  return out;
}

/** Nearest close at or before the hour, looking back up to `maxBack` hours (gaps, listing start). */
/** Launchpool/airdrop coins can arrive days before trading starts: look this far ahead for a first price. */
const MAX_AHEAD = 7 * 24;

function lookup(closes: Map<number, number>, hour: number, maxBack = 48): number | null {
  for (let h = hour; h >= hour - maxBack; h--) {
    const v = closes.get(h);
    if (v !== undefined) return v;
  }
  // Just listed: take the first close after.
  for (let h = hour + 1; h <= hour + MAX_AHEAD; h++) {
    const v = closes.get(h);
    if (v !== undefined) return v;
  }
  return null;
}

/**
 * Fill `table` with prices for every (asset, time) in `needs`. Only fetches
 * windows that contain an unknown need; already-known hours cost nothing.
 */
export async function loadPrices(
  needs: { asset: string; time: number }[],
  table: PriceTable,
  opts: { fetcher?: Fetcher; signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<PriceTable> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  const byAsset = new Map<string, Set<number>>();
  for (const n of needs) {
    if (isStable(n.asset)) continue;
    const h = hourOf(n.time);
    if (table[n.asset]?.[h] !== undefined) continue;
    let s = byAsset.get(n.asset);
    if (!s) byAsset.set(n.asset, (s = new Set()));
    s.add(h);
  }
  let done = 0;
  const total = byAsset.size;
  const loadAsset = async (asset: string, hours: Set<number>) => {
    let btc: Map<number, number> | null = null;
    const sorted = [...hours].sort((a, b) => a - b);
    // Group needed hours into request windows so sparse history stays cheap.
    const windows: [number, number][] = [];
    for (const h of sorted) {
      const last = windows.at(-1);
      if (last && h - last[0] < BATCH - 48) last[1] = h;
      else windows.push([h, h]);
    }
    const fetchRange = async (symbol: string) => {
      const m = new Map<number, number>();
      for (const [a, b] of windows) {
        // 48h back and up to 7 days ahead of the needed hours: gaps look back, a coin received just before it
        // started trading (e.g. a Launchpool reward) looks forward to its first price.
        const part = await hourlyCloses(symbol, a - 48, b + MAX_AHEAD, fetcher, opts.signal);
        for (const [k, v] of part) m.set(k, v);
      }
      return m;
    };
    let closes = await fetchRange(`${asset}USDT`);
    if (closes.size === 0) closes = await fetchRange(`${asset}BUSD`);
    let viaBtc = false;
    if (closes.size === 0 && asset !== "BTC") {
      closes = await fetchRange(`${asset}BTC`);
      viaBtc = closes.size > 0;
      // BTC prices for exactly this coin's windows (each coin can span different dates).
      if (viaBtc) btc = await fetchRange("BTCUSDT");
    }
    const row = (table[asset] ??= {});
    for (const h of sorted) {
      const p = lookup(closes, h);
      const usd = p === null ? null : viaBtc ? (btc ? lookup(btc, h) : null) : 1;
      row[h] = p === null || usd === null ? null : p * usd;
    }
    opts.onProgress?.(++done, total);
  };
  // A few coins at a time: requests are cheap (weight 2) but can each take seconds.
  const queue = [...byAsset];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await loadAsset(next[0], next[1]);
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
  return table;
}

/** Coins priced in parallel. */
const CONCURRENCY = 4;

/** Read prices from a loaded table (sync, for the P&L engine). */
export function priceAtFrom(table: PriceTable) {
  return (asset: string, t: number): number | null => {
    if (isStable(asset)) return 1;
    return table[asset]?.[hourOf(t)] ?? null;
  };
}
