import { headers } from "next/headers";
import type { NextRequest } from "next/server";
import { z } from "zod";
import type { PortfolioStatus } from "@/lib/portfolio/types";
import { fail, json, portfolioData } from "@/server/portfolio/actions";
import {
  clearFailedLogins,
  endSession,
  isAuthenticated,
  loginAllowed,
  passwordMatches,
  recordFailedLogin,
  startSession,
} from "@/server/portfolio/auth";
import { missingConfig, portfolioConfig } from "@/server/portfolio/config";

/**
 * Trading dashboard API (server only). Everything except `status` and `login`
 * needs the session cookie. Data actions read Binance with the read-only key:
 *
 *   GET  status                         configured? demo? signed in?
 *   POST login {password} · POST logout
 *   GET  key                            permissions of the API key
 *   GET  balances                       current spot balances
 *   GET  trades?symbol&base&quote&fromId   up to 1000 trades (id ≥ fromId)
 *   GET  converts?start&end             ≤ 30 days
 *   GET  deposits?start&end · GET withdrawals?start&end   < 90 days
 */
async function clientId(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local";
}

export async function GET(req: NextRequest, ctx: RouteContext<"/api/portfolio/[action]">) {
  const { action } = await ctx.params;
  if (action === "status") {
    const cfg = portfolioConfig();
    const missing = missingConfig(cfg);
    const status: PortfolioStatus = {
      configured: missing.length === 0,
      demo: cfg.demo,
      authenticated: missing.length === 0 && (await isAuthenticated()),
      missing,
    };
    return json(status);
  }
  return portfolioData(action, Object.fromEntries(req.nextUrl.searchParams), await isAuthenticated());
}

export async function POST(req: NextRequest, ctx: RouteContext<"/api/portfolio/[action]">) {
  const { action } = await ctx.params;
  if (action === "logout") {
    await endSession();
    return json({ ok: true });
  }
  if (action !== "login") return fail(404, "Unknown action");
  const cfg = portfolioConfig();
  const missing = missingConfig(cfg);
  if (missing.length) return fail(503, `Not configured: set ${missing.join(", ")} on the server.`);
  const client = await clientId();
  const allowed = loginAllowed(client);
  if (!allowed.ok)
    return fail(429, `Too many attempts. Try again in ${Math.ceil(allowed.retryAfterSec / 60)} min.`, {
      retryAfter: allowed.retryAfterSec,
    });
  const body = z
    .object({ password: z.string().min(1).max(200) })
    .safeParse(await req.json().catch(() => null));
  if (!body.success || !(await passwordMatches(body.data.password))) {
    recordFailedLogin(client);
    return fail(401, "Wrong password.");
  }
  clearFailedLogins(client);
  await startSession();
  return json({ ok: true });
}
