import { cacheLife } from "next/cache";
import type { NextRequest } from "next/server";
import { etfAssetFor, etfFlowsSchema, type EtfAsset, type EtfFlows } from "@/lib/etf-flows/etf-flows";

/**
 * Proxy for CryptoETF's daily spot-ETF flows. Keeps the API key on the server
 * and caches upstream for an hour (the data changes once per US trading day),
 * so every visitor shares one request and the free 60/min limit is never close.
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/etf-flows/[asset]">) {
  const { asset: raw } = await ctx.params;
  const asset = etfAssetFor(raw);
  if (!asset) return Response.json({ error: "No US spot ETF tracked for this asset" }, { status: 404 });
  if (!process.env.CRYPTOETF_API_KEY) {
    return Response.json({ error: "ETF flows are not configured (CRYPTOETF_API_KEY)" }, { status: 503 });
  }
  try {
    const data = await fetchFlows(asset);
    return Response.json(data, {
      headers: { "Cache-Control": "public, max-age=900, stale-while-revalidate=3600" },
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Upstream error" }, { status: 502 });
  }
}

async function fetchFlows(asset: EtfAsset): Promise<EtfFlows> {
  "use cache";
  cacheLife("hours");
  const res = await fetch(`https://api.cryptoetf.today/v1/flows/${asset.toLowerCase()}`, {
    headers: { Authorization: `Bearer ${process.env.CRYPTOETF_API_KEY ?? ""}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`ETF flows provider returned ${res.status}`);
  const parsed = etfFlowsSchema.safeParse(await res.json());
  if (!parsed.success) throw new Error("ETF flows provider returned an unexpected shape");
  return parsed.data;
}
