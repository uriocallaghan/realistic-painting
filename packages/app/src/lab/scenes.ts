import type { Engine, StrokeStart } from '@linseed/engine';
import type { StrokeSample } from '@linseed/schema';
import { makeScenes, type LabScene } from './testStroke';

/** Feed a recorded stroke to the engine in real time (rAF-paced), as pointer input would. */
export function feedStroke(
  engine: Engine,
  samples: StrokeSample[],
  start: StrokeStart,
): Promise<void> {
  return new Promise<void>((resolve) => {
    if (!samples.length) return resolve();
    engine.beginStroke(start, samples[0]!);
    const t0 = performance.now();
    let i = 1;
    const tick = () => {
      const now = performance.now() - t0;
      const batch: StrokeSample[] = [];
      while (i < samples.length && samples[i]!.t <= now) batch.push(samples[i++]!);
      if (batch.length) engine.extendStroke(batch);
      if (i < samples.length) requestAnimationFrame(tick);
      else {
        engine.endStroke();
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });
}

/** Feed a stroke instantly (no pacing): the engine flushes everything at endStroke. */
export function paintStroke(engine: Engine, samples: StrokeSample[], start: StrokeStart): void {
  if (!samples.length) return;
  engine.beginStroke(start, samples[0]!);
  engine.extendStroke(samples.slice(1));
  engine.endStroke();
}

export async function playScene(
  engine: Engine,
  scene: LabScene,
  brushId: string,
  paced = true,
): Promise<void> {
  for (const st of scene.strokes) {
    if (st.dryBefore) engine.advanceTime(st.dryBefore);
    const start: StrokeStart = { brushId, size: st.size, load: st.load };
    if (paced) await feedStroke(engine, st.samples, start);
    else paintStroke(engine, st.samples, start);
  }
}

export function sceneById(engine: Engine, id: string): LabScene | undefined {
  return makeScenes(engine.canvasWidth, engine.canvasHeight).find((s) => s.id === id);
}
