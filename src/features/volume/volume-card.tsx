"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { useSettings } from "@/features/settings/settings-store";
import { formatVolume } from "@/lib/market-data/precision";
import { getProvider } from "@/lib/market-data/registry";
import { parseSymbolKey } from "@/lib/market-data/symbol-key";
import type { SymbolKey } from "@/lib/market-data/types";
import {
  describeVolume,
  summarizeVolume,
  VOLUME_PERIODS,
  type ActivityLevel,
  type VolumeBar,
  type VolumePeriod,
} from "@/lib/market-data/volume-summary";
import { storageKey, zustandStorage } from "@/lib/persistence/kv";
import { cn } from "@/lib/utils/cn";
import { Skeleton } from "@/ui/skeleton";
import { SegmentedControl } from "@/ui/tabs";

const MINUTE = 60_000;

/** Remembered Day / Week / Month choice. */
export const useVolumePeriod = create<{ period: VolumePeriod; setPeriod: (p: VolumePeriod) => void }>()(
  persist((set) => ({ period: "day", setPeriod: (period) => set({ period }) }), {
    name: storageKey("volume-period"),
    storage: createJSONStorage(() => zustandStorage),
  }),
);

const LEVEL_TONE: Record<ActivityLevel, string> = {
  "very quiet": "text-fg-muted",
  quiet: "text-fg-muted",
  normal: "text-fg",
  busy: "text-warning",
  "very busy": "text-warning",
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const barLabel = (ms: number, period: VolumePeriod, locale: string) => {
  const d = new Date(ms);
  if (period === "month") {
    return d.toLocaleDateString(locale, { month: "short", year: "numeric", timeZone: "UTC" });
  }
  const md = d.toLocaleDateString(locale, { month: "short", day: "numeric", timeZone: "UTC" });
  return period === "week" ? `Week of ${md}` : md;
};

/** Volume in plain terms per day, week or month: how busy vs normal, who's pushing, recent history as bars. */
export function VolumeCard({ symbol, className }: { symbol: SymbolKey; className?: string }) {
  const locale = useSettings((s) => s.numberFormat);
  const period = useVolumePeriod((s) => s.period);
  const setPeriod = useVolumePeriod((s) => s.setPeriod);
  const cfg = VOLUME_PERIODS[period];
  const q = useQuery({
    queryKey: ["volume-summary", symbol, period],
    queryFn: ({ signal }) => {
      const ref = parseSymbolKey(symbol);
      // Enough closed bars for the average (+ the last closed one), the chart, and the open one.
      const limit = Math.max(cfg.shown, cfg.avg + 2) + 1;
      return getProvider(ref).getKlines(ref.symbol, cfg.timeframe, { limit, signal });
    },
    staleTime: 5 * MINUTE,
    refetchInterval: 5 * MINUTE,
  });
  const s = useMemo(() => (q.data ? summarizeVolume(q.data, period) : null), [q.data, period]);
  const one = cfg.unit[0];

  return (
    <section aria-label="Volume" className={cn("rounded-[8px] border border-line p-2.5", className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="meta-label">Volume · USDT</h3>
        <SegmentedControl<VolumePeriod>
          aria-label="Volume period"
          size="xs"
          value={period}
          onValueChange={setPeriod}
          options={[
            { value: "day", label: "Day" },
            { value: "week", label: "Week" },
            { value: "month", label: "Month" },
          ]}
        />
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
              <dt className="truncate text-meta text-fg-subtle">{cfg.lastLabel}</dt>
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
              <dt className="truncate text-meta text-fg-subtle">{cfg.recentLabel}</dt>
              <dd
                className={cn(
                  "num truncate text-cell font-medium",
                  s.buyShareRecent > 0.52 ? "text-up" : s.buyShareRecent < 0.48 ? "text-down" : "text-fg",
                )}
              >
                {Math.round(s.buyShareRecent * 100)}%
              </dd>
            </div>
          </dl>
          <VolumeBars
            bars={s.bars.slice(-cfg.shown)}
            average={s.average}
            averageName={`${s.averageOver}-${one} average`}
            period={period}
            locale={locale}
          />
          <p className="mt-1.5 text-meta leading-relaxed text-fg-subtle">
            {describeVolume(s)}
            {s.pace !== null &&
              ` ${cfg.currentLabel} is on pace for ${s.pace.toFixed(1)}× normal ($${formatVolume(s.current?.volume ?? 0, locale)} so far).`}
          </p>
        </>
      )}
    </section>
  );
}

/** Bar height = volume; green when buyers were more aggressive, red when sellers were; dashed line = average. */
function VolumeBars({
  bars,
  average,
  averageName,
  period,
  locale,
}: {
  bars: VolumeBar[];
  average: number;
  averageName: string;
  period: VolumePeriod;
  locale: string;
}) {
  const max = Math.max(1, ...bars.map((b) => b.volume), average);
  const closed = bars.filter((b) => !b.partial);
  const buyLed = closed.filter((b) => b.buyShare > 0.5).length;
  const [one, many] = VOLUME_PERIODS[period].unit;
  return (
    <div
      role="img"
      aria-label={`Volume per ${one}, last ${closed.length} ${many}: buyers led in ${buyLed}, sellers in ${closed.length - buyLed}. Dashed line is the ${averageName}.`}
      className="relative mt-2.5 flex h-12 items-end gap-px"
    >
      {bars.map((b) => (
        <div
          key={b.time}
          title={`${barLabel(b.time, period, locale)}${b.partial ? " (so far)" : ""}: $${formatVolume(b.volume, locale)} · buyers ${Math.round(b.buyShare * 100)}%`}
          className="relative h-full flex-1 rounded-[1px] hover:bg-hover"
        >
          <span
            aria-hidden="true"
            className={cn("absolute inset-x-0 bottom-0", b.buyShare >= 0.5 ? "bg-up" : "bg-down")}
            style={{
              height: `${(b.volume / max) * 100}%`,
              minHeight: b.volume > 0 ? 1 : 0,
              opacity: b.partial ? 0.4 : 0.85,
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
