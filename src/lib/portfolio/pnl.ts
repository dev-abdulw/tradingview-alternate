/**
 * Average-cost P&L, the method Binance's own app uses. Every event is modelled
 * as "give X, get Y, maybe pay a fee in F", valued in USD at the time:
 *
 *  - Buying (getting a coin) adds its USD value to that coin's cost.
 *  - Selling (giving a coin) realizes P&L = USD received − average cost × amount.
 *  - Stablecoins are cash at $1: their own P&L isn't tracked.
 *  - Fees: paid in the coin you get → you simply get less; paid in the coin you
 *    give → you give more; paid in a third coin (BNB) → that BNB is sold at its
 *    average cost and the fee's USD value reduces the trade's result.
 *  - Deposits add coins at their market value then (so they aren't counted as
 *    profit later); withdrawals remove coins at average cost (no P&L), and the
 *    network fee is a realized loss.
 *  - Selling more than the history explains (missing trades) realizes only the
 *    explained part and flags the coin as incomplete — no guessing.
 */
import { isStable, type Balance, type Convert, type P2POrder, type Trade, type Transfer } from "./types";

/** Unexplained amounts worth less than this are treated as rounding/dust, not missing history. */
export const DUST_USD = 1;

/** USD price of `asset` at time `t` (ms), or null when unknown. */
export type PriceAt = (asset: string, t: number) => number | null;

export type Position = {
  asset: string;
  /** Quantity the history explains. */
  qty: number;
  /** Total USD cost of `qty` (average cost × qty). */
  cost: number;
  realized: number;
  /** USD spent on fees attributed to this coin's trades. */
  fees: number;
  bought: number;
  sold: number;
  /** Sold or withdrew more than the history explains (some trades are missing). */
  incomplete: boolean;
};

export type Realization = {
  time: number;
  asset: string;
  qty: number;
  proceeds: number;
  costBasis: number;
  pnl: number;
  source: "trade" | "convert" | "withdrawal-fee";
  ref: string;
  /** Part of the amount had no known cost basis and was left out. */
  partial: boolean;
};

export type JournalRow = {
  key: string;
  kind: "buy" | "sell" | "convert" | "deposit" | "reward" | "withdrawal" | "p2p-buy" | "p2p-sell";
  time: number;
  /** e.g. "BTC/USDT", "ETH → SOL", "BTC" */
  label: string;
  /** The coin whose position changes in the user's eyes (base for trades). */
  asset: string;
  qty: number;
  price: number | null;
  /** USD value of the event (null when no price was available). */
  usd: number | null;
  feeUsd: number;
  /** Realized P&L from this event (sells and cross swaps), else null. */
  pnl: number | null;
  partial: boolean;
};

export type PnlResult = {
  positions: Map<string, Position>;
  realizations: Realization[];
  journal: JournalRow[];
  totals: {
    realized: number;
    fees: number;
    depositsUsd: number;
    /** USD value of coins credited by Binance (airdrops, Launchpool, distributions) when received. */
    rewardsUsd: number;
    withdrawalsUsd: number;
    /** Events we couldn't value in USD (no price found). */
    unpriced: number;
  };
};

type Event =
  | { type: "trade"; t: Trade }
  | { type: "convert"; c: Convert }
  | { type: "transfer"; x: Transfer }
  | { type: "p2p"; o: P2POrder };

const timeOf = (e: Event) =>
  e.type === "trade" ? e.t.time : e.type === "convert" ? e.c.time : e.type === "p2p" ? e.o.time : e.x.time;

/** Ties at the same millisecond: money in first, money out last, so a deposit-then-sell still matches. */
const orderOf = (e: Event) =>
  e.type === "transfer"
    ? e.x.kind === "withdrawal"
      ? 2
      : 0
    : e.type === "p2p"
      ? e.o.side === "buy"
        ? 0
        : 2
      : 1;

