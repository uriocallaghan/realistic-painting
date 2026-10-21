/**
 * Pointer capture for the painting surface.
 *
 * - Pen (Apple Pencil) always paints: pressure, tilt, azimuth, coalesced events.
 * - Mouse paints.
 * - A single finger paints or navigates depending on `fingerPaints`; once a
 *   pen has been seen on this device fingers default to navigation.
 * - Two fingers always pan / zoom / rotate the canvas.
 * Browser gestures, scrolling and selection are suppressed on the surface.
 */
import type { StrokeSample } from '@linseed/schema';
import { screenToCanvas, type ViewTransform } from '@linseed/engine';

export interface PointerCaptureCallbacks {
  getView(): ViewTransform;
  setView(v: ViewTransform): void;
  onStrokeBegin(sample: StrokeSample): void;
  onStrokeExtend(samples: StrokeSample[]): void;
  onStrokeEnd(): void;
  onPenSeen?(): void;
  /** Screen px (device pixels) → used for probes etc. */
  onTap?(x: number, y: number): void;
  /** Two-finger tap (undo) and three-finger tap (redo), Procreate-style. */
  onTwoFingerTap?(): void;
  onThreeFingerTap?(): void;
  /** Hover position in device pixels for the brush cursor; `visible` false when the pointer leaves. */
  onHover?(x: number, y: number, visible: boolean): void;
}

interface Touch {
  x: number;
  y: number;
}

type PointerEventWithAngles = PointerEvent & { azimuthAngle?: number; altitudeAngle?: number };

export class PointerCapture {
  fingerPaints = true;
  /** Device pixel ratio applied to the render surface. */
  dpr = 1;
  private painting: number | null = null;
  private strokeStart = 0;
  private touches = new Map<number, Touch>();
  private gesture: {
    p1: Touch;
    p2: Touch;
    view: ViewTransform;
    t: number;
    moved: boolean;
    maxTouches: number;
  } | null = null;
  private panDrag: { x: number; y: number; view: ViewTransform } | null = null;
  private tapStart: { x: number; y: number; t: number } | null = null;
  private readonly ac = new AbortController();

  constructor(
    private readonly el: HTMLCanvasElement,
    private readonly cb: PointerCaptureCallbacks,
  ) {
    const o = { signal: this.ac.signal, passive: false } as AddEventListenerOptions;
    el.addEventListener('pointerdown', this.onDown, o);
    el.addEventListener('pointermove', this.onMove, o);
    el.addEventListener('pointerup', this.onUp, o);
    el.addEventListener('pointercancel', this.onUp, o);
    el.addEventListener('pointerleave', this.onLeave, o);
    el.addEventListener('wheel', this.onWheel, o);
    el.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    const stop = (e: Event) => e.preventDefault();
    el.addEventListener('touchstart', stop, o);
    el.addEventListener('touchmove', stop, o);
    el.addEventListener('gesturestart', stop, o);
    el.addEventListener('gesturechange', stop, o);
    el.addEventListener('dblclick', stop, o);
  }

  destroy(): void {
    this.ac.abort();
  }

  private screen(e: PointerEvent): [number, number] {
    const r = this.el.getBoundingClientRect();
    return [(e.clientX - r.left) * this.dpr, (e.clientY - r.top) * this.dpr];
  }

  private sample(e: PointerEvent, t0: number): StrokeSample {
    const [sx, sy] = this.screen(e);
    const [x, y] = screenToCanvas(this.cb.getView(), sx, sy);
    const pe = e as PointerEventWithAngles;
    let azimuth = NaN;
    let tiltX = e.tiltX ?? 0;
    let tiltY = e.tiltY ?? 0;
    if (e.pointerType === 'pen') {
      if (typeof pe.azimuthAngle === 'number' && typeof pe.altitudeAngle === 'number') {
        azimuth = pe.azimuthAngle - this.cb.getView().rotation;
        // Derive tilt from altitude when the browser reports angles but not tilt.
        if (!tiltX && !tiltY) {
          const tilt = ((Math.PI / 2 - pe.altitudeAngle) * 180) / Math.PI;
          tiltX = tilt * Math.cos(pe.azimuthAngle);
          tiltY = tilt * Math.sin(pe.azimuthAngle);
        }
      } else if (tiltX || tiltY) {
        azimuth = Math.atan2(tiltY, tiltX) - this.cb.getView().rotation;
      }
    }
    // Tilt is reported in screen space; counter-rotate it into canvas space.
    const rot = -this.cb.getView().rotation;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const tx = tiltX * c - tiltY * s;
    const ty = tiltX * s + tiltY * c;
    let p = e.pressure;
    if (e.pointerType === 'mouse') p = e.buttons ? 0.65 : 0;
    else if (e.pointerType === 'touch') p = p > 0 && p !== 0.5 ? p : 0.6;
    return {
      t: e.timeStamp - t0,
      x,
      y,
      p: Math.min(1, Math.max(0, p)),
      tiltX: tx,
      tiltY: ty,
      azimuth,
    };
  }

  private shouldPaint(e: PointerEvent): boolean {
    if (e.pointerType === 'pen') return true;
    if (e.pointerType === 'mouse') return e.button === 0 && !e.altKey && !(e.buttons & 4);
    return this.fingerPaints && this.touches.size === 1;
  }

