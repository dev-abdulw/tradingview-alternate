"use client";

import {
  ArrowLeft,
  Loader2,
  LogOut,
  MoreHorizontal,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useSettings } from "@/features/settings/settings-store";
import { cn } from "@/lib/utils/cn";
import { Button } from "@/ui/button";
import { IconButton } from "@/ui/icon-button";
import { LogoMark } from "@/ui/icons";
import { InfoTip } from "@/ui/info-tip";
import { Input, Label } from "@/ui/input";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu";
import { Skeleton } from "@/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";
import { ago, signedPct, signedUsd, tone, usd, usdCompact } from "./format";
import { BreakevenCard } from "./breakeven-card";
import { InvestmentCard } from "./investment-card";
import { DATA_VERSION } from "@/lib/portfolio/sync";
import { PnlChart } from "./pnl-chart";
import { usePortfolio } from "./portfolio-store";
import { CoinsTable, HoldingsTable, Journal } from "./portfolio-tables";
import { usePortfolioView, type PortfolioView } from "./use-portfolio-view";

/** /portfolio: password gate, then the trading dashboard. */
export function PortfolioApp() {
  const status = usePortfolio((s) => s.status);
  const statusError = usePortfolio((s) => s.statusError);
  useEffect(() => {
    void usePortfolio.getState().init();
  }, []);

  return (
    <div className="flex h-dvh flex-col overflow-y-auto overscroll-contain bg-app">
      <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
        <Link
          href="/"
          className="flex h-8 items-center gap-2 rounded-control px-1.5 text-accent hover:bg-hover"
          aria-label="Back to charts"
        >
          <ArrowLeft className="size-4 text-fg-muted" />
          <LogoMark />
        </Link>
        <h1 className="text-title font-semibold tracking-tight text-fg">Portfolio</h1>
        {status?.demo && (
          <span className="rounded-[4px] bg-warning-muted px-1.5 py-0.5 text-meta font-medium text-warning">
            Demo data
          </span>
        )}
        <div className="flex-1" />
        {status?.authenticated && <SyncControls />}
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-3 py-4 sm:px-5">
        {statusError ? (
          <Card>
            <p className="text-cell text-danger">{statusError}</p>
          </Card>
        ) : !status ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-24" />
            <Skeleton className="h-64" />
          </div>
        ) : !status.configured ? (
          <SetupCard missing={status.missing} />
        ) : !status.authenticated ? (
          <LoginCard />
        ) : (
          <Dashboard />
        )}
      </main>
    </div>
  );
}

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-[10px] border border-line bg-panel p-4", className)}>{children}</section>
  );
}

function SetupCard({ missing }: { missing: string[] }) {
  return (
    <Card className="mx-auto max-w-xl">
      <h2 className="text-ui font-semibold text-fg">Connect your Binance account (read-only)</h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-cell text-fg-muted">
        <li>
          On Binance: <span className="text-fg">Account → API Management → Create API</span> (system
          generated).
        </li>
        <li>
          Tick <span className="text-fg">only “Enable Reading”</span>. Leave trading, withdrawals and
          transfers off: the dashboard refuses keys that can move money.
        </li>
        <li>
          Put these in <code className="rounded bg-hover px-1">.env.local</code> (and your host’s environment
          settings when deployed), then restart the server:
          <pre className="mt-2 overflow-x-auto rounded-[6px] bg-hover p-2 text-meta text-fg">
            {`DASHBOARD_PASSWORD=choose-a-long-passphrase
BINANCE_API_KEY=…
BINANCE_API_SECRET=…`}
          </pre>
        </li>
      </ol>
      <p className="mt-3 text-cell text-fg-muted">
        Still missing on the server: <span className="font-medium text-warning">{missing.join(", ")}</span>
      </p>
    </Card>
  );
}

