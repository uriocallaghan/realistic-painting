import { describe, expect, it } from 'vitest';
import { canvasToScreen, screenToCanvas } from '@linseed/engine';

describe('view transform', () => {
  it('round-trips with rotation and zoom', () => {
    const v = { scale: 1.75, rotation: 0.4, tx: 120, ty: -33 };
    const points: [number, number][] = [
      [0, 0],
      [512, 300],
      [2047, 2047],
    ];
    for (const [x, y] of points) {
      const [sx, sy] = canvasToScreen(v, x, y);
      const [cx, cy] = screenToCanvas(v, sx, sy);
      expect(cx).toBeCloseTo(x, 6);
      expect(cy).toBeCloseTo(y, 6);
    }
  });
});
