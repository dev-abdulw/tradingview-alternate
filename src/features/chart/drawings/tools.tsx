import type { ReactNode } from "react";
import {
  FibIcon,
  HorizontalLineIcon,
  HorizontalRayIcon,
  LongPositionIcon,
  RayIcon,
  RectangleToolIcon,
  ShortPositionIcon,
  TrendLineIcon,
  VerticalLineIcon,
} from "@/ui/icons";
import type { DrawingType } from "./geometry";

export type ToolInfo = {
  id: DrawingType;
  label: string;
  icon: ReactNode;
  /** Single-key shortcut (desktop). */
  key: string;
  /** One-line "how to place it", shown while the tool is active. */
  hint: string;
  group: "lines" | "shapes" | "trading";
};

/** Every drawing tool, in toolbar order. Shared by the desktop rail, the phone menu and the shortcut sheet. */
export const DRAWING_TOOLS: ToolInfo[] = [
  {
    id: "trend",
    label: "Trend line",
    icon: <TrendLineIcon />,
    key: "T",
    hint: "Click two points, or press and drag",
    group: "lines",
  },
  {
    id: "ray",
    label: "Ray",
    icon: <RayIcon />,
    key: "R",
    hint: "Click two points, or press and drag; it extends past the second",
    group: "lines",
  },
  {
    id: "hline",
    label: "Horizontal line",
    icon: <HorizontalLineIcon />,
    key: "H",
    hint: "Click a price",
    group: "lines",
  },
  {
    id: "hray",
    label: "Horizontal ray",
    icon: <HorizontalRayIcon />,
    key: "J",
    hint: "Click where it should start; it runs to the right",
    group: "lines",
  },
  {
    id: "vline",
    label: "Vertical line",
    icon: <VerticalLineIcon />,
    key: "V",
    hint: "Click a candle",
    group: "lines",
  },
  {
    id: "rect",
    label: "Rectangle",
    icon: <RectangleToolIcon />,
    key: "B",
    hint: "Click two corners, or press and drag",
    group: "shapes",
  },
  {
    id: "fib",
    label: "Fibonacci retracement",
    icon: <FibIcon />,
    key: "F",
    hint: "From the swing start to the swing end: click two points, or drag",
    group: "shapes",
  },
  {
    id: "long",
    label: "Long position",
    icon: <LongPositionIcon />,
    key: "L",
    hint: "Click your entry; then drag the green (target) and red (stop) edges",
    group: "trading",
  },
  {
    id: "short",
    label: "Short position",
    icon: <ShortPositionIcon />,
    key: "S",
    hint: "Click your entry; then drag the green (target) and red (stop) edges",
    group: "trading",
  },
];

export const toolInfo = (id: DrawingType) => DRAWING_TOOLS.find((t) => t.id === id)!;
