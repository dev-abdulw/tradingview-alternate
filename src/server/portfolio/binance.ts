import "server-only";
import { createHmac } from "node:crypto";
import { z } from "zod";
import type {
  Balance,
  Convert,
  KeyStatus,
  P2POrder,
  Trade,
  Transfer,
  UsedWeight,
} from "@/lib/portfolio/types";
import { portfolioConfig } from "./config";

/**
 * Read-only Binance client. Requests are signed here (HMAC-SHA256 of the query
 * string with the API secret) and only these GET endpoints can be called;
 * there's no generic proxy and nothing that can trade or withdraw.
 */
const ALLOWED = new Set([
  "/api/v3/account",
  "/api/v3/myTrades",
  "/sapi/v1/account/apiRestrictions",
  "/sapi/v1/convert/tradeFlow",
  "/sapi/v1/capital/deposit/hisrec",
  "/sapi/v1/capital/withdraw/history",
  "/sapi/v1/asset/dribblet",
  "/sapi/v1/asset/assetDividend",
  "/sapi/v1/c2c/orderMatch/listUserOrderHistory",
  "/sapi/v1/asset/get-funding-asset",
]);
/** Read-only endpoints that Binance happens to define as POST (still nothing that can move funds). */
const POST_READS = new Set(["/sapi/v1/asset/get-funding-asset"]);

export class BinanceAccountError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "BinanceAccountError";
  }
}

let clockOffset = 0;

async function syncClock(base: string) {
  const res = await fetch(`${base}/api/v3/time`, { signal: AbortSignal.timeout(8_000) });
  const { serverTime } = (await res.json()) as { serverTime: number };
  clockOffset = serverTime - Date.now();
}

const num = z.union([z.string(), z.number()]).transform(Number);

