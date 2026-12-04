import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { portfolioConfig } from "./config";

/**
 * Password lock for the dashboard. A successful login sets an HttpOnly cookie
 * holding "<expiry>.<HMAC(expiry)>", signed with a key derived from the
 * password, so changing DASHBOARD_PASSWORD signs everyone out. The cookie is
 * scoped to /api/portfolio and never readable by page scripts.
 */
export const SESSION_COOKIE = "markets_portfolio";
const SESSION_DAYS = 30;
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60_000;

const sha256 = (s: string) => createHash("sha256").update(s).digest();

function signingKey(): Buffer | null {
  const c = portfolioConfig();
  if (!c.password) return null;
  return sha256(`markets-portfolio-session:${c.password}:${c.apiSecret ?? ""}`);
}

function sign(exp: number, key: Buffer) {
  return createHmac("sha256", key).update(String(exp)).digest("base64url");
}

export function verifyToken(token: string | undefined, now = Date.now()): boolean {
  const key = signingKey();
  if (!key || !token) return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < now || !sig) return false;
  const expected = Buffer.from(sign(exp, key));
  const got = Buffer.from(sig);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export async function isAuthenticated(): Promise<boolean> {
  return verifyToken((await cookies()).get(SESSION_COOKIE)?.value);
}

/** Constant-time password check. */
export function passwordMatches(input: string): boolean {
  const pw = portfolioConfig().password;
  if (!pw) return false;
  return timingSafeEqual(sha256(input), sha256(pw));
}

/* Brute-force guard: a few attempts per client per 15 minutes (per server instance). */
const attempts = new Map<string, { count: number; resetAt: number }>();

export function loginAllowed(client: string, now = Date.now()): { ok: boolean; retryAfterSec: number } {
  const a = attempts.get(client);
  if (!a || a.resetAt < now) return { ok: true, retryAfterSec: 0 };
  return a.count < MAX_ATTEMPTS
    ? { ok: true, retryAfterSec: 0 }
    : { ok: false, retryAfterSec: Math.ceil((a.resetAt - now) / 1000) };
}

export function recordFailedLogin(client: string, now = Date.now()) {
  const a = attempts.get(client);
  if (!a || a.resetAt < now) attempts.set(client, { count: 1, resetAt: now + WINDOW_MS });
  else a.count++;
  if (attempts.size > 10_000) attempts.clear(); // bound memory
}

export function clearFailedLogins(client: string) {
  attempts.delete(client);
}

export async function startSession() {
  const key = signingKey();
  if (!key) throw new Error("DASHBOARD_PASSWORD is not set");
  const exp = Date.now() + SESSION_DAYS * 86_400_000;
  (await cookies()).set(SESSION_COOKIE, `${exp}.${sign(exp, key)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/portfolio",
    maxAge: SESSION_DAYS * 86_400,
  });
}

export async function endSession() {
  (await cookies()).delete({ name: SESSION_COOKIE, path: "/api/portfolio" });
}