/** Money format for journal labels of P2P orders: "PKR 200,000". */
const fiatLabel = (o: P2POrder) => `${o.fiat} ${Math.round(o.fiatAmount).toLocaleString("en-US")}`;

export function computePnl(
  input: { trades: Trade[]; converts: Convert[]; transfers: Transfer[]; p2p?: P2POrder[] },
  priceAt: PriceAt,
): PnlResult {
  const positions = new Map<string, Position>();
  const realizations: Realization[] = [];
  const journal: JournalRow[] = [];
  const totals = { realized: 0, fees: 0, depositsUsd: 0, rewardsUsd: 0, withdrawalsUsd: 0, unpriced: 0 };

  const pos = (asset: string): Position => {
    let p = positions.get(asset);
    if (!p) {
      p = { asset, qty: 0, cost: 0, realized: 0, fees: 0, bought: 0, sold: 0, incomplete: false };
      positions.set(asset, p);
    }
    return p;
  };
  const usdOf = (asset: string, amount: number, t: number): number | null => {
    if (isStable(asset)) return amount;
    const px = priceAt(asset, t);
    return px === null ? null : amount * px;
  };

  /** Add coins at a USD cost. */
  const acquire = (asset: string, qty: number, cost: number) => {
    if (isStable(asset) || qty <= 0) return;
    const p = pos(asset);
    p.qty += qty;
    p.cost += cost;
    p.bought += qty;
  };

  /** Remove coins for `proceeds` USD; returns the realized P&L (null for stables). */
  const dispose = (
    asset: string,
    qty: number,
    proceeds: number,
    meta: { time: number; source: Realization["source"]; ref: string; realize: boolean },
  ): { pnl: number; partial: boolean } | null => {
    if (isStable(asset) || qty <= 0) return null;
    const p = pos(asset);
    const matched = Math.min(qty, Math.max(0, p.qty));
    // A shortfall worth under $1 is rounding or exchange dust, not missing history.
    const unmatched = qty - matched;
    const unitUsd = priceAt(asset, meta.time) ?? (qty > 0 ? proceeds / qty : 0);
    const partial = unmatched > qty * 1e-9 && unmatched * unitUsd >= DUST_USD;
    if (partial) p.incomplete = true;
    const avg = p.qty > 0 ? p.cost / p.qty : 0;
    const costBasis = avg * matched;
    const share = qty > 0 ? matched / qty : 0;
    const pnl = meta.realize ? proceeds * share - costBasis : 0;
    p.qty -= matched;
    p.cost -= costBasis;
    if (p.qty <= 1e-12) {
      p.qty = 0;
      p.cost = 0;
    }
    p.sold += qty;
    if (meta.realize && matched > 0) {
      p.realized += pnl;
      totals.realized += pnl;
      realizations.push({
        time: meta.time,
        asset,
        qty: matched,
        proceeds: proceeds * share,
        costBasis,
        pnl,
        source: meta.source,
        ref: meta.ref,
        partial,
      });
    }
    return { pnl, partial };
  };

  /**
   * Give `a` of X, get `b` of Y, fee `f` of F. `value` = USD value of the swap.
   * Returns realized P&L on the given coin (null if it was cash).
   */
  const swap = (
    s: {
      x: string;
      a: number;
      y: string;
      b: number;
      f: number;
      fAsset: string;
      value: number;
      time: number;
      source: "trade" | "convert";
      ref: string;
    },
    feeOwner: Position | null,
  ) => {
    let give = s.a;
    let get = s.b;
    let feeUsd = 0;
    let proceeds = s.value;
    let cost = s.value;
    if (s.f > 0) {
      if (s.fAsset === s.y) {
        feeUsd = s.b > 0 ? (s.value * s.f) / s.b : 0;
        // Fee in the coin received: fewer coins, or (for cash) less money from the sale.
        if (isStable(s.y)) proceeds = s.value - feeUsd;
        else get -= s.f;
      } else if (s.fAsset === s.x) {
        feeUsd = s.a > 0 ? (s.value * s.f) / s.a : 0;
        // Fee in the coin given: more coins leave (realized at cost), or (for cash) a higher purchase cost.
        if (isStable(s.x)) cost = s.value + feeUsd;
        else give += s.f;
      } else {
        const fv = usdOf(s.fAsset, s.f, s.time);
        feeUsd = fv ?? 0;
        if (fv === null) totals.unpriced++;
        // Pay with the third coin: sold at market value, realizing its own small P&L.
        dispose(s.fAsset, s.f, feeUsd, {
          time: s.time,
          source: s.source,
          ref: `${s.ref}:fee`,
          realize: true,
        });
        if (!isStable(s.x)) proceeds = s.value - feeUsd;
        else cost = s.value + feeUsd;
      }
    }
    totals.fees += feeUsd;
    if (feeOwner) feeOwner.fees += feeUsd;
    const realized = dispose(s.x, give, proceeds, {
      time: s.time,
      source: s.source,
      ref: s.ref,
      realize: true,
    });
    acquire(s.y, get, cost);
    return { realized, feeUsd };
  };

  const events: Event[] = [
    ...input.trades.map((t): Event => ({ type: "trade", t })),
    ...input.converts.map((c): Event => ({ type: "convert", c })),
    ...input.transfers.map((x): Event => ({ type: "transfer", x })),
    ...(input.p2p ?? []).map((o): Event => ({ type: "p2p", o })),
  ].sort((a, b) => timeOf(a) - timeOf(b) || orderOf(a) - orderOf(b));

  for (const e of events) {
    if (e.type === "trade") {
      const t = e.t;
      const quoteUsd = usdOf(t.quote, t.quoteQty, t.time);
      const value = quoteUsd ?? usdOf(t.base, t.qty, t.time);
      const ref = `${t.symbol}#${t.id}`;
      if (value === null) {
        totals.unpriced++;
        pos(t.base).incomplete = true;
        journal.push({
          key: ref,
          kind: t.isBuyer ? "buy" : "sell",
          time: t.time,
          label: `${t.base}/${t.quote}`,
          asset: t.base,
          qty: t.qty,
          price: t.price,
          usd: null,
          feeUsd: 0,
          pnl: null,
          partial: true,
        });
        continue;
      }
      const r = t.isBuyer
        ? swap(
            {
              x: t.quote,
              a: t.quoteQty,
              y: t.base,
              b: t.qty,
              f: t.commission,
              fAsset: t.commissionAsset,
              value,
              time: t.time,
              source: "trade",
              ref,
            },
            pos(t.base),
          )
        : swap(
            {
              x: t.base,
              a: t.qty,
              y: t.quote,
              b: t.quoteQty,
              f: t.commission,
              fAsset: t.commissionAsset,
              value,
              time: t.time,
              source: "trade",
              ref,
            },
            pos(t.base),
          );
      // Buying with a non-cash coin (ETH/BTC) also realizes P&L on the coin given.
      journal.push({
        key: ref,
        kind: t.isBuyer ? "buy" : "sell",
        time: t.time,
        label: `${t.base}/${t.quote}`,
        asset: t.base,
        qty: t.qty,
        price: t.price,
        usd: value,
        feeUsd: r.feeUsd,
        pnl: r.realized?.pnl ?? null,
        partial: r.realized?.partial ?? false,
      });
    } else if (e.type === "convert") {
      const c = e.c;
      const value =
        (isStable(c.fromAsset) ? c.fromAmount : null) ??
        (isStable(c.toAsset) ? c.toAmount : null) ??
        usdOf(c.fromAsset, c.fromAmount, c.time) ??
        usdOf(c.toAsset, c.toAmount, c.time);
      const ref = `convert#${c.orderId}`;
      if (value === null) {
        totals.unpriced++;
        pos(c.toAsset).incomplete = true;
        continue;
      }
      const r = swap(
        {
          x: c.fromAsset,
          a: c.fromAmount,
          y: c.toAsset,
          b: c.toAmount,
          f: 0,
          fAsset: c.toAsset,
          value,
          time: c.time,
          source: "convert",
          ref,
        },
        null,
      );
      journal.push({
        key: ref,
        kind: "convert",
        time: c.time,
        label: `${c.fromAsset} → ${c.toAsset}`,
        asset: isStable(c.toAsset) ? c.fromAsset : c.toAsset,
        qty: isStable(c.toAsset) ? c.fromAmount : c.toAmount,
        price: null,
        usd: value,
        feeUsd: 0,
        pnl: r.realized?.pnl ?? null,
        partial: r.realized?.partial ?? false,
      });
    } else if (e.type === "p2p") {
      // P2P: buying crypto with local currency (money in) or selling it for cash (money out).
      // USDT is cash; any other coin enters at market value or is sold at it.
      const o = e.o;
      const unit = isStable(o.asset) ? 1 : priceAt(o.asset, o.time);
      if (unit === null) totals.unpriced++;
      const v = unit === null ? null : o.amount * unit;
      let pnl: number | null = null;
      if (o.side === "buy") acquire(o.asset, o.amount, v ?? 0);
      else {
        const r = dispose(o.asset, o.amount, v ?? 0, {
          time: o.time,
          source: "trade",
          ref: `p2p#${o.id}`,
          realize: v !== null,
        });
        pnl = r?.pnl ?? null;
      }
      journal.push({
        key: `p2p#${o.id}`,
        kind: o.side === "buy" ? "p2p-buy" : "p2p-sell",
        time: o.time,
        label: `${o.asset} · ${fiatLabel(o)}`,
        asset: o.asset,
        qty: o.amount,
        price: o.amount > 0 ? o.fiatAmount / o.amount : null,
        usd: v,
        feeUsd: 0,
        pnl,
        partial: false,
      });
    } else {
      const x = e.x;
      const unit = isStable(x.asset) ? 1 : priceAt(x.asset, x.time);
      if (unit === null) totals.unpriced++;
      const ref = `${x.kind}#${x.id}`;
      if (x.kind === "deposit" || x.kind === "reward") {
        // Coins arriving (deposit, or a reward/airdrop) start at their market value then:
        // later gains or losses on them are trading P&L, the arrival itself isn't.
        const v = unit === null ? null : x.amount * unit;
        if (x.kind === "deposit") totals.depositsUsd += v ?? 0;
        else totals.rewardsUsd += v ?? 0;
        if (unit === null && !isStable(x.asset)) pos(x.asset).incomplete = true;
        acquire(x.asset, x.amount, v ?? 0);
        journal.push({
          key: ref,
          kind: x.kind,
          time: x.time,
          label: x.note ? `${x.asset} · ${x.note}` : x.asset,
          asset: x.asset,
          qty: x.amount,
          price: unit,
          usd: v,
          feeUsd: 0,
          pnl: null,
          partial: false,
        });
      } else {
        const p = isStable(x.asset) ? null : pos(x.asset);
        const avg = p && p.qty > 0 ? p.cost / p.qty : (unit ?? 0);
        // Moving coins out isn't a sale: remove them at average cost (no P&L)…
        dispose(x.asset, x.amount, avg * x.amount, { time: x.time, source: "trade", ref, realize: false });
        // …but the network fee is a real cost.
        const feeUsd = isStable(x.asset) ? x.fee : x.fee * avg;
        if (x.fee > 0) {
          if (isStable(x.asset)) {
            totals.realized -= feeUsd;
          } else {
            dispose(x.asset, x.fee, 0, { time: x.time, source: "withdrawal-fee", ref, realize: true });
          }
          totals.fees += feeUsd;
        }
        const v = unit === null ? null : x.amount * unit;
        totals.withdrawalsUsd += v ?? 0;
        journal.push({
          key: ref,
          kind: "withdrawal",
          time: x.time,
          label: x.asset,
          asset: x.asset,
          qty: x.amount,
          price: unit,
          usd: v,
          feeUsd,
          pnl: x.fee > 0 ? -feeUsd : null,
          partial: false,
        });
      }
    }
  }
  journal.sort((a, b) => b.time - a.time);
  return { positions, realizations, journal, totals };
}

