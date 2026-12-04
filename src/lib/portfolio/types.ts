/**
 * Normalized account history, shared by the server routes (which produce it from
 * Binance) and the browser (which caches it and computes P&L). Amounts are
 * numbers; times are ms since epoch (UTC).
 */
import { z } from "zod";

export const tradeSchema = z.object({
  /** Binance trade id (unique per symbol). */
  id: z.number(),
  symbol: z.string(),
  base: z.string(),
  quote: z.string(),
  isBuyer: z.boolean(),
  price: z.number(),
  qty: z.number(),
  quoteQty: z.number(),
  commission: z.number(),
  commissionAsset: z.string(),
  time: z.number(),
});
export type Trade = z.infer<typeof tradeSchema>;

export const convertSchema = z.object({
  orderId: z.string(),
  fromAsset: z.string(),
  fromAmount: z.number(),
  toAsset: z.string(),
  toAmount: z.number(),
  time: z.number(),
});
export type Convert = z.infer<typeof convertSchema>;

export const transferSchema = z.object({
  id: z.string(),
  /** reward = coins credited by Binance (airdrops, distributions, Earn rewards). */
  kind: z.enum(["deposit", "withdrawal", "reward"]),
  asset: z.string(),
  amount: z.number(),
  /** Network fee paid on a withdrawal (in `asset`), 0 for deposits. */
  fee: z.number(),
  time: z.number(),
  /** What it was, for rewards (e.g. "BNB Vault Rewards"). */
  note: z.string().optional(),
});
export type Transfer = z.infer<typeof transferSchema>;

/** A completed P2P order: money in (buy crypto with local currency) or out (sell for it). */
export const p2pOrderSchema = z.object({
  id: z.string(),
  side: z.enum(["buy", "sell"]),
  asset: z.string(),
  amount: z.number(),
  /** Local currency code, e.g. "PKR", and the amount paid / received in it. */
  fiat: z.string(),
  fiatAmount: z.number(),
  time: z.number(),
});
export type P2POrder = z.infer<typeof p2pOrderSchema>;

export const balanceSchema = z.object({ asset: z.string(), free: z.number(), locked: z.number() });
export type Balance = z.infer<typeof balanceSchema>;

export const keyStatusSchema = z.object({
  readOnly: z.boolean(),
  canTrade: z.boolean(),
  canWithdraw: z.boolean(),
  ipRestricted: z.boolean(),
});
export type KeyStatus = z.infer<typeof keyStatusSchema>;

export const statusSchema = z.object({
  /** Password, key and secret are all set on the server. */
  configured: z.boolean(),
  /** Serving built-in demo data instead of a real account. */
  demo: z.boolean(),
  authenticated: z.boolean(),
  /** What's missing, when not configured. */
  missing: z.array(z.string()),
});
export type PortfolioStatus = z.infer<typeof statusSchema>;

/** Every portfolio API response carries the weight Binance reports, so the client can pace itself. */
export const weightSchema = z.object({ ip: z.number().nullable(), uid: z.number().nullable() });
export type UsedWeight = z.infer<typeof weightSchema>;

/** Coins treated as cash worth $1 (their own P&L isn't tracked). */
export const USD_STABLES = new Set(["USDT", "USDC", "FDUSD", "BUSD", "TUSD", "USDP", "DAI", "USD"]);
export const isStable = (asset: string) => USD_STABLES.has(asset);
