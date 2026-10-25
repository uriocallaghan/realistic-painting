import { useEffect, useState } from 'react';
import type { Engine } from '@linseed/engine';
import type { CanvasSpec, Layer } from '@linseed/schema';
import { DEFAULT_GROUND } from '@linseed/schema';
import { Slider } from './Slider';
import './sidepanel.css';

/* Line icons on a 24×24 grid, styled by .side-panel svg. */
const Ic = {
  layers: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.5l8.5 4.5-8.5 4.5L3.5 8z" />
      <path d="M3.5 12.2l8.5 4.5 8.5-4.5" />
      <path d="M3.5 16.2l8.5 4.5 8.5-4.5" />
    </svg>
  ),
  canvas: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="3.5" width="16" height="17" rx="1.5" />
      <path d="M4 8h16M4 12.5h16M4 17h16M8.5 3.5v17M13 3.5v17M17.5 3.5v17" opacity=".35" />
    </svg>
  ),
  plus: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  ),
  eye: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </svg>
  ),
  eyeOff: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 4l16 16" />
      <path d="M9.5 6a10 10 0 0 1 2.5-.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.3 7.6A16 16 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.5 0 2.8-.4 4-1" />
    </svg>
  ),
  up: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  ),
  down: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5v14M6 13l6 6 6-6" />
    </svg>
  ),
  merge: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 4v5a5 5 0 0 0 5 5 5 5 0 0 0 5-5V4" />
      <path d="M12 14v6M9 17l3 3 3-3" />
    </svg>
  ),
  trash: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
    </svg>
  ),
  pencil: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 20l1-4.5L16 4.5l3.5 3.5-11 11z" />
    </svg>
  ),
  close: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 7l10 10M17 7L7 17" />
    </svg>
  ),
};

type Tab = 'layers' | 'canvas';
type Substrate = CanvasSpec['substratePreset'];

/* ------------------------------------------------------------ layers */

/** Opacity and actions of the active layer. Unmounts when another layer is picked. */
function LayerTools(p: {
  engine: Engine;
  layer: Layer;
  index: number;
  count: number;
  onRename: () => void;
}) {
  const { engine, layer, index, count } = p;
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <div className="layer-tools">
      <Slider
        label="Opacity"
        value={layer.opacity}
        min={0}
        max={1}
        format={(v) => `${Math.round(v * 100)}%`}
        onChange={(v) => engine.updateLayer(layer.id, { opacity: v })}
        testId="layer-opacity"
      />
      <div className="layer-actions">
        <button className="icon-btn" aria-label="Rename" title="Rename" onClick={p.onRename}>
          <Ic.pencil />
        </button>
        <button
          className="icon-btn"
          aria-label="Move up"
          title="Move up"
          disabled={index === count - 1}
          onClick={() => engine.moveLayer(layer.id, index + 1)}
        >
          <Ic.up />
        </button>
        <button
          className="icon-btn"
          aria-label="Move down"
          title="Move down"
          disabled={index === 0}
          onClick={() => engine.moveLayer(layer.id, index - 1)}
        >
          <Ic.down />
        </button>
        <button
          className="icon-btn"
          aria-label="Merge down"
          title="Merge into the layer below"
          disabled={index === 0}
          data-testid="layer-merge"
          onClick={() => engine.mergeDown(layer.id)}
        >
          <Ic.merge />
        </button>
        <button
          className={`icon-btn ${confirmDelete ? 'danger-on' : ''}`}
          aria-label={confirmDelete ? 'Tap again to delete' : 'Delete layer'}
          title={confirmDelete ? 'Tap again to delete' : 'Delete layer'}
          disabled={count <= 1}
          data-testid="layer-delete"
          onClick={() => {
            if (!confirmDelete) setConfirmDelete(true);
            else void engine.deleteLayer(layer.id);
          }}
        >
          <Ic.trash />
        </button>
      </div>
    </div>
  );
}

