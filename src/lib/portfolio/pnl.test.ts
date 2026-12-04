import { describe, expect, it } from "vitest";
import { computePnl, holdingsView, perCoin, realizedByDay, tradeStats, type PriceAt } from "./pnl";
import type { Convert, Trade, Transfer } from "./types";

const DAY = 86_400_000;
let nextId = 1;
const trade = (
  p: Partial<Trade> & Pick<Trade, "base" | "quote" | "isBuyer" | "qty" | "price" | "time">,
): Trade => ({
  id: nextId++,
  symbol: p.base + p.quote,
  quoteQty: p.qty * p.price,
  commission: 0,
  commissionAsset: p.quote,
  ...p,
});

/** Simple price table: asset → [[fromTime, price], …] (step function). */
const prices =
  (table: Record<string, [number, number][]>): PriceAt =>
  (asset, t) => {
    const rows = table[asset];
    if (!rows) return null;
    let px: number | null = null;
    for (const [from, p] of rows) if (t >= from) px = p;
    return px;
  };

const empty = { trades: [], converts: [], transfers: [] };

describe("average-cost P&L", () => {
  it("averages buys and realizes on sells (worked example)", () => {
    // Buy 1 BTC @ 100, buy 1 BTC @ 200 → avg 150. Sell 1 @ 300 → +150. 1 left at cost 150.
    const r = computePnl(
      {
        ...empty,
        trades: [
          trade({ base: "BTC", quote: "USDT", isBuyer: true, qty: 1, price: 100, time: 1 }),
          trade({ base: "BTC", quote: "USDT", isBuyer: true, qty: 1, price: 200, time: 2 }),
          trade({ base: "BTC", quote: "USDT", isBuyer: false, qty: 1, price: 300, time: 3 }),
        ],
      },
      prices({}),
    );
    const btc = r.positions.get("BTC")!;
    expect(r.totals.realized).toBeCloseTo(150);
    expect(btc.qty).toBeCloseTo(1);
    expect(btc.cost).toBeCloseTo(150);
    expect(r.journal[0]).toMatchObject({ kind: "sell", pnl: 150 });
  });

  it("handles fees in the quote coin, the base coin and in BNB", () => {
    // Buy 10 SOL for 100 USDT paying 0.1 SOL fee → hold 9.9 SOL at cost 100.
    // Sell 9.9 SOL @ 20 = 198 USDT, fee 0.198 USDT → proceeds 197.802… fee in quote reduces USDT received (cash).
    const r = computePnl(
      {
        ...empty,
        trades: [
          trade({
            base: "SOL",
            quote: "USDT",
            isBuyer: true,
            qty: 10,
            price: 10,
            time: 1,
            commission: 0.1,
            commissionAsset: "SOL",
          }),
          trade({
            base: "SOL",
            quote: "USDT",
            isBuyer: false,
            qty: 9.9,
            price: 20,
            time: 2,
            commission: 0.198,
            commissionAsset: "USDT",
          }),
        ],
      },
      prices({}),
    );
    expect(r.positions.get("SOL")!.qty).toBeCloseTo(0);
    // Fee in USDT on the sell is real money: received 198 − 0.198 = 197.802 → P&L = 97.802.
    expect(r.totals.realized).toBeCloseTo(97.802);
    expect(r.totals.fees).toBeCloseTo(1 + 0.198); // 0.1 SOL ≈ $1 at purchase + 0.198 USDT

    // BNB fee on a sell reduces proceeds by the fee's USD value; the BNB itself is sold at market.
    const r2 = computePnl(
      {
        ...empty,
        trades: [
          trade({ base: "BNB", quote: "USDT", isBuyer: true, qty: 1, price: 500, time: 1 }),
          trade({ base: "ETH", quote: "USDT", isBuyer: true, qty: 1, price: 1000, time: 2 }),
          trade({
            base: "ETH",
            quote: "USDT",
            isBuyer: false,
            qty: 1,
            price: 1100,
            time: 3,
            commission: 0.002,
            commissionAsset: "BNB",
          }),
        ],
      },
      prices({ BNB: [[0, 600]] }),
    );
    // A trade paid with a BNB fee is reported under the coin sold, with the fee leg folded in.
    const st = tradeStats(r2.realizations);
    expect(st.sells).toBe(1);
    expect(st.best!.asset).toBe("ETH");
    expect(st.best!.pnl).toBeCloseTo(99); // 98.8 on ETH + 0.2 on the BNB fee leg
    // ETH: 1100 − 1.2 (0.002 BNB × 600) − 1000 = 98.8; BNB fee leg: 1.2 − 0.002 × 500 = +0.2.
    expect(r2.positions.get("ETH")!.realized).toBeCloseTo(98.8);
    expect(r2.positions.get("BNB")!.realized).toBeCloseTo(0.2);
    expect(r2.positions.get("BNB")!.qty).toBeCloseTo(0.998);
  });

  it("values cross pairs in USD and realizes on the coin given", () => {
    // Buy 1 BTC @ 100 USDT. Later buy 10 ETH with 1 BTC when BTC = $150 → BTC realizes +50; ETH cost = $150.
    const r = computePnl(
      {
        ...empty,
        trades: [
          trade({ base: "BTC", quote: "USDT", isBuyer: true, qty: 1, price: 100, time: 1 }),
          trade({ base: "ETH", quote: "BTC", isBuyer: true, qty: 10, price: 0.1, time: 2 }),
        ],
      },
      prices({ BTC: [[2, 150]] }),
    );
    expect(r.positions.get("BTC")!.realized).toBeCloseTo(50);
    expect(r.positions.get("ETH")!.cost).toBeCloseTo(150);
  });

  it("treats Convert like a trade", () => {
    const converts: Convert[] = [
      { orderId: "1", fromAsset: "USDT", fromAmount: 300, toAsset: "DOGE", toAmount: 1000, time: 1 },
      { orderId: "2", fromAsset: "DOGE", fromAmount: 500, toAsset: "USDT", toAmount: 200, time: 2 },
    ];
    const r = computePnl({ ...empty, converts }, prices({}));
    // avg 0.3; sold 500 for 200 → +50; 500 left at cost 150.
    expect(r.totals.realized).toBeCloseTo(50);
    expect(r.positions.get("DOGE")!.cost).toBeCloseTo(150);
  });

  it("deposits aren't profit, withdrawals aren't sales, withdrawal fees are a cost", () => {
    const transfers: Transfer[] = [
      { id: "d", kind: "deposit", asset: "ETH", amount: 2, fee: 0, time: 1 },
      { id: "w", kind: "withdrawal", asset: "ETH", amount: 0.5, fee: 0.01, time: 3 },
    ];
    const trades = [trade({ base: "ETH", quote: "USDT", isBuyer: false, qty: 1, price: 1500, time: 2 })];
    const r = computePnl({ ...empty, trades, transfers }, prices({ ETH: [[0, 1000]] }));
    // Deposited at $1000 each; sold 1 @ 1500 → +500; withdraw 0.5 at cost (0); fee 0.01 × 1000 = −10.
    expect(r.totals.realized).toBeCloseTo(490);
    expect(r.positions.get("ETH")!.qty).toBeCloseTo(0.49);
    expect(r.totals.depositsUsd).toBeCloseTo(2000);
  });

  it("rewards and dust conversions fill the gap that BNB fees leave", () => {
    // 0.01 BNB bought, 0.012 BNB spent on fees elsewhere → short by 0.002 unless the dust/reward is counted.
    const trades = [
      trade({ base: "BNB", quote: "USDT", isBuyer: true, qty: 0.01, price: 500, time: 1 }),
      trade({
        base: "SOL",
        quote: "USDT",
        isBuyer: true,
        qty: 1,
        price: 100,
        time: 4,
        commission: 0.012,
        commissionAsset: "BNB",
      }),
    ];
    const converts: Convert[] = [
      { orderId: "dust-1-XRP", fromAsset: "XRP", fromAmount: 0.5, toAsset: "BNB", toAmount: 0.0015, time: 2 },
    ];
    const transfers: Transfer[] = [
      { id: "div-1", kind: "reward", asset: "BNB", amount: 0.001, fee: 0, time: 3, note: "Launchpool" },
    ];
    const r = computePnl({ trades, converts, transfers }, prices({ BNB: [[0, 500]], XRP: [[0, 1.5]] }));
    expect(r.positions.get("BNB")!.incomplete).toBe(false);
    expect(r.positions.get("BNB")!.qty).toBeCloseTo(0.0005);
    expect(r.totals.rewardsUsd).toBeCloseTo(0.5);
    expect(r.journal.find((j) => j.kind === "reward")!.label).toBe("BNB · Launchpool");
  });

  it("flags missing history instead of guessing", () => {
    const r = computePnl(
      {
        ...empty,
        trades: [
          trade({ base: "XRP", quote: "USDT", isBuyer: true, qty: 100, price: 1, time: 1 }),
          trade({ base: "XRP", quote: "USDT", isBuyer: false, qty: 300, price: 2, time: 2 }),
        ],
      },
      prices({}),
    );
    // Only the 100 explained coins realize: 200 − 100 = +100.
    expect(r.totals.realized).toBeCloseTo(100);
    expect(r.positions.get("XRP")!.incomplete).toBe(true);
    expect(r.journal[0]!.partial).toBe(true);
  });

  it("treats shortfalls worth under $1 as rounding, not missing history", () => {
    const r = computePnl(
      {
        ...empty,
        trades: [
          trade({ base: "BNB", quote: "USDT", isBuyer: true, qty: 0.1, price: 600, time: 1 }),
          trade({ base: "BNB", quote: "USDT", isBuyer: false, qty: 0.1001, price: 600, time: 2 }), // 0.0001 BNB ≈ $0.06 short
        ],
      },
      prices({ BNB: [[0, 600]] }),
    );
    expect(r.positions.get("BNB")!.incomplete).toBe(false);
    expect(r.journal[0]!.partial).toBe(false);
  });

  it("counts events it can't price and marks the coin incomplete", () => {
    const r = computePnl(
      { ...empty, trades: [trade({ base: "ABC", quote: "XYZ", isBuyer: true, qty: 1, price: 1, time: 1 })] },
      prices({}),
    );
    expect(r.totals.unpriced).toBe(1);
    expect(r.positions.get("ABC")!.incomplete).toBe(true);
  });
});

