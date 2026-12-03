/**
 * Renders drawings on the price pane (as a Lightweight Charts pane primitive)
 * and handles placement, selection and dragging with pointer events.
 *
 * Placement works like TradingView, with mouse, pen or finger:
 *  - click, click: first point, then the second (a rubber-band follows the pointer);
 *  - press and drag: first point where you press, second where you let go.
 * While placing or dragging, the chart doesn't pan or zoom. Positions (long /
 * short) are placed with one click and start as a 2:1 reward-to-risk box.
 */
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";
import { formatPrice } from "@/lib/market-data/precision";
import type { ChartColors } from "../chart-colors";
import { toTime, type ChartController } from "../chart-controller";
import type { DrawingRow, LineStyleName } from "./drawings-store";
import {
  applyDrag,
  FIB_LEVELS,
  fibPrices,
  HIT_TOLERANCE,
  hitTest,
  isPosition,
  logicalToTime,
  POINTS_NEEDED,
  positionAnchors,
  positionStats,
  rayEnd,
  timeToLogical,
  type Anchor,
  type DragPart,
  type DrawingType,
  type HitShape,
  type Pt,
} from "./geometry";

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];

export type LayerState = {
  drawings: DrawingRow[];
  selectedId: string | null;
  hidden: boolean;
  tool: DrawingType | null;
  magnet: boolean;
  colors: ChartColors;
  decimals: number;
  locale: string;
  intervalSec: number;
};

export type LayerCallbacks = {
  onCreate: (type: DrawingType, points: Anchor[]) => void;
  onUpdate: (id: string, points: Anchor[]) => void;
  onSelect: (id: string | null) => void;
};

type Drag = {
  id: string;
  type: DrawingType;
  part: DragPart;
  start: Anchor;
  original: Anchor[];
  moved: boolean;
};

/** Bars a new position box spans, and its default risk distance in px. */
/** On-screen width of a new position box (px), like TradingView's starting size. */
const POSITION_WIDTH_PX = 160;
const POSITION_RISK_PX = 40;
const DEFAULT_WIDTH = 2;

export class DrawingsLayer implements ISeriesPrimitive<Time> {
  private state: LayerState;
  private requestUpdate: (() => void) | null = null;
  private draft: { type: DrawingType; points: Anchor[]; cursor: Anchor | null } | null = null;
  private drag: Drag | null = null;
  /** True between pointerdown and pointerup while a drawing tool is active. */
  private placing = false;
  /** Whether this press started the draft (vs. the second click of click-click). */
  private pressStartedDraft = false;
  /** Live geometry while dragging (committed on pointer up). */
  private livePoints = new Map<string, Anchor[]>();
  private hoverId: string | null = null;
  private down: { x: number; y: number } | null = null;
  private pointerType = "mouse";
  private times: number[] = [];
  private timesSig = "";
  private readonly view: IPrimitivePaneView;
  private offMain: () => void = () => {};

