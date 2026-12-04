import { describe, expect, it } from "vitest";
import {
  candidateSymbols,
  DATA_VERSION,
  deepScanSymbols,
  emptyState,
  PortfolioApiError,
  runSync,
  type Api,
  type SymbolMap,
} from "./sync";
import type { Trade } from "./types";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 1);
const symbols: SymbolMap = new Map([
  ["BTCUSDT", { base: "BTC", quote: "USDT" }],
  ["ETHUSDT", { base: "ETH", quote: "USDT" }],
  ["ETHBTC", { base: "ETH", quote: "BTC" }],
  ["PEPEUSDT", { base: "PEPE", quote: "USDT" }],
  ["XRPEUR", { base: "XRP", quote: "EUR" }],
]);

const trade = (symbol: string, id: number): Trade => ({
  id,
  symbol,
  base: symbols.get(symbol)!.base,
  quote: symbols.get(symbol)!.quote,
  isBuyer: true,
  price: 1,
  qty: 1,
  quoteQty: 1,
  commission: 0,
  commissionAsset: "USDT",
  time: NOW - id,
});

function fakeApi(opts: { trades?: Record<string, number>; failOnce429?: boolean } = {}) {
  const calls: string[] = [];
  let failed = false;
  const api: Api = async (action, params = {}) => {
    calls.push(`${action}${params.symbol ? `:${params.symbol}:${params.fromId}` : ""}`);
    if (opts.failOnce429 && !failed && action === "balances") {
      failed = true;
      throw new PortfolioApiError("rate", 429, 1);
    }
    const weight = { ip: 100, uid: null };
    switch (action) {
      case "balances":
        return { data: [{ asset: "BTC", free: 1, locked: 0 }] as never, weight };
      case "trades": {
        const total = opts.trades?.[String(params.symbol)] ?? 0;
        const from = Number(params.fromId);
        const ids = Array.from({ length: Math.max(0, Math.min(1000, total - from)) }, (_, i) => from + i);
        return { data: ids.map((id) => trade(String(params.symbol), id)) as never, weight };
      }
      default:
        return { data: [] as never, weight };
    }
  };
  return { api, calls };
}

const noSleep = async () => {};

