# Design & engineering decisions

Decisions the brief left open, with the reasoning behind each choice. Newest last.

## Phase 1 — Foundation

### D1. Tokens live in TypeScript; CSS is generated from them

`src/ui/tokens/tokens.ts` is the single source of truth. `pnpm tokens` writes `src/app/tokens.css`. `pnpm contrast` checks the same object. A unit test fails if the generated CSS drifts from the source.
**Why:** The contrast check and the shipped CSS can never disagree. Charts (Phase 4) can also read typed token names instead of scraping CSS.

### D2. Token refinements to pass WCAG AA (all 148 pairs pass)

- `text-tertiary` (dark) `#5F6878` → `#8791A3`. The original measured 3.4:1 on panels, and 11px uppercase meta labels need 4.5:1.
- `accent` (dark) `#3B82F6` → `#5B97F7` for text and focus. White text on `#3B82F6` is only 3.7:1, so filled buttons use a separate `accent-solid` (`#2F6FE4`, 5.0:1 with white). The roles stay the same; filled buttons get their own token.
- `down` (dark) `#F6465D` → `#FF5B6E`. The original failed on `bg-active`, which is exactly where a selected row shows its red change %.
- `warning` was split into `warning` (text, darker amber in light: `#8F6500`) and `warning-solid` (fill `#F0B90B` with dark text). One amber cannot be both readable text on white and a fill that carries text.
- Light up/down: `#077A55` / `#C8243E`. Colorblind light: `#1A62D0` / `#B04A00`.
- **Exempt by design:** 1px borders are decorative. Inputs are identified by their fill plus placeholder text, not by the border, so `border-*` is not held to the 3:1 non-text rule. The focus ring (`accent`) is checked at ≥3:1.

### D3. Theme is scoped by `data-theme`, not `prefers-color-scheme` media queries

The attribute is set on `<html>` by an inline boot script before first paint, which follows the Next 16 "preventing flash" guide. Because it is an attribute, any subtree can render in the other theme (the `/design` page shows both side by side). The colorblind scheme is a second attribute (`data-updown`) that composes with either theme. I wrote this myself instead of using `next-themes`, because that package only manages one attribute.

### D4. The workspace renders only in the browser (`use(browser())` + shaped skeleton)

Panel sizes, theme and chart preferences all live in client storage. A server render would guess them wrong and shift on hydration. Instead, the server sends `ShellSkeleton` with the same chrome geometry, and React 19.3's `use(browser())` defers the real workspace to the client. Metadata and SEO content stay server-rendered.

### D5. Persistence seam: `KeyValueStore`

Preference-sized state (settings, panel sizes, chart prefs) goes through `lib/persistence/kv.ts`. It degrades to memory if storage is blocked. Phase 3/5 add a separate domain `Repository` (watchlists, alerts, drawings) with Local and Supabase implementations; this seam is only for small preference blobs that will sync via `profiles.settings`.

### D6. Persisted settings are validated field by field

A corrupt or old value for one field falls back to its default without wiping the user's other choices.

### D7. Indicator panes will be native Lightweight Charts panes

LWC v5 supports multiple panes with their own resizable separators and a shared time scale. So RSI/MACD will live inside the chart rather than in a separate outer panel. That keeps crosshair and scroll in sync for free. The outer layout therefore only splits chart | sidebar and watchlist | details.

### D8. Sidebar keeps its pixel width when the window resizes

`groupResizeBehavior="preserve-pixel-size"` on the sidebar and details panels: widening the window gives the extra space to the chart, as in TradingView. The details panel collapses to its 36px header (not to zero), so it stays discoverable.

### D9. Shortcuts chosen to avoid browser conflicts

`⌘K`/`Ctrl+K` and `/` open search. `⌥W` toggles the watchlist and `⌥I` toggles details. Matching uses physical key codes, because Option+W types "∑" on macOS. `⌘,`/`Ctrl+,` opens settings. I avoided `Alt+D`, which focuses the address bar on Windows. Plain-key shortcuts are ignored while typing in fields.

### D10. A status bar holds the disclaimer and clock

The bottom 24px bar shows the Binance / may be delayed / not financial advice disclaimer and a live clock in the chosen time zone, with its UTC offset. Pro terminals put this kind of persistent, low-priority information there, and it keeps the top bar for actions.

### D11. Lint enforces "no hex colors in components"

An ESLint `no-restricted-syntax` rule rejects hex literals in `src/**` outside `src/ui/tokens/`. The viewport `themeColor` reads from the token object.

### D12. Toolchain pins

- **TypeScript 5.9**, not 7.0: `create-next-app` for Next 16.4 scaffolds 5.x, and the native TS 7 compiler isn't yet the Next default.
- **jsdom 28**: jsdom 31 requires Node ≥ 22.22, and this machine has 22.14. `engines.node` is set to `>=22.12`. Once Node is upgraded, jsdom can be bumped.
- **ESLint 9**: `eslint-config-next` 16.4 targets the v9 flat config.

## Phase 2: Market data layer

Probe results are in `docs/market-data.md`.

### D13. bStocks are detected by naming plus the risk band, never by a symbol list

The `<TICKER>B` + USDT naming and the low-volatility `PERCENT_PRICE_BY_SIDE` band must both match. The detection is isolated in `binance/classify.ts`, with tests built on real `exchangeInfo` samples, so a future Binance change breaks one tested function rather than the UI. The display name drops the `B` (`AAPLB` → "AAPL"), while the wire symbol is kept verbatim.

### D14. Futures exposes metals only in v1