/** Every (asset, time) the engine will ask a price for: load these before computePnl. */
export function priceNeeds(input: {
  trades: Trade[];
  converts: Convert[];
  transfers: Transfer[];
  p2p?: P2POrder[];
}) {
  const needs: { asset: string; time: number }[] = [];
  const need = (asset: string, time: number) => {
    if (!isStable(asset)) needs.push({ asset, time });
  };
  for (const t of input.trades) {
    // Stable quotes value themselves; otherwise price the quote, with the base as a fallback.
    if (!isStable(t.quote)) {
      need(t.quote, t.time);
      need(t.base, t.time);
    }
    if (t.commission > 0 && t.commissionAsset !== t.base && t.commissionAsset !== t.quote)
      need(t.commissionAsset, t.time);
  }
  for (const c of input.converts) {
    if (!isStable(c.fromAsset) && !isStable(c.toAsset)) {
      need(c.fromAsset, c.time);
      need(c.toAsset, c.time);
    }
  }
  for (const x of input.transfers) need(x.asset, x.time);
  for (const o of input.p2p ?? []) need(o.asset, o.time);
  return needs;
}

/* --------------------------------- views ---------------------------------- */

export type Holding = {
  asset: string;
  /** Actual balance on Binance now. */
  qty: number;
  avgCost: number | null;
  price: number | null;
  value: number | null;
  /** value − cost; null when the cost basis is unknown or no price. */
  unrealized: number | null;
  unrealizedPct: number | null;
  /** The history explains less than the current balance. */
  incomplete: boolean;
};

