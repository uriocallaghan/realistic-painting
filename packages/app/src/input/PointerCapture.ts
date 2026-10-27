/**
 * Pointer capture for the painting surface.
 *
 * - Pen (Apple Pencil) always paints: pressure, tilt, azimuth, coalesced events.
 *   While it is down, touches are palms and are ignored.
 * - Mouse paints.
 * - A single finger paints or navigates depending on `fingerPaints`; once a
 *   pen has been seen on this device fingers default to navigation.
 * - Two fingers always pan / zoom / rotate the canvas; a two-finger tap is
 *   undo, a three-finger tap redo.
 * Browser gestures, scrolling and selection are suppressed on the surface.
 *
 * Finger strokes start after a short intent window so a second finger landing
 * a moment later turns into a gesture instead of leaving a stray dab behind.
 */
import type { StrokeSample } from '@linseed/schema';
import { screenToCanvas, type ViewTransform } from '@linseed/engine';
import {
  clampToCanvas,
  composeGesture,
  lerpView,
  rotateAbout,
  zoomAbout,
  type ViewBounds,
} from './gestureMath';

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
  /** Canvas and surface size, so the canvas cannot be flung out of reach. */
  getBounds?(): ViewBounds;
  /** A panel is open: a finger tap should only dismiss it, not leave a dab. */
  isOverlayOpen?(): boolean;
  /** A navigation gesture (pan / zoom / rotate) started or ended. */
  onNavigate?(active: boolean): void;
}

interface Touch {
  x: number;
  y: number;
}

interface Motion {
  t: number;
  x: number;
  y: number;
  /** distance between the fingers (0 for a one-finger drag) */
  d: number;
}

interface Gesture {
  ids: [number, number];
  p1: Touch;
  p2: Touch;
  view: ViewTransform;
  /** when the second finger landed */
  t: number;
  moved: boolean;
  /** still catching up out of the tap dead zone (false once re-anchored on new fingers) */
  soft: boolean;
  /** the fingers have turned past the rotation dead zone */
  rotating: boolean;
  maxTouches: number;
}

type PointerEventWithAngles = PointerEvent & { azimuthAngle?: number; altitudeAngle?: number };

/** A finger stroke waits this long (unless it moves) to see whether a second finger joins. */
export const INTENT_MS = 90;
/** … and longer while a panel is open, so a tap that dismisses it never paints. */
const INTENT_OVERLAY_MS = 320;
/** CSS px a finger may travel before it is clearly drawing / dragging. */
const SLOP = 5;
/** CSS px the two fingers may travel and still count as a tap. */
const TAP_SLOP = 8;
const TAP_MS = 300;
/** CSS px over which a two-finger gesture catches up after leaving the tap dead zone. */
const RAMP = 6;
/** A pinch only starts turning the canvas once the fingers have turned this far. */
const ROTATE_DEADZONE = (8 * Math.PI) / 180;
/** Inertia: time constant (ms) and the speed (device px / ms) below which it stops. */
const FLING_TAU = 280;
const FLING_MIN = 0.04;
const FLING_MAX = 5;

const easeOut = (k: number) => 1 - Math.pow(1 - k, 3);

