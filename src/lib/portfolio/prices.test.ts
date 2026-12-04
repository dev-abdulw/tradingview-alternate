import { describe, expect, it } from "vitest";
import { loadPrices, priceAtFrom, type Fetcher } from "./prices";

const H = 3_600_000;
const T0 = Date.UTC(2025, 0, 1);

/** Fake klines: symbol → price per hour (function of hour index). */
function fakeFetcher(series: Record<string, (h: number) => number>) {
  const urls: string[] = [];
  const fetcher: Fetcher = async (url) => {
    urls.push(url);
    const u = new URL(url);
    const f = series[u.searchParams.get("symbol")!];
    if (!f) return [];
    const start = Number(u.searchParams.get("startTime"));
    return Array.from({ length: 1000 }, (_, i) => {
      const t = start + i * H;
      return [t, "0", "0", "0", String(f(Math.floor(t / H)))];
    });
  };
  return { fetcher, urls };
}

describe("historical prices", () => {
  it("prices a coin from its USDT pair at the hour of the event, and reuses the cache", async () => {
    const { fetcher, urls } = fakeFetcher({ ETHUSDT: (h) => h % 1000 });
    const t = T0 + 5 * H + 10 * 60_000;
    const table = await loadPrices([{ asset: "ETH", time: t }], {}, { fetcher });
    expect(priceAtFrom(table)("ETH", t)).toBe(Math.floor(t / H) % 1000);
    expect(priceAtFrom(table)("USDT", t)).toBe(1);
    await loadPrices([{ asset: "ETH", time: t }], table, { fetcher });
    expect(urls).toHaveLength(1); // cached
  });

  it("falls back to ASSET/BTC × BTC/USDT for coins without a USD pair", async () => {
    const { fetcher } = fakeFetcher({ OLDBTC: () => 0.001, BTCUSDT: () => 50_000 });
    const table = await loadPrices([{ asset: "OLD", time: T0 }], {}, { fetcher });
    expect(priceAtFrom(table)("OLD", T0)).toBeCloseTo(50);
  });

  it("values a coin received just before it was listed at its first trading price", async () => {
    const listedHour = Math.floor(T0 / H) + 74; // BIO: listed ~3 days after Launchpool rewards
    const { fetcher } = fakeFetcher({ NEWUSDT: (h) => (h >= listedHour ? 0.78 : NaN) });
    const filtered: Fetcher = async (url, signal) =>
      ((await fetcher(url, signal)) as [number, string, string, string, string][]).filter(
        (r) => r[4] !== "NaN",
      );
    const table = await loadPrices([{ asset: "NEW", time: T0 }], {}, { fetcher: filtered });
    expect(priceAtFrom(table)("NEW", T0)).toBe(0.78);
  });

  it("records unknown prices as null instead of guessing", async () => {
    const { fetcher } = fakeFetcher({});
    const table = await loadPrices([{ asset: "GONE", time: T0 }], {}, { fetcher });
    expect(priceAtFrom(table)("GONE", T0)).toBeNull();
  });
});
