import { useEffect, useRef, useState } from 'react';
import type { BrushPreset } from '@linseed/engine';
import { DEFAULT_INK_WATER } from '@linseed/engine';
import type { BrushState } from './Studio';
import { Icons } from './icons';

/**
 * A tall pill you drag up and down, Procreate-style. The drag is relative, so
 * touching the slider never makes the value jump; a bubble beside it shows
 * the value while the finger is down.
 */
function VSlider(p: {
  label: string;
  value: number;
  /** 0..1 position of the value on the track */
  toPos: (v: number) => number;
  fromPos: (t: number) => number;
  onChange: (v: number) => void;
  bubble: (v: number) => React.ReactNode;
  icon: React.ReactNode;
  valueText: string;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const live = useRef(p);
  live.current = p;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let start: { y: number; pos: number } | null = null;
    const down = (e: PointerEvent) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      start = { y: e.clientY, pos: live.current.toPos(live.current.value) };
      setActive(true);
    };
    const move = (e: PointerEvent) => {
      if (!start) return;
      const h = el.getBoundingClientRect().height;
      const t = Math.min(1, Math.max(0, start.pos - (e.clientY - start.y) / h));
      live.current.onChange(live.current.fromPos(t));
    };
    const up = () => {
      start = null;
      setActive(false);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
  }, []);

  const t = p.toPos(p.value);
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.03;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') p.onChange(p.fromPos(Math.min(1, t + step)));
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft')
      p.onChange(p.fromPos(Math.max(0, t - step)));
    else return;
    e.preventDefault();
  };
  return (
    <div style={{ position: 'relative' }}>
      <div
        ref={ref}
        className="vslider"
        data-active={active}
        role="slider"
        tabIndex={0}
        aria-label={p.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(t * 100)}
        aria-valuetext={p.valueText}
        data-testid={p.testId}
        onKeyDown={onKey}
      >
        <div className="fill" style={{ height: `${t * 100}%` }} />
        <div className="knob" style={{ bottom: `calc(${t * 100}% - 3px)` }} />
        <div className="glyph">{p.icon}</div>
      </div>
      {active && (
        <div className="bubble" style={{ top: `${(1 - t) * 100}%` }}>
          {p.bubble(p.value)}
        </div>
      )}
    </div>
  );
}

/** The five tones of ink, by how far it is let down with water. */
function inkTone(water: number): string {
  if (water < 0.15) return 'Jiao · scorched';
  if (water < 0.35) return 'Nong · dense';
  if (water < 0.6) return 'Zhong · middle';
  if (water < 0.8) return 'Dan · pale';
  return 'Qing · clear';
}

export function Rail(p: {
  brush: BrushState;
  preset: BrushPreset;
  setBrush: (f: (b: BrushState) => BrushState) => void;
  /** screen px per canvas px, for the true-size preview dot */
  zoom: number;
}) {
  const [lo, hi] = p.preset.sizeRange;
  const logLo = Math.log(lo);
  const logHi = Math.log(hi);
  // Ink brushes carry ink let down with water: how dark is its own control.
  const ink = p.preset.medium === 'ink' && !p.preset.waterOnly;
  const water = p.brush.load.water ?? DEFAULT_INK_WATER;
  return (
    <div className={ink ? 'rail glass three' : 'rail glass'} data-testid="rail">
      <VSlider
        label="Brush size"
        testId="size-slider"
        value={p.brush.size}
        toPos={(v) => (Math.log(Math.min(hi, Math.max(lo, v))) - logLo) / (logHi - logLo)}
        fromPos={(t) => Math.round(Math.exp(logLo + t * (logHi - logLo)))}
        onChange={(v) => p.setBrush((b) => (b.size === v ? b : { ...b, size: v }))}
        valueText={`${Math.round(p.brush.size)} px`}
        icon={<Icons.size />}
        bubble={(v) => {
          const d = Math.max(4, Math.min(140, v * p.zoom));
          return (
            <>
              <span className="dot" style={{ width: d, height: d }} />
              {Math.round(v)} px
            </>
          );
        }}
      />
      <span className="value">{Math.round(p.brush.size)}</span>
      <VSlider
        label="Paint on the brush"
        testId="load-slider"
        value={p.brush.load.amount}
        toPos={(v) => (v - 0.05) / 0.95}
        fromPos={(t) => Math.round((0.05 + t * 0.95) * 100) / 100}
        onChange={(v) =>
          p.setBrush((b) => (b.load.amount === v ? b : { ...b, load: { ...b.load, amount: v } }))
        }
        valueText={`${Math.round(p.brush.load.amount * 100)} %`}
        icon={<Icons.drop />}
        bubble={(v) => <>{Math.round(v * 100)} % paint</>}
      />
      <span className="value">{Math.round(p.brush.load.amount * 100)}%</span>
      {ink && (
        <>
          <VSlider
            label="Ink or water"
            testId="ink-slider"
            value={water}
            toPos={(v) => 1 - v}
            fromPos={(t) => Math.round((1 - t) * 100) / 100}
            onChange={(v) =>
              p.setBrush((b) => (b.load.water === v ? b : { ...b, load: { ...b.load, water: v } }))
            }
            valueText={inkTone(water)}
            icon={<Icons.ink />}
            bubble={(v) => <>{inkTone(v)}</>}
          />
          <span className="value">{Math.round((1 - water) * 100)}%</span>
        </>
      )}
    </div>
  );
}
