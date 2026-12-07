"use client";

import { useMemo } from "react";
import { useSettings } from "@/features/settings/settings-store";
import { useInstrument } from "@/lib/market-data/hooks";
import { formatPrice, formatVolume } from "@/lib/market-data/precision";
import type { SymbolKey } from "@/lib/market-data/types";
import {
  summarizeOrders,
  type BookView,
  type Liquidation,
  type TakerOrder,
} from "@/lib/order-flow/order-flow";
import { cn } from "@/lib/utils/cn";
import { InfoTip } from "@/ui/info-tip";
import { Select } from "@/ui/select";
import { Skeleton } from "@/ui/skeleton";
import { Switch } from "@/ui/switch";
import { useFlowData, useFlowPrefs, useOrderFlowFeeds, type BigTradeMin } from "./flow-feeds";
import { useBigTradeMin, useOrderBook, usePerpSymbol } from "./use-order-flow";

const MIN = 60_000;
const usd = (v: number, locale: string) => `$${formatVolume(v, locale)}`;
/** Round thresholds read better without decimals: $100K, $1M. */
const usdShort = (v: number, locale: string) =>
  new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(v);
const clock = (t: number) =>
  new Date(t).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

const EMPTY_ORDERS: TakerOrder[] = [];
const EMPTY_LIQS: Liquidation[] = [];

/** Order flow for one coin: big trades, order-book walls and liquidations, in plain words. */
export function FlowPanel({ symbol }: { symbol: SymbolKey }) {
  const perp = usePerpSymbol(symbol);
  useOrderFlowFeeds(symbol, perp);
  return (
    <div className="space-y-4 pb-3" aria-label="Order flow">
      <BigTrades symbol={symbol} />
      <Walls symbol={symbol} />
      <Liquidations symbol={symbol} perp={perp} />
      <ChartToggles />
      <p className="border-t border-line pt-2 text-meta leading-relaxed text-fg-subtle">
        Live from Binance while this coin is open. Big trades and walls are spot; liquidations come from its
        futures market (analysis only). Not financial advice.
      </p>
    </div>
  );
}

function Section({
  title,
  info,
  children,
  aside,
}: {
  title: string;
  info: React.ReactNode;
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="mb-1.5 flex items-center gap-1.5">
        <h3 className="meta-label">{title}</h3>
        {info}
        <div className="ml-auto">{aside}</div>
      </div>
      {children}
    </section>
  );
}

function Reading({
  tone,
  children,
}: {
  tone: "up" | "down" | "neutral" | "warn";
  children: React.ReactNode;
}) {
  return (
    <p
      className={cn(
        "mb-2 rounded-[6px] px-2.5 py-1.5 text-cell font-medium",
        tone === "up" && "bg-up-muted text-up",
        tone === "down" && "bg-down-muted text-down",
        tone === "warn" && "bg-warning-muted text-warning",
        tone === "neutral" && "bg-hover text-fg-muted",
      )}
    >
      {children}
    </p>
  );
}

const MIN_OPTIONS: { value: string; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "10000", label: "≥ $10K" },
  { value: "50000", label: "≥ $50K" },
  { value: "100000", label: "≥ $100K" },
  { value: "250000", label: "≥ $250K" },
  { value: "1000000", label: "≥ $1M" },
];

