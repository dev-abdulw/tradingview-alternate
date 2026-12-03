"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useSettings } from "@/features/settings/settings-store";
import { formatVolume } from "@/lib/market-data/precision";
import { getProvider } from "@/lib/market-data/registry";
import { parseSymbolKey } from "@/lib/market-data/symbol-key";
import type { SymbolKey } from "@/lib/market-data/types";
import {
  AVG_DAYS,
  describeVolume,
  summarizeVolume,
  type ActivityLevel,
  type VolumeDay,
} from "@/lib/market-data/volume-summary";
import { cn } from "@/lib/utils/cn";
import { Skeleton } from "@/ui/skeleton";

const MINUTE = 60_000;
const DAYS_SHOWN = 30;

const LEVEL_TONE: Record<ActivityLevel, string> = {
  "very quiet": "text-fg-muted",
  quiet: "text-fg-muted",
  normal: "text-fg",
  busy: "text-warning",
  "very busy": "text-warning",
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const shortDate = (ms: number, locale: string) =>
  new Date(ms).toLocaleDateString(locale, { month: "short", day: "numeric", timeZone: "UTC" });

/** Daily volume in plain terms: how busy vs normal, who's pushing (buyers or sellers), last month as bars. */
export function VolumeCard({ symbol, className }: { symbol: SymbolKey; className?: string }) {
  const locale = useSettings((s) => s.numberFormat);
  const q = useQuery({
    queryKey: ["volume-summary", symbol],
    queryFn: ({ signal }) => {
      const ref = parseSymbolKey(symbol);
      return getProvider(ref).getKlines(ref.symbol, "1D", { limit: DAYS_SHOWN + 1, signal });
    },
    staleTime: 5 * MINUTE,
    refetchInterval: 5 * MINUTE,
  });
  const s = useMemo(() => (q.data ? summarizeVolume(q.data) : null), [q.data]);

  return (
    <section aria-label="Volume" className={cn("rounded-[8px] border border-line p-2.5", className)}>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="meta-label">Volume</h3>
        <span className="text-meta text-fg-subtle">daily · in USDT</span>
      </div>
      {q.error ? (
        <p className="text-cell text-fg-muted">Couldn’t load volume: {q.error.message}</p>
      ) : !q.data ? (
        <div aria-busy="true" className="space-y-2">
          <Skeleton className="h-8" />
          <Skeleton className="h-12" />
        </div>
      ) : !s ? (
        <p className="text-cell text-fg-muted">Not enough history yet.</p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-2">
            <div className="min-w-0">
              <dt className="truncate text-meta text-fg-subtle">Yesterday</dt>
              <dd className="num truncate text-cell font-medium text-fg">
                ${formatVolume(s.lastClosed.volume, locale)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="truncate text-meta text-fg-subtle">vs normal</dt>
              <dd className={cn("num truncate text-cell font-medium", LEVEL_TONE[s.level])}>
                {s.ratio.toFixed(1)}× · {capitalize(s.level)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="truncate text-meta text-fg-subtle">Buyers, 5 days</dt>
              <dd
                className={cn(
                  "num truncate text-cell font-medium",
                  s.buyShare5 > 0.52 ? "text-up" : s.buyShare5 < 0.48 ? "text-down" : "text-fg",
                )}
              >
                {Math.round(s.buyShare5 * 100)}%
              </dd>
            </div>
          </dl>
          <VolumeBars days={s.days.slice(-DAYS_SHOWN)} average={s.average} locale={locale} />
          <p className="mt-1.5 text-meta leading-relaxed text-fg-subtle">
            {describeVolume(s)}
            {s.todayPace !== null &&
              ` Today is on pace for ${s.todayPace.toFixed(1)}× normal ($${formatVolume(s.today?.volume ?? 0, locale)} so far).`}
          </p>
        </>
      )}
    </section>
  );
}

/** Bar height = volume; green when buyers were more aggressive, red when sellers were; dashed line = average. */
function VolumeBars({ days, average, locale }: { days: VolumeDay[]; average: number; locale: string }) {
  const max = Math.max(1, ...days.map((d) => d.volume), average);
  const buyDays = days.filter((d) => !d.partial && d.buyShare > 0.5).length;
  const closed = days.filter((d) => !d.partial).length;
  return (
    <div
      role="img"
      aria-label={`Daily volume, last ${closed} days: buyers led on ${buyDays} days, sellers on ${closed - buyDays}. Dashed line is the ${AVG_DAYS}-day average.`}
      className="relative mt-2.5 flex h-12 items-end gap-px"
    >
      {days.map((d) => (
        <div
          key={d.time}
          title={`${shortDate(d.time, locale)}${d.partial ? " (so far)" : ""}: $${formatVolume(d.volume, locale)} · buyers ${Math.round(d.buyShare * 100)}%`}
          className="relative h-full flex-1 rounded-[1px] hover:bg-hover"
        >
          <span
            aria-hidden="true"
            className={cn("absolute inset-x-0 bottom-0", d.buyShare >= 0.5 ? "bg-up" : "bg-down")}
            style={{
              height: `${(d.volume / max) * 100}%`,
              minHeight: d.volume > 0 ? 1 : 0,
              opacity: d.partial ? 0.4 : 0.85,
            }}
          />
        </div>
      ))}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 border-t border-dashed border-fg-subtle"
        style={{ bottom: `${(average / max) * 100}%` }}
      />
    </div>
  );
}
