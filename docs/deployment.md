# Deploying Markets

Markets is a Next.js app. Pages prerender to static HTML. Market data is fetched **from the user's browser**, straight from public endpoints: Binance spot and futures, CoinGecko market caps, and the alternative.me Fear & Greed index. There's no database.

There are two exceptions. **Spot ETF flows**: that provider needs an API key, so a small server route (`/api/etf-flows/[asset]`) calls it with the key and caches the result for an hour. The key is read from the environment at runtime and never reaches the browser. It isn't in the repo either: `.env*` files are git-ignored, so **each environment needs the key set separately** (`.env.local` on your machine, the host's environment settings in production). **The trading dashboard** (`/portfolio`): it reads your Binance account on the server with a read-only key (see the section below).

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

   | `DASHBOARD_PASSWORD` | a long passphrase | Unlocks the trading dashboard (`/portfolio`). Required for it to work at all |
   | `BINANCE_API_KEY` | read-only Binance API key | Your spot trades, Converts, deposits and withdrawals, read on the server |
   | `BINANCE_API_SECRET` | its secret | Signs those requests. Never sent to the browser |

   Without `CRYPTOETF_API_KEY`, the rest of the app works normally; the ETF card shows "ETF flows are not configured". After adding or changing a variable, redeploy.

4. Deploy. Every push to `main` deploys to production, and every PR gets a preview URL.

### Region note

Binance blocks some regions, including US cloud regions such as Vercel's default `iad1`. Market data isn't affected: those requests come from the user's browser in the user's region. The **trading dashboard's** account requests come from the server, though, so `vercel.json` pins functions to **Frankfurt (`fra1`)**. Keep a non-US region if you change it.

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

## Trading dashboard (`/portfolio`)

The dashboard reads your own Binance account through a **read-only** API key on the server.

- **Create the key:** Binance → Account → API Management → Create API (system generated). Tick **only "Enable Reading"**.
  - The server checks the key's permissions (`/sapi/v1/account/apiRestrictions`) and refuses any key that can trade, withdraw or transfer.
  - IP restriction is optional. Serverless hosts don't have fixed IPs, and a read-only key can't move funds.
- **Set the variables:** `DASHBOARD_PASSWORD`, `BINANCE_API_KEY`, `BINANCE_API_SECRET` (in `.env.local` locally, and in Project Settings → Environment Variables on Vercel). Then redeploy.
- **Region:** Binance refuses requests from US data centers (HTTP 451). `vercel.json` pins the project's functions to **Frankfurt (`fra1`)**; any non-US region works. Running locally is unaffected.
- **Security:**
  - The password check is constant-time, and logins are limited to 5 wrong attempts per 15 minutes per client.
  - The session is an HttpOnly, `SameSite=Strict` cookie scoped to `/api/portfolio`. It's HMAC-signed with a key derived from the password, so changing the password signs everyone out.
  - The page is `noindex`.
  - The server only calls an allowlist of read endpoints; there's no generic proxy.
  - Account history is cached in the browser's IndexedDB, and signing out clears it.
- **Demo:** `PORTFOLIO_DEMO=1` (with any `DASHBOARD_PASSWORD`) serves a built-in demo account priced at real historical closes. The e2e tests use it.

## Netlify

The repo includes `netlify.toml`. Netlify detects Next.js and runs it with its adapter.

1. **Environment variables:** Site configuration → Environment variables. Use the same names as above: `DASHBOARD_PASSWORD`, `BINANCE_API_KEY`, `BINANCE_API_SECRET`, `CRYPTOETF_API_KEY` and `NEXT_PUBLIC_SITE_URL`.
   - Tick **"Contains secret values"** for the first four.
   - Scope: **All** (or at least Functions).
   - `NODE_VERSION=22` is already set in `netlify.toml`.
2. **Binance region (handled for you):**
   - Netlify's regular functions run in the US (Ohio on the free plan), and changing their region is a paid feature. Binance refuses US servers.
   - So the portfolio's Binance requests run in a **Netlify Edge Function**, at the Netlify location nearest the visitor.
   - `netlify.toml` builds it with `pnpm build:edge` and serves it at `/api/portfolio/*`.
   - Login, logout and status still go to the Next.js route, because the edge function passes them through.
   - It's the same code as the Next.js route (`src/server/portfolio/actions.ts` and `session.ts`), bundled by esbuild into one self-contained file.
   - **Caveat:** it works when you open the dashboard from outside the US. From inside the US, the nearest edge location is in the US too.
3. **Deploy:** push, or use Deploys → Trigger deploy.
   - **Check:** open `/portfolio`, unlock it and sync.
   - **"Binance refuses requests from this server's location":** the edge function isn't serving the request. Check the deploy log lists the `portfolio-data` edge function.
   - **"Binance rejected the API key":** re-paste the key and secret.