function BigTrades({ symbol }: { symbol: SymbolKey }) {
  const locale = useSettings((s) => s.numberFormat);
  const decimals = useInstrument(symbol)?.priceDecimals ?? 2;
  const orders = useFlowData((s) => s.orders[symbol] ?? EMPTY_ORDERS);
  const since = useFlowData((s) => s.since[`t:${symbol}`]);
  const pref = useFlowPrefs((s) => s.minUsd);
  const { min, auto } = useBigTradeMin(symbol);
  const big = useMemo(() => orders.filter((o) => o.usd >= min), [orders, min]);
  const now = big.at(-1)?.time ?? 0;
  const s15 = summarizeOrders(big, now - 15 * MIN, min);
  const total = s15.buyUsd + s15.sellUsd;
  const ratio = total > 0 ? s15.buyUsd / total : 0.5;

  return (
    <Section
      title="Big trades"
      info={
        <InfoTip
          title="Big trades"
          label="What are big trades?"
          about="Large market orders: someone buying or selling right now instead of waiting in the order book. Fills that belong to one order are added together."
          read="Clusters of big buys show urgency to own the coin; clusters of big sells show urgency to get out. One big trade means little; repeated ones in the same direction matter."
        />
      }
      aside={
        <Select<string>
          aria-label="Big trade size"
          className="h-7 w-32 text-cell"
          value={String(pref)}
          onValueChange={(v) =>
            useFlowPrefs.getState().set({ minUsd: (v === "auto" ? "auto" : Number(v)) as BigTradeMin })
          }
          options={MIN_OPTIONS.map((o) =>
            o.value === "auto" ? { ...o, label: `Auto · ${usdShort(min, locale)}` } : o,
          )}
        />
      }
    >
      {big.length === 0 ? (
        <p className="text-cell text-fg-muted">
          {since
            ? `No trades ≥ ${usdShort(min, locale)} since ${clock(since)}${auto ? " (size scales with the coin)" : ""}.`
            : "Connecting…"}
        </p>
      ) : (
        <>
          {s15.count > 0 && (
            <Reading tone={ratio > 0.6 ? "up" : ratio < 0.4 ? "down" : "neutral"}>
              Last 15 min: big buys {usd(s15.buyUsd, locale)} vs sells {usd(s15.sellUsd, locale)}
              {ratio > 0.6 ? " · buyers in a hurry" : ratio < 0.4 ? " · sellers in a hurry" : " · balanced"}
            </Reading>
          )}
          <ul className="divide-y divide-line text-cell" aria-label="Recent big trades">
            {big
              .slice(-12)
              .reverse()
              .map((o) => (
                <li key={o.id} className="grid grid-cols-[64px_44px_1fr_auto] items-center gap-2 py-1">
                  <span className="num text-fg-subtle">{clock(o.time)}</span>
                  <span className={cn("text-meta font-medium", o.side === "buy" ? "text-up" : "text-down")}>
                    {o.side === "buy" ? "Buy" : "Sell"}
                  </span>
                  <span className={cn("num font-medium", o.side === "buy" ? "text-up" : "text-down")}>
                    {usd(o.usd, locale)}
                    {o.fills > 1 && (
                      <span className="ml-1 text-meta font-normal text-fg-subtle">· {o.fills} fills</span>
                    )}
                  </span>
                  <span className="num text-right text-fg-muted">
                    {formatPrice(o.price, decimals, locale)}
                  </span>
                </li>
              ))}
          </ul>
        </>
      )}
    </Section>
  );
}

