import { useEffect, useState } from 'react';
import type { Engine, SimParams, ViewMode } from '@linseed/engine';
import { DEFAULT_SIM_PARAMS } from '@linseed/engine';
import { screenToCanvas } from '@linseed/engine';
import type { BrushState } from '../ui/Studio';
import { makeScenes, makeTestStroke } from './testStroke';
import { Icons } from '../ui/icons';

const MODES: ViewMode[] = ['rendered', 'height', 'pigment', 'wetness', 'normals'];

function Row(p: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  fmt?: (v: number) => string;
}) {
  return (
    <div className="row">
      <label>{p.label}</label>
      <input
        type="range"
        min={p.min}
        max={p.max}
        step={p.step ?? 0.01}
        value={p.value}
        onChange={(e) => p.onChange(parseFloat(e.target.value))}
      />
      <output>{p.fmt ? p.fmt(p.value) : p.value.toFixed(2)}</output>
    </div>
  );
}

export function Lab(p: {
  engine: Engine;
  viewMode: ViewMode;
  setViewMode: (m: ViewMode) => void;
  brush: BrushState;
  probeAt: [number, number] | null;
  onClose: () => void;
}) {
  const { engine } = p;
  const [params, setParamsState] = useState<SimParams>(engine.params);
  const [stats, setStats] = useState(engine.stats);
  const [probe, setProbe] = useState<string>('tap the canvas with a finger to probe a pixel');
  const [running, setRunning] = useState(false);
  const [exposure, setExposure] = useState(engine.exposure);

  useEffect(() => {
    const id = setInterval(
      () => setStats({ ...engine.stats, gpuPassMs: { ...engine.stats.gpuPassMs } }),
      250,
    );
    return () => clearInterval(id);
  }, [engine]);

  useEffect(() => {
    if (!p.probeAt) return;
    const [cx, cy] = screenToCanvas(engine.view, p.probeAt[0], p.probeAt[1]);
    void engine.probe(cx, cy).then((r) => {
      if (!r) return setProbe('outside canvas');
      setProbe(
        `(${cx.toFixed(0)}, ${cy.toFixed(0)}) h ${r.height.toFixed(1)} µm · wet ${r.wet.toFixed(2)} · visc ${r.viscosity.toFixed(2)} · rough ${r.roughness.toFixed(2)} · cov ${r.coverage.toFixed(2)} · rgb ${r.rgb.map((c) => c.toFixed(3)).join(' ')}`,
      );
    });
  }, [engine, p.probeAt]);

  const setParams = (patch: Partial<SimParams>) => {
    engine.setParams(patch);
    setParamsState({ ...engine.params });
  };
  const setPass = (k: keyof SimParams['passes'], v: boolean) =>
    setParams({ passes: { ...params.passes, [k]: v } });

  const feed = (
    samples: ReturnType<typeof makeTestStroke>,
    brushId: string,
    size: number,
    load: (typeof p.brush)['load'],
  ) =>
    new Promise<void>((resolve) => {
      engine.beginStroke({ brushId, size, load }, samples[0]!);
      const t0 = performance.now();
      let i = 1;
      const tick = () => {
        const now = performance.now() - t0;
        const batch: typeof samples = [];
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

  const runScene = async (id: string) => {
    if (running) return;
    const scene = makeScenes(engine.canvasWidth, engine.canvasHeight).find((s) => s.id === id);
    if (!scene) return;
    setRunning(true);
    for (const st of scene.strokes) {
      if (st.dryBefore) engine.advanceTime(st.dryBefore);
      await feed(st.samples, p.brush.brushId, st.size, st.load);
    }
    setRunning(false);
  };

  const runTestStroke = async () => {
    if (running) return;
    setRunning(true);
    const samples = makeTestStroke(engine.canvasWidth, engine.canvasHeight);
    const b = p.brush;
    engine.beginStroke({ brushId: b.brushId, size: b.size, load: b.load }, samples[0]!);
    // Feed in real time so the frame loop processes it like real input.
    const t0 = performance.now();
    let i = 1;
    await new Promise<void>((resolve) => {
      const tick = () => {
        const now = performance.now() - t0;
        const batch: typeof samples = [];
        while (i < samples.length && samples[i]!.t <= now) batch.push(samples[i++]!);
        if (batch.length) engine.extendStroke(batch);
        if (i < samples.length) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    engine.endStroke();
    setRunning(false);
  };

  const passes = Object.entries(stats.gpuPassMs);
  return (
    <div className="lab" data-testid="lab">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Physical Paint Lab</h3>
        <button
          className="btn"
          onClick={p.onClose}
          aria-label="Close lab"
          style={{ height: 28, minWidth: 28 }}
        >
          <Icons.close />
        </button>
      </div>

      <h3>View</h3>
      <div className="segment" role="tablist" data-testid="view-modes">
        {MODES.map((m) => (
          <button
            key={m}
            role="tab"
            aria-pressed={p.viewMode === m}
            onClick={() => p.setViewMode(m)}
          >
            {m}
          </button>
        ))}
      </div>
      <Row
        label="Exposure"
        value={exposure}
        min={0.3}
        max={2.5}
        onChange={(v) => {
          engine.exposure = v;
          setExposure(v);
        }}
      />

      <h3>Performance</h3>
      <div className="stats">
        <span>
          fps <b>{stats.fps}</b>
        </span>
        <span>
          cpu frame <b>{stats.frameMs.toFixed(2)} ms</b>
        </span>
        <span>
          splats/frame <b>{stats.splatsPerFrame}</b>
        </span>
        <span>
          queued substeps <b>{stats.pendingSubsteps}</b>
        </span>
        <span>
          gpu memory <b>{(stats.gpuMemoryBytes / 1048576).toFixed(0)} MB</b>
        </span>
        <span>
          undo tiles{' '}
          <b>
            {stats.historySlots}/{stats.historyBudget}
          </b>
        </span>
        {passes.length ? (
          passes.map(([k, v]) => (
            <span key={k}>
              {k} <b>{v.toFixed(3)} ms</b>
            </span>
          ))
        ) : (
          <span style={{ gridColumn: '1 / -1' }}>
            {engine.caps.timestampQuery
              ? 'gpu pass timings appear while painting'
              : 'timestamp-query unsupported on this GPU — CPU frame time only'}
          </span>
        )}
        <span style={{ gridColumn: '1 / -1' }}>
          {engine.caps.adapter.vendor} {engine.caps.adapter.architecture}{' '}
          {engine.caps.adapter.description}
        </span>
      </div>
      <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
        <button
          className="btn"
          onClick={runTestStroke}
          disabled={running}
          style={{ background: 'var(--surface-2)' }}
          data-testid="test-stroke"
        >
          {running ? 'Painting…' : 'Paint test stroke'}
        </button>
      </div>

      <h3>Reference scenes</h3>
      <div className="checks">
        {makeScenes(engine.canvasWidth, engine.canvasHeight).map((s) => (
          <button
            key={s.id}
            className="btn label"
            disabled={running}
            onClick={() => void runScene(s.id)}
            data-testid={`scene-${s.id}`}
          >
            {s.label}
          </button>
        ))}
      </div>

      <h3>Probe</h3>
      <div className="stats" style={{ gridTemplateColumns: '1fr' }}>
        <span data-testid="probe">{probe}</span>
      </div>

      <h3>Pigment model</h3>
      <div className="segment">
        {(['km-lite', 'rgb-lite'] as const).map((id) => (
          <button
            key={id}
            aria-pressed={engine.pigmentModel.id === id}
            onClick={() => {
              engine.setPigmentModel(id);
              setParamsState({ ...engine.params });
            }}
          >
            {id}
          </button>
        ))}
      </div>

      <h3>Passes</h3>
      <div className="checks">
        {(['displace', 'mixwet', 'drying'] as const).map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={params.passes[k]}
              onChange={(e) => setPass(k, e.target.checked)}
            />{' '}
            {k}
          </label>
        ))}
      </div>

      <h3>Material constants</h3>
      <Row
        label="Coverage kCov µm"
        value={params.kCov}
        min={4}
        max={60}
        step={1}
        onChange={(v) => setParams({ kCov: v })}
        fmt={(v) => v.toFixed(0)}
      />
      <Row
        label="Scatter len µm"
        value={params.scatterLen}
        min={4}
        max={80}
        step={1}
        onChange={(v) => setParams({ scatterLen: v })}
        fmt={(v) => v.toFixed(0)}
      />
      <Row
        label="Groove cap µm"
        value={params.grooveCap}
        min={0}
        max={200}
        step={1}
        onChange={(v) => setParams({ grooveCap: v })}
        fmt={(v) => v.toFixed(0)}
      />
      <Row
        label="Displacement"
        value={params.displaceGain}
        min={0}
        max={3}
        onChange={(v) => setParams({ displaceGain: v })}
      />
      <Row
        label="Wet mixing"
        value={params.mixGain}
        min={0}
        max={1}
        onChange={(v) => setParams({ mixGain: v })}
      />
      <Row
        label="Levelling"
        value={params.leveling}
        min={0}
        max={1}
        onChange={(v) => setParams({ leveling: v })}
      />
      <Row
        label="Drying τ s"
        value={params.wetTau}
        min={5}
        max={900}
        step={1}
        onChange={(v) => setParams({ wetTau: v })}
        fmt={(v) => v.toFixed(0)}
      />
      <Row
        label="Substep px"
        value={params.spacing}
        min={0.4}
        max={2}
        step={0.05}
        onChange={(v) => setParams({ spacing: v })}
      />
      <Row
        label="Substeps/frame"
        value={params.maxSubstepsPerFrame}
        min={16}
        max={192}
        step={16}
        onChange={(v) => setParams({ maxSubstepsPerFrame: v })}
        fmt={(v) => v.toFixed(0)}
      />
      <button className="btn label" onClick={() => setParams(DEFAULT_SIM_PARAMS)}>
        reset to defaults
      </button>
    </div>
  );
}
