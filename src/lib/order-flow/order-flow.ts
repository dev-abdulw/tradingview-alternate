/**
 * Order flow, as pure functions (no sockets, no React):
 *  - big trades: Binance's aggregate trades grouped back into the market
 *    orders that caused them, with a size threshold that adapts to the coin;
 *  - order-book walls: unusually large clusters of waiting orders near price;
 *  - liquidations: forced closes of leveraged futures positions.
 */
import { z } from "zod";

/* ------------------------------- big trades -------------------------------- */

/** One Binance aggregate trade (fills at one price from one taker order). */
export type AggTrade = {
  id: number;
  price: number;
  qty: number;
  time: number;
  /** The buyer was the resting (maker) order, i.e. a seller hit the bid. */
  buyerIsMaker: boolean;
};

/** A market order as seen on the tape: one side, possibly sweeping several prices. */
export type TakerOrder = {
  id: number;
  time: number;
  side: "buy" | "sell";
  qty: number;
  usd: number;
  /** Volume-weighted average fill price. */
  price: number;
  fills: number;
};

const num = z.union([z.string(), z.number()]).transform(Number);

/** WebSocket `<symbol>@aggTrade` payload. */
export const wsAggTrade = z.object({
  a: z.number(),
  p: num,
  q: num,
  T: z.number(),
  m: z.boolean(),
});

/** REST /api/v3/aggTrades rows. */
export const restAggTrades = z.array(
  z.object({ a: z.number(), p: num, q: num, T: z.number(), m: z.boolean() }),
);

export const toAggTrade = (r: { a: number; p: number; q: number; T: number; m: boolean }): AggTrade => ({
  id: r.a,
  price: r.p,
  qty: r.q,
  time: r.T,
  buyerIsMaker: r.m,
});

/**
 * Groups consecutive same-side fills into one order. A market buy that sweeps
 * 5 price levels arrives as 5 aggregate trades with the *same* match time, so
 * by default only identical timestamps are joined: on a busy coin, a time
 * window would chain different traders' orders into one fake giant order.
 */
export function groupTakerOrders(trades: readonly AggTrade[], windowMs = 0): TakerOrder[] {
  const out: TakerOrder[] = [];
  let cur: TakerOrder | null = null;
  for (const t of trades) {
    const side = t.buyerIsMaker ? "sell" : "buy";
    if (cur && cur.side === side && t.time - cur.time <= windowMs) {
      cur.qty += t.qty;
      cur.usd += t.qty * t.price;
      cur.price = cur.usd / cur.qty;
      cur.fills++;
      continue;
    }
    if (cur) out.push(cur);
    cur = { id: t.id, time: t.time, side, qty: t.qty, usd: t.qty * t.price, price: t.price, fills: 1 };
  }
  if (cur) out.push(cur);
  return out;
}

const NICE = [5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000];

/**
 * "Big" depends on the coin: about 1/20,000 of a day's volume (≈ the biggest
 * few hundred orders a day), snapped to a round number. BTC ≈ $250K, a
 * mid-cap ≈ $10–25K.
 */
export function autoBigTradeUsd(quoteVolume24h: number | null | undefined): number {
  const raw = (quoteVolume24h ?? 0) / 20_000;
  if (raw <= NICE[0]!) return NICE[0]!;
  if (raw >= NICE.at(-1)!) return NICE.at(-1)!;
  return NICE.reduce(
    (best, n) => (Math.abs(Math.log(n / raw)) < Math.abs(Math.log(best / raw)) ? n : best),
    NICE[1]!,
  );
}

export type FlowSummary = { buyUsd: number; sellUsd: number; count: number };

export function summarizeOrders(orders: readonly TakerOrder[], since: number, minUsd: number): FlowSummary {
  let buyUsd = 0;
  let sellUsd = 0;
  let count = 0;
  for (const o of orders) {
    if (o.time < since || o.usd < minUsd) continue;
    count++;
    if (o.side === "buy") buyUsd += o.usd;
    else sellUsd += o.usd;
  }
  return { buyUsd, sellUsd, count };
}

