import { useState } from 'react';
import type { Engine } from '@linseed/engine';
import type { CanvasSpec } from '@linseed/schema';
import { DEFAULT_GROUND } from '@linseed/schema';
import { Icons } from './icons';
import { Slider } from './Slider';
import './sidepanel.css';

type Substrate = CanvasSpec['substratePreset'];

/** Tiny drawings of the generated grounds, so the choice is visual. */
function TextureArt({ id }: { id: Substrate }) {
  const weave = (period: number, thread: number, jitter = 0) => {
    const lines: React.ReactNode[] = [];
    for (let i = 0; i * period < 64; i++) {
      const o = i * period + (jitter ? ((i * 37) % 5) * jitter : 0);
      lines.push(<rect key={`v${i}`} x={o} y={0} width={thread} height={64} />);
      lines.push(<rect key={`h${i}`} x={0} y={o} width={64} height={thread} />);
    }
    return lines;
  };
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className="tex">
      <rect width="64" height="64" className="tex-ground" />
      {id === 'oil-paper' ? (
        <>
          <filter id="paper-tooth">
            <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="2" seed="3" />
            <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.4 1" />
          </filter>
          <rect width="64" height="64" filter="url(#paper-tooth)" opacity=".35" />
        </>
      ) : id === 'xuan-raw' || id === 'xuan-sized' ? (
        <g className="tex-threads" opacity={id === 'xuan-raw' ? 0.55 : 0.3}>
          {XUAN_FIBRES.map(([x, y, a, l], i) => (
            <rect
              key={i}
              x={x - l / 2}
              y={y - 0.35}
              width={l}
              height={0.7}
              transform={`rotate(${a} ${x} ${y})`}
            />
          ))}
        </g>
      ) : id === 'panel-smooth' ? (
        <rect width="64" height="64" className="tex-sheen" />
      ) : (
        <g className="tex-threads">
          {id === 'linen-fine' && weave(4, 1.6)}
          {id === 'linen-medium' && weave(6, 2.4)}
          {id === 'cotton-coarse' && weave(9, 3.6)}
          {id === 'jute-coarse' && weave(12, 5.5, 0.8)}
        </g>
      )}
    </svg>
  );
}

/** Long bast fibres scattered through a xuan sheet, for its swatch: x, y, angle, length. */
const XUAN_FIBRES: [number, number, number, number][] = Array.from({ length: 26 }, (_, i) => [
  (i * 37) % 64,
  (i * 23 + 11) % 64,
  (i * 67) % 180,
  10 + ((i * 13) % 22),
]);

/** Scanned grounds show a lit crop of the real height map, tinted with the ground colour. */
function ScanArt({ id }: { id: Substrate }) {
  return (
    <span className="tex scan" aria-hidden="true">
      <img src={`/texture-thumbs/${id}.jpg`} alt="" draggable={false} />
    </span>
  );
}

/** Photogrammetry scans of real cloth and paper (CC0, Poly Haven and ambientCG). */
const SCANNED: { id: Substrate; name: string }[] = [
  { id: 'scan-linen-raw', name: 'Raw linen' },
  { id: 'scan-linen-fine', name: 'Fine linen' },
  { id: 'scan-canvas-heavy', name: 'Heavy canvas' },
  { id: 'scan-burlap', name: 'Burlap' },
  { id: 'scan-paper', name: 'Oil paper' },
];

/** Generated grounds: clean, seeded weaves. */
const GENERATED: { id: Substrate; name: string }[] = [
  { id: 'linen-fine', name: 'Fine weave' },
  { id: 'linen-medium', name: 'Medium weave' },
  { id: 'cotton-coarse', name: 'Coarse cotton' },
  { id: 'jute-coarse', name: 'Jute' },
  { id: 'oil-paper', name: 'Paper tooth' },
  { id: 'panel-smooth', name: 'Smooth panel' },
  { id: 'xuan-raw', name: 'Raw xuan' },
  { id: 'xuan-sized', name: 'Sized xuan' },
];