describe("views", () => {
  const r = computePnl(
    {
      ...empty,
      trades: [
        trade({ base: "BTC", quote: "USDT", isBuyer: true, qty: 2, price: 100, time: 1 }),
        trade({ base: "BTC", quote: "USDT", isBuyer: false, qty: 1, price: 130, time: DAY + 1 }),
        trade({ base: "SOL", quote: "USDT", isBuyer: true, qty: 10, price: 10, time: 2 * DAY }),
        trade({ base: "SOL", quote: "USDT", isBuyer: false, qty: 10, price: 8, time: 2 * DAY + 1 }),
      ],
    },
    prices({}),
  );

  it("holdings use the live balance and flag balances the history doesn't explain", () => {
    const h = holdingsView(
      r.positions,
      [
        { asset: "BTC", qty: 1 },
        { asset: "USDT", qty: 50 },
        { asset: "PEPE", qty: 1000 },
      ],
      (a) => ({ BTC: 150, PEPE: 0.001 })[a] ?? null,
    );
    const btc = h.find((x) => x.asset === "BTC")!;
    expect(btc).toMatchObject({ avgCost: 100, value: 150, unrealized: 50, incomplete: false });
    expect(h.find((x) => x.asset === "PEPE")!).toMatchObject({
      avgCost: null,
      unrealized: null,
      incomplete: true,
    });
    expect(h.find((x) => x.asset === "USDT")!.unrealized).toBe(0);
  });

  it("stats, per-day and per-coin", () => {
    const s = tradeStats(r.realizations);
    expect(s).toMatchObject({ sells: 2, wins: 1, winRate: 0.5 });
    expect(s.best!.pnl).toBeCloseTo(30);
    expect(s.worst!.pnl).toBeCloseTo(-20);
    const days = realizedByDay(r.realizations);
    expect(days.map((d) => d.cumulative)).toEqual([30, 10]);
    const coins = perCoin(
      r.positions,
      holdingsView(r.positions, [{ asset: "BTC", qty: 1 }], () => 150),
    );
    expect(coins.map((c) => [c.asset, Math.round(c.total)])).toEqual([
      ["BTC", 80],
      ["SOL", -20],
    ]);
  });
});
