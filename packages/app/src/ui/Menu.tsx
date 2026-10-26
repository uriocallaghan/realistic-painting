import { useEffect, useState } from 'react';
import type { DocumentSummary, Engine, Persistence } from '@linseed/engine';
import type { CanvasSpec } from '@linseed/schema';
import { SUBSTRATE_NAMES } from './CanvasSettings';
import { Icons } from './icons';

type SubstrateId = CanvasSpec['substratePreset'];

export interface NewPaintingSpec {
  title: string;
  size: number;
  substrate: SubstrateId;
}

export function Menu(p: {
  engine: Engine;
  persistence: Persistence | null;
  fingerPaints: boolean;
  setFingerPaints: (v: boolean) => void;
  lab: boolean;
  toggleLab: () => void;
  mousePressure: number;
  setMousePressure: (v: number) => void;
  onDiagnostics: () => void;
  /** Show the touch gestures cheat sheet again. */
  onGestures: () => void;
  onNew: (spec: NewPaintingSpec) => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  onRename: (title: string) => void;
  onClose: () => void;
}) {
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [view, setView] = useState<'root' | 'new' | 'rename'>('root');
  const [title, setTitle] = useState(p.engine.doc.title);
  const [size, setSize] = useState(p.engine.doc.canvas.width);
  const [substrate, setSubstrate] = useState<SubstrateId>(p.engine.doc.canvas.substratePreset);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const desktop =
    typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const bigCanvas = p.engine.caps.limits.maxTextureDimension2D >= 4096 && desktop;

  useEffect(() => {
    void p.engine.listDocuments().then(setDocs);
    void p.persistence?.estimate().then(setStorage);
  }, [p.engine, p.persistence, view]);

  const a = p.engine.caps.adapter;
  const nav = navigator as Navigator & { standalone?: boolean };
  const isIOS =
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone =
    nav.standalone === true ||
    (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);

  if (view === 'new') {
    return (
      <div className="sheet top-left" data-testid="menu-new">
        <header>
          <div className="t">
            <h3>New painting</h3>
            <span className="hint">Choose the canvas you will paint on.</span>
          </div>
          <button className="btn icon label" onClick={p.onClose} aria-label="Close">
            <Icons.close />
          </button>
        </header>
        <div className="body">
          <label className="field">
            <span>Title</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Untitled Painting"
              maxLength={80}
            />
          </label>
          <div className="field">
            <span>Canvas</span>
            <div className="segment">
              {[1024, 1536, 2048, ...(bigCanvas ? [3072] : [])].map((s) => (
                <button key={s} aria-pressed={size === s} onClick={() => setSize(s)}>
                  {s}
                </button>
              ))}
            </div>
            <span className="sub">
              {size} × {size} px · {((size * p.engine.doc.canvas.pxPitchUm) / 10000).toFixed(0)} cm
              square
            </span>
          </div>
          <div className="field">
            <span>Surface</span>
            <div className="segment wrap">
              {(Object.keys(SUBSTRATE_NAMES) as SubstrateId[]).map((id) => (
                <button key={id} aria-pressed={substrate === id} onClick={() => setSubstrate(id)}>
                  {SUBSTRATE_NAMES[id]}
                </button>
              ))}
            </div>
          </div>
          <div className="actions">
            <button className="btn label" onClick={() => setView('root')}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() =>
                p.onNew({ title: title.trim() || 'Untitled Painting', size, substrate })
              }
              data-testid="create-painting"
            >
              Create
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (view === 'rename') {
    return (
      <div className="sheet top-left" data-testid="menu-rename">
        <header>
          <div className="t">
            <h3>Rename</h3>
            <span className="hint">{p.engine.doc.title}</span>
          </div>
          <button className="btn icon label" onClick={p.onClose} aria-label="Close">
            <Icons.close />
          </button>
        </header>
        <div className="body">
          <label className="field">
            <span>Title</span>
            <input
              autoFocus
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  p.onRename(title);
                  setView('root');
                }
              }}
            />
          </label>
          <div className="actions">
            <button className="btn label" onClick={() => setView('root')}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() => {
                p.onRename(title);
                setView('root');
              }}
            >
              Save
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="sheet top-left" data-testid="menu">
      <header>
        <div className="t">
          <h3>Linseed</h3>
          <span className="hint">Physical oil paint studio</span>
        </div>
        <button className="btn icon label" onClick={p.onClose} aria-label="Close">
          <Icons.close />
        </button>
      </header>
      <div className="body">
        <div className="menu-list">
          <button
            className="menu-item"
            onClick={() => setView('new')}
            data-testid="menu-new-painting"
          >
            <span>New painting…</span>
            <span className="sub">size · surface</span>
          </button>
          <button className="menu-item" onClick={() => setView('rename')}>
            <span>Rename…</span>
            <span className="sub">{p.engine.doc.title}</span>
          </button>
          <button className="menu-item" onClick={() => p.setFingerPaints(!p.fingerPaints)}>
            <span>Finger painting</span>
            <span className="toggle" data-on={p.fingerPaints} />
          </button>
          <button className="menu-item" onClick={p.toggleLab} data-testid="lab-toggle">
            <span>Physical Paint Lab</span>
            <span className="toggle" data-on={p.lab} />
          </button>
          {desktop && (
            <label className="field" style={{ paddingTop: 2 }}>
              <span>
                Mouse / trackpad pressure{' '}
                <span className="sub">{Math.round(p.mousePressure * 100)}%</span>
              </span>
              <input
                type="range"
                min={0.3}
                max={1}
                step={0.05}
                value={p.mousePressure}
                onChange={(e) => p.setMousePressure(parseFloat(e.target.value))}
              />
            </label>
          )}
          {touch && (
            <button className="menu-item" onClick={p.onGestures} data-testid="menu-gestures">
              <span>Gestures…</span>
              <span className="sub">how to touch</span>
            </button>
          )}
          <button className="menu-item" onClick={p.onDiagnostics} data-testid="menu-diagnostics">
            <span>Diagnostics…</span>
            <span className="sub">copy for bug reports</span>
          </button>
        </div>
        {docs.length > 0 && (
          <>
            <h4>Paintings</h4>
            <div className="doclist">
              {docs.map((d) => {
                const current = d.id === p.engine.doc.id;
                return (
                  <div key={d.id} className="docrow" data-current={current}>
                    <button
                      className="menu-item"
                      onClick={() => !current && p.onOpen(d.id)}
                      disabled={current}
                    >
                      <span>{d.title}</span>
                      <span className="sub">
                        {d.strokes} strokes · {new Date(d.modifiedAt).toLocaleDateString()}
                      </span>
                    </button>
                    {confirmDelete === d.id ? (
                      <button
                        className="btn label danger"
                        onClick={() => {
                          setConfirmDelete(null);
                          void p.onDelete(d.id).then(() => p.engine.listDocuments().then(setDocs));
                        }}
                      >
                        Delete?
                      </button>
                    ) : (
                      <button
                        className="btn"
                        aria-label={`Delete ${d.title}`}
                        onClick={() => setConfirmDelete(d.id)}
                      >
                        <Icons.trash />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {desktop && (
          <>
            <h4>Shortcuts</h4>
            <div className="keys">
              <span>⌘Z / ⇧⌘Z</span>
              <span>undo / redo</span>
              <span>[ / ]</span>
              <span>brush size</span>
              <span>F</span>
              <span>fit canvas</span>
              <span>two-finger scroll</span>
              <span>pan</span>
              <span>pinch · wheel · + / −</span>
              <span>zoom</span>
              <span>⇧wheel</span>
              <span>rotate</span>
              <span>⌥drag · middle drag</span>
              <span>pan</span>
              <span>⌥click</span>
              <span>probe (Lab)</span>
            </div>
          </>
        )}
        {isIOS && !standalone && (
          <>
            <h4>Install</h4>
            <div className="about">
              <span>Add Linseed to your Home Screen</span>
              <span className="sub">
                Share ⬆ → "Add to Home Screen". You get the full screen, no browser bars, and it
                works offline.
              </span>
            </div>
          </>
        )}
        <h4>About</h4>
        <div className="about">
          <span>Linseed {__APP_VERSION__}</span>
          <span className="sub">
            {a.vendor || 'gpu'} {a.architecture} · {p.engine.pigmentModel.label}
          </span>
          <span className="sub">Physical oil paint simulation · WebGPU</span>
          {storage && storage.quota > 0 && (
            <span className="sub">
              Local storage {(storage.usage / 1048576).toFixed(0)} MB of{' '}
              {(storage.quota / 1048576).toFixed(0)} MB
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