/** Every ground by name, scans first. */
export const SUBSTRATE_NAMES = Object.fromEntries(
  [...SCANNED, ...GENERATED].map((t) => [t.id, t.name]),
) as Record<Substrate, string>;

/** Grounds painters actually prime with: white gessoes and toned imprimaturas. */
const GROUNDS: { hex: string; name: string }[] = [
  { hex: '#f4f1ea', name: 'White gesso' },
  { hex: DEFAULT_GROUND, name: 'Primed linen' },
  { hex: '#efe5cc', name: 'Ivory' },
  { hex: '#f3efe4', name: 'Xuan white' },
  { hex: '#c8b28c', name: 'Raw linen' },
  { hex: '#9d9a94', name: 'Grey' },
  { hex: '#7d8891', name: 'Blue grey' },
  { hex: '#c59a55', name: 'Ochre imprimatura' },
  { hex: '#a65a3c', name: 'Sienna imprimatura' },
  { hex: '#6e5a45', name: 'Umber' },
  { hex: '#27241f', name: 'Black gesso' },
];

export const FORMATS: { id: string; name: string; ratio: number }[] = [
  { id: '1:1', name: 'Square', ratio: 1 },
  { id: '4:5', name: '4:5', ratio: 4 / 5 },
  { id: '3:4', name: '3:4', ratio: 3 / 4 },
  { id: '2:3', name: '2:3', ratio: 2 / 3 },
  { id: 'A', name: 'A paper (1:√2)', ratio: 1 / Math.SQRT2 },
  { id: '9:16', name: '9:16', ratio: 9 / 16 },
];

export interface CanvasFormat {
  width: number;
  height: number;
  substratePreset: Substrate;
  ground: string;
  imperfections: number;
}

/**
 * The sheet itself: texture (scanned or generated), how much of it shows
 * through thin paint, primer colour and the marks of a hand-primed ground.
 */
export function GroundSettings(p: {
  engine: Engine;
  /** How visible the weave is under thin paint (a look setting). */
  weave: number;
  setWeave: (v: number) => void;
}) {
  const { engine } = p;
  const spec = engine.doc.canvas;
  const customGround = !GROUNDS.some((g) => g.hex.toLowerCase() === spec.ground.toLowerCase());
  const card = (t: { id: Substrate; name: string }, scanned: boolean) => (
    <button
      key={t.id}
      className="tex-card"
      role="radio"
      aria-checked={spec.substratePreset === t.id}
      aria-pressed={spec.substratePreset === t.id}
      aria-label={t.name}
      title={t.name}
      data-testid={`texture-${t.id}`}
      style={{ '--g': spec.ground } as React.CSSProperties}
      onClick={() => engine.setGround({ substratePreset: t.id })}
    >
      {scanned ? <ScanArt id={t.id} /> : <TextureArt id={t.id} />}
      <span>{t.name}</span>
    </button>
  );

  return (
    <div className="ground-settings" data-testid="canvas-settings">
      <h4>Texture</h4>
      <div className="tex-grid" role="radiogroup" aria-label="Canvas texture">
        {SCANNED.map((t) => card(t, true))}
      </div>
      <h4 className="sub">Generated</h4>
      <div className="tex-grid compact" role="radiogroup" aria-label="Generated canvas texture">
        {GENERATED.map((t) => card(t, false))}
      </div>
      <Slider
        label="Show through"
        icon={<Icons.weave />}
        value={p.weave}
        min={0}
        max={2}
        format={(v) => `${Math.round(v * 100)}%`}
        onChange={p.setWeave}
        testId="weave"
      />

      <h4>Ground colour</h4>
      <div className="ground-grid" role="radiogroup" aria-label="Ground colour">
        {GROUNDS.map((g) => (
          <button
            key={g.hex}
            className="ground"
            role="radio"
            aria-checked={spec.ground.toLowerCase() === g.hex.toLowerCase()}
            aria-pressed={spec.ground.toLowerCase() === g.hex.toLowerCase()}
            aria-label={g.name}
            title={g.name}
            style={{ background: g.hex }}
            onClick={() => engine.setGround({ ground: g.hex })}
          />
        ))}
        <label
          className="ground custom"
          aria-pressed={customGround}
          title="Any colour"
          style={customGround ? { background: spec.ground } : undefined}
        >
          <input
            type="color"
            value={spec.ground}
            aria-label="Custom ground colour"
            onChange={(e) => engine.setGround({ ground: e.target.value })}
          />
        </label>
      </div>

      <h4>Imperfections</h4>
      <Slider
        label="Hand-primed"
        value={spec.imperfections}
        min={0}
        max={1}
        format={(v) => `${Math.round(v * 100)}%`}
        onChange={(v) => engine.setGround({ imperfections: v })}
        testId="imperfections"
      />
      <span className="hint">Gesso brush marks, thicker threads, uneven priming, specks.</span>
    </div>
  );
}

