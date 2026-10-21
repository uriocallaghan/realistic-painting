import { describe, expect, it } from 'vitest';
import {
  BrushSimulator,
  HOG_FLAT,
  kmLite,
  makeLayout,
  stepLoad,
  SPLAT_FLOATS,
  StrokeScheduler,
  type Substep,
} from '@linseed/engine';
import type { StrokeSample } from '@linseed/schema';

function line(n: number, p = 0.7): Substep[] {
  const out: Substep[] = [];
  for (let i = 0; i < n; i++)
    out.push({
      x: 100 + i * 0.75,
      y: 100,
      p,
      tiltX: 0,
      tiltY: 0,
      azimuth: NaN,
      dt: 0.001,
      ds: i ? 0.75 : 0,
    });
  return out;
}

describe('bristle layout', () => {
  it('is deterministic for a seed and distinct across seeds', () => {
    const a = makeLayout(HOG_FLAT, 28, 42);
    const b = makeLayout(HOG_FLAT, 28, 42);
    const c = makeLayout(HOG_FLAT, 28, 43);
    expect(Array.from(a.u)).toEqual(Array.from(b.u));
    expect(Array.from(a.u)).not.toEqual(Array.from(c.u));
    expect(a.count).toBe(HOG_FLAT.bristleCount);
  });

  it('spans the ferrule width', () => {
    const l = makeLayout(HOG_FLAT, 40, 1);
    const min = Math.min(...l.u);
    const max = Math.max(...l.u);
    expect(max - min).toBeGreaterThan(30);
    expect(max - min).toBeLessThanOrEqual(40);
  });
});

describe('brush simulator', () => {
  it('produces contacts under pressure and none without', () => {
    const sim = new BrushSimulator(HOG_FLAT, 28, 7);
    sim.begin(100, 100, NaN);
    const touching = sim.step(line(20, 0.8));
    expect(touching.count).toBeGreaterThan(0);
    expect(touching.bbox).not.toBeNull();
    const sim2 = new BrushSimulator(HOG_FLAT, 28, 7);
    sim2.begin(100, 100, NaN);
    const lifted = sim2.step(line(20, 0));
    expect(lifted.count).toBe(0);
  });

  it('more pressure → more bristles touch and larger footprints', () => {
    const light = new BrushSimulator(HOG_FLAT, 28, 7);
    light.begin(100, 100, NaN);
    const a = light.step(line(30, 0.25));
    const heavy = new BrushSimulator(HOG_FLAT, 28, 7);
    heavy.begin(100, 100, NaN);
    const b = heavy.step(line(30, 0.95));
    expect(b.count).toBeGreaterThan(a.count);
    const meanR = (g: typeof a) => {
      let s = 0;
      for (let i = 0; i < g.count; i++) s += g.data[i * SPLAT_FLOATS + 2]!;
      return s / g.count;
    };
    expect(meanR(b)).toBeGreaterThan(meanR(a));
  });

  it('is bit-identical across runs with the same input', () => {
    const run = () => {
      const sim = new BrushSimulator(HOG_FLAT, 32, 99);
      sim.begin(50, 60, NaN);
      const g = sim.step(line(40, 0.6));
      return Array.from(g.data.subarray(0, g.count * SPLAT_FLOATS));
    };
    expect(run()).toEqual(run());
  });

  it('bristle tips lag behind the ferrule (spring dynamics) and stay within reach', () => {
    const sim = new BrushSimulator(HOG_FLAT, 28, 3);
    sim.begin(100, 100, NaN);
    const steps = line(60, 0.8);
    const g = sim.step(steps);
    const last = steps[steps.length - 1]!;
    let maxLead = -Infinity;
    for (let i = 0; i < g.count; i++) {
      if (g.data[i * SPLAT_FLOATS + 7] !== steps.length - 1) continue;
      maxLead = Math.max(maxLead, g.data[i * SPLAT_FLOATS]! - last.x);
    }
    // No tip is far ahead of the ferrule along the travel direction.
    expect(maxLead).toBeLessThan(28 * HOG_FLAT.lengthFactor * 0.5);
  });
});