The brief asks for Crypto / Metal / Stock. Futures also lists energy commodities and 209 stock perpetuals. Showing stock perps next to bStocks would create two "AAPL" entries with different prices, and crypto perps would duplicate spot symbols. Widening this later is a one-line change in `classifyFutures`.

### D15. One adapter class, configured per market

Spot and futures differ in hosts, request weights, kline page size (1000 / 1500), schemas and classification, not in behavior. A single `BinanceProvider` takes a market config. Futures adds mark price and funding.

### D16. Stream manager design

- **One socket per market.** Streams are ref-counted.
- **Diff-based control messages.** A 16ms coalescing window turns a list mount into one SUBSCRIBE; subscribe-then-unsubscribe within a frame sends nothing.
- **Throttled under the limit.** Batches of 100 params; spot allows 5 control msgs/s and futures 10, and the manager stays one below each.
- **Reconnect.** Equal-jitter exponential backoff from 0.5s up to 30s, then everything is resubscribed.
- **24h limit.** A planned reconnect happens at 23.5h, before Binance's forced disconnect.
- **Liveness.** A 30s watchdog catches half-open sockets.
- **Fast failure.** Forced drops don't wait for the close handshake; the futures server can take seconds to answer it.
- **Host failover** after two failed opens.
- **Offline and hidden tabs.** Offline pauses retries until the `online` event. Hidden tabs unsubscribe foreground streams, and `background: true` streams (alerts, later) stay.

### D17. UI updates are frame-batched and capped at 10/s per symbol

`LiveStore` notifies at most once per animation frame per key, and no more than once per 100ms, always with the latest value. Rows read it through `useSyncExternalStore`. Raw ticks never re-render React directly.

### D18. REST snapshot seeding

A newly watched symbol triggers a batched `ticker/24hr` (spot: up to 100 symbols per request at weight 40) so a price shows immediately. A snapshot never overwrites a newer streamed value.

### D19. Instruments cached for 6h, stale-on-error

The compact `Instrument[]` (~200KB, not the raw MB) is persisted through the KeyValueStore. If a refresh fails, the cached list is served instead.

### D20. Spot only: metals are PAXG + XAUT (user decision, 2026-11-24)

The user trades spot only, which supersedes the brief's XAUUSDT/XAGUSDT futures metals (and D14).

- **Metals** are tokenized gold on spot: PAXGUSDT and XAUTUSDT. Binance spot has **no silver**.
- **Futures** stays in the code (`BinanceFuturesProvider`, tests, mark price and funding) for later market-prediction work. It is excluded from `ENABLED_MARKETS`, so no futures socket or request runs in the app.
- **Energy commodities** are skipped for now.
- **Stock perpetuals** are excluded; stocks come from spot bStocks only.
- **Debug page:** the Phase 2 acceptance moved from XAU/XAG futures to PAXG/XAUT spot.
- **Cache:** the instrument cache version is bumped whenever classification changes, so cached lists are rebuilt.

## Phase 3: Watchlists and search

### D21. Watchlists persist as row-level mutations

Every edit becomes `upsertList | deleteList | upsertItem | deleteItem`. A pure reducer (`applyMutations`) applies them optimistically in the store and durably in `LocalWatchlistRepository` (one JSON document in the KeyValueStore). Phase 5's `SupabaseRepository` maps the same mutations onto single-row upserts and deletes, and the UI doesn't change. A failed save rolls back and shows a toast. Stored data is validated row by row, so one corrupt row is dropped rather than losing the whole list.

### D22. Fractional positions

`position` holds a fractional-indexing key, so a reorder writes exactly one row. Keys are compared by code unit, never `localeCompare`. **Phase 5: declare these columns `COLLATE "C"` in Postgres.**

### D23. Flags mark a symbol, not a row

