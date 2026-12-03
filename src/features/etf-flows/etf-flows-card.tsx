"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useSettings } from "@/features/settings/settings-store";
import { etfAssetFor, etfFlowsSchema, summarizeEtfFlows, type EtfAsset } from "@/lib/etf-flows/etf-flows";
import { formatVolume } from "@/lib/market-data/precision";
import { cn } from "@/lib/utils/cn";
import { Skeleton } from "@/ui/skeleton";

const MINUTE = 60_000;

async function fetchEtfFlows(asset: EtfAsset, signal: AbortSignal) {
  const res = await fetch(`/api/etf-flows/${asset.toLowerCase()}`, { signal });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    const msg =
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return etfFlowsSchema.parse(await res.json());
}

/** "+$190.20M" / "−$8.30M" with a true minus sign. */
function signedUsd(v: number, locale: string) {
  const s = `$${formatVolume(Math.abs(v), locale)}`;
  return v > 0 ? `+${s}` : v < 0 ? `−${s}` : s;
}

const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-fg-muted");

const shortDate = (date: string, locale: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/** US spot ETF net flows for coins that have them (BTC, ETH, SOL, …); renders nothing otherwise. */
export function EtfFlowsCard({ base, className }: { base: string | undefined; className?: string }) {
  const asset = etfAssetFor(base);
  const locale = useSettings((s) => s.numberFormat);
  const q = useQuery({
    queryKey: ["etf-flows", asset],
    queryFn: ({ signal }) => fetchEtfFlows(asset as EtfAsset, signal),
    enabled: asset !== null,
    staleTime: 30 * MINUTE,
    refetchInterval: 60 * MINUTE,
    retry: 1,
  });
  const s = useMemo(() => (q.data ? summarizeEtfFlows(q.data) : null), [q.data]);
  if (!asset) return null;

  return (
    <section
      aria-label={`${asset} spot ETF flows`}
      className={cn("rounded-[8px] border border-line p-2.5", className)}
    >
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="meta-label">Spot ETF flows</h3>
        <span className="text-meta text-fg-subtle">US funds · daily net</span>
      </div>
      {q.error ? (
        <p className="text-cell text-fg-muted">Couldn’t load ETF flows: {q.error.message}</p>
      ) : !s ? (
        <div aria-busy="true" className="space-y-2">
          <Skeleton className="h-8" />
          <Skeleton className="h-12" />
        </div>
      ) : !s.latest ? (
        <p className="text-cell text-fg-muted">No flow data yet.</p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-2">
            <Stat label={shortDate(s.latest.date, locale)} value={s.latest.usd} locale={locale} />
            <Stat label="Last 5 days" value={s.last5} locale={locale} />
            <Stat label="Past month" value={s.total} locale={locale} />
          </dl>
          <FlowBars days={s.days} locale={locale} />
          <p className="mt-1.5 text-meta text-fg-subtle">
            {s.streak > 1 ? `${s.streak} ${s.latest.usd > 0 ? "inflow" : "outflow"} days in a row. ` : ""}
            Updated after each US trading day.
          </p>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, locale }: { label: string; value: number; locale: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-meta text-fg-subtle">{label}</dt>
      <dd className={cn("num truncate text-cell font-medium", tone(value))}>{signedUsd(value, locale)}</dd>
    </div>
  );
}

/** Mirrored bars around a zero line: inflows up (green), outflows down (red). */
function FlowBars({ days, locale }: { days: { date: string; usd: number }[]; locale: string }) {
  const max = Math.max(1, ...days.map((d) => Math.abs(d.usd)));
  const inflowDays = days.filter((d) => d.usd > 0).length;
  const outflowDays = days.filter((d) => d.usd < 0).length;
  return (
    <div
      role="img"
      aria-label={`Daily net flows, last ${days.length} trading days: ${inflowDays} inflow days, ${outflowDays} outflow days`}
      className="mt-2.5 flex h-12 items-stretch gap-px"
    >
      {days.map((d) => (
        <div
          key={d.date}
          title={`${shortDate(d.date, locale)}: ${signedUsd(d.usd, locale)}`}
          className="relative flex-1 rounded-[1px] hover:bg-hover"
        >
          <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-px bg-line" />
          <span
            aria-hidden="true"
            className={cn("absolute inset-x-0", d.usd >= 0 ? "bottom-1/2 bg-up" : "top-1/2 bg-down")}
            style={{ height: `${(Math.abs(d.usd) / max) * 50}%`, minHeight: d.usd === 0 ? 0 : 1 }}
          />
        </div>
      ))}
    </div>
  );
}
