"use client";

import { Crosshair, Eye, EyeOff, Magnet, Trash2 } from "lucide-react";
import { Fragment } from "react";
import { useChart } from "@/features/chart/chart-store";
import { useDrawings } from "@/features/chart/drawings/drawings-store";
import { DRAWING_TOOLS } from "@/features/chart/drawings/tools";
import { useHotkeys } from "@/lib/hooks/use-hotkeys";
import { IconButton } from "@/ui/icon-button";

/** Left drawing rail: tools apply to the active chart; drawings are saved per symbol. */
export function DrawingToolbar() {
  const tool = useChart((s) => s.tool);
  const setTool = useChart((s) => s.setTool);
  const magnet = useChart((s) => s.magnet);
  const hidden = useChart((s) => s.drawingsHidden);

  useHotkeys(
    Object.fromEntries(
      DRAWING_TOOLS.map((t) => [t.key.toLowerCase(), () => setTool(tool === t.id ? "cursor" : t.id)]),
    ),
  );

  return (
    <nav
      aria-label="Drawing tools"
      className="flex w-11 shrink-0 [scrollbar-width:none] flex-col items-center gap-0.5 overflow-y-auto bg-panel py-1.5"
    >
      <IconButton
        size="md"
        label="Crosshair"
        icon={<Crosshair />}
        shortcut="Esc"
        tooltipSide="right"
        active={tool === "cursor"}
        onClick={() => setTool("cursor")}
      />
      {DRAWING_TOOLS.map((t, i) => (
        <Fragment key={t.id}>
          {i > 0 && DRAWING_TOOLS[i - 1]!.group !== t.group && (
            <div aria-hidden="true" className="my-1 h-px w-6 shrink-0 bg-line" />
          )}
          <IconButton
            size="md"
            label={t.label}
            icon={t.icon}
            shortcut={t.key}
            tooltipSide="right"
            active={tool === t.id}
            onClick={() => setTool(tool === t.id ? "cursor" : t.id)}
          />
        </Fragment>
      ))}
      <div aria-hidden="true" className="my-1 h-px w-6 shrink-0 bg-line" />
      <IconButton
        size="md"
        label={magnet ? "Magnet on (snap to OHLC)" : "Magnet off"}
        icon={<Magnet />}
        tooltipSide="right"
        active={magnet}
        onClick={() => useChart.getState().toggleMagnet()}
      />
      <IconButton
        size="md"
        label={hidden ? "Show drawings" : "Hide drawings"}
        icon={hidden ? <EyeOff /> : <Eye />}
        tooltipSide="right"
        active={hidden}
        onClick={() => useChart.getState().toggleDrawingsHidden()}
      />
      <div className="flex-1" />
      <IconButton
        size="md"
        label="Remove all drawings on this symbol"
        icon={<Trash2 />}
        tooltipSide="right"
        onClick={() => useDrawings.getState().removeAll(useChart.getState().symbol)}
      />
    </nav>
  );
}
