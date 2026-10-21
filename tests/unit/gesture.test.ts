import { describe, expect, it } from 'vitest';
import { canvasToScreen, screenToCanvas } from '@linseed/engine';
import { composeGesture, rotateAbout, zoomAbout } from '../../packages/app/src/input/gestureMath';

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
