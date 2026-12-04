"use client";

import { useEffect, useRef, useState } from "react";
import { useChartColors } from "@/features/chart/chart-colors";
import { removeChartSafely } from "@/features/chart/remove-chart";
import { useSettings } from "@/features/settings/settings-store";
import { signedUsd } from "./format";

type Point = { day: string; pnl: number; cumulative: number };

/**
 * Cumulative realized P&L over time: one series on a zero baseline, green above
 * and red below (polarity), with a crosshair readout. The same numbers are in
 * the journal table below.
 */
export function PnlChart({ points }: { points: Point[] }) {
  const el = useRef<HTMLDivElement>(null);
  const colors = useChartColors();
  const locale = useSettings((s) => s.numberFormat);
  const [hover, setHover] = useState<Point | null>(null);
  const last = points.at(-1) ?? null;
  const shown = hover ?? last;

  useEffect(() => {
    const node = el.current;
    if (!node || points.length === 0) return;
    let dispose = () => {};
    let cancelled = false;
    void import("lightweight-charts").then(
      ({ createChart, BaselineSeries, ColorType, CrosshairMode, LineStyle }) => {
        if (cancelled) return;
        const chart = createChart(node, {
          autoSize: true,
          layout: {
            background: { type: ColorType.Solid, color: "transparent" },
            textColor: colors.text,
            fontFamily: getComputedStyle(node).fontFamily,
            fontSize: 11,
            attributionLogo: false,
          },
          grid: { vertLines: { visible: false }, horzLines: { color: colors.grid } },
          rightPriceScale: { borderVisible: false },
          timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
          crosshair: {
            mode: CrosshairMode.Magnet,
            vertLine: {
              color: colors.crosshair,
              labelBackgroundColor: colors.crosshairLabel,
              style: LineStyle.Dashed,
            },
            horzLine: { visible: false, labelVisible: false },
          },
          handleScroll: false,
          handleScale: false,
        });
        const series = chart.addSeries(BaselineSeries, {
          baseValue: { type: "price", price: 0 },
          topLineColor: colors.up,
          bottomLineColor: colors.down,
          topFillColor1: colors.upMuted,
          topFillColor2: "transparent",
          bottomFillColor1: "transparent",
          bottomFillColor2: colors.downMuted,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          priceFormat: { type: "custom", minMove: 0.01, formatter: (v: number) => signedUsd(v, locale) },
        });
        series.setData(points.map((p) => ({ time: p.day, value: p.cumulative })));
        chart.timeScale().fitContent();
        const byDay = new Map(points.map((p) => [p.day, p]));
        chart.subscribeCrosshairMove((param) => {
          const t = param.time;
          const key =
            typeof t === "string"
              ? t
              : t && typeof t === "object"
                ? `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`
                : null;
          setHover(key ? (byDay.get(key) ?? null) : null);
        });
        dispose = () => removeChartSafely(chart);
      },
    );
    return () => {
      cancelled = true;
      dispose();
    };
  }, [points, colors, locale]);

  if (points.length === 0)
    return (
      <div className="flex h-56 items-center justify-center text-cell text-fg-muted">
        No closed trades yet: realized P&L appears after your first sell.
      </div>
    );
  return (
    <div>
      <div className="mb-1 flex items-baseline gap-3 text-cell" aria-live="polite">
        <span className="text-fg-muted">{shown?.day}</span>
        <span
          className={shown && shown.cumulative < 0 ? "num font-medium text-down" : "num font-medium text-up"}
        >
          {signedUsd(shown?.cumulative, locale)}
        </span>
        {shown && (
          <span className="text-fg-subtle">
            that day: <span className="num">{signedUsd(shown.pnl, locale)}</span>
          </span>
        )}
      </div>
      <div
        ref={el}
        className="h-56 w-full"
        role="img"
        aria-label={`Cumulative realized profit and loss, ${points.length} trading days, now ${signedUsd(last?.cumulative, locale)}`}
      />
    </div>
  );
}
