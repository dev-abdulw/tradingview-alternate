# Deploying Markets

Markets is a Next.js app. Pages prerender to static HTML. Market data is fetched **from the user's browser**, straight from public endpoints: Binance spot and futures, CoinGecko market caps, and the alternative.me Fear & Greed index. There's no database.

The one exception is **spot ETF flows**. That provider needs an API key, so a small server route (`/api/etf-flows/[asset]`) calls it with the key and caches the result for an hour. The key is read from the environment at runtime and never reaches the browser. It isn't in the repo either: `.env*` files are git-ignored, so **each environment needs the key set separately** (`.env.local` on your machine, the host's environment settings in production).

## Vercel (recommended)

1. Push the repo to GitHub (already done: `dev-abdulw/tradingview-alternate`).
2. In Vercel, choose **Add New → Project**, import the repo and keep the detected **Next.js** preset.
   - Install command: `pnpm install`
   - Build command: `pnpm build`
   - Node.js version: **22.x** (Project Settings → General)
3. Add the environment variables (Project Settings → Environment Variables; tick Production and Preview):

   | Name                   | Value                                                           | Why                                                                                      |
   | ---------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
   | `NEXT_PUBLIC_SITE_URL` | `https://your-domain.com`                                       | Absolute URLs for Open Graph images, the sitemap and robots.txt                          |
   | `CRYPTOETF_API_KEY`    | your key from [cryptoetf.today](https://cryptoetf.today/en/api) | Spot ETF flows. Server-only (no `NEXT_PUBLIC_` prefix), so it never ships to the browser |

   Without `CRYPTOETF_API_KEY`, the rest of the app works normally; the ETF card shows "ETF flows are not configured". After adding or changing a variable, redeploy.

4. Deploy. Every push to `main` deploys to production, and every PR gets a preview URL.

### Region note

Binance blocks some regions, including US cloud regions such as Vercel's default `iad1`. That **doesn't affect Markets**: every Binance request comes from the user's browser in the user's region. The only server-side request goes to the ETF flows provider, which works from any region. Nothing needs to change in Vercel's region settings.

## Any static host (Netlify, Cloudflare Pages, Nginx, S3)

```bash
pnpm install
pnpm build
pnpm start   # or serve the Next.js build with any Node host
```

Pages are static, but the app uses the Next.js server for the ETF flows route and generated assets (OG image, icons), so it needs a Node host, not plain file hosting. Run `pnpm start` on any Node 22 host with `CRYPTOETF_API_KEY` set in its environment, or use the host's Next.js adapter (Netlify and Cloudflare both provide one) and set the variable in its dashboard.

## Pre-deploy checklist

```bash
pnpm check   # typecheck + lint + WCAG contrast + unit tests
pnpm e2e     # Playwright against a production build (needs network: live Binance data)
```

Measured locally on the production build:

| Lighthouse | Performance                      | Accessibility | Best practices | SEO |
| ---------- | -------------------------------- | ------------- | -------------- | --- |
| Desktop    | 99                               | 100           | 100            | 100 |
| Mobile     | 100 (typical; 90 worst observed) | 100           | 100            | 100 |

## Content-Security-Policy (optional hardening)

If you add a CSP header, allow the hosts the browser connects to:

```
connect-src 'self'
  https://data-api.binance.vision wss://data-stream.binance.vision
  https://fapi.binance.com wss://fstream.binance.com
  https://api.coingecko.com https://api.alternative.me;
```

Futures hosts are used read-only for Signals (positioning, funding) and Sectors (Binance's sector tags), even though only spot pairs are listed. The ETF flows provider is called by the server, so it isn't needed here.

## Accounts later (Supabase)

Accounts are intentionally not enabled yet. Watchlists, drawings, alerts and settings live in the browser (with export/import under Settings → Your data). The persistence layer is already behind interfaces (`WatchlistRepository`, `CollectionRepository`, `KeyValueStore`), so adding Supabase means implementing those three and adding two env vars (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`). The UI doesn't change.
