import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Engine } from '@linseed/engine';
import type { Layer } from '@linseed/schema';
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

/* ------------------------------------------------------------ layers */

const THUMB_PX = 120;

/**
 * Thumbnails of every layer's paint, refreshed after each change: the active
 * layer at once (it is the one being painted), all of them when the stack
 * itself changes.
 */
function useThumbnails(engine: Engine): Map<string, ImageData> {
  const [thumbs, setThumbs] = useState(() => new Map<string, ImageData>());
  useEffect(() => {
    let alive = true;
    let busy = false;
    let again: 'active' | 'all' | null = null;
    let timer = 0;
    let stack = '';
    const run = async (which: 'active' | 'all') => {
      if (busy) {
        again = again === 'all' || which === 'all' ? 'all' : 'active';
        return;
      }
      busy = true;
      const ids = which === 'all' ? engine.layers.map((l) => l.id) : [engine.activeLayer];
      const got = new Map<string, ImageData>();
      for (const id of ids) {
        const t = await engine.layerThumbnail(id, THUMB_PX);
        if (!alive) return;
        if (t) got.set(id, new ImageData(new Uint8ClampedArray(t.data), t.width, t.height));
      }
      setThumbs((prev) => {
        const next = new Map(prev);
        for (const [id, d] of got) next.set(id, d);
        for (const id of next.keys()) if (!engine.layers.some((l) => l.id === id)) next.delete(id);
        return next;
      });
      busy = false;
      const a = again;
      again = null;
      if (a) void run(a);
    };
    const onChange = () => {
      const key = engine.layers.map((l) => l.id).join();
      const which = key !== stack ? 'all' : 'active';
      stack = key;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(which), which === 'all' ? 0 : 160);
    };
    stack = engine.layers.map((l) => l.id).join();
    void run('all');
    const off = engine.on('change', onChange);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      off();
    };
  }, [engine]);
  return thumbs;
}

/** One layer's paint on the canvas ground. */
function Thumb({ data, ground, aspect }: { data?: ImageData; ground: string; aspect: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    if (!data) {
      cv.getContext('2d')?.clearRect(0, 0, cv.width, cv.height);
      return;
    }
    cv.width = data.width;
    cv.height = data.height;
    cv.getContext('2d')?.putImageData(data, 0, 0);
  }, [data]);
  return (
    <canvas
      ref={ref}
      className="thumb"
      style={{ background: ground, aspectRatio: String(aspect) }}
      aria-hidden="true"
    />
  );
}

/** Opacity and actions of the active layer, beside the strip. */
function LayerTools(p: {
  engine: Engine;
  layer: Layer;
  index: number;
  count: number;
  top: number;
  onClose: () => void;
}) {
  const { engine, layer, index, count } = p;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(layer.name);
  return (
    <div className="layer-pop" style={{ top: p.top }} data-testid="layer-tools">
      <div className="pop-head">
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
            className="pop-name"
            title="Rename"
            onClick={() => {
              setName(layer.name);
              setRenaming(true);
            }}
          >
            <span>{layer.name}</span>
            <Ic.pencil />
          </button>
        )}
        <button className="icon-btn" aria-label="Close layer options" onClick={p.onClose}>
          <Ic.close />
        </button>
      </div>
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

/* ------------------------------------------------------------ panel */

/**
 * Layers as a slim strip on the right edge: a picture of each layer, top
 * first. Tap one to paint on it; tap the active one for its opacity and
 * actions. (The sheet itself — texture, ground, format — lives with the lamp
 * in the Canvas & light sheet.) Collapsed, it is a single button.
 */
export function SidePanel(p: {
  engine: Engine;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { engine } = p;
  const [, tick] = useState(0);
  useEffect(() => engine.on('change', () => tick((n) => n + 1)), [engine]);
  const [toolsFor, setToolsFor] = useState<string | null>(null);
  const [toolsTop, setToolsTop] = useState(0);
  const panelRef = useRef<HTMLElement>(null);
  const layers = engine.layers;
  const activeIndex = layers.findIndex((l) => l.id === engine.activeLayer);

  // Closing the strip, or picking another layer, puts the options away.
  if (toolsFor && (!p.open || toolsFor !== engine.activeLayer)) setToolsFor(null);

  if (!p.open)
    return (
      <button
        className="side-handle glass"
        onClick={() => p.onOpenChange(true)}
        aria-label="Layers"
        title="Layers"
        data-testid="side-handle"
      >
        <Ic.layers />
        <span className="badge">{activeIndex + 1}</span>
      </button>
    );

  return (
    <aside className="side-panel" ref={panelRef} aria-label="Layers" data-testid="side-panel">
      <LayerStrip
        engine={engine}
        toolsFor={toolsFor}
        onPick={(id, el) => {
          if (id !== engine.activeLayer) {
            engine.setActiveLayer(id);
            setToolsFor(null);
            return;
          }
          if (toolsFor === id) return setToolsFor(null);
          const box = panelRef.current?.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          setToolsTop(box ? Math.max(0, r.top - box.top) : 0);
          setToolsFor(id);
        }}
        onClose={() => p.onOpenChange(false)}
      />
      {toolsFor && activeIndex >= 0 && (
        <LayerTools
          key={toolsFor}
          engine={engine}
          layer={layers[activeIndex]!}
          index={activeIndex}
          count={layers.length}
          top={toolsTop}
          onClose={() => setToolsFor(null)}
        />
      )}
    </aside>
  );
}

function LayerStrip(p: {
  engine: Engine;
  toolsFor: string | null;
  onPick: (id: string, el: HTMLElement) => void;
  onClose: () => void;
}) {
  const { engine } = p;
  const thumbs = useThumbnails(engine);
  const layers = engine.layers;
  const full = layers.length >= engine.maxLayers;
  const ground = engine.doc.canvas.ground;
  const aspect = engine.canvasWidth / engine.canvasHeight;
  return (
    <div className="strip" data-testid="layers-tab">
      <button className="icon-btn strip-close" aria-label="Close" onClick={p.onClose}>
        <Ic.close />
      </button>
      <ol className="layer-list" aria-label="Layers, top first">
        {[...layers]
          .map((layer, index) => ({ layer, index }))
          .reverse()
          .map(({ layer, index }) => {
            const active = layer.id === engine.activeLayer;
            return (
              <li
                key={layer.id}
                className="layer"
                data-active={active}
                data-hidden={!layer.visible}
                data-open={p.toolsFor === layer.id}
              >
                <button
                  className="layer-card"
                  aria-current={active}
                  aria-label={`${layer.name}, ${Math.round(layer.opacity * 100)}%`}
                  title={active ? `${layer.name} · tap for options` : layer.name}
                  data-testid={`layer-${index}`}
                  onClick={(e) => p.onPick(layer.id, e.currentTarget)}
                >
                  <Thumb data={thumbs.get(layer.id)} ground={ground} aspect={aspect} />
                  {layer.opacity < 1 && (
                    <span className="op" style={{ width: `${layer.opacity * 100}%` }} />
                  )}
                  <span className="num">{index + 1}</span>
                </button>
                <button
                  className="eye"
                  aria-label={layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`}
                  aria-pressed={!layer.visible}
                  data-testid={`layer-eye-${index}`}
                  onClick={() => engine.updateLayer(layer.id, { visible: !layer.visible })}
                >
                  {layer.visible ? <Ic.eye /> : <Ic.eyeOff />}
                </button>
              </li>
            );
          })}
      </ol>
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
  );
}