/**
 * Current holdings from the live balance (the source of truth for amounts),
 * with average cost from the history. If the balance is larger than the
 * history explains, the extra has no known cost and the coin is flagged.
 */
export function holdingsView(
  positions: Map<string, Position>,
  balances: { asset: string; qty: number }[],
  price: (asset: string) => number | null,
): Holding[] {
  return balances
    .filter((b) => b.qty > 0)
    .map((b) => {
      const p = positions.get(b.asset);
      const stable = isStable(b.asset);
      const px = stable ? 1 : price(b.asset);
      const value = px === null ? null : b.qty * px;
      const avg = stable ? 1 : p && p.qty > 0 ? p.cost / p.qty : null;
      const explained = stable ? b.qty : (p?.qty ?? 0);
      const unexplainedUsd = Math.max(0, b.qty - explained) * (px ?? 0);
      const incomplete =
        !stable &&
        ((explained < b.qty * 0.999 && (px === null || unexplainedUsd >= DUST_USD)) ||
          (p?.incomplete ?? false));
      const cost = avg === null ? null : avg * Math.min(b.qty, explained);
      const knownValue = px === null ? null : Math.min(b.qty, explained) * px;
      const unrealized =
        stable || cost === null || knownValue === null ? (stable ? 0 : null) : knownValue - cost;
      return {
        asset: b.asset,
        qty: b.qty,
        avgCost: avg,
        price: px,
        value,
        unrealized,
        unrealizedPct: unrealized !== null && cost ? unrealized / cost : null,
        incomplete,
      };
    })
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
}

