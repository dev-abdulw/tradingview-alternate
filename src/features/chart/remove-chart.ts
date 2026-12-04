import type { IChartApi } from "lightweight-charts";

/**
 * Tear a chart down without "Object is disposed".
 *
 * When a page unmounts (e.g. navigating to /portfolio), the chart's container
 * shrinks and its ResizeObserver queues a redraw for the next animation frame.
 * Removing the chart synchronously disposes the canvases that redraw then
 * touches. So: stop auto-sizing first (no new redraws), and remove the chart
 * after any already-queued frame has run.
 */
export function removeChartSafely(chart: IChartApi): void {
  try {
    chart.applyOptions({ autoSize: false });
  } catch {
    /* already gone */
  }
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      try {
        chart.remove();
      } catch {
        /* already removed */
      }
    }),
  );
}
