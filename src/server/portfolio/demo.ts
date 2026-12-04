import "server-only";
import type { Balance, Convert, Trade, Transfer } from "@/lib/portfolio/types";

/**
 * Demo account (PORTFOLIO_DEMO=1): a few months of realistic activity priced
 * at real daily closes from Binance's public data, so the dashboard can be
 * tried and tested without a real key. Balances are derived by replaying the
 * events, so everything adds up.
 */
type Closes = Map<string, [number, number][]>; // symbol → [[openTime, close]]

let cache: { at: number; data: DemoData } | null = null;

export type DemoData = { trades: Trade[]; converts: Convert[]; transfers: Transfer[]; balances: Balance[] };

async function dailyCloses(symbols: string[]): Promise<Closes> {
  const out: Closes = new Map();
  await Promise.all(
    symbols.map(async (s) => {
      const res = await fetch(
        `https://data-api.binance.vision/api/v3/klines?symbol=${s}&interval=1d&limit=200`,
        {
          signal: AbortSignal.timeout(10_000),
        },
      );
      const rows = (await res.json()) as [number, string, string, string, string][];
      out.set(
        s,
        rows.map((r) => [r[0], Number(r[4])]),
      );
    }),
  );
  return out;
}

export async function demoData(): Promise<DemoData> {
  if (cache && Date.now() - cache.at < 6 * 3_600_000) return cache.data;
  const closes = await dailyCloses([
    "BTCUSDT",
    "ETHUSDT",
    "SOLUSDT",
    "DOGEUSDT",
    "BNBUSDT",
    "ETHBTC",
    "PEPEUSDT",
  ]);
  const px = (s: string, daysAgo: number) => {
    const rows = closes.get(s)!;
    return rows[Math.max(0, rows.length - 1 - daysAgo)]![1];
  };
  const at = (daysAgo: number, hour = 14) => {
    const rows = closes.get("BTCUSDT")!;
    return rows[Math.max(0, rows.length - 1 - daysAgo)]![0] + hour * 3_600_000;
  };

  const trades: Trade[] = [];
  let id = 1000;
  const t = (
    base: string,
    quote: string,
    isBuyer: boolean,
    qty: number,
    daysAgo: number,
    fee: "base" | "quote" | "BNB" = isBuyer ? "base" : "quote",
  ) => {
    const price = px(base + quote, daysAgo);
    const quoteQty = qty * price;
    const commissionAsset = fee === "base" ? base : fee === "quote" ? quote : "BNB";
    const commission =
      fee === "base"
        ? qty * 0.001
        : fee === "quote"
          ? quoteQty * 0.001
          : (quoteQty * 0.00075 * (quote === "USDT" ? 1 : px("BTCUSDT", daysAgo))) / px("BNBUSDT", daysAgo);
    trades.push({
      id: id++,
      symbol: base + quote,
      base,
      quote,
      isBuyer,
      price,
      qty,
      quoteQty,
      commission,
      commissionAsset,
      time: at(daysAgo),
    });
  };

  const transfers: Transfer[] = [
    { id: "dep-1", kind: "deposit", asset: "USDT", amount: 12_000, fee: 0, time: at(170, 9) },
    { id: "dep-2", kind: "deposit", asset: "ETH", amount: 1.5, fee: 0, time: at(120, 9) },
  ];
  t("BNB", "USDT", true, 2, 165);
  t("BTC", "USDT", true, 0.05, 160);
  t("SOL", "USDT", true, 20, 150);
  t("ETH", "BTC", true, 0.8, 140, "BNB");
  t("DOGE", "USDT", true, 15_000, 130);
  t("SOL", "USDT", false, 10, 95, "BNB");
  t("BTC", "USDT", true, 0.03, 80);
  t("DOGE", "USDT", false, 15_000 * 0.999, 60);
  t("ETH", "USDT", false, 1, 45, "BNB");
  t("SOL", "USDT", true, 15, 30);
  t("BTC", "USDT", false, 0.04, 12);
  t("ETH", "USDT", true, 0.5, 5);

  const pepeBuy = 400 / px("PEPEUSDT", 70);
  const converts: Convert[] = [
    {
      orderId: "c-1",
      fromAsset: "USDT",
      fromAmount: 400,
      toAsset: "PEPE",
      toAmount: pepeBuy,
      time: at(70, 11),
    },
    {
      orderId: "c-2",
      fromAsset: "PEPE",
      fromAmount: pepeBuy / 2,
      toAsset: "USDT",
      toAmount: (pepeBuy / 2) * px("PEPEUSDT", 20),
      time: at(20, 11),
    },
  ];
  transfers.push({ id: "wd-1", kind: "withdrawal", asset: "SOL", amount: 5, fee: 0.01, time: at(10, 16) });

  // Replay quantities for balances.
  const bal = new Map<string, number>();
  const add = (a: string, q: number) => bal.set(a, (bal.get(a) ?? 0) + q);
  type Ev = { time: number; apply: () => void };
  const evs: Ev[] = [
    ...trades.map((x) => ({
      time: x.time,
      apply: () => {
        add(x.base, x.isBuyer ? x.qty : -x.qty);
        add(x.quote, x.isBuyer ? -x.quoteQty : x.quoteQty);
        add(x.commissionAsset, -x.commission);
      },
    })),
    ...converts.map((c) => ({
      time: c.time,
      apply: () => (add(c.fromAsset, -c.fromAmount), add(c.toAsset, c.toAmount)),
    })),
    ...transfers.map((x) => ({
      time: x.time,
      apply: () => add(x.asset, x.kind === "deposit" ? x.amount : -(x.amount + x.fee)),
    })),
  ].sort((a, b) => a.time - b.time);
  evs.forEach((e) => e.apply());
  const balances: Balance[] = [...bal.entries()]
    .filter(([, q]) => q > 1e-9)
    .map(([asset, q]) => ({ asset, free: q, locked: 0 }));

  const data = { trades, converts, transfers, balances };
  cache = { at: Date.now(), data };
  return data;
}

/** Same shape as the real endpoints, filtered like Binance would. */
export const demoSource = {
  async balances() {
    return (await demoData()).balances;
  },
  async trades(symbol: string, fromId: number) {
    return (await demoData()).trades.filter((t) => t.symbol === symbol && t.id >= fromId);
  },
  async converts(start: number, end: number) {
    return (await demoData()).converts.filter((c) => c.time >= start && c.time <= end);
  },
  async transfers(kind: "deposit" | "withdrawal", start: number, end: number) {
    return (await demoData()).transfers.filter((x) => x.kind === kind && x.time >= start && x.time <= end);
  },
};
