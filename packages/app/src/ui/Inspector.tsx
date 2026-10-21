import { useState } from 'react';
import type { BrushPreset, Engine } from '@linseed/engine';
import { BRUSHES, PALETTE, pigmentHex } from '@linseed/engine';
import { BrushGlyph } from './BrushGlyph';
import type { BrushState } from './Studio';
import type { InspectorKind } from './Dock';
import { Icons } from './icons';

function Slider(p: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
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
      <output>{p.format ? p.format(p.value) : p.value.toFixed(2)}</output>
    </div>
  );
}

export function Inspector(p: {
  kind: InspectorKind;
  brush: BrushState;
  preset: BrushPreset;
  setBrush: (f: (b: BrushState) => BrushState) => void;
  engine: Engine;
  onClose: () => void;
}) {
  const { kind, brush, preset, setBrush, engine } = p;
  const [role, setRole] = useState<'primary' | 'secondary'>('primary');
  const [, tick] = useState(0);
  const titles: Record<InspectorKind, [string, string]> = {
    brush: ['Brush', 'Eight tools, one material. Each one touches the paint differently.'],
    size: ['Brush size', 'Width of the ferrule. Pressure fans the bristles wider.'],
    load: ['Paint load', 'How much paint is on the brush and how fresh it is.'],
    pigment: ['Pigments', 'Load one pigment, or two that mix on the canvas, not in the tube.'],
    light: ['Studio light', 'Move the lamp. The paint does not change — only what it reveals.'],
  };
  return (
    <div className="inspector" data-testid={`inspector-${kind}`}>
      <header>
        <h3>{titles[kind][0]}</h3>
        <span className="hint">{titles[kind][1]}</span>
        <button
          className="btn"
          onClick={p.onClose}
          aria-label="Close"
          style={{ height: 28, minWidth: 28, marginLeft: 8 }}
        >
          <Icons.close />
        </button>
      </header>
      {kind === 'brush' && (
        <div className="brushes" data-testid="brush-picker">
          {BRUSHES.map((b, i) => (
            <button
              key={b.id}
              className="brushcard"
              aria-pressed={brush.brushId === b.id}
              data-testid={`brush-${b.id}`}
              onClick={() =>
                setBrush((cur) => ({
                  ...cur,
                  brushId: b.id,
                  size:
                    cur.brushId === b.id
                      ? cur.size
                      : Math.min(
                          b.sizeRange[1],
                          Math.max(b.sizeRange[0], cur.size || b.defaultSize),
                        ),
                }))
              }
            >
              <span className="glyph">
                <BrushGlyph shape={b.shape} size={28} />
              </span>
              <span className="name">
                <span className="num">{i + 1}</span> {b.name}
              </span>
              <span className="blurb">{b.blurb}</span>
            </button>
          ))}
        </div>
      )}
      {kind === 'size' && (
        <Slider
          label="Size"
          value={brush.size}
          min={preset.sizeRange[0]}
          max={preset.sizeRange[1]}
          step={1}
          format={(v) => `${Math.round(v)} px`}
          onChange={(v) => setBrush((b) => ({ ...b, size: v }))}
        />
      )}
      {kind === 'load' && (
        <>
          <Slider
            label="Amount"
            value={brush.load.amount}
            min={0.05}
            max={1}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setBrush((b) => ({ ...b, load: { ...b.load, amount: v } }))}
          />
          <Slider
            label="Wetness"
            value={brush.load.wetness}
            min={0.1}
            max={1}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setBrush((b) => ({ ...b, load: { ...b.load, wetness: v } }))}
          />
        </>
      )}
      {kind === 'pigment' && (
        <>
          <div className="row" style={{ gridTemplateColumns: '1fr auto' }}>
            <div className="segment" role="tablist">
              <button
                role="tab"
                aria-pressed={role === 'primary'}
                onClick={() => setRole('primary')}
              >
                Primary
              </button>
              <button
                role="tab"
                aria-pressed={role === 'secondary'}
                onClick={() => setRole('secondary')}
              >
                Secondary
              </button>
            </div>
            {brush.load.secondary && (
              <button
                className="btn label"
                onClick={() => setBrush((b) => ({ ...b, load: { ...b.load, secondary: null } }))}
              >
                Clean secondary
              </button>
            )}
          </div>
          <div className="palette" data-testid="palette">
            {PALETTE.map((pig) => {
              const pressed =
                role === 'primary'
                  ? brush.load.primary === pig.id
                  : brush.load.secondary === pig.id;
              return (
                <button
                  key={pig.id}
                  className="pig"
                  data-role={role}
                  aria-pressed={pressed}
                  aria-label={pig.name}
                  title={`${pig.name} (${pig.ci})`}
                  style={{ background: pigmentHex(pig) }}
                  onClick={() =>
                    setBrush((b) => ({
                      ...b,
                      load:
                        role === 'primary'
                          ? { ...b.load, primary: pig.id }
                          : { ...b.load, secondary: b.load.secondary === pig.id ? null : pig.id },
                    }))
                  }
                />
              );
            })}
          </div>
          <div className="pigname">
            <span>{PALETTE.find((x) => x.id === brush.load.primary)?.name}</span>
            <span>
              {brush.load.secondary
                ? PALETTE.find((x) => x.id === brush.load.secondary)?.name
                : 'single pigment'}
            </span>
          </div>
          {brush.load.secondary && (
            <Slider
              label="Balance"
              value={brush.load.ratio}
              min={0}
              max={1}
              format={(v) => `${Math.round((1 - v) * 100)} : ${Math.round(v * 100)}`}
              onChange={(v) => setBrush((b) => ({ ...b, load: { ...b.load, ratio: v } }))}
            />
          )}
        </>
      )}
      {kind === 'light' && (
        <>
          <div className="row" style={{ gridTemplateColumns: '1fr auto' }}>
            <span className="hint">Drag the dial in the corner, or fine-tune here.</span>
            <button
              className="btn label"
              onClick={() => {
                engine.setLight({
                  azimuth: Math.PI * 0.75,
                  elevation: Math.PI * 0.28,
                  intensity: 1,
                });
                tick((n) => n + 1);
              }}
            >
              Reset light
            </button>
          </div>
          <Slider
            label="Direction"
            value={((engine.light.azimuth % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)}
            min={0}
            max={Math.PI * 2}
            format={(v) => `${Math.round((v * 180) / Math.PI)}°`}
            onChange={(v) => {
              engine.setLight({ azimuth: v });
              tick((n) => n + 1);
            }}
          />
          <Slider
            label="Elevation"
            value={engine.light.elevation}
            min={0.08}
            max={Math.PI / 2}
            format={(v) => `${Math.round((v * 180) / Math.PI)}°`}
            onChange={(v) => {
              engine.setLight({ elevation: v });
              tick((n) => n + 1);
            }}
          />
          <Slider
            label="Intensity"
            value={engine.light.intensity}
            min={0.2}
            max={2}
            format={(v) => `${v.toFixed(2)}×`}
            onChange={(v) => {
              engine.setLight({ intensity: v });
              tick((n) => n + 1);
            }}
          />
        </>
      )}
    </div>
  );
}
