/**
 * Pure geometry for chart drawings: time ↔ logical-index mapping (works past
 * the last bar, where the chart has no timestamps), hit testing, drag rules and
 * position (long/short) maths. No DOM, so it's unit-tested directly.
 */

export type DrawingType = "trend" | "ray" | "hline" | "hray" | "vline" | "rect" | "fib" | "long" | "short";
export const DRAWING_TYPES = [
  "trend",
  "ray",
  "hline",
  "hray",
  "vline",
  "rect",
  "fib",
  "long",
  "short",
] as const satisfies readonly DrawingType[];

/** A drawing anchor: time in seconds (UTC), price in quote units. */
export type Anchor = { t: number; p: number };

/** Clicks needed to place. Positions are placed with one click (entry) and sensible defaults. */
export const POINTS_NEEDED: Record<DrawingType, 1 | 2> = {
  trend: 2,
  ray: 2,
  hline: 1,
  hray: 1,
  vline: 1,
  rect: 2,
  fib: 2,
  long: 1,
  short: 1,
};

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

export const isPosition = (t: DrawingType): t is "long" | "short" => t === "long" || t === "short";

/**
 * Logical (fractional bar index) for a time. Inside the data it interpolates
 * between bars; beyond either end it extrapolates with the bar interval.
 * `times` are bar open times in seconds, ascending.
 */
export function timeToLogical(times: readonly number[], intervalSec: number, t: number): number | null {
  const n = times.length;
  if (n === 0 || intervalSec <= 0) return null;
  const first = times[0]!;
  const last = times[n - 1]!;
  if (t >= last) return n - 1 + (t - last) / intervalSec;
  if (t <= first) return (t - first) / intervalSec;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= t) lo = mid;
    else hi = mid;
  }
  const a = times[lo]!;
  const b = times[hi]!;
  return lo + (b === a ? 0 : (t - a) / (b - a));
}

export function logicalToTime(times: readonly number[], intervalSec: number, logical: number): number | null {
  const n = times.length;
  if (n === 0 || intervalSec <= 0) return null;
  if (logical >= n - 1) return Math.round(times[n - 1]! + (logical - (n - 1)) * intervalSec);
  if (logical <= 0) return Math.round(times[0]! + logical * intervalSec);
  const i = Math.floor(logical);
  const a = times[i]!;
  const b = times[i + 1]!;
  return Math.round(a + (logical - i) * (b - a));
}

export type Pt = { x: number; y: number };

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy));
}

/** Ray from a through b, clipped to a w×h box (extends to whichever edge it meets first). */
export function rayEnd(a: Pt, b: Pt, w: number, h: number): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return b;
  const ts = [
    dx > 0 ? (w - a.x) / dx : dx < 0 ? -a.x / dx : Infinity,
    dy > 0 ? (h - a.y) / dy : dy < 0 ? -a.y / dy : Infinity,
  ].filter((t) => t > 0);
  const t = Math.max(1, Math.min(...ts, 1e6));
  return { x: a.x + dx * t, y: a.y + dy * t };
}

export function fibPrices(a: Anchor, b: Anchor): { level: number; price: number }[] {
  // TradingView convention: level 0 at the second point, 1 at the first.
  return FIB_LEVELS.map((level) => ({ level, price: b.p + (a.p - b.p) * level }));
}

/* -------------------------------- positions ------------------------------- */

/**
 * A position is stored as three anchors: [entry (start time, entry price),
 * target (end time, target price), stop (end time, stop price)].
 */
export function positionAnchors(
  type: "long" | "short",
  entry: Anchor,
  endT: number,
  riskPrice: number,
): Anchor[] {
  const dir = type === "long" ? 1 : -1;
  // Default reward:risk of 2, like TradingView's starting box.
  return [entry, { t: endT, p: entry.p + dir * 2 * riskPrice }, { t: endT, p: entry.p - dir * riskPrice }];
}

export type PositionStats = {
  /** Price move to target / stop, as a fraction of entry (always positive when on the right side). */
  targetPct: number;
  stopPct: number;
  /** Reward ÷ risk; null when the stop is on the wrong side or at the entry. */
  rr: number | null;
};