export type Stats = {
  sells: number;
  wins: number;
  winRate: number | null;
  best: Realization | null;
  worst: Realization | null;
  avgWin: number | null;
  avgLoss: number | null;
};

export function tradeStats(realizations: Realization[]): Stats {
  // One result per sale. A BNB fee leg is recorded before the sale itself: fold its P&L in,
  // but keep the sale's coin and amounts (labelling the trade "BNB" was wrong).
  const main = new Map<string, Realization>();
  const feePnl = new Map<string, number>();
  for (const r of realizations) {
    if (r.source === "withdrawal-fee") continue;
    if (r.ref.endsWith(":fee")) {
      const ref = r.ref.slice(0, -4);
      feePnl.set(ref, (feePnl.get(ref) ?? 0) + r.pnl);
    } else main.set(r.ref, r);
  }
  const list = [...main.values()].map((r) => ({ ...r, pnl: r.pnl + (feePnl.get(r.ref) ?? 0) }));
  const wins = list.filter((r) => r.pnl > 0);
  const losses = list.filter((r) => r.pnl < 0);
  const avg = (xs: Realization[]) => (xs.length ? xs.reduce((a, r) => a + r.pnl, 0) / xs.length : null);
  return {
    sells: list.length,
    wins: wins.length,
    winRate: list.length ? wins.length / list.length : null,
    best: list.reduce<Realization | null>((m, r) => (!m || r.pnl > m.pnl ? r : m), null),
    worst: list.reduce<Realization | null>((m, r) => (!m || r.pnl < m.pnl ? r : m), null),
    avgWin: avg(wins),
    avgLoss: avg(losses),
  };
}

