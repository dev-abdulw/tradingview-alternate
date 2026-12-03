"use client";

import { Eye, EyeOff, Magnet, PencilLine, Trash2 } from "lucide-react";
import { Fragment } from "react";
import { useChart } from "@/features/chart/chart-store";
import { cn } from "@/lib/utils/cn";
import { Button } from "@/ui/button";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { useDrawings } from "./drawings-store";
import { DRAWING_TOOLS } from "./tools";

const GROUP_LABEL = { lines: "Lines", shapes: "Shapes", trading: "Trading" } as const;

/** Drawing tools for screens without the left rail (phones): one menu, same tools and order. */
export function DrawingMenu() {
  const tool = useChart((s) => s.tool);
  const magnet = useChart((s) => s.magnet);
  const hidden = useChart((s) => s.drawingsHidden);
  const active = tool !== "cursor";
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Drawing tools"
          className={cn("shrink-0", active && "bg-accent-muted text-accent")}
        >
          <PencilLine />
        </Button>
      </MenuTrigger>
      <MenuContent className="w-64">
        {DRAWING_TOOLS.map((t, i) => (
          <Fragment key={t.id}>
            {(i === 0 || DRAWING_TOOLS[i - 1]!.group !== t.group) && (
              <>
                {i > 0 && <MenuSeparator />}
                <MenuLabel>{GROUP_LABEL[t.group]}</MenuLabel>
              </>
            )}
            <MenuItem
              className="h-10"
              icon={t.icon}
              shortcut={tool === t.id ? "✓ Active" : undefined}
              onSelect={() => useChart.getState().setTool(t.id)}
            >
              {t.label}
            </MenuItem>
          </Fragment>
        ))}
        <MenuSeparator />
        <MenuItem
          className="h-10"
          icon={<Magnet />}
          shortcut={magnet ? "On" : "Off"}
          onSelect={() => useChart.getState().toggleMagnet()}
        >
          Magnet (snap to candles)
        </MenuItem>
        <MenuItem
          className="h-10"
          icon={hidden ? <EyeOff /> : <Eye />}
          onSelect={() => useChart.getState().toggleDrawingsHidden()}
        >
          {hidden ? "Show drawings" : "Hide drawings"}
        </MenuItem>
        <MenuItem
          className="h-10"
          icon={<Trash2 />}
          destructive
          onSelect={() => useDrawings.getState().removeAll(useChart.getState().symbol)}
        >
          Remove all drawings
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