export class PointerCapture {
  fingerPaints = true;
  /** Pressure assigned to mouse/trackpad strokes (they report none). */
  mousePressure = 0.65;
  /** Touch contacts wider than this (CSS px) are palms, not fingers. */
  palmWidth = 40;
  /** Device pixel ratio applied to the render surface. */
  dpr = 1;
  /** Space is held: the mouse and the pen grab the canvas instead of painting. */
  panMode = false;
  private painting: number | null = null;
  private paintingType = '';
  private strokeStart = 0;
  private pending: {
    id: number;
    x: number;
    y: number;
    samples: StrokeSample[];
    timer: number;
  } | null = null;
  private touches = new Map<number, Touch>();
  private gesture: Gesture | null = null;
  private panDrag: { x: number; y: number; view: ViewTransform; moved: boolean } | null = null;
  private tapStart: { x: number; y: number; t: number } | null = null;
  private motion: Motion[] = [];
  private navigating = false;
  private anim = 0;
  private zoomTarget: ViewTransform | null = null;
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
    el.addEventListener('gesturestart', this.onGestureStart, o);
    el.addEventListener('gesturechange', this.onGestureChange, o);
    el.addEventListener('gestureend', () => (this.pinch = null), o);
    el.addEventListener('dblclick', stop, o);
    // A touch that never reports its end (app switch, system gesture) must not
    // leave the surface thinking a finger is still down.
    window.addEventListener('blur', this.reset, { signal: this.ac.signal });
    document.addEventListener('visibilitychange', this.reset, { signal: this.ac.signal });
  }

  destroy(): void {
    this.ac.abort();
    this.stopAnim();
    this.clearPending();
  }

  /** Glide to a view (fit, reset…); a new touch cancels it. */
  animateTo(target: ViewTransform, ms = 280): void {
    this.stopAnim();
    const from = { ...this.cb.getView() };
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      this.cb.setView(k >= 1 ? target : lerpView(from, target, easeOut(k)));
      this.anim = k < 1 ? requestAnimationFrame(step) : 0;
    };
    this.anim = requestAnimationFrame(step);
  }

  private stopAnim(): void {
    if (this.anim) cancelAnimationFrame(this.anim);
    this.anim = 0;
    this.zoomTarget = null;
  }

  /**
   * Glide the zoom by a factor about a screen point (device px). Steps that
   * arrive while a glide is running stack on its target, so a fast spin of
   * the wheel or a held key keeps accelerating instead of restarting.
   */
  zoomBy(factor: number, sx?: number, sy?: number, ms = 110): void {
    const b = this.cb.getBounds?.();
    const x = sx ?? (b ? b.sw / 2 : 0);
    const y = sy ?? (b ? b.sh / 2 : 0);
    const base = this.anim && this.zoomTarget ? this.zoomTarget : this.cb.getView();
    const target = this.clamp(zoomAbout(base, x, y, factor));
    this.animateTo(target, ms);
    this.zoomTarget = target;
  }

  private clamp(v: ViewTransform): ViewTransform {
    const b = this.cb.getBounds?.();
    return b ? clampToCanvas(v, b) : v;
  }

  private setNavigating(on: boolean): void {
    if (this.navigating === on) return;
    this.navigating = on;
    this.cb.onNavigate?.(on);
  }

  private record(t: number, x: number, y: number, d = 0): void {
    this.motion.push({ t, x, y, d });
    while (this.motion.length > 2 && t - this.motion[0]!.t > 100) this.motion.shift();
  }

  /** Release velocity in device px / ms over the last ~80 ms, or null when the hand had stopped. */
  private releaseVelocity(
    now: number,
    maxScaleChange = Infinity,
  ): { vx: number; vy: number } | null {
    const m = this.motion;
    const last = m[m.length - 1];
    const first = m[0];
    if (!last || !first || m.length < 2 || now - last.t > 60) return null;
    const dt = last.t - first.t;
    if (dt < 8) return null;
    if (first.d > 0 && Math.abs(last.d / first.d - 1) > maxScaleChange) return null;
    return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
  }

  private fling(vx: number, vy: number): void {
    const speed = Math.hypot(vx, vy);
    if (speed < 0.25) return;
    const k = Math.min(1, FLING_MAX / speed);
    vx *= k;
    vy *= k;
    this.stopAnim();
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      const decay = Math.exp(-dt / FLING_TAU);
      vx *= decay;
      vy *= decay;
      const v = this.cb.getView();
      const moved = { ...v, tx: v.tx + vx * dt, ty: v.ty + vy * dt };
      const clamped = this.clamp(moved);
      if (clamped !== moved) vx = vy = 0;
      this.cb.setView(clamped);
      this.anim = Math.hypot(vx, vy) > FLING_MIN ? requestAnimationFrame(step) : 0;
    };
    this.anim = requestAnimationFrame(step);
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
    if (e.pointerType === 'mouse') p = e.buttons ? this.mousePressure : 0;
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
    if (this.panMode && e.pointerType !== 'touch') return false;
    if (e.pointerType === 'pen') return true;
    if (e.pointerType === 'mouse') return e.button === 0 && !e.altKey && !(e.buttons & 4);
    return this.fingerPaints && this.touches.size === 1;
  }

  /** Everything the fingers were doing stops: a pencil has landed, or the app lost focus. */
  private dropFingers(): void {
    this.clearPending();
    if (this.painting !== null && this.paintingType === 'touch') this.finish();
    this.gesture = null;
    this.panDrag = null;
    this.tapStart = null;
    this.motion = [];
    this.setNavigating(false);
  }

  private reset = (): void => {
    if (document.visibilityState === 'visible' && document.hasFocus?.() !== false) return;
    this.touches.clear();
    this.dropFingers();
    if (this.painting !== null) this.finish();
  };

  private clearPending(): void {
    if (!this.pending) return;
    window.clearTimeout(this.pending.timer);
    this.pending = null;
  }

  private commitPending(): void {
    const p = this.pending;
    if (!p) return;
    window.clearTimeout(p.timer);
    this.pending = null;
    this.painting = p.id;
    this.paintingType = 'touch';
    this.cb.onHover?.(p.x, p.y, false);
    this.cb.onStrokeBegin(p.samples[0]!);
    if (p.samples.length > 1) this.cb.onStrokeExtend(p.samples.slice(1));
  }

  private onDown = (e: PointerEvent): void => {
    e.preventDefault();
    this.stopAnim();
    const [sx, sy] = this.screen(e);
    if (e.pointerType === 'pen') {
      this.cb.onPenSeen?.();
      // A pencil always wins over fingers: whatever they were doing is a palm.
      this.dropFingers();
      this.touches.clear();
    }
    if (e.pointerType === 'touch') {
      // Resting palms are wide; ignore them entirely.
      if (Math.max(e.width || 0, e.height || 0) > this.palmWidth) return;
      // While the pencil is on the glass, fingers are the hand holding it.
      if (this.painting !== null && this.paintingType === 'pen') return;
      this.touches.set(e.pointerId, { x: sx, y: sy });
      if (this.touches.size >= 2) {
        if (this.gesture) {
          this.gesture.maxTouches = Math.max(this.gesture.maxTouches, this.touches.size);
        } else {
          this.beginGesture(e.timeStamp);
        }
        return;
      }
    }
    if (this.painting !== null && this.painting !== e.pointerId) return;
    try {
      this.el.setPointerCapture?.(e.pointerId);
    } catch {
      // Synthetic or already-released pointers cannot be captured; painting still works.
    }
    if (this.shouldPaint(e)) {
      this.strokeStart = e.timeStamp;
      if (e.pointerType === 'touch') {
        const wait = this.cb.isOverlayOpen?.() ? INTENT_OVERLAY_MS : INTENT_MS;
        this.pending = {
          id: e.pointerId,
          x: sx,
          y: sy,
          samples: [this.sample(e, this.strokeStart)],
          timer: window.setTimeout(() => this.commitPending(), wait),
        };
        return;
      }
      this.painting = e.pointerId;
      this.paintingType = e.pointerType;
      this.cb.onHover?.(sx, sy, true);
      this.cb.onStrokeBegin(this.sample(e, this.strokeStart));
      return;
    }
    // Navigation drag with a finger (or middle / alt mouse).
    this.panDrag = { x: sx, y: sy, view: { ...this.cb.getView() }, moved: false };
    this.tapStart = { x: sx, y: sy, t: e.timeStamp };
    this.motion = [];
    this.record(e.timeStamp, sx, sy);
  };

  /** The second finger landed: whatever one finger was about to do becomes a gesture. */
  private beginGesture(t: number): void {
    this.clearPending();
    if (this.painting !== null && this.paintingType === 'touch') this.finish();
    this.panDrag = null;
    this.tapStart = null;
    this.motion = [];
    const ids = [...this.touches.keys()].slice(0, 2) as [number, number];
    this.gesture = {
      ids,
      p1: { ...this.touches.get(ids[0])! },
      p2: { ...this.touches.get(ids[1])! },
      view: { ...this.cb.getView() },
      t,
      moved: false,
      soft: true,
      rotating: false,
      maxTouches: this.touches.size,
    };
  }

  /** Re-anchor the gesture on the first two remaining fingers (one of the pair lifted). */
  private rebaseGesture(): void {
    const g = this.gesture;
    if (!g) return;
    const ids = [...this.touches.keys()].slice(0, 2) as [number, number];
    g.ids = ids;
    g.p1 = { ...this.touches.get(ids[0])! };
    g.p2 = { ...this.touches.get(ids[1])! };
    g.view = { ...this.cb.getView() };
    g.soft = false;
    this.motion = [];
  }

  private gesturePoints(g: Gesture): [Touch, Touch] {
    const a = this.touches.get(g.ids[0]);
    const b = this.touches.get(g.ids[1]);
    if (a && b) return [a, b];
    const [x, y] = [...this.touches.values()];
    return [x!, y!];
  }

  private onMove = (e: PointerEvent): void => {
    e.preventDefault();
    const [sx, sy] = this.screen(e);
    if (e.pointerType === 'touch') {
      // Palms and touches that began elsewhere are not ours.
      if (!this.touches.has(e.pointerId)) return;
      this.touches.set(e.pointerId, { x: sx, y: sy });
    }

    const g = this.gesture;
    if (g && this.touches.size >= 2) {
      const [a, b] = this.gesturePoints(g);
      const away = Math.max(
        Math.hypot(a.x - g.p1.x, a.y - g.p1.y),
        Math.hypot(b.x - g.p2.x, b.y - g.p2.y),
      );
      const past = away / this.dpr - TAP_SLOP;
      if (!g.moved) {
        if (past <= 0) return;
        g.moved = true;
        this.setNavigating(true);
      }
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.record(e.timeStamp, mid.x, mid.y, Math.hypot(b.x - a.x, b.y - a.y));
      let next = composeGesture(g.view, g.p1, g.p2, a, b);
      // Catch up with the fingers over a few px after the tap dead zone,
      // instead of jumping by it.
      if (g.soft && past < RAMP) {
        const k = Math.max(0, past) / RAMP;
        next = lerpView(g.view, next, k * (2 - k));
      }
      // A pinch keeps the canvas upright until the fingers clearly turn; then
      // it turns from where it is, without a jump.
      let turn = next.rotation - g.view.rotation;
      if (!g.rotating && Math.abs(turn) > ROTATE_DEADZONE) g.rotating = true;
      turn = g.rotating ? turn - Math.sign(turn) * ROTATE_DEADZONE : 0;
      next = rotateAbout(next, mid.x, mid.y, g.view.rotation + turn - next.rotation);
      this.cb.setView(this.clamp(next));
      return;
    }

    if (e.pointerType !== 'touch' && this.painting === null)
      this.cb.onHover?.(sx, sy, !this.panMode && !this.panDrag);

    const p = this.pending;
    if (p && p.id === e.pointerId) {
      const events: PointerEvent[] =
        typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      for (const ev of events.length ? events : [e])
        p.samples.push(this.sample(ev, this.strokeStart));
      if (Math.hypot(sx - p.x, sy - p.y) > SLOP * this.dpr) this.commitPending();
      return;
    }

    if (this.painting === e.pointerId) {
      const events: PointerEvent[] =
        typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      const list = events.length ? events : [e];
      this.cb.onStrokeExtend(list.map((ev) => this.sample(ev, this.strokeStart)));
      if (e.pointerType !== 'touch') this.cb.onHover?.(sx, sy, true);
      return;
    }

    const d = this.panDrag;
    if (d && (e.buttons || e.pointerType !== 'mouse')) {
      if (!d.moved && Math.hypot(sx - d.x, sy - d.y) > SLOP * this.dpr) {
        d.moved = true;
        this.setNavigating(true);
      }
      this.cb.setView(
        this.clamp({ ...d.view, tx: d.view.tx + (sx - d.x), ty: d.view.ty + (sy - d.y) }),
      );
      this.record(e.timeStamp, sx, sy);
    }
  };

  private onUp = (e: PointerEvent): void => {
    e.preventDefault();
    const cancelled = e.type === 'pointercancel';
    if (e.pointerType === 'touch') {
      if (!this.touches.delete(e.pointerId)) return;
      const g = this.gesture;
      if (g) {
        if (this.touches.size >= 2) {
          this.rebaseGesture();
          return;
        }
        this.gesture = null;
        this.panDrag = null;
        if (g.moved) {
          // The canvas stays exactly where the fingers left it.
          this.setNavigating(false);
        } else if (!cancelled && e.timeStamp - g.t < TAP_MS) {
          if (g.maxTouches >= 3) this.cb.onThreeFingerTap?.();
          else this.cb.onTwoFingerTap?.();
        }
        this.motion = [];
        return;
      }
    }

    const p = this.pending;
    if (p && p.id === e.pointerId) {
      if (cancelled) {
        this.clearPending();
        return;
      }
      const [sx, sy] = this.screen(e);
      if (this.cb.isOverlayOpen?.() && Math.hypot(sx - p.x, sy - p.y) <= SLOP * this.dpr) {
        // A tap outside an open panel closes it; it is not a brush mark.
        this.clearPending();
        this.cb.onTap?.(sx, sy);
        return;
      }
      this.commitPending();
      this.finish();
      return;
    }

    if (this.painting === e.pointerId) {
      this.finish();
      return;
    }

    const d = this.panDrag;
    if (d && this.tapStart) {
      const [sx, sy] = this.screen(e);
      const dist = Math.hypot(sx - this.tapStart.x, sy - this.tapStart.y);
      if (!cancelled && dist < 6 * this.dpr && e.timeStamp - this.tapStart.t < TAP_MS) {
        this.cb.onTap?.(sx, sy);
      } else if (d.moved) {
        this.setNavigating(false);
        const v = cancelled || e.pointerType === 'mouse' ? null : this.releaseVelocity(e.timeStamp);
        if (v) this.fling(v.vx, v.vy);
      }
    }
    this.panDrag = null;
    this.tapStart = null;
    this.motion = [];
  };

  private onLeave = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') this.cb.onHover?.(0, 0, false);
    if (this.painting === e.pointerId && e.pointerType === 'mouse') this.finish();
  };

  private finish(): void {
    this.painting = null;
    this.cb.onStrokeEnd();
  }

  /**
   * Figma-style wheel. Two-finger scroll (or a mouse wheel) pans; ⇧ turns a
   * vertical wheel into a horizontal pan. A trackpad pinch arrives as a wheel
   * event with ctrlKey and follows the fingers 1:1; ⌘ / ctrl + wheel zooms too
   * (glided when it comes from a notched wheel). ⌥ + wheel rotates.
   */
  handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const r = this.el.getBoundingClientRect();
    const sx = (e.clientX - r.left) * this.dpr;
    const sy = (e.clientY - r.top) * this.dpr;
    const v = this.cb.getView();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
    let dx = e.deltaX * unit;
    let dy = e.deltaY * unit;
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      this.stopAnim();
      this.cb.setView(this.clamp(rotateAbout(v, sx, sy, (dy || dx) * 0.002)));
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      if (isMouseWheel(e)) {
        // One notch (~100 px) is about ×1.4, glided; fast spins stack.
        this.zoomBy(Math.exp(-Math.max(-300, Math.min(300, dy)) * 0.0034), sx, sy);
        return;
      }
      // Trackpad pinch: Chromium reports deltaY = −100·ln(finger scale), so
      // exp(−deltaY / 100) keeps the canvas point under the fingers exactly.
      this.stopAnim();
      const d = Math.max(-50, Math.min(50, dy));
      this.cb.setView(this.clamp(zoomAbout(v, sx, sy, Math.exp(-d / 100))));
      return;
    }
    if (e.shiftKey && dx === 0) {
      dx = dy;
      dy = 0;
    }
    this.stopAnim();
    this.cb.setView(this.clamp({ ...v, tx: v.tx - dx * this.dpr, ty: v.ty - dy * this.dpr }));
  };
  private onWheel = (e: WheelEvent): void => this.handleWheel(e);

  /** Safari only: a pinch on a Mac trackpad, 1:1 with the fingers (no ctrl-wheel there). */
  private pinch: { scale: number; x: number; y: number } | null = null;
  private onGestureStart = (e: Event): void => {
    e.preventDefault();
    if (this.touches.size) return;
    const g = e as Event & { clientX: number; clientY: number };
    this.stopAnim();
    this.pinch = { scale: 1, x: g.clientX, y: g.clientY };
  };
  private onGestureChange = (e: Event): void => {
    e.preventDefault();
    if (!this.pinch || this.touches.size) return;
    const g = e as Event & { scale: number };
    const r = this.el.getBoundingClientRect();
    const factor = g.scale / this.pinch.scale;
    this.pinch.scale = g.scale;
    this.cb.setView(
      this.clamp(
        zoomAbout(
          this.cb.getView(),
          (this.pinch.x - r.left) * this.dpr,
          (this.pinch.y - r.top) * this.dpr,
          factor,
        ),
      ),
    );
  };
}

/**
 * A notched mouse wheel rather than a trackpad: line/page deltas (Firefox), or
 * whole 120-unit notches with no sideways motion (Chromium, Safari). Trackpads
 * report wheelDelta as exactly -3 × delta.
 */
function isMouseWheel(e: WheelEvent): boolean {
  if (e.deltaMode !== 0) return true;
  // macOS Chromium: whole 40 px ticks per notch, never fractional.
  if (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY / 40)) return true;
  const wd = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0;
  return e.deltaX === 0 && wd !== 0 && wd % 120 === 0 && Math.abs(wd) !== Math.abs(e.deltaY) * 3;
}