  constructor(
    private readonly ctl: ChartController,
    initial: LayerState,
    private readonly cb: LayerCallbacks,
  ) {
    this.state = initial;
    this.view = { renderer: () => ({ draw: (t) => this.draw(t) }), zOrder: () => "top" };
    // Attached to the price series (not the pane) so drawings paint above the candles.
    // The series is recreated when the chart type changes, so re-attach then.
    ctl.main.attachPrimitive(this);
    this.offMain = ctl.onMainChange(() => ctl.main.attachPrimitive(this));
    const el = ctl.container;
    el.addEventListener("pointerdown", this.onDown, true);
    el.addEventListener("mousedown", this.swallow, true);
    el.addEventListener("touchstart", this.swallow, { capture: true, passive: false });
    el.addEventListener("touchmove", this.swallow, { capture: true, passive: false });
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onCancel);
  }

  /* ----------------------------- primitive API ---------------------------- */

  attached({ requestUpdate }: SeriesAttachedParameter<Time>) {
    this.requestUpdate = requestUpdate;
  }
  detached() {
    this.requestUpdate = null;
  }
  paneViews() {
    return [this.view];
  }
  updateAllViews() {}

  /* -------------------------------- public -------------------------------- */

  setState(next: Partial<LayerState>) {
    const toolChanged = next.tool !== undefined && next.tool !== this.state.tool;
    this.state = { ...this.state, ...next };
    if (toolChanged) {
      this.draft = null;
      this.placing = false;
    }
    this.ctl.container.style.cursor = this.state.tool ? "crosshair" : "";
    this.requestUpdate?.();
  }

  cancelDraft(): boolean {
    if (!this.draft) return false;
    this.draft = null;
    this.placing = false;
    this.requestUpdate?.();
    return true;
  }

  destroy() {
    const el = this.ctl.container;
    el.removeEventListener("pointerdown", this.onDown, true);
    el.removeEventListener("mousedown", this.swallow, true);
    el.removeEventListener("touchstart", this.swallow, true);
    el.removeEventListener("touchmove", this.swallow, true);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onCancel);
    this.offMain();
    try {
      this.ctl.main.detachPrimitive(this);
    } catch {
      /* chart already removed */
    }
    el.style.cursor = "";
  }

  /* ------------------------------ coordinates ----------------------------- */

  private syncTimes() {
    const d = this.ctl.data;
    const sig = `${d.length}|${d[0]?.time}|${d[d.length - 1]?.time}`;
    if (sig !== this.timesSig) {
      this.times = d.map((b) => toTime(b.time));
      this.timesSig = sig;
    }
  }

  private xOf(t: number): number | null {
    const l = timeToLogical(this.times, this.state.intervalSec, t);
    return l === null ? null : this.ctl.chart.timeScale().logicalToCoordinate(l as never);
  }

  private yOf(p: number): number | null {
    return this.ctl.main.priceToCoordinate(p);
  }

  private toPx(a: Anchor): Pt | null {
    const x = this.xOf(a.t);
    const y = this.yOf(a.p);
    return x === null || y === null ? null : { x, y };
  }

  /**
   * Pixel → anchor. Time snaps to the nearest bar (as on TradingView). With the
   * magnet on, price snaps to the bar's nearest OHLC, but only for placing points
   * and moving handles, never while moving a whole drawing.
   */
  private anchorAt(x: number, y: number, useMagnet = true): Anchor | null {
    this.syncTimes();
    const raw = this.ctl.chart.timeScale().coordinateToLogical(x);
    const price = this.ctl.main.coordinateToPrice(y);
    if (raw === null || price === null) return null;
    const logical = Math.round(raw);
    const t = logicalToTime(this.times, this.state.intervalSec, logical);
    if (t === null) return null;
    let p: number = price;
    const bar = this.ctl.data[logical];
    if (useMagnet && this.state.magnet && bar) {
      let best = Infinity;
      for (const v of [bar.open, bar.high, bar.low, bar.close]) {
        const vy = this.yOf(v);
        if (vy !== null && Math.abs(vy - y) < best) {
          best = Math.abs(vy - y);
          p = v;
        }
      }
    }
    return { t, p };
  }

  private paneSize() {
    const pane = this.ctl.paneRects()[0];
    return { width: this.ctl.chart.timeScale().width(), height: pane?.height ?? 0 };
  }

  private local(e: PointerEvent): Pt & { inPane: boolean } {
    const r = this.ctl.container.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const { width, height } = this.paneSize();
    return { x, y, inPane: y >= 0 && y <= height && x >= 0 && x <= width };
  }

  private tol() {
    return this.pointerType === "mouse" ? HIT_TOLERANCE.mouse : HIT_TOLERANCE.touch;
  }

  private pointsOf(d: DrawingRow): Anchor[] {
    return this.livePoints.get(d.id) ?? d.data.points;
  }

  /** Pixel geometry of a position: left/right x and entry/target/stop y. */
  private positionPx(anchors: Anchor[]) {
    const [e, t, s] = anchors;
    if (!e || !t || !s) return null;
    const x0 = this.xOf(e.t);
    const x1 = this.xOf(t.t);
    const yE = this.yOf(e.p);
    const yT = this.yOf(t.p);
    const yS = this.yOf(s.p);
    if (x0 === null || x1 === null || yE === null || yT === null || yS === null) return null;
    return { x0, x1, yE, yT, yS };
  }

  /** Hit shape and drag handles (in px) for a drawing. */
  private geometry(type: DrawingType, anchors: Anchor[]): { shape: HitShape; handles: Pt[] } | null {
    if (isPosition(type)) {
      const g = this.positionPx(anchors);
      if (!g) return null;
      return {
        shape: { type: "position", x0: g.x0, x1: g.x1, ys: [g.yE, g.yT, g.yS] },
        handles: [
          { x: g.x0, y: g.yE },
          { x: g.x0, y: g.yT },
          { x: g.x0, y: g.yS },
          { x: g.x1, y: g.yE },
        ],
      };
    }
    const pts = anchors.map((a) => this.toPx(a)).filter((x): x is Pt => x !== null);
    const [a, b] = pts;
    if (type === "vline") {
      const x = anchors[0] ? this.xOf(anchors[0].t) : null;
      return x === null ? null : { shape: { type: "vline", x }, handles: [] };
    }
    if (!a) return null;
    if (type === "hline") return { shape: { type: "hline", y: a.y }, handles: [] };
    if (type === "hray") {
      const { width } = this.paneSize();
      return { shape: { type: "segment", a, b: { x: width, y: a.y } }, handles: [a] };
    }
    if (!b) return null;
    if (type === "ray") {
      const { width, height } = this.paneSize();
      return { shape: { type: "segment", a, b: rayEnd(a, b, width, height) }, handles: pts };
    }
    if (type === "rect") return { shape: { type: "rect", a, b }, handles: pts };
    if (type === "fib") {
      const ys = fibPrices(anchors[0]!, anchors[1]!)
        .map((l) => this.yOf(l.price))
        .filter((v): v is number => v !== null);
      return { shape: { type: "fib", a, b, ys }, handles: pts };
    }
    return { shape: { type: "segment", a, b }, handles: pts };
  }

  private hit(p: Pt): { id: string; type: DrawingType; part: DragPart } | null {
    if (this.state.hidden) return null;
    // Selected drawing first (so its handles win), then topmost (last drawn) first.
    const order = [...this.state.drawings].reverse();
    const sel = order.findIndex((d) => d.id === this.state.selectedId);
    if (sel > 0) order.unshift(...order.splice(sel, 1));
    for (const d of order) {
      const g = this.geometry(d.data.type, this.pointsOf(d));
      if (!g) continue;
      const h = hitTest(g.shape, g.handles, p, this.tol());
      if (h) return { id: d.id, type: d.data.type, part: h.part === "handle" ? h.index : "body" };
    }
    return null;
  }

  /* ------------------------------- pointer -------------------------------- */

  /** Keep the chart from panning/zooming while we place or move a drawing. */
  private swallow = (e: Event) => {
    if (this.drag || this.placing) {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    }
  };

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.pointerType = e.pointerType || "mouse";
    this.syncTimes();
    const p = this.local(e);
    if (!p.inPane) return;
    this.down = { x: p.x, y: p.y };
    const tool = this.state.tool;
    if (tool) {
      this.placing = true;
      e.stopPropagation();
      e.preventDefault();
      const a = this.anchorAt(p.x, p.y);
      if (!a) return;
      if (!this.draft) {
        this.draft = { type: tool, points: [a], cursor: a };
        this.pressStartedDraft = true;
      } else {
        this.draft.cursor = a;
        this.pressStartedDraft = false;
      }
      this.requestUpdate?.();
      return;
    }
    const h = this.hit(p);
    if (!h) return;
    const d = this.state.drawings.find((x) => x.id === h.id);
    const start = this.anchorAt(p.x, p.y, h.part !== "body");
    if (!d || !start) return;
    this.cb.onSelect(h.id);
    this.drag = { id: h.id, type: h.type, part: h.part, start, original: d.data.points, moved: false };
    e.stopPropagation();
    e.preventDefault();
  };

  private onMove = (e: PointerEvent) => {
    const p = this.local(e);
    if (this.drag) {
      const cur = this.anchorAt(p.x, p.y, this.drag.part !== "body");
      if (!cur) return;
      const { type, part, original, start } = this.drag;
      this.drag.moved = true;
      this.livePoints.set(this.drag.id, applyDrag(type, original, part, start, cur));
      this.requestUpdate?.();
      return;
    }
    if (this.draft && (p.inPane || this.placing)) {
      this.draft.cursor = this.anchorAt(p.x, p.y);
      this.requestUpdate?.();
      return;
    }
    if (!this.state.tool && p.inPane && e.pointerType === "mouse") {
      const h = this.hit(p);
      const id = h?.id ?? null;
      this.ctl.container.style.cursor = h ? (h.part === "body" ? "move" : "pointer") : "";
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.requestUpdate?.();
      }
    }
  };

  private onUp = (e: PointerEvent) => {
    const p = this.local(e);
    const slop = this.pointerType === "mouse" ? 4 : 10;
    const moved = this.down !== null && Math.hypot(p.x - this.down.x, p.y - this.down.y) >= slop;
    const wasPress = this.down !== null;
    this.down = null;

    if (this.drag) {
      const { id, moved: dragged } = this.drag;
      const pts = this.livePoints.get(id);
      this.drag = null;
      this.livePoints.delete(id);
      if (dragged && pts) this.cb.onUpdate(id, pts);
      this.requestUpdate?.();
      return;
    }

    if (this.placing) {
      this.placing = false;
      const draft = this.draft;
      if (!draft || !wasPress) return;
      const need = POINTS_NEEDED[draft.type];
      if (need === 1) {
        this.finish(draft.type, [draft.points[0]!]);
        return;
      }
      // Second point: where the press-drag ended, or where the second click landed.
      if (this.pressStartedDraft && !moved) {
        this.requestUpdate?.(); // click-click: wait for the second click
        return;
      }
      const end = this.anchorAt(p.x, p.y) ?? draft.cursor;
      if (end) this.finish(draft.type, [draft.points[0]!, end]);
      return;
    }

    if (!wasPress || moved || !p.inPane) return;
    if (!this.hit(p)) this.cb.onSelect(null);
  };

  /** The browser took over the gesture (e.g. a system swipe): commit what we have. */
  private onCancel = (e: PointerEvent) => {
    if (this.drag) this.onUp(e);
    else if (this.placing) {
      this.placing = false;
      this.down = null;
    }
  };

  private finish(type: DrawingType, points: Anchor[]) {
    this.draft = null;
    let anchors = points;
    if (isPosition(type)) {
      const entry = points[0]!;
      const l = timeToLogical(this.times, this.state.intervalSec, entry.t) ?? 0;
      const spacing = this.ctl.chart.timeScale().options().barSpacing || 6;
      const bars = Math.max(3, Math.round(POSITION_WIDTH_PX / spacing));
      const endT = logicalToTime(this.times, this.state.intervalSec, l + bars) ?? entry.t + 1;
      const y = this.yOf(entry.p);
      const p2 = y === null ? null : this.ctl.main.coordinateToPrice(y + POSITION_RISK_PX);
      const risk = p2 === null ? entry.p * 0.01 : Math.abs(entry.p - p2) || entry.p * 0.01;
      anchors = positionAnchors(type, entry, endT, risk);
    }
    this.cb.onCreate(type, anchors);
    this.requestUpdate?.();
  }

  /* -------------------------------- drawing ------------------------------- */

  private draw(target: Target) {
    this.syncTimes();
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const size = { width: mediaSize.width, height: mediaSize.height };
      if (!this.state.hidden) {
        for (const d of this.state.drawings) {
          const selected = d.id === this.state.selectedId || this.drag?.id === d.id;
          this.paint(ctx, size, d.data.type, this.pointsOf(d), {
            color: this.state.colors.token(d.data.color),
            width: d.data.width ?? DEFAULT_WIDTH,
            style: d.data.style ?? "solid",
            selected,
            hovered: d.id === this.hoverId,
          });
        }
      }
      if (this.draft) {
        const pts = [...this.draft.points];
        if (POINTS_NEEDED[this.draft.type] === 2 && this.draft.cursor) pts.push(this.draft.cursor);
        const anchors =
          isPosition(this.draft.type) && pts[0]
            ? positionAnchors(this.draft.type, pts[0], pts[0].t + this.state.intervalSec, 0)
            : pts;
        if (!isPosition(this.draft.type)) {
          this.paint(ctx, size, this.draft.type, anchors, {
            color: this.state.colors.selection,
            width: DEFAULT_WIDTH,
            style: "solid",
            selected: true,
            hovered: false,
          });
        }
      }
    });
  }

  private paint(
    ctx: CanvasRenderingContext2D,
    size: { width: number; height: number },
    type: DrawingType,
    anchors: Anchor[],
    look: { color: string; width: number; style: LineStyleName; selected: boolean; hovered: boolean },
  ) {
    const { colors, decimals, locale } = this.state;
    const { color, width: lw, style, selected, hovered } = look;
    const fmt = (p: number) => formatPrice(p, decimals, locale);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lw + (hovered && !selected ? 0.5 : 0);
    ctx.lineCap = "round";
    ctx.setLineDash(style === "dashed" ? [6 * lw, 4 * lw] : style === "dotted" ? [lw, 3 * lw] : []);
    ctx.font = "11px Inter, ui-sans-serif, system-ui, sans-serif";
    ctx.textBaseline = "middle";

    const line = (p: Pt, q: Pt) => {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    };
    /** Filled label pill; `align` = which side of x the pill sits. */
    const pill = (
      text: string,
      x: number,
      y: number,
      bg: string,
      fg: string,
      align: "left" | "center" | "right",
    ) => {
      ctx.save();
      ctx.setLineDash([]);
      const w = ctx.measureText(text).width + 12;
      const left = align === "left" ? x : align === "right" ? x - w : x - w / 2;
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(left, y - 9, w, 18, 4);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.fillText(text, left + 6, y + 0.5);
      ctx.restore();
    };

    const pts = anchors.map((a) => this.toPx(a));
    const a = pts[0] ?? null;
    const b = pts[1] ?? null;
    let handles: Pt[] = [];

    switch (type) {
      case "hline":
        if (a) {
          line({ x: 0, y: a.y }, { x: size.width, y: a.y });
          pill(fmt(anchors[0]!.p), size.width - 4, a.y, color, colors.background, "right");
        }
        break;
      case "hray":
        if (a) {
          line(a, { x: size.width, y: a.y });
          pill(fmt(anchors[0]!.p), size.width - 4, a.y, color, colors.background, "right");
          handles = [a];
        }
        break;
      case "vline": {
        const x = anchors[0] ? this.xOf(anchors[0].t) : null;
        if (x !== null) line({ x, y: 0 }, { x, y: size.height });
        break;
      }
      case "trend":
        if (a && b) line(a, b);
        handles = [a, b].filter((x): x is Pt => x !== null);
        break;
      case "ray":
        if (a && b) line(a, rayEnd(a, b, size.width, size.height));
        handles = [a, b].filter((x): x is Pt => x !== null);
        break;
      case "rect":
        if (a && b) {
          const x = Math.min(a.x, b.x);
          const y = Math.min(a.y, b.y);
          const w = Math.abs(b.x - a.x);
          const h = Math.abs(b.y - a.y);
          ctx.globalAlpha = 0.12;
          ctx.fillRect(x, y, w, h);
          ctx.globalAlpha = 1;
          ctx.strokeRect(x, y, w, h);
          // All four corners are grabbable on TradingView; the two anchors are what we store.
          handles = [a, b];
        }
        break;
      case "fib":
        if (a && b && anchors[1]) {
          const x0 = Math.min(a.x, b.x);
          const x1 = Math.max(a.x, b.x);
          const levels = fibPrices(anchors[0]!, anchors[1]);
          ctx.lineWidth = Math.max(1, lw - 0.5);
          levels.forEach((l, i) => {
            const y = this.yOf(l.price);
            if (y === null) return;
            const next = levels[i + 1] ? this.yOf(levels[i + 1]!.price) : null;
            if (next !== null && next !== undefined) {
              ctx.globalAlpha = 0.05 + (i % 2) * 0.04;
              ctx.fillRect(x0, Math.min(y, next), x1 - x0, Math.abs(next - y));
              ctx.globalAlpha = 1;
            }
            ctx.globalAlpha = l.level === 0 || l.level === 1 || l.level === 0.5 ? 1 : 0.7;
            line({ x: x0, y }, { x: x1, y });
            ctx.globalAlpha = 1;
            ctx.fillStyle = colors.text;
            ctx.fillText(`${FIB_LEVELS[i]} (${fmt(l.price)})`, x0 + 4, y - 7);
            ctx.fillStyle = color;
          });
          ctx.setLineDash([3, 3]);
          ctx.globalAlpha = 0.6;
          line(a, b);
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          handles = [a, b];
        }
        break;
      case "long":
      case "short": {
        const g = this.positionPx(anchors);
        if (!g) break;
        const left = Math.min(g.x0, g.x1);
        const right = Math.max(g.x0, g.x1);
        const w = right - left;
        ctx.setLineDash([]);
        // Target (green) and stop (red) zones, like TradingView.
        ctx.globalAlpha = 0.2;
        ctx.fillStyle = colors.up;
        ctx.fillRect(left, Math.min(g.yE, g.yT), w, Math.abs(g.yT - g.yE));
        ctx.fillStyle = colors.down;
        ctx.fillRect(left, Math.min(g.yE, g.yS), w, Math.abs(g.yS - g.yE));
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1;
        ctx.strokeStyle = colors.up;
        line({ x: left, y: g.yT }, { x: right, y: g.yT });
        ctx.strokeStyle = colors.down;
        line({ x: left, y: g.yS }, { x: right, y: g.yS });
        ctx.strokeStyle = colors.textStrong;
        ctx.lineWidth = 1.5;
        line({ x: left, y: g.yE }, { x: right, y: g.yE });

        const stats = positionStats(type, anchors);
        const [, t, s] = anchors as [Anchor, Anchor, Anchor];
        const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
        const cx = left + w / 2;
        const outward = (y: number, other: number) => (y <= other ? y - 12 : y + 12);
        pill(
          `Target ${fmt(t.p)}  (${stats ? pct(stats.targetPct) : "—"})`,
          cx,
          outward(g.yT, g.yE),
          colors.up,
          colors.background,
          "center",
        );
        pill(
          `Stop ${fmt(s.p)}  (${stats ? pct(stats.stopPct) : "—"})`,
          cx,
          outward(g.yS, g.yE),
          colors.down,
          colors.background,
          "center",
        );
        const rr = stats?.rr;
        pill(
          // The entry price is on the price scale; keep this pill narrower than the box.
          `${type === "long" ? "Long" : "Short"} · R:R ${rr === null || rr === undefined ? "—" : rr.toFixed(2)}`,
          cx,
          g.yE,
          colors.textStrong,
          colors.background,
          "center",
        );
        handles = [
          { x: g.x0, y: g.yE },
          { x: g.x0, y: g.yT },
          { x: g.x0, y: g.yS },
          { x: g.x1, y: g.yE },
        ];
        break;
      }
    }

    if (selected || hovered) {
      const r = this.pointerType === "mouse" ? 4.5 : 7;
      ctx.setLineDash([]);
      for (const h of handles) {
        ctx.beginPath();
        ctx.arc(h.x, h.y, r, 0, Math.PI * 2);
        ctx.fillStyle = colors.background;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = isPosition(type) ? colors.textStrong : color;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
