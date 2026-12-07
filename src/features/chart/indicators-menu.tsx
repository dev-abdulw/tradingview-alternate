"use client";

import { Activity, Check, Sparkles } from "lucide-react";
import { Button } from "@/ui/button";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Tooltip } from "@/ui/tooltip";
import { hasRecommendedSet, RECOMMENDED_INDICATORS, useChart } from "./chart-store";
import {
  GROUP_LABEL,
  INDICATOR_KINDS,
  INDICATOR_META,
  type IndicatorGroup,
  type IndicatorKind,
} from "./indicator-config";

/** One line under each name, so the menu explains itself before you add anything. */
const TAGLINE: Record<IndicatorKind, string> = {
  sma: "Smooth average price · trend direction",
  ema: "Faster average · trend and pullbacks",
  supertrend: "Trend line that flips up or down",
  adx: "Is there a trend, and how strong?",
  rsi: "Overbought / oversold, 0–100",
  macd: "Momentum building or fading",
  stochrsi: "Fast overbought / oversold signals",
  vwap: "Today's average price paid",
  obv: "Is volume flowing in or out?",
  mfi: "Buying vs selling pressure, with volume",
  cvd: "Order flow: are buyers or sellers pushing?",
  bb: "Price range · squeezes before big moves",
  atr: "How much price moves per candle",
};

const GROUPS: IndicatorGroup[] = ["trend", "momentum", "volume", "volatility"];

/** Add indicators, grouped by what they tell you. Hover an item for a plain-words explanation. */
export function IndicatorsMenu() {
  const indicators = useChart((s) => s.indicators);
  const toggle = useChart((s) => s.toggleIndicator);
  const count = (k: string) => indicators.filter((c) => c.kind === k).length;
  const recommendedOn = hasRecommendedSet(indicators);
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Indicators">
          <Activity />
          <span className="hidden xl:inline">Indicators</span>
          {indicators.length > 0 && (
            <span className="num rounded-[4px] bg-accent-muted px-1 text-meta text-accent">
              {indicators.length}
            </span>
          )}
        </Button>
      </MenuTrigger>
      <MenuContent className="w-80">
        {GROUPS.map((g, gi) => (
          <div key={g} role="group" aria-label={GROUP_LABEL[g]}>
            {gi > 0 && <MenuSeparator />}
            <MenuLabel>{GROUP_LABEL[g]}</MenuLabel>
            {INDICATOR_KINDS.filter((k) => INDICATOR_META[k].group === g).map((k) => {
              const m = INDICATOR_META[k];
              return (
                <Tooltip
                  key={k}
                  side="right"
                  align="start"
                  content={
                    <span className="block max-w-64 leading-relaxed">
                      {m.about}
                      <br />
                      <span className="opacity-80">{m.read}</span>
                    </span>
                  }
                >
                  <MenuItem
                    onSelect={() => toggle(k)}
                    aria-checked={count(k) > 0}
                    role="menuitemcheckbox"
                    className="h-auto py-1.5"
                    shortcut={m.pane === "own" ? "pane" : undefined}
                    icon={count(k) ? <Check /> : <span className="size-4" />}
                  >
                    <span className="flex flex-col">
                      <span>{m.name}</span>
                      <span className="text-meta text-fg-subtle">{TAGLINE[k]}</span>
                    </span>
                  </MenuItem>
                </Tooltip>
              );
            })}
          </div>
        ))}
        <MenuSeparator />
        <MenuItem
          className="h-auto py-1.5"
          role="menuitemcheckbox"
          aria-checked={recommendedOn}
          icon={recommendedOn ? <Check /> : <Sparkles />}
          onSelect={() => useChart.getState().toggleRecommendedIndicators()}
        >
          <span className="flex flex-col">
            <span>Use recommended set</span>
            <span className="text-meta text-fg-subtle">
              {RECOMMENDED_INDICATORS.map((k) => INDICATOR_META[k].short).join(", ")} · click again to remove
            </span>
          </span>
        </MenuItem>
        <div className="px-2 pt-2 pb-1 text-meta text-fg-subtle">
          Click an indicator again to remove it. Tap ⓘ on the chart for what it means; hover a legend row to
          edit, hide or remove it.
        </div>
      </MenuContent>
    </Menu>
  );
}