function Walls({ symbol }: { symbol: SymbolKey }) {
  const locale = useSettings((s) => s.numberFormat);
  const decimals = useInstrument(symbol)?.priceDecimals ?? 2;
  const q = useOrderBook(symbol, true);
  const view: BookView | null | undefined = q.data;
  const ratio = view && view.near.askUsd > 0 ? view.near.bidUsd / view.near.askUsd : null;
  return (
    <Section
      title="Order book walls"
      info={
        <InfoTip
          title="Order book walls"
          label="What are order book walls?"
          about="Unusually large clusters of waiting orders near the price. Buy walls can act like a floor, sell walls like a ceiling."
          read="A wall is several times bigger than the orders around it. Walls can be pulled at any moment, so treat them as hints, and watch whether price bounces off them or eats through them."
        />
      }
    >
      {q.isPending ? (
        <Skeleton className="h-20" />
      ) : !view ? (
        <p className="text-cell text-fg-muted">Order book unavailable.</p>
      ) : (
        <>
          {ratio !== null && (
            <Reading tone={ratio > 1.3 ? "up" : ratio < 0.77 ? "down" : "neutral"}>
              Within 1% of the price: buy orders {usd(view.near.bidUsd, locale)} vs sell orders{" "}
              {usd(view.near.askUsd, locale)}
              {ratio > 1.3
                ? ` · buyers' side ${ratio.toFixed(1)}× heavier`
                : ratio < 0.77
                  ? ` · sellers' side ${(1 / ratio).toFixed(1)}× heavier`
                  : " · balanced"}
            </Reading>
          )}
          {view.walls.length === 0 ? (
            <p className="text-cell text-fg-muted">
              No unusual walls within 1% of the price right now. (Checked every 20 s.)
            </p>
          ) : (
            <ul className="divide-y divide-line text-cell" aria-label="Walls">
              {view.walls.map((w) => (
                <li
                  key={`${w.side}${w.price}`}
                  className="grid grid-cols-[1fr_auto_auto] items-center gap-3 py-1.5"
                >
                  <span>
                    <span className={cn("font-medium", w.side === "bid" ? "text-up" : "text-down")}>
                      {w.side === "bid" ? "Buy wall" : "Sell wall"}
                    </span>{" "}
                    <span className="num text-fg">{formatPrice(w.price, decimals, locale)}</span>{" "}
                    <span className="num text-meta text-fg-subtle">
                      ({w.distance >= 0 ? "+" : "−"}
                      {Math.abs(w.distance * 100).toFixed(2)}%)
                    </span>
                  </span>
                  <span className="num font-medium text-fg">{usd(w.usd, locale)}</span>
                  <span className="num text-meta text-fg-subtle">{w.strength.toFixed(0)}× usual</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Section>
  );
}

function Liquidations({ symbol, perp }: { symbol: SymbolKey; perp: string | null }) {
  const locale = useSettings((s) => s.numberFormat);
  const decimals = useInstrument(symbol)?.priceDecimals ?? 2;
  const liqs = useFlowData((s) => s.liquidations[symbol] ?? EMPTY_LIQS);
  const since = useFlowData((s) => s.since[`l:${symbol}`]);
  const longs = liqs.filter((l) => l.positions === "longs").reduce((a, l) => a + l.usd, 0);
  const shorts = liqs.filter((l) => l.positions === "shorts").reduce((a, l) => a + l.usd, 0);
  return (
    <Section
      title="Liquidations"
      info={
        <InfoTip
          title="Liquidations"
          label="What are liquidations?"
          about="Leveraged futures traders being forced out. Longs liquidated means forced selling; shorts liquidated means forced buying."
          read="A burst of long liquidations often marks a flush near a local bottom; a burst of short liquidations, a squeeze near a local top. Binance reports at most one per coin per second, so totals are a floor."
        />
      }
    >
      {!perp ? (
        <p className="text-cell text-fg-muted">
          This coin has no Binance futures market, so there are no liquidations to show.
        </p>
      ) : liqs.length === 0 ? (
        <p className="text-cell text-fg-muted">
          {since ? `None since ${clock(since)}. They come in bursts when price moves fast.` : "Connecting…"}
        </p>
      ) : (
        <>
          <Reading tone={longs > shorts * 1.5 ? "down" : shorts > longs * 1.5 ? "up" : "neutral"}>
            Since {clock(since ?? liqs[0]!.time)}: longs wiped out {usd(longs, locale)}, shorts{" "}
            {usd(shorts, locale)}
            {longs > shorts * 1.5
              ? " · forced selling"
              : shorts > longs * 1.5
                ? " · forced buying (squeeze)"
                : ""}
          </Reading>
          <ul className="divide-y divide-line text-cell" aria-label="Recent liquidations">
            {liqs
              .slice(-10)
              .reverse()
              .map((l, i) => (
                <li key={`${l.time}-${i}`} className="grid grid-cols-[64px_1fr_auto] items-center gap-2 py-1">
                  <span className="num text-fg-subtle">{clock(l.time)}</span>
                  <span className={cn("font-medium", l.positions === "longs" ? "text-down" : "text-up")}>
                    {l.positions === "longs" ? "Longs" : "Shorts"} {usd(l.usd, locale)}
                  </span>
                  <span className="num text-right text-fg-muted">
                    {formatPrice(l.price, decimals, locale)}
                  </span>
                </li>
              ))}
          </ul>
        </>
      )}
    </Section>
  );
}

function ChartToggles() {
  const p = useFlowPrefs();
  const row = (id: string, label: string, checked: boolean, onChange: (v: boolean) => void) => (
    <label htmlFor={id} className="flex items-center justify-between gap-3 py-1 text-cell text-fg-muted">
      {label}
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </label>
  );
  return (
    <section aria-label="Show on chart" className="rounded-[8px] border border-line px-3 py-1.5">
      <h3 className="meta-label py-1">Show on chart</h3>
      {row("flow-trades", "Big trades (▲ buy, ▼ sell)", p.showTrades, (v) => p.set({ showTrades: v }))}
      {row("flow-liqs", "Liquidations (■)", p.showLiquidations, (v) => p.set({ showLiquidations: v }))}
      {row("flow-walls", "Order book walls (dotted lines)", p.showWalls, (v) => p.set({ showWalls: v }))}
    </section>
  );
}
