import "server-only";
import { portfolioConfig } from "./config";

/**
 * Session tokens and password checks with the Web Crypto API, so the same code
 * runs in Node (Next.js routes) and in Netlify Edge Functions (Deno).
 *
 * A token is "<expiry>.<base64url HMAC-SHA256(expiry)>", signed with a key
 * derived from DASHBOARD_PASSWORD (+ the API secret): changing the password
 * signs everyone out.
 */
export const SESSION_COOKIE = "markets_portfolio";
export const SESSION_DAYS = 30;
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60_000;

const enc = new TextEncoder();

async function sha256(s: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}

async function hmac(key: Uint8Array<ArrayBuffer>, message: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(message)));
}

/** HMAC-SHA256 as lowercase hex (Binance request signatures). */
export async function hmacHex(secret: string, message: string): Promise<string> {
  const bytes = await hmac(enc.encode(secret), message);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Constant-time comparison (length is not secret here: both sides are fixed-size digests). */
function equal(a: Uint8Array | string, b: Uint8Array | string): boolean {
  const x = typeof a === "string" ? enc.encode(a) : a;
  const y = typeof b === "string" ? enc.encode(b) : b;
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

async function signingKey(): Promise<Uint8Array<ArrayBuffer> | null> {
  const c = portfolioConfig();
  if (!c.password) return null;
  return sha256(`markets-portfolio-session:${c.password}:${c.apiSecret ?? ""}`);
}

export async function signToken(exp: number): Promise<string> {
  const key = await signingKey();
  if (!key) throw new Error("DASHBOARD_PASSWORD is not set");
  return `${exp}.${base64url(await hmac(key, String(exp)))}`;
}

export async function verifyToken(token: string | undefined | null, now = Date.now()): Promise<boolean> {
  const key = await signingKey();
  if (!key || !token) return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < now || !sig) return false;
  return equal(base64url(await hmac(key, String(exp))), sig);
}

/** Reads the session cookie from a raw Cookie header (for runtimes without next/headers). */
export function tokenFromCookieHeader(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) return decodeURIComponent(v.join("="));
  }
  return null;
}

/** Constant-time password check. */
export async function passwordMatches(input: string): Promise<boolean> {
  const pw = portfolioConfig().password;
  if (!pw) return false;
  return equal(await sha256(input), await sha256(pw));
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