/** Cumulative realized P&L per UTC day (for the chart). */
export function realizedByDay(
  realizations: Realization[],
): { day: string; pnl: number; cumulative: number }[] {
  const days = new Map<string, number>();
  for (const r of realizations) {
    const d = new Date(r.time).toISOString().slice(0, 10);
    days.set(d, (days.get(d) ?? 0) + r.pnl);
  }
  let cum = 0;
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, pnl]) => {
      cum += pnl;
      return { day, pnl, cumulative: cum };
    });
}

/** P&L per coin: realized from history + unrealized from holdings. */
export function perCoin(positions: Map<string, Position>, holdings: Holding[]) {
  const h = new Map(holdings.map((x) => [x.asset, x]));
  const assets = new Set([...positions.keys(), ...holdings.map((x) => x.asset)]);
  return [...assets]
    .filter((a) => !isStable(a))
    .map((asset) => {
      const p = positions.get(asset);
      const unrealized = h.get(asset)?.unrealized ?? 0;
      const realized = p?.realized ?? 0;
      return {
        asset,
        realized,
        unrealized,
        total: realized + unrealized,
        fees: p?.fees ?? 0,
        bought: p?.bought ?? 0,
        sold: p?.sold ?? 0,
        incomplete: (p?.incomplete ?? false) || (h.get(asset)?.incomplete ?? false),
      };
    })
    .sort((a, b) => b.total - a.total);
}

/* -------------------------------- breakeven -------------------------------- */

export type BreakevenRow = {
  asset: string;
  qty: number;
  price: number;
  /** Price at which this coin is back to what you paid for it (= average cost). */
  breakeven: number;
  /** Rise needed from today's price, e.g. 0.142 = +14.2% (≤ 0: already above cost). */
  move: number;
  /** Price if every holding rose by the same % needed to also win back realized losses. */
  recoverAll: number | null;
};

export type Breakeven = {
  /** What the coins you hold cost you, and what they're worth now (coins with a known cost). */
  cost: number;
  value: number;
  /** Rise across all holdings needed to get back to cost, e.g. 0.097 = +9.7%. */
  move: number;
  /** Realized loss so far (positive number), when there is one. */
  realizedLoss: number;
  /** Rise across all holdings needed to also win back realized losses (null if none). */
  moveAll: number | null;
  rows: BreakevenRow[];
  /** What "total investment" means here: money you put in (P2P/deposits), or cost + realized losses. */
  basis: "invested" | "realized";
  /** Account value to reach for the total-investment target (null when not needed). */
  target: number | null;
};

/**
 * Where your current holdings break even. Only coins with a known cost and a
 * live price count (stablecoins are cash). Null when they're not below cost.
 */
