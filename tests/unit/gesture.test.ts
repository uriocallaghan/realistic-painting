import { describe, expect, it } from 'vitest';
import { canvasToScreen, screenToCanvas } from '@linseed/engine';
import {
  clampToCanvas,
  composeGesture,
  lerpView,
  rotateAbout,
  snapRotation,
  zoomAbout,
} from '../../packages/app/src/input/gestureMath';

const view = { scale: 0.5, rotation: 0.2, tx: 100, ty: 80 };

describe('two-finger gesture composition', () => {
  it('keeps the canvas point under the finger midpoint, scales by finger distance and rotates by finger angle', () => {
    const p1 = { x: 200, y: 300 };
    const p2 = { x: 400, y: 300 };
    const q1 = { x: 250, y: 350 };
    const q2 = { x: 650, y: 350 };
    const [cx, cy] = screenToCanvas(view, 300, 300);
    const next = composeGesture(view, p1, p2, q1, q2);
    expect(next.scale).toBeCloseTo(view.scale * 2, 6);
    expect(next.rotation).toBeCloseTo(view.rotation, 6);
    const [sx, sy] = canvasToScreen(next, cx, cy);
    expect(sx).toBeCloseTo(450, 5);
    expect(sy).toBeCloseTo(350, 5);
  });

  it('rotation: a quarter turn of the fingers turns the canvas a quarter turn about the midpoint', () => {
    const p1 = { x: 0, y: 0 };
    const p2 = { x: 100, y: 0 };
    const q1 = { x: 50, y: -50 };
    const q2 = { x: 50, y: 50 };
    const next = composeGesture(view, p1, p2, q1, q2);
    expect(next.rotation - view.rotation).toBeCloseTo(Math.PI / 2, 6);
    const [cx, cy] = screenToCanvas(view, 50, 0);
    const [sx, sy] = canvasToScreen(next, cx, cy);
    expect(sx).toBeCloseTo(50, 5);
    expect(sy).toBeCloseTo(0, 5);
  });

  it('clamps the zoom range', () => {
    const next = composeGesture(
      { ...view, scale: 30 },
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
    );
    expect(next.scale).toBe(32);
  });

  it('wheel zoom and rotate pivot about the cursor', () => {
    const [cx, cy] = screenToCanvas(view, 320, 240);
    const z = zoomAbout(view, 320, 240, 1.7);
    expect(canvasToScreen(z, cx, cy)[0]).toBeCloseTo(320, 5);
    const r = rotateAbout(view, 320, 240, 0.4);
    expect(canvasToScreen(r, cx, cy)[1]).toBeCloseTo(240, 5);
  });
});

describe('view helpers for touch', () => {
  it('snaps near quarter turns about the pivot and leaves other angles alone', () => {
    const [cx, cy] = screenToCanvas({ ...view, rotation: 0.03 }, 200, 300);
    const snapped = snapRotation({ ...view, rotation: 0.03 }, 200, 300);
    expect(snapped.rotation).toBeCloseTo(0, 9);
    const [sx, sy] = canvasToScreen(snapped, cx, cy);
    expect(sx).toBeCloseTo(200, 6);
    expect(sy).toBeCloseTo(300, 6);
    const quarter = snapRotation({ ...view, rotation: Math.PI / 2 - 0.04 }, 0, 0);
    expect(quarter.rotation).toBeCloseTo(Math.PI / 2, 9);
    const free = { ...view, rotation: 0.5 };
    expect(snapRotation(free, 0, 0)).toBe(free);
  });

  it('keeps the canvas reachable at any zoom and rotation', () => {
    const b = { cw: 1000, ch: 1000, sw: 400, sh: 800 };
    const far = { scale: 1, rotation: 0.7, tx: 90000, ty: -50000 };
    const c = clampToCanvas(far, b);
    // A strip of the canvas, a fifth of the screen wide, is back on screen.
    const m = 0.2 * Math.min(b.sw, b.sh);
    const pts = [
      [0, 0],
      [b.cw, 0],
      [0, b.ch],
      [b.cw, b.ch],
    ].map(([x, y]) => canvasToScreen(c, x!, y!));
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(m - 1e-6);
    expect(Math.min(...xs)).toBeLessThanOrEqual(b.sw - m + 1e-6);
    expect(Math.max(...ys)).toBeGreaterThanOrEqual(m - 1e-6);
    expect(Math.min(...ys)).toBeLessThanOrEqual(b.sh - m + 1e-6);
    // Zoomed out with the canvas off to one side of the cursor: left alone.
    const side = { scale: 0.1, rotation: 0, tx: 10, ty: 20 };
    expect(clampToCanvas(side, b)).toBe(side);
    // A view already in reach is returned untouched.
    const ok = { scale: 0.4, rotation: 0, tx: 0, ty: 100 };
    expect(clampToCanvas(ok, b)).toBe(ok);
    // Zoomed far in on a corner is fine.
    const corner = { scale: 8, rotation: 0, tx: -500, ty: -300 };
    expect(clampToCanvas(corner, b)).toBe(corner);
  });

  it('lerps rotation the short way round and scale geometrically', () => {
    const a = { scale: 1, rotation: 6.2, tx: 0, ty: 0 };
    const b = { scale: 4, rotation: 0, tx: 100, ty: 50 };
    const mid = lerpView(a, b, 0.5);
    expect(mid.scale).toBeCloseTo(2, 9);
    expect(mid.rotation).toBeGreaterThan(6.2);
    expect(mid.tx).toBe(50);
    expect(lerpView(a, b, 1).scale).toBeCloseTo(4, 9);
  });
});