function LoginCard() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(await usePortfolio.getState().login(password));
    setBusy(false);
  };
  return (
    <Card className="mx-auto mt-8 max-w-sm">
      <form onSubmit={submit} className="space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-5 text-accent" />
          <h2 className="text-ui font-semibold text-fg">Unlock your portfolio</h2>
        </div>
        <p className="text-cell text-fg-muted">Your Binance data is private. Enter the dashboard password.</p>
        <div className="space-y-1">
          <Label htmlFor="pf-password">Password</Label>
          <Input
            id="pf-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "pf-error" : undefined}
            autoFocus
          />
        </div>
        {error && (
          <p id="pf-error" role="alert" className="text-cell text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" className="w-full" disabled={busy || !password}>
          {busy ? <Loader2 className="animate-spin" /> : null} Unlock
        </Button>
      </form>
    </Card>
  );
}

const HISTORY_OPTIONS = [
  { years: 1, label: "Last year" },
  { years: 2, label: "Last 2 years" },
  { years: 4, label: "Last 4 years" },
  { years: 9, label: "Everything (since 2017)" },
];

function SyncControls() {
  const syncing = usePortfolio((s) => s.syncing);
  const progress = usePortfolio((s) => s.progress);
  const data = usePortfolio((s) => s.data);
  // Span measured from the last sync, so rendering stays pure.
  const years = data?.syncedAt ? Math.round((data.syncedAt - data.historyStart) / (365 * 86_400_000)) : 2;
  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div className="flex items-center gap-1.5">
      {syncing ? (
        <>
          <span className="hidden max-w-64 truncate text-meta text-fg-muted sm:inline" role="status">
            {progress?.phase}
            {progress && progress.total > 1 ? ` · ${pct}%` : ""}
            {progress?.detail ? ` · ${progress.detail}` : ""}
          </span>
          <Loader2 className="size-4 animate-spin text-accent sm:hidden" aria-label="Syncing" />
          <Button size="sm" variant="ghost" onClick={() => usePortfolio.getState().cancel()}>
            <X /> Stop
          </Button>
        </>
      ) : (
        <>
          {data?.syncedAt && (
            <span className="hidden text-meta text-fg-subtle sm:inline">Synced {ago(data.syncedAt)}</span>
          )}
          <Button size="sm" variant="secondary" onClick={() => void usePortfolio.getState().sync("quick")}>
            <RefreshCw /> Sync
          </Button>
        </>
      )}
      <Menu>
        <MenuTrigger asChild>
          <IconButton label="Portfolio options" icon={<MoreHorizontal />} />
        </MenuTrigger>
        <MenuContent align="end" className="w-72">
          <MenuItem
            icon={<ScanSearch />}
            disabled={syncing}
            onSelect={() => void usePortfolio.getState().sync("deep")}
            className="h-auto py-1.5"
          >
            <span className="flex flex-col">
              <span>Deep scan all pairs</span>
              <span className="text-meta text-fg-subtle">
                Finds coins you bought and fully sold · ~10 min, once
              </span>
            </span>
          </MenuItem>
          <MenuSeparator />
          <MenuLabel>Deposits, withdrawals & Converts since</MenuLabel>
          <MenuRadioGroup
            value={String(years)}
            onValueChange={(v) => void usePortfolio.getState().setHistoryYears(Number(v))}
          >
            {HISTORY_OPTIONS.map((o) => (
              <MenuRadioItem key={o.years} value={String(o.years)} disabled={syncing}>
                {o.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuItem icon={<LogOut />} onSelect={() => void usePortfolio.getState().logout()}>
            Sign out (clears data on this device)
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}

function Dashboard() {
  const data = usePortfolio((s) => s.data);
  const error = usePortfolio((s) => s.error);
  const syncing = usePortfolio((s) => s.syncing);
  const [showSmall, setShowSmall] = useState(false);
  // Only complete syncs are shown (a first sync in progress has no priced result yet).
  const view = usePortfolioView(data?.syncedAt ? data : null, showSmall);
  // A cache from before P2P was synced can't say how much you put in: wait for the catch-up sync.
  const investmentReady = (data?.dataVersion ?? 1) >= DATA_VERSION;
  const progress = usePortfolio((s) => s.progress);

  return (
    <div className="space-y-4">
      {error && (
        <div
          role="alert"
          className="rounded-[8px] border border-line bg-down-muted px-3 py-2 text-cell text-down"
        >
          {error}
        </div>
      )}
      {!view ? (
        <div className="space-y-3" aria-busy="true">
          <div className="rounded-[10px] border border-line bg-panel p-4" role="status">
            <p className="text-cell font-medium text-fg">
              {syncing ? "Reading your Binance history for the first time" : "No data yet."}
            </p>
            {syncing && (
              <>
                <p className="mt-1 text-cell text-fg-muted">
                  This takes a minute or two. Results appear when everything is priced, so nothing
                  half-finished is shown.
                </p>
                <div className="mt-3 flex items-center gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-hover">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-[var(--motion-base)]"
                      style={{
                        width: `${progress && progress.total > 0 ? Math.max(4, (progress.done / progress.total) * 100) : 4}%`,
                      }}
                    />
                  </div>
                  <span className="text-meta whitespace-nowrap text-fg-subtle">
                    {progress?.phase ?? "Starting"}
                  </span>
                </div>
              </>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      ) : (
        <>
          {view.invested && investmentReady && <InvestmentCard inv={view.invested} />}
          <Summary view={view} />
          {view.breakeven && <BreakevenCard b={view.breakeven} />}
          {view.incompleteAssets.length > 0 && (
            <p className="rounded-[8px] border border-line bg-warning-muted px-3 py-2 text-cell text-warning">
              Some history is missing for {view.incompleteAssets.slice(0, 8).join(", ")}
              {view.incompleteAssets.length > 8 ? ` +${view.incompleteAssets.length - 8}` : ""}: their P&L
              covers only what’s known. Usually that’s coins received before the synced range (choose a longer
              history in ⋯) or a pair a deep scan would find.
            </p>
          )}
          <Card>
            <h2 className="mb-2 flex items-center gap-1.5 text-ui font-semibold text-fg">
              Realized P&L over time
              <InfoTip
                title="Realized P&L"
                label="What is realized P&L?"
                about="Profit or loss locked in by selling (or converting) a coin, using average cost: each sale is compared with the average price you paid for that coin."
                read="The line climbs when you sell above your average cost and falls when you sell below it. Coins you still hold count in “Unrealized” instead."
              />
            </h2>
            <PnlChart points={view.byDay} />
          </Card>
          <Card className="p-0">
            <Tabs defaultValue="holdings">
              <TabsList className="border-b border-line px-3">
                <TabsTrigger value="holdings">Holdings</TabsTrigger>
                <TabsTrigger value="coins">By coin</TabsTrigger>
                <TabsTrigger value="journal">Journal</TabsTrigger>
              </TabsList>
              <TabsContent value="holdings">
                <HoldingsTable holdings={view.holdings} />
                {view.smallCount > 0 && (
                  <button
                    type="button"
                    className="w-full border-t border-line px-3 py-2 text-left text-meta text-fg-subtle hover:bg-hover hover:text-fg"
                    aria-pressed={showSmall}
                    onClick={() => setShowSmall((v) => !v)}
                  >
                    {showSmall
                      ? "Hide balances under $1"
                      : `${view.smallCount} balance${view.smallCount === 1 ? "" : "s"} under $1 hidden · show`}
                  </button>
                )}
              </TabsContent>
              <TabsContent value="coins">
                <CoinsTable coins={view.coins} />
              </TabsContent>
              <TabsContent value="journal">
                <Journal rows={view.pnl.journal} />
              </TabsContent>
            </Tabs>
          </Card>
          <p className="text-meta leading-relaxed text-fg-subtle">
            Average-cost method (as on Binance). Values in USD at the time of each trade; stablecoins count as
            $1. Read-only access: this app can’t place orders or move funds. Your history is cached only on
            this device.
          </p>
        </>
      )}
    </div>
  );
}

function Tile({
  label,
  value,
  sub,
  valueClass,
  info,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  valueClass?: string;
  info?: ReactNode;
}) {
  return (
    <div className="rounded-[10px] border border-line bg-panel p-3">
      <div className="flex items-center gap-1 text-meta text-fg-subtle">
        {label}
        {info}
      </div>
      <div className={cn("num mt-1 text-[22px] leading-7 font-semibold", valueClass ?? "text-fg")}>
        {value}
      </div>
      {sub && <div className="mt-0.5 text-meta text-fg-muted">{sub}</div>}
    </div>
  );
}

function Summary({ view }: { view: PortfolioView }) {
  const locale = useSettings((s) => s.numberFormat);
  const { totals, stats } = view;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile
        label="Total P&L"
        value={signedUsd(totals.total, locale)}
        valueClass={tone(totals.total)}
        sub={<>realized + unrealized</>}
        info={
          <InfoTip
            title="Total P&L"
            label="What is total P&L?"
            about="Everything you've made or lost: profit locked in by selling (realized) plus the gain or loss on coins you still hold (unrealized)."
            read="Deposits and withdrawals are not profit: coins you deposit are valued at their price on arrival."
          />
        }
      />
      <Tile
        label="Realized"
        value={signedUsd(totals.realized, locale)}
        valueClass={tone(totals.realized)}
        sub={<>fees paid {usd(totals.fees, locale)}</>}
      />
      <Tile
        label="Unrealized"
        value={signedUsd(totals.unrealized, locale)}
        valueClass={tone(totals.unrealized)}
        sub={<>holdings worth {usdCompact(totals.value, locale)}</>}
      />
      <Tile
        label="Win rate"
        value={stats.winRate === null ? "—" : signedPct(stats.winRate, locale).replace("+", "")}
        sub={
          <>
            {stats.wins} of {stats.sells} closed trades
            {stats.best && (
              <>
                {" · "}best <span className="text-up">{signedUsd(stats.best.pnl, locale)}</span> (
                {stats.best.asset})
              </>
            )}
          </>
        }
      />
    </div>
  );
}