/* ---------------------------------- book ----------------------------------- */

export type Level = [price: number, qty: number];

export const restDepth = z.object({
  bids: z.array(z.tuple([num, num])),
  asks: z.array(z.tuple([num, num])),
});

export type Wall = {
  side: "bid" | "ask";
  /** Price of the biggest level inside the cluster. */
  price: number;
  usd: number;
  /** Distance from the mid price, e.g. −0.012 = 1.2% below. */
  distance: number;
  /** How many times larger than a typical cluster on that side. */
  strength: number;
};

export type BookView = {
  mid: number;
  walls: Wall[];
  /** Waiting buy vs sell orders within ±1% of the price, in USD. */
  near: { bidUsd: number; askUsd: number };
};

/**
 * Finds walls: groups levels into `bucketPct` price bands within `rangePct` of
 * the mid, and flags bands at least `minStrength`× the median band on their
 * side (top 3 per side, nearest first).
 */
export function analyzeBook(
  bids: readonly Level[],
  asks: readonly Level[],
  opts: { bucketPct?: number; rangePct?: number; minStrength?: number } = {},
): BookView | null {
  const bestBid = bids[0]?.[0];
  const bestAsk = asks[0]?.[0];
  if (bestBid === undefined || bestAsk === undefined) return null;
  const mid = (bestBid + bestAsk) / 2;
  const bucketPct = opts.bucketPct ?? 0.1;
  const rangePct = opts.rangePct ?? 3;
  const minStrength = opts.minStrength ?? 3;
  const step = (mid * bucketPct) / 100;

  const bands = (levels: readonly Level[], side: "bid" | "ask") => {
    const map = new Map<number, { usd: number; top: Level }>();
    for (const [p, q] of levels) {
      if (Math.abs(p - mid) / mid > rangePct / 100) continue;
      const k = Math.floor((side === "bid" ? mid - p : p - mid) / step);
      const usd = p * q;
      const b = map.get(k);
      if (!b) map.set(k, { usd, top: [p, q] });
      else {
        b.usd += usd;
        if (p * q > b.top[0] * b.top[1]) b.top = [p, q];
      }
    }
    return [...map.values()];
  };
  const walls = (side: "bid" | "ask", levels: readonly Level[]): Wall[] => {
    const list = bands(levels, side);
    if (list.length < 4) return [];
    const sorted = [...list].map((b) => b.usd).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    return list
      .filter((b) => median > 0 && b.usd >= median * minStrength)
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 3)
      .map((b) => ({
        side,
        price: b.top[0],
        usd: b.usd,
        distance: (b.top[0] - mid) / mid,
        strength: b.usd / median,
      }))
      .sort((a, b) => Math.abs(a.distance) - Math.abs(b.distance));
  };
  const within = (levels: readonly Level[]) =>
    levels.filter(([p]) => Math.abs(p - mid) / mid <= 0.01).reduce((a, [p, q]) => a + p * q, 0);
  return {
    mid,
    walls: [...walls("bid", bids), ...walls("ask", asks)],
    near: { bidUsd: within(bids), askUsd: within(asks) },
  };
}

/* ------------------------------- liquidations ------------------------------ */

export type Liquidation = {
  time: number;
  /** Which positions were wiped out: a forced SELL closes a long. */
  positions: "longs" | "shorts";
  price: number;
  qty: number;
  usd: number;
};

/** WebSocket `<symbol>@forceOrder` payload (Binance sends the largest per symbol per second). */
export const wsForceOrder = z.object({
  o: z.object({
    S: z.enum(["BUY", "SELL"]),
    ap: num,
    z: num,
    T: z.number(),
  }),
});

export function toLiquidation(o: z.infer<typeof wsForceOrder>["o"]): Liquidation {
  return {
    time: o.T,
    positions: o.S === "SELL" ? "longs" : "shorts",
    price: o.ap,
    qty: o.z,
    usd: o.ap * o.z,
  };
}
