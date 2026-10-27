import { useEffect, useState } from 'react';
import type { DocumentSummary, Engine, Persistence } from '@linseed/engine';
import type { CanvasSpec } from '@linseed/schema';
import { FORMATS, SUBSTRATE_NAMES } from './CanvasSettings';
import './menu.css';
import { Icons } from './icons';

type SubstrateId = CanvasSpec['substratePreset'];

export interface NewPaintingSpec {
  title: string;
  width: number;
  height: number;
  substrate: SubstrateId;
}

/** A tile in the menu grid: icon over a short label, white when on. */
function Tile(p: {
  icon: React.ReactNode;
  label: string;
  on?: boolean;
  onClick: () => void;
  testid?: string;
  title?: string;
}) {
  return (
    <button
      className="menu-tile"
      onClick={p.onClick}
      aria-pressed={p.on}
      title={p.title ?? p.label}
      data-testid={p.testid}
    >
      {p.icon}
      <span>{p.label}</span>
    </button>
  );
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
  /** Open straight on the new painting form (the top bar's New button). */
  startNew?: boolean;
}) {
  const spec = p.engine.doc.canvas;
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [view, setView] = useState<'root' | 'new' | 'rename'>(p.startNew ? 'new' : 'root');
  const [info, setInfo] = useState(false);
  const [title, setTitle] = useState(p.startNew ? 'Untitled Painting' : p.engine.doc.title);
  const desktop =
    typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const bigCanvas = p.engine.caps.limits.maxTextureDimension2D >= 4096 && desktop;
  const sizes = [1024, 1536, 2048, ...(bigCanvas ? [3072] : [])];
  const long0 = Math.max(spec.width, spec.height);
  const short0 = Math.min(spec.width, spec.height);
  const [size, setSize] = useState(sizes.includes(long0) ? long0 : 2048);
  const [format, setFormat] = useState(
    () =>
      FORMATS.reduce((best, f) =>
        Math.abs(f.ratio - short0 / long0) < Math.abs(best.ratio - short0 / long0) ? f : best,
      ).id,
  );
  const [landscape, setLandscape] = useState(spec.width > spec.height);
  const [substrate, setSubstrate] = useState<SubstrateId>(spec.substratePreset);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);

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
    const ratio = FORMATS.find((f) => f.id === format)!.ratio;
    const short = Math.round((size * ratio) / 8) * 8;
    const w = landscape ? size : short;
    const h = landscape ? short : size;
    const cm = (px: number) => ((px * spec.pxPitchUm) / 10000).toFixed(0);
    return (
      <div className="sheet top-left menu-sheet" data-testid="menu-new">
        <header>
          <button className="btn icon label" onClick={() => setView('root')} aria-label="Back">
            <Icons.back />
          </button>
          <div className="t">
            <h3>New painting</h3>
          </div>
          <button className="btn icon label" onClick={p.onClose} aria-label="Close">
            <Icons.close />
          </button>
        </header>
        <div className="body">
          <input
            className="menu-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Untitled Painting"
            aria-label="Title"
            maxLength={80}
          />
          <div className="menu-formats" role="radiogroup" aria-label="Aspect ratio">
            {FORMATS.map((f) => {
              const fw = landscape ? 30 : 30 * f.ratio;
              const fh = landscape ? 30 * f.ratio : 30;
              return (
                <button
                  key={f.id}
                  role="radio"
                  aria-checked={format === f.id}
                  aria-pressed={format === f.id}
                  aria-label={f.name}
                  title={f.name}
                  onClick={() => setFormat(f.id)}
                  data-testid={`format-${f.id}`}
                >
                  <span className="shape" style={{ width: fw, height: fh }} />
                  <span>{f.id === 'A' ? 'A4' : f.id}</span>
                </button>
              );
            })}
          </div>
          <div className="menu-row">
            <div className="segment icons" role="radiogroup" aria-label="Orientation">
              <button
                aria-pressed={!landscape}
                onClick={() => setLandscape(false)}
                aria-label="Portrait"
                title="Portrait"
              >
                <Icons.portrait />
              </button>
              <button
                aria-pressed={landscape}
                onClick={() => setLandscape(true)}
                aria-label="Landscape"
                title="Landscape"
                data-testid="landscape"
              >
                <Icons.landscape />
              </button>
            </div>
            <div className="segment" role="radiogroup" aria-label="Size">
              {sizes.map((s) => (
                <button key={s} aria-pressed={size === s} onClick={() => setSize(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
          <div className="menu-surfaces" role="radiogroup" aria-label="Surface">
            {(Object.keys(SUBSTRATE_NAMES) as SubstrateId[]).map((id) => (
              <button key={id} aria-pressed={substrate === id} onClick={() => setSubstrate(id)}>
                {SUBSTRATE_NAMES[id]}
              </button>
            ))}
          </div>
          <div className="menu-create">
            <span className="dims">
              {w} × {h} px · {cm(w)} × {cm(h)} cm
            </span>
            <button
              className="btn primary"
              onClick={() =>
                p.onNew({
                  title: title.trim() || 'Untitled Painting',
                  width: w,
                  height: h,
                  substrate,
                })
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
      <div className="sheet top-left menu-sheet" data-testid="menu-rename">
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
    <div className="sheet top-left menu-sheet" data-testid="menu">
      <header>
        <span className="menu-mark">
          <Icons.mark />
        </span>
        <div className="t">
          <h3>Linseed</h3>
        </div>
        <button className="btn icon label" onClick={p.onClose} aria-label="Close">
          <Icons.close />
        </button>
      </header>
      <div className="body">
        <div className="menu-tiles">
          <Tile
            icon={<Icons.newCanvas />}
            label="New"
            title="New painting"
            onClick={() => {
              setTitle('Untitled Painting');
              setView('new');
            }}
            testid="menu-new-painting"
          />
          <Tile
            icon={<Icons.rename />}
            label="Rename"
            onClick={() => {
              setTitle(p.engine.doc.title);
              setView('rename');
            }}
          />
          <Tile
            icon={<Icons.finger />}
            label="Finger"
            title="Finger painting"
            on={p.fingerPaints}
            onClick={() => p.setFingerPaints(!p.fingerPaints)}
          />
          <Tile
            icon={<Icons.lab />}
            label="Lab"
            title="Physical Paint Lab"
            on={p.lab}
            onClick={p.toggleLab}
            testid="lab-toggle"
          />
          {touch && (
            <Tile
              icon={<Icons.gestures />}
              label="Gestures"
              onClick={p.onGestures}
              testid="menu-gestures"
            />
          )}
          <Tile
            icon={<Icons.pulse />}
            label="Diagnostics"
            onClick={p.onDiagnostics}
            testid="menu-diagnostics"
          />
          <Tile icon={<Icons.info />} label="About" on={info} onClick={() => setInfo(!info)} />
        </div>
        {desktop && (
          <label className="menu-pressure" title="Mouse / trackpad pressure">
            <span>Pressure</span>
            <input
              type="range"
              min={0.3}
              max={1}
              step={0.05}
              value={p.mousePressure}
              onChange={(e) => p.setMousePressure(parseFloat(e.target.value))}
            />
            <span className="sub">{Math.round(p.mousePressure * 100)}%</span>
          </label>
        )}
        {isIOS && !standalone && (
          <p className="menu-note">
            Install: Share ⬆ → "Add to Home Screen" for full screen and offline use.
          </p>
        )}
        {docs.length > 0 && (
          <>
            <h4>Paintings</h4>
            <div className="menu-docs">
              {docs.map((d) => {
                const current = d.id === p.engine.doc.id;
                return (
                  <div key={d.id} className="menu-doc" data-current={current}>
                    <button
                      className="open"
                      onClick={() => !current && p.onOpen(d.id)}
                      disabled={current}
                      title={d.title}
                    >
                      <b>{d.title}</b>
                      <span>
                        {d.strokes} · {new Date(d.modifiedAt).toLocaleDateString()}
                      </span>
                    </button>
                    {confirmDelete === d.id ? (
                      <button
                        className="del confirm"
                        onClick={() => {
                          setConfirmDelete(null);
                          void p.onDelete(d.id).then(() => p.engine.listDocuments().then(setDocs));
                        }}
                      >
                        Delete?
                      </button>
                    ) : (
                      <button
                        className="del"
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
        {info && (
          <>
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
                  <span>scroll · space drag</span>
                  <span>pan</span>
                  <span>pinch · ⌘scroll · ⌘+ / ⌘−</span>
                  <span>zoom</span>
                  <span>⇧0 / ⇧1</span>
                  <span>100% / fit</span>
                  <span>⌥scroll</span>
                  <span>rotate</span>
                  <span>⌥drag · middle drag</span>
                  <span>pan</span>
                  <span>⌥click</span>
                  <span>probe (Lab)</span>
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
          </>
        )}
      </div>
    </div>
  );
}