describe("portfolio sync", () => {
  it("queries pairs of coins you hold, pages past 1000 trades, and resumes from the cursor", async () => {
    const { api, calls } = fakeApi({ trades: { BTCUSDT: 1500 } });
    const s1 = await runSync(emptyState(NOW - 60 * DAY), {
      symbols,
      mode: "quick",
      api,
      sleep: noSleep,
      now: () => NOW,
    });
    expect(s1.trades).toHaveLength(1500);
    expect(s1.cursors.BTCUSDT).toBe(1500);
    expect(s1.dataVersion).toBe(DATA_VERSION); // marks which kinds of history the cache holds
    // BTC held → BTCUSDT and ETHBTC (quote BTC is a common quote… and BTC is touched); PEPE never touched.
    expect(calls.filter((c) => c.startsWith("trades:BTCUSDT"))).toEqual([
      "trades:BTCUSDT:0",
      "trades:BTCUSDT:1000",
    ]);
    expect(calls.some((c) => c.includes("PEPEUSDT"))).toBe(false);

    const again = fakeApi({ trades: { BTCUSDT: 1502 } });
    const s2 = await runSync(s1, {
      symbols,
      mode: "quick",
      api: again.api,
      sleep: noSleep,
      now: () => NOW + DAY,
    });
    expect(again.calls).toContain("trades:BTCUSDT:1500"); // only new trades
    expect(s2.trades).toHaveLength(1502);
  });

  it("re-checks the last 7 days of windowed history and walks the full range on first sync", async () => {
    const { api, calls } = fakeApi();
    const s = await runSync(emptyState(NOW - 100 * DAY), {
      symbols,
      mode: "quick",
      api,
      sleep: noSleep,
      now: () => NOW,
    });
    expect(calls.filter((c) => c === "converts")).toHaveLength(4); // 100 days / 30
    expect(calls.filter((c) => c === "withdrawals")).toHaveLength(2); // 100 / 89
    const next = fakeApi();
    await runSync(s, { symbols, mode: "quick", api: next.api, sleep: noSleep, now: () => NOW + DAY });
    expect(next.calls.filter((c) => c === "converts")).toHaveLength(1);
  });

  it("reads small-balance conversions and rewards, and older caches without them catch up", async () => {
    const { api, calls } = fakeApi();
    const s = await runSync(emptyState(NOW - 200 * DAY), {
      symbols,
      mode: "quick",
      api,
      sleep: noSleep,
      now: () => NOW,
    });
    expect(calls.filter((c) => c === "dust")).toHaveLength(3); // 200 days / 99
    expect(calls.filter((c) => c === "rewards")).toHaveLength(2); // 200 / 179
    const old = { ...s, dustTo: undefined, rewardsTo: undefined };
    const again = fakeApi();
    await runSync(old, { symbols, mode: "quick", api: again.api, sleep: noSleep, now: () => NOW + DAY });
    expect(again.calls.filter((c) => c === "dust")).toHaveLength(3); // from historyStart again
  });

  it("waits and retries when Binance rate-limits", async () => {
    const waits: number[] = [];
    const { api } = fakeApi({ failOnce429: true });
    const s = await runSync(emptyState(NOW - 10 * DAY), {
      symbols,
      mode: "quick",
      api,
      sleep: async (ms) => void waits.push(ms),
      now: () => NOW,
    });
    expect(s.balances).toHaveLength(1);
    expect(waits[0]).toBe(1000);
  });

  it("checks popular pairs (finds coins bought and fully sold), at most once a day", async () => {
    const first = fakeApi({ trades: { PEPEUSDT: 3 } });
    const s1 = await runSync(emptyState(NOW - 10 * DAY), {
      symbols,
      mode: "quick",
      api: first.api,
      sleep: noSleep,
      now: () => NOW,
      popular: ["PEPEUSDT", "ETHUSDT"],
    });
    expect(s1.trades.filter((t) => t.symbol === "PEPEUSDT")).toHaveLength(3); // PEPE was never held now
    expect(s1.scanned.ETHUSDT).toBe(NOW);
    const later = fakeApi();
    await runSync(s1, {
      symbols,
      mode: "quick",
      api: later.api,
      sleep: noSleep,
      now: () => NOW + 3_600_000,
      popular: ["ETHUSDT"],
    });
    expect(later.calls.some((c) => c.startsWith("trades:ETHUSDT"))).toBe(false); // checked an hour ago
  });

  it("skips a pair the server rejects instead of stopping the whole sync", async () => {
    const { api } = fakeApi({ trades: { ETHUSDT: 2 } });
    const failing: Api = async (action, params = {}, signal) => {
      if (action === "trades" && params.symbol === "PEPEUSDT")
        throw new PortfolioApiError("Invalid trades query", 400);
      return api(action, params, signal);
    };
    const s = await runSync(emptyState(NOW - 10 * DAY), {
      symbols,
      mode: "quick",
      api: failing,
      sleep: noSleep,
      now: () => NOW,
      popular: ["PEPEUSDT", "ETHUSDT"],
    });
    expect(s.trades).toHaveLength(2); // ETHUSDT still synced after PEPEUSDT failed
    expect(s.scanned.PEPEUSDT).toBe(NOW);
  });

  it("deep scan covers every pair against the common quotes once", () => {
    const s = emptyState(0);
    s.cursors = { BTCUSDT: 5 };
    s.scanned = { ETHUSDT: 1 };
    expect(deepScanSymbols(s, symbols)).toEqual(["ETHBTC", "PEPEUSDT"]); // XRPEUR: EUR isn't a common quote
    s.balances = [{ asset: "XRP", free: 1, locked: 0 }];
    expect(candidateSymbols(s, symbols)).toEqual(["BTCUSDT"]); // XRP's only pair is vs EUR, which you never touched
  });
});
