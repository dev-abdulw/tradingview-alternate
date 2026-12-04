// @vitest-environment node
import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import portfolioEdge from "./edge-handler";
import { passwordMatches, signToken, tokenFromCookieHeader, verifyToken } from "./session";

beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", "correct horse battery");
  vi.stubEnv("BINANCE_API_KEY", "k");
  vi.stubEnv("BINANCE_API_SECRET", "s");
});
afterEach(() => vi.unstubAllEnvs());

describe("dashboard session (Web Crypto, shared by Next.js and the Netlify edge function)", () => {
  it("accepts only the right password", async () => {
    expect(await passwordMatches("correct horse battery")).toBe(true);
    expect(await passwordMatches("wrong")).toBe(false);
    expect(await passwordMatches("")).toBe(false);
  });

  it("signs and verifies tokens; rejects expired, forged and missing ones", async () => {
    const exp = Date.now() + 60_000;
    const token = await signToken(exp);
    expect(await verifyToken(token)).toBe(true);
    expect(await verifyToken(token, exp + 1)).toBe(false); // expired
    expect(await verifyToken(`${exp}.forged`)).toBe(false);
    expect(await verifyToken(undefined)).toBe(false);
    vi.stubEnv("DASHBOARD_PASSWORD", "changed");
    expect(await verifyToken(token)).toBe(false); // changing the password signs everyone out
  });

  it("stays compatible with tokens made by the earlier Node crypto version", async () => {
    const exp = Date.now() + 60_000;
    const key = createHash("sha256").update("markets-portfolio-session:correct horse battery:s").digest();
    const legacy = `${exp}.${createHmac("sha256", key).update(String(exp)).digest("base64url")}`;
    expect(await signToken(exp)).toBe(legacy);
  });

  it("reads the cookie from a raw Cookie header", () => {
    expect(tokenFromCookieHeader("a=1; markets_portfolio=123.abc; b=2")).toBe("123.abc");
    expect(tokenFromCookieHeader(null)).toBeNull();
  });
});

describe("Netlify edge handler", () => {
  it("leaves login, logout and status to Next.js and refuses data without a session", async () => {
    expect(await portfolioEdge(new Request("https://x/api/portfolio/status"))).toBeUndefined();
    expect(
      await portfolioEdge(new Request("https://x/api/portfolio/login", { method: "POST" })),
    ).toBeUndefined();
    const r = await portfolioEdge(new Request("https://x/api/portfolio/balances"));
    expect(r!.status).toBe(401);
  });
});