describe('paint transport (CPU twin of bristle_load.wgsl)', () => {
  const dry = { height: 0, wet: 0, pigment: [0.5, 0.5, 0.5] as [number, number, number] };

  it('depletes: deposit decays and never exceeds the load', () => {
    const st = {
      load: HOG_FLAT.capacity,
      pigment: [0.9, 0.7, 0.1] as [number, number, number],
      wet: 0.9,
    };
    let total = 0;
    let prev = Infinity;
    for (let i = 0; i < 600; i++) {
      const r = stepLoad(st, HOG_FLAT, 1, 0.75, dry, kmLite.mix);
      expect(r.deposit).toBeLessThanOrEqual(prev + 1e-9);
      prev = r.deposit;
      total += r.deposit;
    }
    expect(total + st.load).toBeCloseTo(HOG_FLAT.capacity, 6);
    expect(st.load).toBeLessThan(HOG_FLAT.capacity * 0.1);
  });

  it('a dirty brush picks up wet paint and its pigment drifts towards the canvas colour', () => {
    const st = { load: 200, pigment: [0.9, 0.7, 0.1] as [number, number, number], wet: 0.9 };
    const wetBlue = { height: 60, wet: 0.9, pigment: [0.1, 0.15, 0.6] as [number, number, number] };
    const before = st.pigment[2];
    const r = stepLoad(st, HOG_FLAT, 1, 0.75, wetBlue, kmLite.mix);
    expect(r.pickup).toBeGreaterThan(0);
    expect(st.pigment[2]).toBeGreaterThan(before);
  });

  it('does nothing without contact', () => {
    const st = { load: 500, pigment: [0.5, 0.5, 0.5] as [number, number, number], wet: 0.9 };
    expect(stepLoad(st, HOG_FLAT, 0, 0.75, dry, kmLite.mix)).toEqual({ deposit: 0, pickup: 0 });
    expect(st.load).toBe(500);
  });
});

describe('stroke scheduler', () => {
  const sample = (t: number, x: number, y: number, p = 0.5): StrokeSample => ({
    t,
    x,
    y,
    p,
    tiltX: 0,
    tiltY: 0,
    azimuth: NaN,
  });

  it('resamples at fixed spacing regardless of input rate', () => {
    const coarse = new StrokeScheduler({ spacing: 1, maxPerFrame: 10000 });
    coarse.push([sample(0, 0, 0), sample(100, 100, 0)]);
    const fine = new StrokeScheduler({ spacing: 1, maxPerFrame: 10000 });
    fine.push([
      sample(0, 0, 0),
      sample(25, 25, 0),
      sample(50, 50, 0),
      sample(75, 75, 0),
      sample(100, 100, 0),
    ]);
    const a = coarse.take();
    const b = fine.take();
    expect(a.length).toBe(b.length);
    expect(a.length).toBe(101);
    for (let i = 0; i < a.length; i++) expect(a[i]!.x).toBeCloseTo(b[i]!.x, 6);
  });

  it('caps substeps per frame and carries the rest', () => {
    const s = new StrokeScheduler({ spacing: 0.5, maxPerFrame: 40 });
    s.push([sample(0, 0, 0), sample(16, 100, 0)]);
    expect(s.take().length).toBe(40);
    expect(s.pending).toBe(201 - 40);
  });

  it('converts tilt degrees into a planar unit-ish vector', () => {
    const s = new StrokeScheduler({ spacing: 1, maxPerFrame: 100 });
    s.push([{ t: 0, x: 0, y: 0, p: 0.5, tiltX: 45, tiltY: 0, azimuth: NaN }]);
    const [st] = s.take();
    expect(st!.tiltX).toBeCloseTo(Math.SQRT1_2, 5);
    expect(st!.tiltY).toBeCloseTo(0, 5);
  });
});

describe('stroke scheduler — contact details', () => {
  const sample = (t: number, x: number, y: number, p = 0.5): StrokeSample => ({
    t,
    x,
    y,
    p,
    tiltX: 0,
    tiltY: 0,
    azimuth: NaN,
  });

  it('the first contact is a dab (one spacing of travel) and later substeps travel exactly one spacing', () => {
    const s = new StrokeScheduler({ spacing: 1, maxPerFrame: 1000 });
    s.push([sample(0, 0, 0), sample(10, 2.5, 0), sample(20, 5, 0)]);
    const steps = s.take();
    expect(steps[0]!.ds).toBe(1);
    for (const st of steps.slice(1)) expect(st.ds).toBeCloseTo(1, 6);
    expect(steps.map((st) => +st.x.toFixed(6))).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('a stationary pressure change adds a dwell substep with no travel', () => {
    const s = new StrokeScheduler({ spacing: 1, maxPerFrame: 1000 });
    s.push([sample(0, 5, 5, 0.2), sample(50, 5, 5, 0.9)]);
    const steps = s.take();
    expect(steps).toHaveLength(2);
    expect(steps[1]!.ds).toBe(0);
    expect(steps[1]!.p).toBe(0.9);
  });
});
