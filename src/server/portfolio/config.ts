import "server-only";

/**
 * Server-only settings for the trading dashboard. Nothing here ever reaches the
 * browser: none of these use the NEXT_PUBLIC_ prefix.
 *
 *   DASHBOARD_PASSWORD   passphrase that unlocks the dashboard (required)
 *   BINANCE_API_KEY      read-only Binance API key
 *   BINANCE_API_SECRET   its secret
 *   BINANCE_API_BASE     optional, default https://api.binance.com (api1–api4 also work)
 *   PORTFOLIO_DEMO=1     serve built-in demo data instead of a real account
 */
export type PortfolioConfig = {
  password: string | null;
  apiKey: string | null;
  apiSecret: string | null;
  apiBase: string;
  demo: boolean;
};

/** Node (process.env) or a Netlify Edge Function (Netlify.env, Deno), whichever is running. */
function readEnv(key: string): string | undefined {
  const g = globalThis as unknown as {
    Netlify?: { env?: { get(k: string): string | undefined } };
    process?: { env?: Record<string, string | undefined> };
  };
  return g.Netlify?.env?.get(key) ?? g.process?.env?.[key];
}

export function portfolioConfig(): PortfolioConfig {
  const env = (k: string) => {
    const v = readEnv(k)?.trim();
    return v ? v : null;
  };
  const base = env("BINANCE_API_BASE") ?? "https://api.binance.com";
  return {
    password: env("DASHBOARD_PASSWORD"),
    apiKey: env("BINANCE_API_KEY"),
    apiSecret: env("BINANCE_API_SECRET"),
    // Only Binance hosts: the base can't be pointed at another server with our signature.
    apiBase: /^https:\/\/api[1-4]?\.binance\.com$/.test(base) ? base : "https://api.binance.com",
    demo: env("PORTFOLIO_DEMO") === "1",
  };
}

/** What still needs setting before the dashboard can work (names only, never values). */
export function missingConfig(c: PortfolioConfig): string[] {
  const missing: string[] = [];
  if (!c.password) missing.push("DASHBOARD_PASSWORD");
  if (!c.demo) {
    if (!c.apiKey) missing.push("BINANCE_API_KEY");
    if (!c.apiSecret) missing.push("BINANCE_API_SECRET");
  }
  return missing;
}
