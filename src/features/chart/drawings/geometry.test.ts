import { describe, expect, it } from "vitest";
import {
  applyDrag,
  distToSegment,
  fibPrices,
  HIT_TOLERANCE,
  hitTest,
  logicalToTime,
  positionAnchors,
  positionStats,
  rayEnd,
  timeToLogical,
} from "./geometry";

const H = 3600;
const times = [0, H, 2 * H, 3 * H];

describe("time ↔ logical", () => {
  it("maps bar times to indices and interpolates between bars", () => {
    expect(timeToLogical(times, H, 2 * H)).toBe(2);
    expect(timeToLogical(times, H, 1.5 * H)).toBe(1.5);
  });
  it("extrapolates into the future and the past", () => {
    expect(timeToLogical(times, H, 6 * H)).toBe(6);
    expect(timeToLogical(times, H, -2 * H)).toBe(-2);
  });
  it("round-trips", () => {
    for (const t of [0, 1800, 2 * H, 10 * H, -H]) {
      expect(logicalToTime(times, H, timeToLogical(times, H, t)!)).toBe(t);
    }
  });
  it("handles empty data", () => {
    expect(timeToLogical([], H, 0)).toBeNull();
    expect(logicalToTime([], H, 0)).toBeNull();
  });
});

describe("hit testing", () => {
  it("measures distance to a segment, clamped to its ends", () => {
    expect(distToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(distToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
  });
  it("prefers handles over the body", () => {
    const a = { x: 0, y: 0 };
    const b = { x: 100, y: 100 };
    expect(hitTest({ type: "segment", a, b }, [a, b], { x: 2, y: 1 })).toEqual({ part: "handle", index: 0 });
    expect(hitTest({ type: "segment", a, b }, [a, b], { x: 50, y: 52 })).toEqual({ part: "body" });
    expect(hitTest({ type: "segment", a, b }, [a, b], { x: 50, y: 80 })).toBeNull();
  });
  it("hits horizontal lines anywhere along the width, and rectangles inside", () => {
    expect(hitTest({ type: "hline", y: 40 }, [], { x: 999, y: 44 })).toEqual({ part: "body" });
    expect(hitTest({ type: "rect", a: { x: 10, y: 10 }, b: { x: 50, y: 50 } }, [], { x: 30, y: 30 })).toEqual(
      { part: "body" },
    );
  });
});

describe("ray & fib", () => {
  it("extends a ray to the pane edge", () => {
    expect(rayEnd({ x: 0, y: 0 }, { x: 10, y: 5 }, 100, 1000)).toEqual({ x: 100, y: 50 });
  });
  it("computes Fibonacci retracement prices (0 at the second anchor)", () => {
    const levels = fibPrices({ t: 0, p: 100 }, { t: 1, p: 200 });
    expect(levels.find((l) => l.level === 0)?.price).toBe(200);
    expect(levels.find((l) => l.level === 1)?.price).toBe(100);
    expect(levels.find((l) => l.level === 0.618)?.price).toBeCloseTo(138.2, 6);
  });
});

describe("dragging", () => {
  const line = [
    { t: 0, p: 100 },
    { t: 10, p: 110 },
  ];
  it("moves the whole drawing by the pointer delta", () => {
    expect(applyDrag("trend", line, "body", { t: 5, p: 105 }, { t: 7, p: 103 })).toEqual([
      { t: 2, p: 98 },
      { t: 12, p: 108 },
    ]);
  });
  it("moves only the grabbed endpoint", () => {
    expect(applyDrag("trend", line, 1, { t: 10, p: 110 }, { t: 12, p: 120 })).toEqual([
      { t: 0, p: 100 },
      { t: 12, p: 120 },
    ]);
  });
});

describe("long / short positions", () => {
  const long = positionAnchors("long", { t: 0, p: 100 }, 20, 5);
  it("defaults to a 2:1 reward-to-risk box on the right side of entry", () => {
    expect(long).toEqual([
      { t: 0, p: 100 },
      { t: 20, p: 110 },
      { t: 20, p: 95 },
    ]);
    expect(positionAnchors("short", { t: 0, p: 100 }, 20, 5).map((a) => a.p)).toEqual([100, 90, 105]);
  });
  it("reports % to target and stop, and R:R", () => {
    const s = positionStats("long", long)!;
    expect(s.targetPct).toBeCloseTo(0.1);
    expect(s.stopPct).toBeCloseTo(0.05);
    expect(s.rr).toBeCloseTo(2);
    expect(positionStats("long", [long[0]!, long[1]!, { t: 20, p: 101 }])!.rr).toBeNull(); // stop above entry
  });
  it("drags target, stop and the right edge independently; the box never flips", () => {
    expect(applyDrag("long", long, 1, long[1]!, { t: 20, p: 130 })[1]).toEqual({ t: 20, p: 130 });
    expect(applyDrag("long", long, 2, long[2]!, { t: 20, p: 90 })[2]).toEqual({ t: 20, p: 90 });
    const edge = applyDrag("long", long, 3, { t: 20, p: 100 }, { t: -50, p: 100 });
    expect(edge[1]!.t).toBe(1);
    expect(edge[2]!.t).toBe(1);
  });
  it("hits anywhere inside the box", () => {
    const shape = {
      type: "position" as const,
      x0: 10,
      x1: 110,
      ys: [50, 10, 70] as [number, number, number],
    };
    expect(hitTest(shape, [], { x: 60, y: 30 })).toEqual({ part: "body" });
    expect(hitTest(shape, [], { x: 60, y: 90 })).toBeNull();
  });
});

describe("touch-friendly hit targets", () => {
  it("a finger 12px off a line still hits it with the touch tolerance", () => {
    const shape = { type: "segment" as const, a: { x: 0, y: 0 }, b: { x: 200, y: 0 } };
    expect(hitTest(shape, [], { x: 100, y: 12 })).toBeNull();
    expect(hitTest(shape, [], { x: 100, y: 12 }, HIT_TOLERANCE.touch)).toEqual({ part: "body" });
  });
  it("picks the nearest handle when two are close", () => {
    const a = { x: 0, y: 0 };
    const b = { x: 6, y: 0 };
    expect(hitTest({ type: "segment", a, b }, [a, b], { x: 5, y: 0 })).toEqual({ part: "handle", index: 1 });
  });
  it("vertical lines hit along their full height", () => {
    expect(hitTest({ type: "vline", x: 50 }, [], { x: 53, y: 400 })).toEqual({ part: "body" });
  });
});
