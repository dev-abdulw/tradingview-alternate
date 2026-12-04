import "server-only";
import { portfolioData } from "./actions";
import { tokenFromCookieHeader, verifyToken } from "./session";

/**
 * Netlify Edge Function for the portfolio's Binance requests.
 *
 * Netlify's regular functions run in the US (Ohio on the free plan), and Binance
 * refuses US servers. Edge Functions run at the Netlify location nearest the
 * visitor instead, so the same read-only requests are accepted. This handles
 * only the data actions; login, logout and status (no Binance calls) continue
 * to the Next.js route. Bundled by `pnpm build:edge` into
 * netlify/edge-functions/portfolio-data.js.
 */
const NEXT_HANDLES = new Set(["status", "login", "logout"]);

export default async function portfolioEdge(request: Request): Promise<Response | undefined> {
  const url = new URL(request.url);
  const action = url.pathname.replace(/\/+$/, "").split("/").pop() ?? "";
  // Returning nothing lets the request continue to Next.js.
  if (request.method !== "GET" || NEXT_HANDLES.has(action)) return undefined;
  const authenticated = await verifyToken(tokenFromCookieHeader(request.headers.get("cookie")));
  return portfolioData(action, Object.fromEntries(url.searchParams), authenticated);
}
