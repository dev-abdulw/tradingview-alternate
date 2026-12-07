import { describe, expect, it } from "vitest";
import {
  analyzeBook,
  autoBigTradeUsd,
  groupTakerOrders,
  summarizeOrders,
  toLiquidation,
  wsForceOrder,
  type AggTrade,
  type Level,
} from "./order-flow";

const t = (id: number, time: number, price: number, qty: number, buyerIsMaker = false): AggTrade => ({
  id,
  time,
  price,
  qty,
  buyerIsMaker,
});

describe("big trades", () => {
  it("rebuilds a market order that swept several prices", () => {
    const orders = groupTakerOrders([
      t(1, 1000, 100, 1),
      t(2, 1000, 101, 2), // same buy order, next price level
      t(3, 1000, 102, 1),
      t(4, 1000, 99, 5, true), // a seller now
      t(5, 2000, 100, 1), // a later buy
    ]);
    expect(orders.map((o) => [o.side, o.qty, o.fills])).toEqual([
      ["buy", 4, 3],
      ["sell", 5, 1],
      ["buy", 1, 1],
    ]);
    expect(orders[0]!.usd).toBe(100 + 202 + 102);
    expect(orders[0]!.price).toBeCloseTo(404 / 4);
  });

  it("doesn't chain different traders' orders that arrive a few ms apart", () => {
    const orders = groupTakerOrders([
      t(1, 1000, 100, 1, true),
      t(2, 1003, 100, 1, true),
      t(3, 1003, 99, 1, true),
    ]);
    expect(orders.map((o) => o.fills)).toEqual([1, 2]);
  });

  it("scales the 'big' threshold to the coin's daily volume", () => {
    expect(autoBigTradeUsd(3_600_000_000)).toBe(250_000); // BTC-like
    expect(autoBigTradeUsd(300_000_000)).toBe(10_000); // mid-cap
    expect(autoBigTradeUsd(0)).toBe(5_000);
  });

  it("sums big buys vs sells over a window", () => {
    const orders = groupTakerOrders([t(1, 10, 100, 10), t(2, 500, 100, 3, true), t(3, 900, 100, 1)]);
    expect(summarizeOrders(orders, 0, 200)).toEqual({ buyUsd: 1000, sellUsd: 300, count: 2 });
  });
});

describe("order book walls", () => {
  // Mid = 100. Evenly ~$1K per 0.1% band, plus a $20K bid cluster at 98.5 and a $9K ask at 101.
  const bids: Level[] = [];
  const asks: Level[] = [];
  for (let i = 0; i < 30; i++) {
    bids.push([99.95 - i * 0.1, 10]);
    asks.push([100.05 + i * 0.1, 10]);
  }
  bids.push([98.52, 200]);
  asks.push([101.03, 80]);
  bids.sort((a, b) => b[0] - a[0]);
  asks.sort((a, b) => a[0] - b[0]);

  it("finds walls near the price, nearest first, with how big they are", () => {
    const v = analyzeBook(bids, asks)!;
    expect(v.mid).toBeCloseTo(100);
    const bid = v.walls.find((w) => w.side === "bid")!;
    const ask = v.walls.find((w) => w.side === "ask")!;
    expect(bid.price).toBe(98.52);
    expect(bid.distance).toBeCloseTo(-0.0148, 3);
    expect(bid.strength).toBeGreaterThan(10);
    expect(ask.price).toBe(101.03);
    expect(v.walls).toHaveLength(2); // the even bands aren't walls
  });

  it("measures waiting buy vs sell orders within 1%", () => {
    const v = analyzeBook(bids, asks)!;
    expect(v.near.bidUsd).toBeGreaterThan(0);
    expect(v.near.askUsd).toBeGreaterThan(0);
  });

  it("needs both sides of the book", () => {
    expect(analyzeBook([], asks)).toBeNull();
  });
});

describe("liquidations", () => {
  it("a forced SELL wipes out longs; value = average price × filled amount", () => {
    const msg = wsForceOrder.parse({
      e: "forceOrder",
      o: { s: "BTCUSDT", S: "SELL", ap: "50000", z: "2", T: 7 },
    });
    expect(toLiquidation(msg.o)).toEqual({ time: 7, positions: "longs", price: 50000, qty: 2, usd: 100000 });
  });
});
