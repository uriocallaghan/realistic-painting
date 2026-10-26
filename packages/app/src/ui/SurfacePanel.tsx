import { useState } from 'react';
import type { Engine } from '@linseed/engine';
import type { StudioLight } from '@linseed/schema';
import { DEFAULT_LIGHT } from '@linseed/schema';
import { FormatSettings, GroundSettings, type CanvasFormat } from './CanvasSettings';
import { Icons } from './icons';
import { LightDial } from './LightDial';
import { Slider } from './Slider';

type Look = Omit<StudioLight, 'azimuth'>;

/**
 * Ways of looking at the same painting. The lamp's direction is kept (the
 * painter chose it); everything else is part of the look.
 */
const LOOKS: { id: string; name: string; look: Look; icon: React.ReactNode }[] = [
  {
    id: 'studio',
    name: 'Studio',
    look: {
      elevation: DEFAULT_LIGHT.elevation,
      intensity: 1,
      depth: 1,
      gloss: 1,
      ao: 1,
      shadow: 1,
      weave: 1,
    },
    icon: <Icons.lookStudio />,
  },
  {
    id: 'raking',
    name: 'Raking',
    look: {
      elevation: 0.24,
      intensity: 1.15,
      depth: 1.3,
      gloss: 1,
      ao: 1.1,
      shadow: 1.5,
      weave: 1.2,
    },
    icon: <Icons.lookRaking />,
  },
  {
    id: 'window',
    name: 'Window',
    look: {
      elevation: 1.1,
      intensity: 1,
      depth: 0.8,
      gloss: 0.8,
      ao: 0.9,
      shadow: 0.6,
      weave: 0.9,
    },
    icon: <Icons.lookWindow />,
  },
  {
    id: 'varnish',
    name: 'Varnish',
    look: { elevation: 0.85, intensity: 1, depth: 1, gloss: 1.9, ao: 1, shadow: 1, weave: 1 },
    icon: <Icons.lookVarnish />,
  },
  {
    id: 'flat',
    name: 'Flat',
    look: {
      elevation: Math.PI / 2,
      intensity: 1,
      depth: 0,
      gloss: 0.4,
      ao: 0,
      shadow: 0,
      weave: 0.3,
    },
    icon: <Icons.lookFlat />,
  },
];

const KEYS: (keyof Look)[] = ['elevation', 'intensity', 'depth', 'gloss', 'ao', 'shadow', 'weave'];

function matches(l: StudioLight, look: Look): boolean {
  return KEYS.every((k) => Math.abs(l[k] - look[k]) < 0.02);
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const deg = (v: number) => `${Math.round((v * 180) / Math.PI)}°`;

/**
 * Canvas & light, one sheet: the studio lamp, the ground the painting is on
 * (scanned or generated texture, primer colour, imperfections), how the
 * paint's relief reads under the lamp, and the format of a new painting.
 */
export function SurfacePanel({
  engine,
  onNewCanvas,
}: {
  engine: Engine;
  onNewCanvas: (f: CanvasFormat) => void;
}) {
  const [, tick] = useState(0);
  const [lastDepth, setLastDepth] = useState(1);
  const l = engine.light;
  const set = (patch: Partial<StudioLight>) => {
    engine.setLight(patch);
    tick((n) => n + 1);
  };
  const relief = l.depth > 0;

  return (
    <div className="lookpanel">
      <div className="looks" role="radiogroup" aria-label="Looks">
        {LOOKS.map((x) => {
          const on = matches(l, x.look);
          return (
            <button
              key={x.id}
              className="look"
              role="radio"
              aria-checked={on}
              aria-pressed={on}
              data-testid={`look-${x.id}`}
              onClick={() => set(x.look)}
            >
              <span className="art">{x.icon}</span>
              <span className="name">{x.name}</span>
            </button>
          );
        })}
      </div>

      <div className="lightpad">
        <LightDial engine={engine} onChange={() => tick((n) => n + 1)} />
        <div>
          <Slider
            label="Height"
            icon={<Icons.elevation />}
            value={l.elevation}
            min={0.08}
            max={Math.PI / 2}
            format={deg}
            onChange={(v) => set({ elevation: v })}
            testId="light-height"
          />
          <Slider
            label="Bright"
            icon={<Icons.light />}
            value={l.intensity}
            min={0.2}
            max={2}
            format={(v) => `${v.toFixed(1)}×`}
            onChange={(v) => set({ intensity: v })}
          />
        </div>
      </div>

      <GroundSettings engine={engine} weave={l.weave} setWeave={(v) => set({ weave: v })} />

      <div className="group-head">
        <h4>Paint</h4>
        <button
          className="toggle"
          data-on={relief}
          role="switch"
          aria-checked={relief}
          aria-label="Show relief"
          title="Relief on / off"
          data-testid="relief-toggle"
          onClick={() => {
            if (relief) {
              setLastDepth(l.depth);
              set({ depth: 0 });
            } else set({ depth: lastDepth || 1 });
          }}
        />
      </div>
      <Slider
        label="Impasto"
        icon={<Icons.depth />}
        value={l.depth}
        min={0}
        max={3}
        format={pct}
        onChange={(v) => set({ depth: v })}
        testId="impasto-depth"
      />
      <Slider
        label="Gloss"
        icon={<Icons.gloss />}
        value={l.gloss}
        min={0}
        max={2}
        format={pct}
        onChange={(v) => set({ gloss: v })}
        testId="gloss"
      />
      <Slider
        label="Shadows"
        icon={<Icons.shadow />}
        value={l.shadow}
        min={0}
        max={2}
        format={pct}
        onChange={(v) => set({ shadow: v })}
        testId="shadow"
      />
      <Slider
        label="Occlusion"
        icon={<Icons.occlusion />}
        value={l.ao}
        min={0}
        max={2}
        format={pct}
        onChange={(v) => set({ ao: v })}
        testId="ao"
      />

      <div className="actions">
        <button className="btn label" onClick={() => set({ ...DEFAULT_LIGHT })}>
          Reset light
        </button>
      </div>

      <FormatSettings engine={engine} onNewCanvas={onNewCanvas} />
    </div>
  );
}