Flagging BTC flags it in every list, and adding BTC to another list later inherits the flag. That matches "mark symbols across lists" in the brief. The flag is still stored on each `watchlist_items` row (the schema's `flag_color`), so no new table is needed.

### D24. Sorting is a view, scoped to sections, refreshed slowly

Clicking a header cycles the sort (numbers: high→low → low→high → off). Symbols sort within their section and sections stay put. Live-value sorts re-sort every 10s rather than on every tick, because rows jumping while you read them is worse than a slightly stale order. Drag is disabled while sorted; the stored order is untouched.

### D25. A list owns its subscriptions; rows only read

The list retains live tickers for all of its symbols (≤1024 per socket). Virtualized rows only read the frame-batched store. The first version subscribed per mounted row, and scrolling then caused 56 REST snapshot requests and subscribe churn. With the list owning them, scrolling costs nothing on the network and is a steady 60 fps.

### D26. Default columns: Last, Chg%, Vol (Chg optional)

Percentage change compares across assets and absolute change doesn't. Widths are fixed (84/68/62/56px) and numbers use tabular figures, so the grid never moves; a test measured 0 cell-box movements across 21 price changes.

### D27. Monogram icons, no logo CDN

Rows show a letter mark tinted by asset class (crypto, metal, stock). This means no third-party requests or tracking and no broken images for new listings, and color still only encodes meaning.

### D28. Keyboard model

- **Watchlist grid:** one tab stop, using `aria-activedescendant`. ↑/↓/Home/End select a row and switch the chart. ⌥↑/⌥↓ reorder. ⌫/Delete removes with undo. Row quick actions are deliberately out of the tab order (200 rows × 3 buttons would be 600 tab stops); they're mouse affordances with keyboard equivalents.
- **Command palette:** ARIA combobox and listbox. ↵ opens the chart; in add mode (the panel's "+") ↵ adds. ⇧↵ always adds to the "Add to" list. Tab/⇧Tab cycles categories.
- **Empty query:** recents first, then "Most active" by 24h volume. Stablecoin and fiat bases are excluded from that group but stay searchable.

### D29. Search ranking

Exact match, then name prefix, then symbol prefix, then description word, then substring, then fuzzy subsequence. Ties break by preferred quote (USDT first), then 24h volume (one `type=MINI` market snapshot, weight 80, cached 60s), then symbol. Separators are ignored, so "btc/usdt" finds BTCUSDT.

### D30. There is always at least one list

Deleting the last list is disabled. Every delete (list, item or section) shows an Undo toast.

### D31. The details panel was filled in early

The live ticker already carries 24h high/low/open and volumes, so the details panel and its range bar shipped in Phase 3. Phase 4 doesn't need to revisit it.

## Phase 4: Chart

### D32. Indicator definitions follow TradingView's Pine built-ins

- EMA is SMA-seeded (`pine_ema`).
- RSI uses Wilder RMA.
- Bollinger Bands use population σ (`ta.stdev`).
- VWAP is anchored to the UTC day (crypto has no exchange session).
- MACD is 12/26/9.

These values are what traders compare against. They're verified two ways:

1. **An independent Python implementation** on 300 real BTCUSDT 1h candles (fixture in `src/lib/indicators/__fixtures__`), matched to 1e-8.
2. **StockCharts' published RSI example.** Exact math sits within 0.07 of it; StockCharts rounds intermediate averages to 2 dp in its spreadsheet.

### D33. Indicator math runs on the main thread, not in a Web Worker

Every function is O(n) and allocation-light. A full recompute of six indicators over 3,000 bars on each tick takes well under 1ms, while a worker round-trip would add latency and serialization of every bar. Revisit if paging regularly goes past ~20k bars.

### D34. Candle cache

- **Storage and reuse:** an LRU of 24 (symbol, timeframe) entries. A cache hit renders synchronously and then revalidates if older than 15s. Measured on a production build: **symbol switches 34–63ms, timeframe switches 33–41ms from cache** (target under 300ms), and about 300ms on a first load over the network.
- **Live klines:** a kline with the same open time replaces the last bar; a newer one appends exactly one bar. Verified live across a real 1m boundary: +1 bar, +60s.
- **Gaps:** a jump larger than one interval (missed candles) triggers a refetch, and every socket reconnect revalidates.
- **Paging:** older history loads 1,000 bars per page via `endTime`, keeping the viewport anchored. Paging is suppressed for 800ms after a fresh load, because the view reset briefly reports a left-edge range.

### D35. An imperative chart controller

React never re-renders the chart. `ChartController` owns one Lightweight Charts instance and receives data and settings.

- **Panes:** 0 is price plus overlays, 1 is volume (as the brief asks), and 2+ are oscillators (RSI, MACD), with stretch factors 4 : 0.9 : 1.3.
- **Gotcha:** Lightweight Charts deletes a pane when its last series is removed. Changing chart type therefore adds the new series _before_ removing the old one, and MACD's three series attach through the pane object. Without that, volume landed in the price pane.

### D36. Price formatting

Prices use a custom formatter at tick-size precision in the user's number format (axis, last-price label, legend). Volume uses K/M/B suffixes in every locale, with only the decimal separator localized, because German's "Mrd." overflowed the fixed watchlist column.

### D37. Drawings

- **Anchors:** stored as (time in seconds, price), snapped to bars. With the magnet on they also snap to O/H/L/C.
- **Coordinates:** time maps to pixels through fractional logical indices, so rays and lines extend past the last bar where the chart has no timestamps.
- **Scope:** saved per symbol and shared across timeframes, as in TradingView.
- **Rendering:** a pane primitive on the chart canvas. Only the active pane places new drawings.
- **Interaction:** click-click to place (a drag still pans), drag a handle or the body to edit, Delete to remove with undo, Esc to cancel.

### D38. Alerts

- **Rule:** `shouldTrigger` is pure. "above"/"below" fire on reaching the level; "cross" fires when consecutive prices straddle it.
- **Lifecycle:** one-shot. A triggered alert deactivates and records `triggered_at`, and you can re-arm it.
- **Evaluation:** runs on `background: true` streams, so alerts work while the tab is hidden. The row model matches the `alerts` table, so a server worker can take over in a later phase.
- **Notifications:** permission is requested on the first alert you create (a user gesture), never on load. The sound is two synthesized tones with no audio asset, and it can be turned off (`alertSound` setting).

### D39. Multi-chart

There are four persisted pane slots (symbol and timeframe each). Chart type, scale mode and indicators are layout-wide for v1; per-pane indicator sets can come later. Symbol sync defaults off and crosshair sync defaults on. The active pane has an accent ring and receives watchlist clicks and top-bar changes.

### D40. Attribution

The license-sanctioned `layout.attributionLogo` (a small TradingView mark linking to tradingview.com, bottom-left of the chart) satisfies the Lightweight Charts NOTICE requirement. The status bar stays clean.

## Phases 5 and 6, combined (accounts deferred)

### D41. Accounts deferred; backup replaces sync for now (user decision, 2026-11-24)

Supabase auth, RLS and the guest-to-account migration are postponed, so there are no API routes to rate-limit. Everything is stored in the browser. **Settings → Your data** exports a JSON backup and imports one, replacing rather than merging. The backup holds user data only, never caches, and is validated before anything is overwritten. The repository interfaces stay in place, so accounts remain a drop-in later.

### D42. Three form factors, one codebase

- **Desktop (≥1100px):** resizable panels.
- **Tablet (768–1099px):** the chart takes the full width; watchlist and details open in a slide-over from the same ⌥W / toggle.
- **Phone (<768px):** a bottom tab bar (Watchlist · Chart · Alerts · Settings). The watchlist is home and tapping a row opens a full-screen single chart.

The breakpoint is decided in the browser-only workspace, so there's no hydration mismatch. The server skeleton has matching phone and desktop variants switched by CSS.

### D43. Touch interactions

On coarse pointers, rows are 44px tall (the target is ≥40px).

- **Swipe left:** remove, with undo.
- **Swipe right:** toggle a red flag.
- **Long-press (250ms):** drag to reorder.

A swipe only engages once the gesture is clearly horizontal, so vertical scrolling never misfires. Hover quick actions are not rendered on touch.

### D44. Connectivity banners

"Offline" shows immediately. "Reconnecting" only after 2.5s, so a normal socket blip never flashes a warning.

### D45. Chart engine is lazy-loaded

Lightweight Charts plus indicators and drawings is the largest part of the bundle, so `ChartArea` and the phone chart are `React.lazy`. On phones the app opens on the watchlist, and the phone skeleton paints the header title from the HTML. Mobile LCP went from **3.9s to 0.8s** (Lighthouse mobile, simulated slow 4G). One run in five measured 3.6s (still scoring 90): a race between the web font loading and the real header mounting, which can make a later, marginally wider paint count as the LCP. If it matters later, `display: "optional"` for Inter removes it at the cost of the fallback font on cold slow loads.

### D46. Accessibility

Lighthouse accessibility is **100** on desktop and mobile, and an axe scan (WCAG 2.1 AA) runs in the e2e suite. Fixes made to get there:

- The watchlist header uses sort buttons (`aria-pressed`, descriptive labels), not `columnheader`s outside the grid.
- dnd-kit's live region renders in `<body>`.
- Row actions sit inside `gridcell`s.
- The chart area is the `<main>` landmark.
- Indicator legend values are separated by real spaces, so screen readers don't run them together.

### D47. SEO and app metadata

- **Sharing image:** generated at build time with `next/og` from the design tokens. It's a stylised series, not market data.
- **Icons:** SVG app icon, apple-touch icon, and a `favicon.ico` built with the Python stdlib (no image dependencies).
- **Discovery:** web manifest, robots (`/debug` and `/design` disallowed) and sitemap.
- **Base URL:** `NEXT_PUBLIC_SITE_URL` sets `metadataBase`.

### D48. End-to-end tests use live data

Playwright runs against a production build with real Binance data, the only honest test of streaming behavior. Assertions cover structure, behavior and timing, never exact prices. CI retries once.

## Signals: per-symbol bullish/bearish scorecard

### D49. A transparent rule-based scorecard, not a black-box prediction

Each factor is a plain rule with a −2…+2 lean, a weight and a one-line reason; the weighted sum gives −100…+100. Bullish/Bearish starts at ±35 and "Strongly" at ±65. You can always see _why_ it says what it says. Machine learning can come later, on top of the same factor features.

### D50. Two horizons, top-down timeframes

- **Intraday:** 1h candles with a 4h context, judged 4 hours ahead.
- **Swing:** 1D candles with a 1W context, judged 3 days ahead.

The context timeframe is the higher one (classic top-down analysis), and it's rebuilt from the main candles (4h buckets on UTC, weeks starting Monday as on Binance). That keeps live and backtest identical and lets the backtest include timeframe agreement. Scores are taken on the **last closed candle**, so they don't flicker intrabar and match the backtest exactly.

### D51. Factors and the data behind them (all free and keyless)

| Group               | Factors                                                                                                                                                                             | Source                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Trend               | EMA 20/50/200 position and stacking; swing structure (higher/lower highs and lows); context-timeframe trend                                                                         | Spot klines                   |
| Momentum            | RSI zones plus divergences against confirmed swing points; MACD histogram direction and recent crosses                                                                              | Spot klines                   |
| Order flow          | Relative volume (3 bars vs 20-bar average); aggressive buy share (taker-buy volume, now kept from klines); order-book imbalance within ±1% (intraday only)                          | Spot klines, `/api/v3/depth`  |
| Futures positioning | Funding (fades extremes, normalized to an 8h basis because some contracts fund every 4h); open interest vs price, read in four quadrants; top traders vs crowd; futures taker ratio | `fapi` + `/futures/data/*`    |
| Relative strength   | vs BTC (crypto) or SPY (stocks)                                                                                                                                                     | Spot klines                   |
| Sentiment           | Crypto Fear & Greed, fading extremes (swing only)                                                                                                                                   | alternative.me (CORS-enabled) |
| Volatility          | Bollinger-width percentile (squeeze or expansion) and ATR. It doesn't add direction; it adjusts agreement                                                                           | Spot klines                   |

**Futures twins.** Crypto uses the same-base perp, including `1000X` contracts, whose ratios don't depend on scale. PAXG and XAUT use the gold perp. bStocks use the equity perp of the same ticker. The app never trades futures; they're read for analysis only.

**Dropped: liquidations.** Binance removed public liquidation history (`allForceOrders` returns an error page). A live stream only counts from the moment the app opens, which is too thin to score honestly.

### D52. "Top traders vs crowd" uses the symbol's own history

Top traders' long/short ratio sits structurally below the all-accounts ratio (retail is long by count). On live data, a raw comparison scored −2 for nearly every symbol. The factor now z-scores today's gap against the last 30 periods and only flags unusual positioning.

### D53. Backtest per symbol, with an honest baseline

- **Method:** the technical factors are replayed over up to 3,000 hourly or 1,000 daily candles. Each bar uses only data available then: pivots count only after their confirmation bars, and context candles only once fully closed. A unit test proves scoring bar _i_ with future data equals scoring it with data cut at _i_.
- **Reporting:** hit rate for Bullish/Bearish calls **against the baseline** (how often price rose or fell anyway).
  - Under 30 cases: "not enough history".
  - Within ±3 points: "no measurable edge".
  - Otherwise: a positive edge or "worse than chance".
- **What it found on launch day:** across BTC, SOL, NVDA, PAXG and AAPL, most calls were within a few points of baseline, i.e. simple technical rules have little edge at these horizons. The UI says so instead of implying certainty.
- **Wording:** "confidence" was renamed **Agreement**, the share of factors that agree, so it isn't mistaken for a probability of being right.
- **Scope:** futures positioning, the order book and sentiment aren't in the backtest. Binance keeps only about 30 days of positioning data.
- **Speed:** ~25ms for 3,000 bars on the main thread, so no Web Worker is needed. A test guards it; a per-call `Intl.NumberFormat` once made it 20× slower.

### D54. Where it lives

- **Desktop and tablet:** the sidebar's lower panel is **Details | Signals**, with two verdict cards (gauge, agreement, edge badge, flip-alert bell), the backtest sentence, a volatility note and the grouped factors. Each factor expands to its numbers.
- **Phone:** **Chart | Signals** inside the Chart tab.
- **Watchlist:** an optional **Signal** column (off by default) shows technical-only ▲ / • / ▼. Its header toggles Swing / Intraday. Only visible rows fetch, because pulling positioning for a whole list would hit rate limits.

### D55. Verdict-flip alerts

Toggled per symbol and horizon from the card's bell, they're evaluated **once per closed candle** (30s after the close), using the same scorecard with hysteresis: enter at ±35, leave only after crossing back past ±25. They notify through the shared toast, notification and chime path, are listed under Alerts, and are stored behind the collection repository.

### D56. Change % matches TradingView by default (user decision, 2026-11-24)

TradingView measures change from the **daily candle open at 00:00 UTC** (05:00 in Karachi). Binance's 24h ticker measures against exactly 24 hours ago, so the two differ even when prices match. The default is now **"Since daily open"**, and **"Rolling 24h"** remains a setting (Settings → Data & formatting → Change %).

- **Daily open source:** seeded in batches from `/api/v3/ticker/tradingDay?type=MINI` (weight 4 per symbol, capped at 200 per 100 symbols), then kept current by the 1D kline stream. That stream rolls it over automatically at the UTC day boundary, adding one extra stream per watched symbol (well under the 1,024 limit).
- **No flicker:** in daily mode a cell shows its skeleton until the open is known, so it never flashes the rolling value first.
- **Scope:** watchlist cells and sorting, the top bar, the tab title and the phone header follow the setting. The details panel stays explicitly "24h" (24h high/low/range), and the search palette's figures come from the whole-market rolling snapshot, so they carry a visible "24h" label.
- **Verified live:** BTC, ETH, PAXG and AAPL matched an independent trading-day calculation to 0.01%.

### D57. Sectors view (user request, 2026-11-24)

The goal is sector rotation: when one narrative pumps, laggards in the same sector often follow. The list panel now has **Watchlist | Sectors** on desktop, tablet and phone.

- **Groups:** Binance's own sector tags (`underlyingSubType` on USDⓈ-M perps): Layer 1, Layer 2, DeFi, AI, Meme, Infrastructure, Gaming, RWA, Payments, Proof of work, Storage, NFT, Metaverse and Chinese community. Generic tags ("Crypto", "Alpha") are skipped. Members must have a Binance **spot** USDT pair (`1000PEPE` → PEPE).
- **Ranking:** top 10 by **market cap** from CoinGecko's free, keyless API (top 1,000 coins, cached 6h). It falls back to 24h volume if CoinGecko is unavailable. Prices and daily change stay live from Binance and follow the Change % setting (TradingView basis by default).
- **Plus:** **US stocks** (top 10 bStocks by 24h volume; tokenized stocks have no free market-cap source) and **Gold** (PAXG, XAUT).
- **Kept simple by request:** each row shows the same columns as the watchlist; there's no sector average or laggard scoring. Rows chart on click, "+" adds to the active list, and each header can copy the sector into a new watchlist.
- **Caveats, as Binance tags them:** BTC is under "Proof of work", not "Layer 1", and some tags are loose (e.g. XLM under Layer 2). The stocks group, ranked by volume, includes leveraged ETFs (SOXL, SOXS).

### D58. Spot ETF flows (user request, 2026-12-03)

Daily net flows of US spot crypto ETFs, shown as a small card (latest day, last 5 trading days, past month, plus mirrored bars) in the Signals panel on every device and in the Details tab on desktop and tablet. It appears only for the 16 coins that have US spot ETFs (BTC, ETH, SOL, XRP, …).

- **Source:** the CryptoETF API's free tier (a key, no card). DefiLlama's ETF data is now paid, and Farside and SoSoValue block automated access.
- **Key stays server-side:** a Route Handler (`/api/etf-flows/[asset]`) adds the key and caches the upstream response for an hour (`use cache`, `cacheLife("hours")`); browsers get a 15-minute cache header. This is the app's first server route; everything else still runs in the browser. Set `CRYPTOETF_API_KEY` in `.env.local` and in the hosting environment.
- **Weekends are dropped** (the feed reports them as 0), and so is today while it still reads 0, because funds report after the US close. Market holidays stay as flat days.
- **Display only:** flows are not yet a Signals factor.

### D59. Volume card in plain terms (user request, 2026-12-03)

A "Volume" card that works for every symbol, in the same style as the ETF flows card. It sits in the Signals panel (all devices) and the Details tab (desktop and tablet).

- **How busy:** yesterday's (last closed UTC day) volume in USDT vs the average of the 20 days before it, labelled Very quiet (<0.5×), Quiet (<0.8×), Normal (≤1.25×), Busy (≤2×) or Very busy. The label uses the 1-decimal ratio that's shown, so the two always agree.
- **Who's pushing:** the share of volume from aggressive (market) buys, i.e. Binance's taker buy volume. Over 52% means buyers led, under 48% sellers, and in between is evenly matched. The card shows this for yesterday and the last 5 days.
- **Today:** after the first 2 hours of the UTC day, today's volume so far is projected to a full day ("on pace for 2.3× normal").
- **Bars:** the last 30 days, with height = volume, green or red by who led, a dashed line for the 20-day average, and today faded.
- **Cost:** one 1D kline request (31 bars) per symbol, refreshed every 5 minutes. There's no key and no server.

**Update (same day): Day / Week / Month switch** (user request). The card now has a remembered period switch:

| Period | Candle                | "Normal" = average of | Buyer share over | Bars shown |
| ------ | --------------------- | --------------------- | ---------------- | ---------- |
| Day    | 1D (UTC day)          | previous 20 days      | 5 days           | 30         |
| Week   | 1W (Monday 00:00 UTC) | previous 12 weeks     | 4 weeks          | 26         |
| Month  | 1M (calendar month)   | previous 6 months     | 3 months         | 12         |

- **Pace:** the current period's projection appears once 8% of it has passed (about 2h of a day, 13h of a week or 2.5 days of a month). It uses the candle's real length, so months of different lengths are handled.
- **Young listings:** these average whatever history exists (at least 2 closed periods), and the sentence names the real span (e.g. "4-month average").

### D60. More indicators, explained in plain words (user request, 2026-12-03)

- **New indicators (6), chosen as the most widely used ones the chart lacked:**
  - On the price chart: **Supertrend**, drawn green in an uptrend and red in a downtrend.
  - In their own panes: **Stochastic RSI**, **ADX/DMI** (trend strength), **ATR** (volatility), **OBV** (volume flow, with its 20-EMA) and **MFI** (money flow).
  - All follow TradingView's Pine definitions. They are tested against an independent loop-by-loop reference on the real BTCUSDT 1h fixture (`btcusdt-1h-advanced.json`, generated by a separate Python implementation), to 1e-8.
- **ⓘ on every indicator and on volume:** what it does and how to read it.
  - It opens on hover (mouse), on tap (touch) and from the keyboard (`InfoTip`, a Radix popover, since hover-only tooltips don't work on phones).
  - The Indicators menu groups indicators by Trend / Momentum / Volume / Volatility. Each item has a one-line description, and hovering it shows the full explanation.
- **A plain-English reading per indicator, on the chart:**
  - Examples: "Overbought · may dip", "Bullish crossover ↑", "Squeeze · move may come", "No clear trend · choppy", "~0.8%/candle · volatile".
  - They're shown as a colored chip in the legend that follows the crosshair, so you can read any past candle.
  - They come from pure functions over the exact series the chart draws (`indicator-readings.ts`, unit-tested), so the words can't disagree with the lines.
  - A "cross" counts for 3 bars; a squeeze means the narrowest Bollinger width in 120 bars.
- **Volume:**
  - The volume pane now has a dashed 20-candle average line.
  - The legend shows the average and a reading, e.g. "2.3× avg · heavy buying", which says "so far" on the open candle.
  - Wording is kept short enough to fit on a 320px phone; the full text is in the chip's title.

### D61. Drawing tools behave like TradingView (user request, 2026-12-03)

**Glitches fixed:**

- **Press-and-drag panned the chart instead of drawing.** Placement now supports both TradingView gestures: click, click (with a rubber band) **and** press-drag-release. While placing or dragging, the chart doesn't pan or zoom: the layer stops mousedown/touchstart/touchmove in the capture phase. This was verified on the time axis for every tool, with a control drag that still pans.
- **Moving a whole drawing snapped it to candle prices** with the magnet on. The magnet now applies only to placed points and handles, as on TradingView.
- **Touch:**
  - Hit tolerance is 14px for fingers vs 6px for a mouse; handles are bigger on touch, and the nearest handle wins.
  - `pointercancel` commits the drag instead of leaving it stuck.
  - Hover states are mouse-only.
- **Drawings could be painted under candles.** They're now a series primitive on the price series with `zOrder: "top"`, re-attached when the chart type recreates the series.
- **Rays were clipped with the canvas bitmap height** instead of the media height.

**Added:**

- **New tools:**
  - Horizontal ray (J) and vertical line (V).
  - **Long / Short position** (L / S): one click places the entry. The box starts about 160px wide with a 2:1 reward:risk.
  - Positions have four handles: entry, target, stop and right edge; the box can't flip.
  - Labels show the target and stop price with %, and R:R.
- **Selected-drawing bar** (like TradingView's): color, line width (1–4px), style (solid / dashed / dotted), copy (⌘/Ctrl+D) and delete. Delete was impossible on phones before.
  - Style is stored as optional fields, so old drawings still load.
- **A hint while a tool is active**, e.g. "Trend line · Click two points, or press and drag" ("Tap" on touch), with a cancel button.
- **Phones get the tools:** a ✎ Drawing tools menu in the chart toolbar, with the same tools, magnet, hide and clear.

**Tests:** drag rules, position maths and touch hit-testing are pure functions in `geometry.ts` with unit tests. A browser test covers press-drag drawing, copy/delete from the bar and placing a long position. Real touch gestures were checked on iPhone 13 and SE sizes (draw, move by finger 12px off the line, move an endpoint, delete, place a position).

### D62. Recommended indicators on by default (user feedback, 2026-12-03)

- **The chart opens with the recommended set:**
  - **EMA 21** (trend and pullbacks) and **Supertrend** (trend direction and flips) on the price.
  - **RSI** (overbought / oversold) and **MACD** (momentum shifts) below.
  - Volume always has its own reading.
- **Existing users:** the persisted chart state went to v3. Anyone whose saved indicator list was empty gets the set once; anyone who picked their own keeps it. The Indicators menu has **Use recommended set** to return to it.
- **Phones:** legend rows show the short name, the ⓘ and the plain-English reading, and hide the raw numbers (still on the price scale; shown from the `sm` breakpoint up). Readings were tightened to about 23 characters so none truncate on a 390px phone (e.g. "Downtrend · resistance", "Bearish, but easing").

**Update (same day): the recommended set is opt-in** (user request).

- **The chart starts clean.** **Use recommended set** in the Indicators menu is a switch:
  - On: adds whichever of EMA 21 / Supertrend / RSI / MACD is missing (no duplicates) and shows ✓.
  - Off: removes those four and leaves anything else.
- **Indicator items toggle the same way:** click a checked item to remove it.
- **Persisted chart state v4:** the set that v3 added automatically is removed again, but only if it's untouched (same kinds, order, colors and default params). Customised setups are kept.

### D63. Trading dashboard from the Binance account (user request, 2026-12-04)

**Choices (user):**

- Usable online, behind a password.
- Average-cost P&L (Binance's method).
- Include spot trades, Converts, and deposits and withdrawals.
- Show the summary, holdings, a per-coin breakdown and a trade journal.

**Architecture:**

- **The browser can't call signed Binance endpoints itself:** Binance's CORS preflight doesn't allow the `X-MBX-APIKEY` header. So the server signs every request (HMAC-SHA256) with a **read-only** key, using an endpoint allowlist, and refuses keys with trade, withdraw or transfer permissions.
- **Sync runs from the browser** as many small server calls, so it works with serverless time limits. It's incremental (trade `fromId` cursors; windowed histories re-check the last 7 days) and cached in IndexedDB on the device.
- **Pacing** follows the weights Binance reports (IP limit 6000/min, account weight for Convert and withdrawal history) and honours Retry-After on 429.

**Finding trades:** Binance has no "all my trades" endpoint; trades must be fetched per symbol. A sync checks:

- every pair of coins you hold or moved (balances, Converts, deposits, withdrawals, earlier trades);
- the ~120 most-traded USD pairs, each at most once a day (catches coins bought and fully sold);
- optionally a **deep scan** of every pair against the common quotes. It's resumable and runs once.

A pair the server rejects is skipped, not fatal. (Binance lists coins with non-Latin names, so symbol validation accepts letters of any script.)

**P&L engine** (`lib/portfolio/pnl.ts`, pure and unit-tested with worked examples):

- **Every event is "give X, get Y, fee in F"**, valued in USD at the time from public hourly closes (ASSETUSDT → ASSETBUSD → ASSETBTC × BTCUSDT).
- **Stablecoins are cash at $1.** Fees paid in them still count: a USDT fee on a sell reduces the proceeds.
- **BNB fees sell that BNB at market** and reduce the trade's result.
- **Deposits add coins at their market value**, so they aren't profit. Withdrawals remove coins at cost, and the network fee is a realized loss.
- **Missing history is flagged** (⚠ per coin plus a banner), never guessed.

**Known assumption:** a withdrawal's `amount` excludes its `transactionFee` (both leave the account).

**Bugs caught in testing:**

- **Stale P&L after pricing:** the price table was filled in place, so the view kept its pre-price result and showed inflated profit. Fixed with new objects after pricing.
- **Wrong label on BNB-fee trades:** the fee leg was recorded first, so the trade was labelled "BNB" in best/worst. Fixed by folding the fee leg into the sale.
- **First sync took 91s:** fixed sleeps between calls. Adaptive pacing brought it to about 4s on the demo.

**Update after connecting the real account:**

- **Dust conversions and rewards are now read:**
  - `/sapi/v1/asset/dribblet` ("Convert small balances"; newer records carry `targetAsset`, which can be **USDT**, not just BNB) is modelled as Converts.
  - `/sapi/v1/asset/assetDividend` (Launchpool, airdrops, distributions) is modelled as rewards: added at market value on arrival, not counted as trading profit.
  - Without these, BNB spent on fees looked unexplained.
- **Prices for coins received before listing:** the price lookup looks up to **7 days ahead**. BIO Launchpool rewards arrived 74h before BIO traded, and are now valued at its first trading price.
- **Rounding tolerance:** unexplained amounts worth **under $1** count as rounding or exchange dust, not missing history. The real account had a ~0.0001 BNB (≈$0.07) shortfall and 0.23 PEPE (≈$0.000001) that had kept coins flagged.
- **Display:** money under a cent shows as "<$0.01"; prices keep their significant digits.
- **Result on the real account:** 322 trades across 20 pairs, 50 conversions, rewards, a deposit and a withdrawal. Everything is priced, nothing is flagged, and the first sync takes about 100s.

### D64. Portfolio: small balances, breakeven, money in vs now (user requests, 2026-12-04)

- **Balances under $1 are ignored.** They aren't listed, counted in totals, or flagged. A "show N small balances" toggle reveals them.
- **Breakeven** (only when holdings are worth less than they cost). Two columns per coin:
  - **Back to cost:** the coin's average buy price (fees included) and the % rise needed.
  - **Total investment:** every coin rises by the **same %** until the whole account is worth the money you put in, so losses on coins already sold are included. Coins above their own cost are still listed, because they need the same %.
  - When money-in history is unavailable, the fallback target is cost + realized losses.
- **Your investment:** money in vs money out.
  - **In:** P2P buys and deposits. **Out:** P2P sells and withdrawals. Both are valued in USD when they happened, and the local-currency totals come from the P2P orders.
  - It's compared with **account value now**: Spot plus Funding wallet at live prices.
  - New read-only endpoints: `/sapi/v1/c2c/orderMatch/listUserOrderHistory` (30-day windows, paged) and `/sapi/v1/asset/get-funding-asset`. The latter is defined by Binance as POST, so it's allowlisted as a "POST read".
  - **On the real account:** 10 P2P buys (Rs 2,030,000) and 5 sells (Rs 601,383); net invested $4,867.00 (Rs 1,428,617). The fiat-deposit and card-purchase histories are empty for this account.
- **No half-synced numbers on screen.** Checkpoints are only cached (so a sync can resume). A first sync shows a progress panel; later syncs keep the last complete result on screen.
- **`dataVersion` on the cache:** when sync learns a new kind of history, older caches re-sync immediately. Before this, a cache from before P2P showed "net invested −$2".

### D65. Netlify: Binance requests through an Edge Function (user choice, 2026-12-04)

**Problem:** Netlify's free plan runs functions in Ohio (us-east-2), with no region setting, and Binance returns 451 to US servers.

**User's choice:** a Netlify Edge Function, rather than moving to Vercel or paying for Netlify region selection.

**How:**

- **Runtime-neutral core.** Request signing and session tokens moved from `node:crypto` to **Web Crypto** (`session.ts`), and config reads `Netlify.env` or `process.env`. The data actions moved from the route into `actions.ts`.
- **Bundling.** `edge-handler.ts` (session check, then `portfolioData`) is bundled by `scripts/build-edge.mjs` (esbuild, `react-server` condition) into `netlify/edge-functions/portfolio-data.js`. The file is git-ignored and generated in the Netlify build.
- **Routing.** It's mapped to `/api/portfolio/*` in `netlify.toml`. It returns `undefined` for login, logout and status, so those continue to Next.js.

**Compatibility:** tokens made with Web Crypto are byte-identical to the earlier Node ones, so existing sessions stay valid (unit-tested).

**Bug caught:** `passwordMatches` became async, and an un-awaited call would have accepted any password. It's fixed, with a unit test ("accepts only the right password").

**Verified:** the bundled file was run with a `Netlify.env` stand-in against the real account (status and login passed through; no or forged cookie gave 401; key read-only; balances, P2P and trades returned; bad symbol gave 400). It hasn't been run on Netlify itself yet.

### D66. Order flow: CVD, big trades, order-book walls, liquidations (user request, 2026-12-07)

A **Flow** tab (desktop and tablet next to Details/Signals; phone next to Chart/Signals) plus chart overlays. Each overlay can be switched off. All data is free and keyless; it's live while the coin is open. Plain-English readings throughout.

- **CVD indicator** ("Volume" group): Σ(2·takerBuy − volume) from candles, with a 20-EMA.
  - Reading over 20 candles: "Buyers driving the rise", "Sellers driving the drop", "Rally on weak buying ⚠" (price up, CVD down), "Dip being bought ⚠", or "Flat price · buyers/sellers absorbing".
- **Big trades:** the spot `<symbol>@aggTrade` stream, backfilled with the last 1,000 trades.
  - A market order's fills share **one match time**, so only identical timestamps are grouped. A first version used a 60ms window, which chained different traders into fake "$730K, 134 fills" orders on BTC.
  - **Auto threshold** ≈ daily volume / 20,000, snapped to $5K…$2.5M; you can also pick a fixed size. Measured live over 90s: BTC ($2.2B/day, threshold $100K) about 9 qualifying orders a minute, max $652K; SOL ($10K) about 9 a minute.
  - Shown as ▲/▼ markers on their candle (bigger at 4× the threshold) and a live list, with a "last 15 min buys vs sells" reading.
- **Order-book walls:** REST `depth?limit=1000`, **weight 50 per call**.
  - Those 1,000 levels only reach about ±1% for BTC, so walls are looked for **within ±1% in 0.05% bands**. A band ≥ 3× the median band on its side is a wall (top 3 per side, nearest first).
  - Also shown: buy vs sell orders within ±1%. Walls are drawn as dotted price lines.
  - **Polled every 20s (about 150 weight/min), only on the active chart**, and shared with the Flow tab.
  - A first version polled every 5s on every chart (about 600/min per chart). In e2e with a 2×2 layout that throttled the IP, and candles stopped loading.
- **Liquidations:** the futures `<perp>@forceOrder` stream on `/market/stream`.
  - A forced SELL means longs were liquidated. Binance sends at most one per coin per second, so totals are a floor.
  - Square markers on the chart for liquidations ≥ $10K. Coins without a perpetual get a note instead.
  - Verified live: 34 liquidations market-wide and 3 on BTC in 60s.
- **Plumbing:**
  - `BinanceProvider.subscribeStream()` reuses the shared sockets, reconnects and resubscribes.
  - Feeds are reference-counted per symbol, so the chart and the panel share them.
  - The controller has `setFlowMarkers` (the LW `createSeriesMarkers` plugin, recreated on chart-type change) and `setWallLines`.

**Also:** historical prices for the portfolio now load 4 coins in parallel. Binance's public API was answering in 2–5s per request, and loading one coin at a time took about 84s; in parallel it takes about 42s. The portfolio e2e allows the first sync up to 150s.