export function breakeven(
  holdings: Holding[],
  realized: number,
  /**
   * When the money you put in is known: the total-investment target becomes
   * "account worth what you put in". `otherValue` = cash and coins not in the
   * table (stablecoins, dust, Funding wallet), which count toward it as they are.
   */
  invested?: { net: number; otherValue: number } | null,
): Breakeven | null {
  const known = holdings.filter(
    (h) => !isStable(h.asset) && !h.incomplete && h.avgCost !== null && h.price !== null && h.price > 0,
  );
  const cost = known.reduce((a, h) => a + h.avgCost! * h.qty, 0);
  const value = known.reduce((a, h) => a + h.price! * h.qty, 0);
  if (value <= 0 || value >= cost) return null;
  const realizedLoss = realized < 0 ? -realized : 0;
  const target = invested
    ? invested.net - invested.otherValue
    : realizedLoss > 0
      ? cost + realizedLoss
      : null;
  const moveAll = target !== null && target > value ? target / value - 1 : null;
  // Every coin is listed: one already above its own cost still has to rise by the
  // same % for the total-investment target.
  const rows = known
    .map((h) => ({
      asset: h.asset,
      qty: h.qty,
      price: h.price!,
      breakeven: h.avgCost!,
      move: h.avgCost! / h.price! - 1,
      recoverAll: moveAll === null ? null : h.price! * (1 + moveAll),
    }))
    .sort((a, b) => b.qty * b.price - a.qty * a.price);
  return {
    cost,
    value,
    move: cost / value - 1,
    realizedLoss,
    moveAll,
    rows,
    basis: invested ? "invested" : "realized",
    target: target === null ? null : target + (invested?.otherValue ?? 0),
  };
}

/* -------------------------------- investment ------------------------------- */

export type Investment = {
  /** Money put in: P2P buys + deposits, in USD at the time. */
  inUsd: number;
  /** Money taken out: P2P sells + withdrawals, in USD at the time. */
  outUsd: number;
  net: number;
  /** The same in local currency, per currency (P2P only), e.g. { PKR: { in, out } }. */
  fiat: Record<string, { in: number; out: number }>;
  counts: { p2pBuys: number; p2pSells: number; deposits: number; withdrawals: number };
};

/** How much money you put into Binance and took out (P2P and crypto deposits/withdrawals). */
export function investment(input: { transfers: Transfer[]; p2p?: P2POrder[] }, priceAt: PriceAt): Investment {
  const usdAt = (asset: string, amount: number, t: number) =>
    isStable(asset) ? amount : (priceAt(asset, t) ?? 0) * amount;
  const inv: Investment = {
    inUsd: 0,
    outUsd: 0,
    net: 0,
    fiat: {},
    counts: { p2pBuys: 0, p2pSells: 0, deposits: 0, withdrawals: 0 },
  };
  for (const o of input.p2p ?? []) {
    const f = (inv.fiat[o.fiat] ??= { in: 0, out: 0 });
    if (o.side === "buy") {
      inv.inUsd += usdAt(o.asset, o.amount, o.time);
      f.in += o.fiatAmount;
      inv.counts.p2pBuys++;
    } else {
      inv.outUsd += usdAt(o.asset, o.amount, o.time);
      f.out += o.fiatAmount;
      inv.counts.p2pSells++;
    }
  }
  for (const x of input.transfers) {
    if (x.kind === "deposit") {
      inv.inUsd += usdAt(x.asset, x.amount, x.time);
      inv.counts.deposits++;
    } else if (x.kind === "withdrawal") {
      inv.outUsd += usdAt(x.asset, x.amount + x.fee, x.time);
      inv.counts.withdrawals++;
    }
  }
  inv.net = inv.inUsd - inv.outUsd;
  return inv;
}

/** Total value of balances (Spot + Funding) at live prices; unknown prices count as 0. */
export function accountValue(balances: Balance[], price: (asset: string) => number | null): number {
  return balances.reduce((a, b) => a + (b.free + b.locked) * (price(b.asset) ?? 0), 0);
}
