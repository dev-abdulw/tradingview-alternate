"use client";

import { Copy, Trash2, X } from "lucide-react";
import { useChart } from "@/features/chart/chart-store";
import { formatHotkey, useHotkeys } from "@/lib/hooks/use-hotkeys";
import { useCoarsePointer } from "@/lib/hooks/use-media";
import { cn } from "@/lib/utils/cn";
import { IconButton } from "@/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import type { ChartColors } from "../chart-colors";
import { INDICATOR_COLORS } from "../indicator-config";
import { LINE_STYLES, useDrawings, type DrawingRow } from "./drawings-store";
import { isPosition } from "./geometry";
import { toolInfo } from "./tools";

/** "Trend line · Click two points, or press and drag", with a way out. Shown while a tool is active. */
export function DrawingHint() {
  const tool = useChart((s) => s.tool);
  const touch = useCoarsePointer();
  if (tool === "cursor") return null;
  const t = toolInfo(tool);
  const hint = touch ? t.hint.replace(/Click/g, "Tap").replace(/click/g, "tap") : t.hint;
  return (
    <div
      role="status"
      className="pointer-events-auto absolute top-12 left-1/2 z-20 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2 rounded-control border border-line bg-elevated py-1 pr-1 pl-3 text-cell shadow-md"
    >
      <span className="truncate">
        <span className="font-medium text-fg">{t.label}</span>
        <span className="text-fg-muted"> · {hint}</span>
      </span>
      <IconButton
        size={touch ? "md" : "xs"}
        label="Cancel drawing"
        shortcut="Esc"
        icon={<X />}
        tooltip={!touch}
        onClick={() => useChart.getState().setTool("cursor")}
      />
    </div>
  );
}

const STYLE_DASH: Record<(typeof LINE_STYLES)[number], string> = {
  solid: "",
  dashed: "6 4",
  dotted: "1.5 3",
};

/** Floating bar for the selected drawing: color, width, line style, copy, delete (like TradingView's). */
export function SelectedDrawingBar({
  drawing,
  colors,
  timeframeMs,
}: {
  drawing: DrawingRow;
  colors: ChartColors;
  timeframeMs: number;
}) {
  const touch = useCoarsePointer();
  const store = useDrawings.getState;
  const { id, data } = drawing;
  const width = data.width ?? 2;
  const style = data.style ?? "solid";
  const position = isPosition(data.type);
  const nudge = (timeframeMs / 1000) * 5;
  const size = touch ? "md" : "sm";

  useHotkeys({ "mod+d": (e) => (e.preventDefault(), store().duplicate(id, nudge)) });

  return (
    <div
      role="toolbar"
      aria-label={`${toolInfo(data.type).label} options`}
      className="pointer-events-auto absolute top-12 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-control border border-line bg-elevated p-1 shadow-md"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span className="px-2 text-cell font-medium whitespace-nowrap text-fg-muted">
        {toolInfo(data.type).label}
      </span>
      {!position && (
        <>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Color"
                className={cn(
                  "inline-flex items-center justify-center rounded-[5px] hover:bg-hover",
                  touch ? "size-8" : "size-7",
                )}
              >
                <span
                  className="size-4 rounded-full ring-1 ring-line"
                  style={{ background: colors.token(data.color) }}
                />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-2" align="center">
              <div className="flex gap-1.5" role="radiogroup" aria-label="Drawing color">
                {INDICATOR_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={data.color === c}
                    aria-label={c}
                    onClick={() => store().updateStyle(id, { color: c })}
                    className={cn(
                      "rounded-full ring-offset-2 ring-offset-elevated",
                      touch ? "size-7" : "size-5",
                      data.color === c && "ring-2 ring-accent",
                    )}
                    style={{ background: colors.token(c) }}
                  />
                ))}
              </div>
            </PopoverContent>
          </Popover>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`Line: ${width}px ${style}`}
                className={cn(
                  "inline-flex items-center justify-center rounded-[5px] text-fg-muted hover:bg-hover hover:text-fg",
                  touch ? "h-8 w-10" : "h-7 w-9",
                )}
              >
                <svg width="20" height="12" aria-hidden="true">
                  <line
                    x1="1"
                    y1="6"
                    x2="19"
                    y2="6"
                    stroke="currentColor"
                    strokeWidth={width}
                    strokeDasharray={STYLE_DASH[style]}
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-2" align="center">
              <div className="mb-2 flex gap-1" role="radiogroup" aria-label="Line width">
                {([1, 2, 3, 4] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    role="radio"
                    aria-checked={width === w}
                    aria-label={`${w}px`}
                    onClick={() => store().updateStyle(id, { width: w })}
                    className={cn(
                      "inline-flex h-8 w-10 items-center justify-center rounded-[5px] hover:bg-hover",
                      width === w && "bg-active",
                    )}
                  >
                    <svg width="24" height="12" aria-hidden="true">
                      <line x1="2" y1="6" x2="22" y2="6" stroke="currentColor" strokeWidth={w} />
                    </svg>
                  </button>
                ))}
              </div>
              <div className="flex gap-1" role="radiogroup" aria-label="Line style">
                {LINE_STYLES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={style === s}
                    aria-label={s}
                    onClick={() => store().updateStyle(id, { style: s })}
                    className={cn(
                      "inline-flex h-8 w-[54px] items-center justify-center rounded-[5px] hover:bg-hover",
                      style === s && "bg-active",
                    )}
                  >
                    <svg width="36" height="12" aria-hidden="true">
                      <line
                        x1="2"
                        y1="6"
                        x2="34"
                        y2="6"
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeDasharray={STYLE_DASH[s]}
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </>
      )}
      <IconButton
        size={size}
        label="Copy"
        shortcut={touch ? undefined : formatHotkey("mod+d")}
        tooltip={!touch}
        icon={<Copy />}
        onClick={() => store().duplicate(id, nudge)}
      />
      <IconButton
        size={size}
        label="Delete"
        shortcut={touch ? undefined : "⌫"}
        tooltip={!touch}
        icon={<Trash2 />}
        onClick={() => store().remove(id)}
      />
      <IconButton
        size={size}
        label="Deselect"
        tooltip={!touch}
        icon={<X />}
        onClick={() => store().select(null)}
      />
    </div>
  );
}