/** Aspect ratio and size: these need a new painting. */
export function FormatSettings(p: { engine: Engine; onNewCanvas: (f: CanvasFormat) => void }) {
  const { engine } = p;
  const spec = engine.doc.canvas;
  const long0 = Math.max(spec.width, spec.height);
  const short0 = Math.min(spec.width, spec.height);
  const [format, setFormat] = useState(
    () =>
      FORMATS.reduce((best, f) =>
        Math.abs(f.ratio - short0 / long0) < Math.abs(best.ratio - short0 / long0) ? f : best,
      ).id,
  );
  const [landscape, setLandscape] = useState(spec.width > spec.height);
  const maxDim = engine.caps.limits.maxTextureDimension2D;
  const sizes = [1536, 2048, 3072, 4096].filter((s) => s <= maxDim);
  const [long, setLong] = useState(sizes.includes(long0) ? long0 : 2048);
  const ratio = FORMATS.find((f) => f.id === format)!.ratio;
  const short = Math.round((long * ratio) / 8) * 8;
  const w = landscape ? long : short;
  const h = landscape ? short : long;
  const cm = (px: number) => ((px * spec.pxPitchUm) / 10000).toFixed(0);

  return (
    <div className="ground-settings">
      <h4>Format</h4>
      <div className="format-grid" role="radiogroup" aria-label="Aspect ratio">
        {FORMATS.map((f) => {
          const fw = landscape ? 26 : 26 * f.ratio;
          const fh = landscape ? 26 * f.ratio : 26;
          return (
            <button
              key={f.id}
              className="format"
              role="radio"
              aria-checked={format === f.id}
              aria-pressed={format === f.id}
              aria-label={f.name}
              title={f.name}
              onClick={() => setFormat(f.id)}
            >
              <span className="shape" style={{ width: fw, height: fh }} />
              <span>{f.id}</span>
            </button>
          );
        })}
      </div>
      <div className="format-row">
        <div className="segment">
          <button aria-pressed={!landscape} onClick={() => setLandscape(false)}>
            Portrait
          </button>
          <button aria-pressed={landscape} onClick={() => setLandscape(true)}>
            Landscape
          </button>
        </div>
        <div className="segment">
          {sizes.map((s) => (
            <button key={s} aria-pressed={long === s} onClick={() => setLong(s)}>
              {s}
            </button>
          ))}
        </div>
      </div>
      <p className="dims">
        {w} × {h} px · {cm(w)} × {cm(h)} cm
      </p>
      <button
        className="btn label wide-btn"
        data-testid="new-canvas"
        onClick={() =>
          p.onNewCanvas({
            width: w,
            height: h,
            substratePreset: spec.substratePreset,
            ground: spec.ground,
            imperfections: spec.imperfections,
          })
        }
      >
        New painting in this format
      </button>
      <span className="hint">This painting stays saved in Paintings.</span>
    </div>
  );
}
