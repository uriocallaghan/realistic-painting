import { useEffect, useState } from 'react';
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

/* ------------------------------------------------------------ panel */

/**
 * Right-hand drawer: paint layers. (The sheet itself — texture, ground,
 * format — lives with the lamp in the Canvas & light sheet.)
 * Collapsed, it is a single button on the right edge.
 */
export function SidePanel(p: {
  engine: Engine;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { engine } = p;
  const [, tick] = useState(0);
  useEffect(() => engine.on('change', () => tick((n) => n + 1)), [engine]);
  const activeIndex = engine.layers.findIndex((l) => l.id === engine.activeLayer);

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
    <aside className="side-panel" aria-label="Layers" data-testid="side-panel">
      <header>
        <h3 className="title">
          <Ic.layers /> Layers
        </h3>
        <button className="icon-btn" aria-label="Close" onClick={() => p.onOpenChange(false)}>
          <Ic.close />
        </button>
      </header>
      <LayersTab engine={engine} />
    </aside>
  );
}