  private onDown = (e: PointerEvent): void => {
    e.preventDefault();
    if (e.pointerType === 'pen') this.cb.onPenSeen?.();
    const [sx, sy] = this.screen(e);
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, { x: sx, y: sy });
      if (this.touches.size === 2) {
        // Second finger: cancel any finger stroke and start a gesture.
        if (this.painting !== null && this.painting !== -1) this.finish();
        const [a, b] = [...this.touches.values()];
        this.gesture = {
          p1: a!,
          p2: b!,
          view: { ...this.cb.getView() },
          t: e.timeStamp,
          moved: false,
          maxTouches: 2,
        };
        this.tapStart = null;
        return;
      }
      if (this.touches.size > 2) {
        if (this.gesture)
          this.gesture.maxTouches = Math.max(this.gesture.maxTouches, this.touches.size);
        return;
      }
    }
    if (this.painting !== null) return;
    this.el.setPointerCapture?.(e.pointerId);
    if (this.shouldPaint(e)) {
      this.painting = e.pointerId;
      this.strokeStart = e.timeStamp;
      this.cb.onHover?.(sx, sy, e.pointerType !== 'touch');
      this.cb.onStrokeBegin(this.sample(e, this.strokeStart));
      return;
    }
    // Navigation drag with a finger (or middle / alt mouse).
    this.panDrag = { x: sx, y: sy, view: { ...this.cb.getView() } };
    this.tapStart = { x: sx, y: sy, t: e.timeStamp };
  };

  private onMove = (e: PointerEvent): void => {
    e.preventDefault();
    const [sx, sy] = this.screen(e);
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId))
      this.touches.set(e.pointerId, { x: sx, y: sy });

    if (this.gesture && this.touches.size >= 2) {
      const [a, b] = [...this.touches.values()];
      if (!this.gesture.moved) {
        const g = this.gesture;
        const moved =
          Math.hypot(a!.x - g.p1.x, a!.y - g.p1.y) > 8 * this.dpr ||
          Math.hypot(b!.x - g.p2.x, b!.y - g.p2.y) > 8 * this.dpr;
        if (moved) g.moved = true;
      }
      if (this.gesture.moved) this.applyGesture(a!, b!);
      return;
    }
    if (e.pointerType !== 'touch' && this.painting === null) this.cb.onHover?.(sx, sy, true);
    if (this.painting === e.pointerId) {
      const events: PointerEvent[] =
        typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      const list = events.length ? events : [e];
      this.cb.onStrokeExtend(list.map((ev) => this.sample(ev, this.strokeStart)));
      if (e.pointerType !== 'touch') this.cb.onHover?.(sx, sy, true);
      return;
    }
    if (this.panDrag && (e.buttons || e.pointerType === 'touch')) {
      const v = this.panDrag.view;
      this.cb.setView({ ...v, tx: v.tx + (sx - this.panDrag.x), ty: v.ty + (sy - this.panDrag.y) });
    }
  };

  private onUp = (e: PointerEvent): void => {
    e.preventDefault();
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId);
      if (this.gesture && this.touches.size < 2) {
        const g = this.gesture;
        this.gesture = null;
        this.panDrag = null;
        if (!g.moved && e.timeStamp - g.t < 300) {
          if (g.maxTouches >= 3) this.cb.onThreeFingerTap?.();
          else this.cb.onTwoFingerTap?.();
        }
        return;
      }
    }
    if (this.painting === e.pointerId) {
      this.finish();
      return;
    }
    if (this.panDrag && this.tapStart) {
      const [sx, sy] = this.screen(e);
      const d = Math.hypot(sx - this.tapStart.x, sy - this.tapStart.y);
      if (d < 6 * this.dpr && e.timeStamp - this.tapStart.t < 300) this.cb.onTap?.(sx, sy);
    }
    this.panDrag = null;
    this.tapStart = null;
  };

  private onLeave = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') this.cb.onHover?.(0, 0, false);
    if (this.painting === e.pointerId && e.pointerType === 'mouse') this.finish();
  };

  private finish(): void {
    this.painting = null;
    this.cb.onStrokeEnd();
  }

  private applyGesture(a: Touch, b: Touch): void {
    const g = this.gesture!;
    const d0 = Math.hypot(g.p2.x - g.p1.x, g.p2.y - g.p1.y) || 1;
    const d1 = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ds = d1 / d0;
    const a0 = Math.atan2(g.p2.y - g.p1.y, g.p2.x - g.p1.x);
    const a1 = Math.atan2(b.y - a.y, b.x - a.x);
    const dth = a1 - a0;
    const mp = { x: (g.p1.x + g.p2.x) / 2, y: (g.p1.y + g.p2.y) / 2 };
    const mq = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const v = g.view;
    const scale = Math.min(32, Math.max(0.05, v.scale * ds));
    const k = scale / v.scale;
    const vx = v.tx - mp.x;
    const vy = v.ty - mp.y;
    const c = Math.cos(dth);
    const s = Math.sin(dth);
    this.cb.setView({
      scale,
      rotation: v.rotation + dth,
      tx: mq.x + k * (c * vx - s * vy),
      ty: mq.y + k * (s * vx + c * vy),
    });
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const r = this.el.getBoundingClientRect();
    const sx = (e.clientX - r.left) * this.dpr;
    const sy = (e.clientY - r.top) * this.dpr;
    const v = this.cb.getView();
    if (e.shiftKey) {
      const dth = e.deltaY * 0.002;
      const c = Math.cos(dth);
      const s = Math.sin(dth);
      const vx = v.tx - sx;
      const vy = v.ty - sy;
      this.cb.setView({
        ...v,
        rotation: v.rotation + dth,
        tx: sx + c * vx - s * vy,
        ty: sy + s * vx + c * vy,
      });
      return;
    }
    const k = Math.exp(-e.deltaY * 0.0015);
    const scale = Math.min(32, Math.max(0.05, v.scale * k));
    const kk = scale / v.scale;
    this.cb.setView({ ...v, scale, tx: sx + kk * (v.tx - sx), ty: sy + kk * (v.ty - sy) });
  };
}
