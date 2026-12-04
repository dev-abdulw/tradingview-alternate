import "server-only";
import { z } from "zod";
import type { UsedWeight } from "@/lib/portfolio/types";
import * as binance from "./binance";
import { BinanceAccountError } from "./binance";
import { missingConfig, portfolioConfig } from "./config";
import { demoSource } from "./demo";

const DAY = 86_400_000;
export const json = (data: unknown, init?: ResponseInit) =>
  Response.json(data, { ...init, headers: { "Cache-Control": "no-store", ...init?.headers } });
export const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  json({ error, ...extra }, { status });

// Binance lists some coins with non-Latin names (e.g. Chinese): allow letters and digits of any script.
const sym = z.string().regex(/^[\p{Lu}\p{Lo}\p{Nd}]{2,30}$/u);
const asset = z.string().regex(/^[\p{Lu}\p{Lo}\p{Nd}]{1,20}$/u);
const ms = z.coerce.number().int().min(1_262_304_000_000).max(4_102_444_800_000); // 2010…2100
const tradesQuery = z.object({
  symbol: sym,
  base: asset,
  quote: asset,
  fromId: z.coerce.number().int().min(0),
});
const rangeQuery = (maxDays: number) =>
  z
    .object({ start: ms, end: ms })
    .refine((q) => q.end > q.start && q.end - q.start < maxDays * DAY, `Range must be under ${maxDays} days`);

/** The read-only check is cheap but not free: remember a pass for 10 minutes per server instance. */
let readOnlyCheckedAt = 0;

/**
 * Data actions (everything that reads Binance), shared by the Next.js route and
 * the Netlify Edge Function. Callers resolve the session themselves and pass
 * whether it's valid.
 */
export async function portfolioData(
  action: string,
  params: Record<string, string>,
  authenticated: boolean,
): Promise<Response> {
  const cfg = portfolioConfig();
  const missing = missingConfig(cfg);
  if (missing.length) return fail(503, `Not configured: set ${missing.join(", ")} on the server.`);
  if (!authenticated) return fail(401, "Sign in to view your portfolio.");
  try {
    if (cfg.demo) return await demoAction(action, params);
    if (action === "key") return withWeight(await binance.keyStatus());
    if (Date.now() - readOnlyCheckedAt > 10 * 60_000) {
      await binance.assertReadOnly();
      readOnlyCheckedAt = Date.now();
    }
    switch (action) {
      case "balances":
        return withWeight(await binance.balances());
      case "trades": {
        const q = tradesQuery.safeParse(params);
        if (!q.success) return fail(400, "Invalid trades query");
        return withWeight(await binance.myTrades(q.data.symbol, q.data.base, q.data.quote, q.data.fromId));
      }
      case "converts": {
        const q = rangeQuery(30).safeParse(params);
        if (!q.success) return fail(400, q.error.issues[0]?.message ?? "Invalid range");
        return withWeight(await binance.converts(q.data.start, q.data.end));
      }
      case "deposits":
      case "withdrawals": {
        const q = rangeQuery(90).safeParse(params);
        if (!q.success) return fail(400, q.error.issues[0]?.message ?? "Invalid range");
        const fn = action === "deposits" ? binance.deposits : binance.withdrawals;
        return withWeight(await fn(q.data.start, q.data.end));
      }
      case "dust": {
        const q = rangeQuery(100).safeParse(params);
        if (!q.success) return fail(400, q.error.issues[0]?.message ?? "Invalid range");
        return withWeight(await binance.dustLog(q.data.start, q.data.end));
      }
      case "rewards": {
        const q = rangeQuery(180).safeParse(params);
        if (!q.success) return fail(400, q.error.issues[0]?.message ?? "Invalid range");
        return withWeight(await binance.dividends(q.data.start, q.data.end));
      }
      case "p2p": {
        const q = rangeQuery(31).safeParse(params);
        const side = params.side === "SELL" ? "SELL" : params.side === "BUY" ? "BUY" : null;
        if (!q.success || !side) return fail(400, "Invalid P2P query");
        return withWeight(await binance.p2pOrders(side, q.data.start, q.data.end));
      }
      case "funding":
        return withWeight(await binance.fundingBalances());
      default:
        return fail(404, "Unknown action");
    }
  } catch (e) {
    if (e instanceof BinanceAccountError)
      return fail(e.status, e.message, e.retryAfterSec ? { retryAfter: e.retryAfterSec } : {});
    return fail(502, "Couldn’t reach Binance. Try again in a moment.");
  }
}

function withWeight<T>(r: { data: T; weight: UsedWeight }) {
  return json({ data: r.data, weight: r.weight });
}

const NO_WEIGHT: UsedWeight = { ip: null, uid: null };

async function demoAction(action: string, params: Record<string, string>) {
  switch (action) {
    case "key":
      return json({
        data: { readOnly: true, canTrade: false, canWithdraw: false, ipRestricted: false },
        weight: NO_WEIGHT,
      });
    case "balances":
      return json({ data: await demoSource.balances(), weight: NO_WEIGHT });
    case "trades": {
      const q = tradesQuery.safeParse(params);
      if (!q.success) return fail(400, "Invalid trades query");
      return json({ data: await demoSource.trades(q.data.symbol, q.data.fromId), weight: NO_WEIGHT });
    }
    case "converts": {
      const q = rangeQuery(30).safeParse(params);
      if (!q.success) return fail(400, "Invalid range");
      return json({ data: await demoSource.converts(q.data.start, q.data.end), weight: NO_WEIGHT });
    }
    case "deposits":
    case "withdrawals": {
      const q = rangeQuery(90).safeParse(params);
      if (!q.success) return fail(400, "Invalid range");
      const kind = action === "deposits" ? "deposit" : "withdrawal";
      return json({ data: await demoSource.transfers(kind, q.data.start, q.data.end), weight: NO_WEIGHT });
    }
    case "dust":
    case "rewards":
    case "p2p":
    case "funding":
      return json({ data: [], weight: NO_WEIGHT });
    default:
      return fail(404, "Unknown action");
  }
}
