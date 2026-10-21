import { describe, expect, it } from 'vitest';
import type { Rect } from '@linseed/engine';
import {
  tilesInRect,
  unionRect,
  clampRect,
  expandRect,
} from '../../packages/engine/src/canvas/Rect';

describe('rect / tile helpers', () => {
  it('maps rects to 64px tiles', () => {
    expect(tilesInRect({ x: 0, y: 0, w: 64, h: 64 }, 64, 32, 32)).toEqual([0]);
    expect(tilesInRect({ x: 60, y: 0, w: 10, h: 10 }, 64, 32, 32)).toEqual([0, 1]);
    expect(tilesInRect({ x: 60, y: 60, w: 10, h: 10 }, 64, 32, 32)).toEqual([0, 1, 32, 33]);
    expect(tilesInRect({ x: -10, y: -10, w: 5, h: 5 }, 64, 32, 32)).toEqual([]);
  });
  it('clamps and expands', () => {
    const r: Rect = { x: -5, y: 10, w: 30, h: 3000 };
    expect(clampRect(r, 2048, 2048)).toEqual({ x: 0, y: 10, w: 25, h: 2038 });
    expect(expandRect({ x: 10, y: 10, w: 10, h: 10 }, 2)).toEqual({ x: 8, y: 8, w: 14, h: 14 });
    expect(unionRect(null, r)).toEqual(r);
    expect(unionRect({ x: 0, y: 0, w: 1, h: 1 }, { x: 5, y: 5, w: 1, h: 1 })).toEqual({
      x: 0,
      y: 0,
      w: 6,
      h: 6,
    });
  });
});