export function positionStats(type: "long" | "short", pts: readonly Anchor[]): PositionStats | null {
  const [e, t, s] = pts;
  if (!e || !t || !s || e.p === 0) return null;
  const dir = type === "long" ? 1 : -1;
  const reward = dir * (t.p - e.p);
  const risk = dir * (e.p - s.p);
  return { targetPct: reward / e.p, stopPct: risk / e.p, rr: risk > 0 ? reward / risk : null };
}

/* ---------------------------------- drag ---------------------------------- */

/** Which part of a drawing is being dragged: the whole thing, or one handle. */
export type DragPart = "body" | number;

/**
 * New anchors while dragging. `start` is where the drag began, `cur` where the
 * pointer is now (both as anchors). Positions have four handles:
 * 0 = entry (left edge, entry price), 1 = target, 2 = stop, 3 = right edge.
 */
export function applyDrag(
  type: DrawingType,
  original: readonly Anchor[],
  part: DragPart,
  start: Anchor,
  cur: Anchor,
): Anchor[] {
  if (part === "body") {
    const dt = cur.t - start.t;
    const dp = cur.p - start.p;
    return original.map((a) => ({ t: a.t + dt, p: a.p + dp }));
  }
  if (isPosition(type)) {
    const [e, t, s] = original as [Anchor, Anchor, Anchor];
    switch (part) {
      case 0:
        return [{ t: cur.t, p: cur.p }, t, s];
      case 1:
        return [e, { t: t.t, p: cur.p }, s];
      case 2:
        return [e, t, { t: s.t, p: cur.p }];
      default:
        // Right edge: never let the box collapse or flip past the entry.
        return [e, { t: Math.max(cur.t, e.t + 1), p: t.p }, { t: Math.max(cur.t, e.t + 1), p: s.p }];
    }
  }
  return original.map((a, i) => (i === part ? cur : a));
}

/* ---------------------------------- hits ---------------------------------- */

export type HitShape =
  | { type: "hline"; y: number }
  | { type: "vline"; x: number }
  | { type: "segment"; a: Pt; b: Pt }
  | { type: "rect"; a: Pt; b: Pt }
  | { type: "fib"; a: Pt; b: Pt; ys: number[] }
  | { type: "position"; x0: number; x1: number; ys: [number, number, number] };

/** Default hit tolerance in px for a mouse; touch should pass a larger one. */
export const HIT_TOLERANCE = { mouse: 6, touch: 14 } as const;

/** Hit test in pixels. Handles win over the body so endpoints stay grabbable on short lines. */
export function hitTest(
  shape: HitShape,
  handles: Pt[],
  p: Pt,
  tol: number = HIT_TOLERANCE.mouse,
): { part: "body" } | { part: "handle"; index: number } | null {
  let best = -1;
  let bestD = tol + 3;
  handles.forEach((h, i) => {
    const d = Math.hypot(p.x - h.x, p.y - h.y);
    if (d <= bestD) {
      best = i;
      bestD = d;
    }
  });
  if (best >= 0) return { part: "handle", index: best };
  switch (shape.type) {
    case "hline":
      return Math.abs(p.y - shape.y) <= tol ? { part: "body" } : null;
    case "vline":
      return Math.abs(p.x - shape.x) <= tol ? { part: "body" } : null;
    case "segment":
      return distToSegment(p, shape.a, shape.b) <= tol ? { part: "body" } : null;
    case "rect": {
      const x0 = Math.min(shape.a.x, shape.b.x);
      const x1 = Math.max(shape.a.x, shape.b.x);
      const y0 = Math.min(shape.a.y, shape.b.y);
      const y1 = Math.max(shape.a.y, shape.b.y);
      const inside = p.x >= x0 - tol && p.x <= x1 + tol && p.y >= y0 - tol && p.y <= y1 + tol;
      return inside ? { part: "body" } : null;
    }
    case "fib": {
      const x0 = Math.min(shape.a.x, shape.b.x) - tol;
      const x1 = Math.max(shape.a.x, shape.b.x) + tol;
      if (p.x < x0 || p.x > x1) return null;
      return shape.ys.some((y) => Math.abs(p.y - y) <= tol) ? { part: "body" } : null;
    }
    case "position": {
      const x0 = Math.min(shape.x0, shape.x1) - tol;
      const x1 = Math.max(shape.x0, shape.x1) + tol;
      const y0 = Math.min(...shape.ys) - tol;
      const y1 = Math.max(...shape.ys) + tol;
      return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 ? { part: "body" } : null;
    }
  }
}