function LayerRow(p: {
  engine: Engine;
  layer: Layer;
  index: number;
  count: number;
  active: boolean;
}) {
  const { engine, layer, index, count, active } = p;
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(layer.name);

  return (
    <li className="layer" data-active={active} data-hidden={!layer.visible}>
      <div className="layer-row">
        <button
          className="icon-btn"
          aria-label={layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`}
          aria-pressed={!layer.visible}
          data-testid={`layer-eye-${index}`}
          onClick={() => engine.updateLayer(layer.id, { visible: !layer.visible })}
        >
          {layer.visible ? <Ic.eye /> : <Ic.eyeOff />}
        </button>
        {renaming ? (
          <input
            className="layer-name-input"
            value={name}
            autoFocus
            aria-label="Layer name"
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              engine.updateLayer(layer.id, { name });
              setRenaming(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                setName(layer.name);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <button
            className="layer-name"
            aria-current={active}
            data-testid={`layer-${index}`}
            onClick={() => engine.setActiveLayer(layer.id)}
            onDoubleClick={() => {
              setName(layer.name);
              setRenaming(true);
            }}
          >
            <span className="n">{layer.name}</span>
            <span className="op">{Math.round(layer.opacity * 100)}%</span>
          </button>
        )}
      </div>
      {active && (
        <LayerTools
          engine={engine}
          layer={layer}
          index={index}
          count={count}
          onRename={() => {
            setName(layer.name);
            setRenaming(true);
          }}
        />
      )}
    </li>
  );
}

function LayersTab({ engine }: { engine: Engine }) {
  const layers = engine.layers;
  const full = layers.length >= engine.maxLayers;
  return (
    <div className="tab-body" data-testid="layers-tab">
      <div className="tab-head">
        <span className="hint">
          Wet paint mixes only with paint on its own layer. A thin layer glazes the ones below.
        </span>
        <button
          className="add"
          onClick={() => engine.addLayer()}
          disabled={full}
          aria-label="Add layer"
          title={full ? `At most ${engine.maxLayers} layers` : 'Add a layer'}
          data-testid="layer-add"
        >
          <Ic.plus />
        </button>
      </div>
      <ol className="layer-list" aria-label="Layers, top first">
        {[...layers]
          .map((layer, index) => ({ layer, index }))
          .reverse()
          .map(({ layer, index }) => (
            <LayerRow
              key={layer.id}
              engine={engine}
              layer={layer}
              index={index}
              count={layers.length}
              active={layer.id === engine.activeLayer}
            />
          ))}
      </ol>
      <span className="count">
        {layers.length} / {engine.maxLayers}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------ canvas */

/** Tiny drawings of each ground, so the choice is visual. */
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

const TEXTURES: { id: Substrate; name: string }[] = [
  { id: 'linen-fine', name: 'Fine linen' },
  { id: 'linen-medium', name: 'Medium linen' },
  { id: 'cotton-coarse', name: 'Coarse cotton' },
  { id: 'jute-coarse', name: 'Jute' },
  { id: 'oil-paper', name: 'Oil paper' },
  { id: 'panel-smooth', name: 'Smooth panel' },
];

/** Grounds painters actually prime with: white gessoes and toned imprimaturas. */
const GROUNDS: { hex: string; name: string }[] = [
  { hex: '#f4f1ea', name: 'White gesso' },
  { hex: DEFAULT_GROUND, name: 'Primed linen' },
  { hex: '#efe5cc', name: 'Ivory' },
  { hex: '#c8b28c', name: 'Raw linen' },
  { hex: '#9d9a94', name: 'Grey' },
  { hex: '#7d8891', name: 'Blue grey' },
  { hex: '#c59a55', name: 'Ochre imprimatura' },
  { hex: '#a65a3c', name: 'Sienna imprimatura' },
  { hex: '#6e5a45', name: 'Umber' },
  { hex: '#27241f', name: 'Black gesso' },
];

const FORMATS: { id: string; name: string; ratio: number }[] = [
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

function CanvasTab(p: { engine: Engine; onNewCanvas: (f: CanvasFormat) => void }) {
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
  const customGround = !GROUNDS.some((g) => g.hex.toLowerCase() === spec.ground.toLowerCase());

  return (
    <div className="tab-body" data-testid="canvas-tab">
      <h4>Texture</h4>
      <div className="tex-grid" role="radiogroup" aria-label="Canvas texture">
        {TEXTURES.map((t) => (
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
            <TextureArt id={t.id} />
            <span>{t.name}</span>
          </button>
        ))}
      </div>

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

/* ------------------------------------------------------------ panel */

/**
 * Right-hand drawer: paint layers and the sheet (ground, texture, format).
 * Collapsed, it is a single button on the right edge.
 */
export function SidePanel(p: {
  engine: Engine;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNewCanvas: (f: CanvasFormat) => void;
}) {
  const { engine } = p;
  const [, tick] = useState(0);
  const [tab, setTab] = useState<Tab>('layers');
  useEffect(() => engine.on('change', () => tick((n) => n + 1)), [engine]);
  const activeIndex = engine.layers.findIndex((l) => l.id === engine.activeLayer);

  if (!p.open)
    return (
      <button
        className="side-handle glass"
        onClick={() => p.onOpenChange(true)}
        aria-label="Layers and canvas"
        title="Layers and canvas"
        data-testid="side-handle"
      >
        <Ic.layers />
        <span className="badge">{activeIndex + 1}</span>
      </button>
    );

  return (
    <aside className="side-panel" aria-label="Layers and canvas" data-testid="side-panel">
      <header>
        <div className="segment" role="tablist">
          <button
            role="tab"
            aria-selected={tab === 'layers'}
            aria-pressed={tab === 'layers'}
            onClick={() => setTab('layers')}
            data-testid="tab-layers"
          >
            <Ic.layers /> Layers
          </button>
          <button
            role="tab"
            aria-selected={tab === 'canvas'}
            aria-pressed={tab === 'canvas'}
            onClick={() => setTab('canvas')}
            data-testid="tab-canvas"
          >
            <Ic.canvas /> Canvas
          </button>
        </div>
        <button className="icon-btn" aria-label="Close" onClick={() => p.onOpenChange(false)}>
          <Ic.close />
        </button>
      </header>
      {tab === 'layers' ? (
        <LayersTab engine={engine} />
      ) : (
        <CanvasTab engine={engine} onNewCanvas={p.onNewCanvas} />
      )}
    </aside>
  );
}