async function signedGet<T>(
  path: string,
  params: Record<string, string | number | undefined>,
  schema: z.ZodType<T>,
  retried = false,
): Promise<{ data: T; weight: UsedWeight }> {
  if (!ALLOWED.has(path)) throw new BinanceAccountError("Endpoint not allowed", 400);
  const c = portfolioConfig();
  if (!c.apiKey || !c.apiSecret) throw new BinanceAccountError("Binance API key is not configured", 503);

  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  q.set("recvWindow", "10000");
  q.set("timestamp", String(Date.now() + clockOffset));
  const signature = createHmac("sha256", c.apiSecret).update(q.toString()).digest("hex");
  const res = await fetch(`${c.apiBase}${path}?${q.toString()}&signature=${signature}`, {
    method: POST_READS.has(path) ? "POST" : "GET",
    headers: { "X-MBX-APIKEY": c.apiKey },
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const weight: UsedWeight = {
    ip: Number(res.headers.get("x-mbx-used-weight-1m")) || null,
    uid: Number(res.headers.get("x-sapi-used-uid-weight-1m")) || null,
  };
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code = typeof body === "object" && body && "code" in body ? Number(body.code) : undefined;
    const msg = typeof body === "object" && body && "msg" in body ? String(body.msg) : `HTTP ${res.status}`;
    if (code === -1021 && !retried) {
      await syncClock(c.apiBase); // our clock drifted from Binance's: resync once and retry
      return signedGet(path, params, schema, true);
    }
    throw toFriendlyError(res.status, code, msg, Number(res.headers.get("retry-after")) || undefined);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BinanceAccountError(`Unexpected response from Binance for ${path}`, 502);
  return { data: parsed.data, weight };
}

function toFriendlyError(status: number, code: number | undefined, msg: string, retryAfter?: number) {
  if (status === 451 || /restricted location|eligibility/i.test(msg))
    return new BinanceAccountError(
      "Binance refuses requests from this server's location (it blocks US data centers). Run the dashboard locally or deploy the server in a non-US region.",
      451,
      code,
    );
  if (status === 429 || status === 418)
    return new BinanceAccountError(
      "Binance rate limit reached — waiting before retrying.",
      429,
      code,
      retryAfter ?? 60,
    );
  if (code === -2015 || code === -2014 || code === -1022 || status === 401)
    return new BinanceAccountError(
      "Binance rejected the API key. Check BINANCE_API_KEY / BINANCE_API_SECRET, that “Enable Reading” is on, and the key's IP restriction (if any) includes this server.",
      401,
      code,
    );
  if (code === -1121) return new BinanceAccountError("Unknown symbol", 400, code);
  return new BinanceAccountError(`Binance error: ${msg}`, status >= 500 ? 502 : 400, code);
}

/* ------------------------------- endpoints -------------------------------- */

export async function keyStatus(): Promise<{ data: KeyStatus; weight: UsedWeight }> {
  const r = await signedGet(
    "/sapi/v1/account/apiRestrictions",
    {},
    z.looseObject({
      ipRestrict: z.boolean(),
      enableReading: z.boolean(),
      enableWithdrawals: z.boolean(),
      enableSpotAndMarginTrading: z.boolean(),
      enableMargin: z.boolean().optional(),
      enableFutures: z.boolean().optional(),
      enableInternalTransfer: z.boolean().optional(),
      permitsUniversalTransfer: z.boolean().optional(),
    }),
  );
  const d = r.data;
  const canTrade = d.enableSpotAndMarginTrading || !!d.enableMargin || !!d.enableFutures;
  const canWithdraw = d.enableWithdrawals || !!d.enableInternalTransfer || !!d.permitsUniversalTransfer;
  return {
    data: {
      readOnly: d.enableReading && !canTrade && !canWithdraw,
      canTrade,
      canWithdraw,
      ipRestricted: d.ipRestrict,
    },
    weight: r.weight,
  };
}

/** Refuse to use a key that could trade or move money: this app only ever reads. */
export async function assertReadOnly(): Promise<void> {
  const { data } = await keyStatus();
  if (!data.readOnly)
    throw new BinanceAccountError(
      `For safety the dashboard only accepts a read-only key, but this one can ${[
        data.canTrade && "trade",
        data.canWithdraw && "withdraw or transfer",
      ]
        .filter(Boolean)
        .join(" and ")}. Create a new key with only “Enable Reading” ticked.`,
      403,
    );
}

export async function balances(): Promise<{ data: Balance[]; weight: UsedWeight }> {
  const r = await signedGet(
    "/api/v3/account",
    { omitZeroBalances: "true" },
    z.looseObject({ balances: z.array(z.object({ asset: z.string(), free: num, locked: num })) }),
  );
  return { data: r.data.balances.filter((b) => b.free + b.locked > 0), weight: r.weight };
}

const rawTrade = z.object({
  symbol: z.string(),
  id: z.number(),
  price: num,
  qty: num,
  quoteQty: num,
  commission: num,
  commissionAsset: z.string(),
  time: z.number(),
  isBuyer: z.boolean(),
});

/** Up to 1000 trades for one symbol with id ≥ fromId. `base`/`quote` come from the caller's symbol list. */
export async function myTrades(
  symbol: string,
  base: string,
  quote: string,
  fromId: number,
): Promise<{ data: Trade[]; weight: UsedWeight }> {
  const r = await signedGet("/api/v3/myTrades", { symbol, fromId, limit: 1000 }, z.array(rawTrade));
  return { data: r.data.map((t) => ({ ...t, base, quote })), weight: r.weight };
}

export async function converts(start: number, end: number): Promise<{ data: Convert[]; weight: UsedWeight }> {
  const r = await signedGet(
    "/sapi/v1/convert/tradeFlow",
    { startTime: start, endTime: end, limit: 1000 },
    z.looseObject({
      list: z.array(
        z.looseObject({
          orderId: z.union([z.number(), z.string()]).transform(String),
          orderStatus: z.string(),
          fromAsset: z.string(),
          fromAmount: num,
          toAsset: z.string(),
          toAmount: num,
          createTime: z.number(),
        }),
      ),
    }),
  );
  return {
    data: r.data.list
      .filter((x) => x.orderStatus === "SUCCESS")
      .map((x) => ({
        orderId: x.orderId,
        fromAsset: x.fromAsset,
        fromAmount: x.fromAmount,
        toAsset: x.toAsset,
        toAmount: x.toAmount,
        time: x.createTime,
      })),
    weight: r.weight,
  };
}

export async function deposits(
  start: number,
  end: number,
): Promise<{ data: Transfer[]; weight: UsedWeight }> {
  const r = await signedGet(
    "/sapi/v1/capital/deposit/hisrec",
    { startTime: start, endTime: end, limit: 1000 },
    z.array(
      z.looseObject({
        id: z.union([z.string(), z.number()]).transform(String),
        coin: z.string(),
        amount: num,
        status: z.number(),
        insertTime: z.number(),
      }),
    ),
  );
  return {
    // 1 = success, 6 = credited but can't withdraw yet: both are in the account.
    data: r.data
      .filter((d) => d.status === 1 || d.status === 6)
      .map((d) => ({
        id: d.id,
        kind: "deposit",
        asset: d.coin,
        amount: d.amount,
        fee: 0,
        time: d.insertTime,
      })),
    weight: r.weight,
  };
}

export async function withdrawals(
  start: number,
  end: number,
): Promise<{ data: Transfer[]; weight: UsedWeight }> {
  const r = await signedGet(
    "/sapi/v1/capital/withdraw/history",
    { startTime: start, endTime: end, limit: 1000 },
    z.array(
      z.looseObject({
        id: z.string(),
        coin: z.string(),
        amount: num,
        transactionFee: num,
        status: z.number(),
        applyTime: z.string(),
      }),
    ),
  );
  return {
    // 6 = completed. applyTime is "YYYY-MM-DD HH:mm:ss" in UTC.
    data: r.data
      .filter((w) => w.status === 6)
      .map((w) => ({
        id: w.id,
        kind: "withdrawal",
        asset: w.coin,
        amount: w.amount,
        fee: w.transactionFee,
        time: Date.parse(`${w.applyTime.replace(" ", "T")}Z`),
      })),
    weight: r.weight,
  };
}

/**
 * "Convert small balances" history (dust log). Each detail is a swap of a small
 * balance into BNB (or, for newer conversions, USDT), modelled as a Convert.
 */
export async function dustLog(start: number, end: number): Promise<{ data: Convert[]; weight: UsedWeight }> {
  const r = await signedGet(
    "/sapi/v1/asset/dribblet",
    { startTime: start, endTime: end },
    z.looseObject({
      userAssetDribblets: z
        .array(
          z.looseObject({
            userAssetDribbletDetails: z.array(
              z.looseObject({
                transId: z.union([z.number(), z.string()]).transform(String),
                fromAsset: z.string(),
                amount: num,
                transferedAmount: num,
                operateTime: z.number(),
                // Newer conversions can target USDT; older records have no field (always BNB).
                targetAsset: z.string().optional(),
              }),
            ),
          }),
        )
        .default([]),
    }),
  );
  return {
    data: r.data.userAssetDribblets.flatMap((d) =>
      d.userAssetDribbletDetails.map((x) => ({
        orderId: `dust-${x.transId}-${x.fromAsset}`,
        fromAsset: x.fromAsset,
        fromAmount: x.amount,
        toAsset: x.targetAsset || "BNB",
        toAmount: x.transferedAmount,
        time: x.operateTime,
      })),
    ),
    weight: r.weight,
  };
}

/** Coins credited by Binance: airdrops, distributions, Earn/Launchpool rewards… (≤ 180-day windows). */
export async function dividends(
  start: number,
  end: number,
): Promise<{ data: Transfer[]; weight: UsedWeight }> {
  const r = await signedGet(
    "/sapi/v1/asset/assetDividend",
    { startTime: start, endTime: end, limit: 500 },
    z.looseObject({
      rows: z
        .array(
          z.looseObject({
            id: z.union([z.number(), z.string()]).transform(String),
            tranId: z.union([z.number(), z.string()]).optional(),
            asset: z.string(),
            amount: num,
            divTime: z.number(),
            enInfo: z.string().optional(),
          }),
        )
        .default([]),
    }),
  );
  return {
    data: r.data.rows
      .filter((x) => x.amount > 0)
      .map((x) => ({
        id: `div-${x.id}`,
        kind: "reward" as const,
        asset: x.asset,
        amount: x.amount,
        fee: 0,
        time: x.divTime,
        ...(x.enInfo ? { note: x.enInfo } : {}),
      })),
    weight: r.weight,
  };
}

/** P2P orders (how money usually enters: buying USDT with local currency). Up to 30-day windows, paged. */
export async function p2pOrders(
  side: "BUY" | "SELL",
  start: number,
  end: number,
): Promise<{ data: P2POrder[]; weight: UsedWeight }> {
  const out: P2POrder[] = [];
  let weight: UsedWeight = { ip: null, uid: null };
  for (let page = 1; page <= 20; page++) {
    const r = await signedGet(
      "/sapi/v1/c2c/orderMatch/listUserOrderHistory",
      { tradeType: side, startTimestamp: start, endTimestamp: end, page, rows: 100 },
      z.looseObject({
        data: z
          .array(
            z.looseObject({
              orderNumber: z.union([z.string(), z.number()]).transform(String),
              tradeType: z.string(),
              asset: z.string(),
              fiat: z.string(),
              amount: num,
              totalPrice: num,
              orderStatus: z.string(),
              createTime: z.number(),
            }),
          )
          .nullish()
          .transform((x) => x ?? []),
      }),
    );
    weight = r.weight;
    for (const o of r.data.data)
      if (o.orderStatus === "COMPLETED")
        out.push({
          id: o.orderNumber,
          side: side === "BUY" ? "buy" : "sell",
          asset: o.asset,
          amount: o.amount,
          fiat: o.fiat,
          fiatAmount: o.totalPrice,
          time: o.createTime,
        });
    if (r.data.data.length < 100) break;
  }
  return { data: out, weight };
}

/** Funding wallet balances (P2P coins usually land here, not in Spot). */
export async function fundingBalances(): Promise<{ data: Balance[]; weight: UsedWeight }> {
  const r = await signedGet(
    "/sapi/v1/asset/get-funding-asset",
    {},
    z.array(z.looseObject({ asset: z.string(), free: num, locked: num, freeze: num.optional() })),
  );
  return {
    data: r.data
      .map((b) => ({ asset: b.asset, free: b.free, locked: b.locked + (b.freeze ?? 0) }))
      .filter((b) => b.free + b.locked > 0),
    weight: r.weight,
  };
}
