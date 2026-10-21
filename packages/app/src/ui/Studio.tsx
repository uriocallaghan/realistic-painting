import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Engine, Persistence, ViewMode, ViewTransform } from '@linseed/engine';
import { BRUSHES, brushById } from '@linseed/engine';
import type { BrushLoad } from '@linseed/schema';
import { PointerCapture } from '../input/PointerCapture';
import { TopBar } from './TopBar';
import { Dock, type InspectorKind } from './Dock';
import { Inspector } from './Inspector';
import { LightDial } from './LightDial';
import { Menu, type NewPaintingSpec } from './Menu';
import { Lab } from '../lab/Lab';
import { exportPng } from './exportPng';
import { BrushCursor } from './BrushCursor';
import { Diagnostics } from './Diagnostics';
import { paintStroke, playScene, sceneById } from '../lab/scenes';

export interface BrushState {
  brushId: string;
  size: number;
  load: BrushLoad;
}

const BRUSH_KEY = 'linseed.brush.v1';
const PENCIL_KEY = 'linseed.pencilSeen';
const FINGER_KEY = 'linseed.fingerPaints';
const DPR_CAP = 2;

function loadBrush(): BrushState {
  try {
    const raw = localStorage.getItem(BRUSH_KEY);
    if (raw) {
      const b = JSON.parse(raw) as BrushState;
      if (BRUSHES.some((x) => x.id === b.brushId)) return b;
    }
  } catch {
    /* ignore */
  }
  return {
    brushId: 'hog-flat',
    size: brushById('hog-flat').defaultSize,
    load: {
      primary: 'cadmium-yellow',
      secondary: 'ultramarine-blue',
      ratio: 0.45,
      amount: 0.85,
      wetness: 0.9,
    },
  };
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

export function Studio({
  engine,
  persistence,
  canvasRef,
}: {
  engine: Engine;
  persistence: Persistence | null;
  canvasRef: RefObject<HTMLCanvasElement | null>;
}) {
  const [brush, setBrushState] = useState<BrushState>(loadBrush);
  const brushRef = useRef(brush);
  const [inspector, setInspector] = useState<InspectorKind | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [, bump] = useState(0);
  const [lab, setLab] = useState(
    () => new URLSearchParams(location.search).get('lab') === '1' || readFlag('linseed.lab', false),
  );
  const [viewMode, setViewModeState] = useState<ViewMode>('rendered');
  const [fingerPaints, setFingerPaintsState] = useState(() =>
    readFlag(FINGER_KEY, !readFlag(PENCIL_KEY, false)),
  );
  const captureRef = useRef<PointerCapture | null>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const [probeAt, setProbeAt] = useState<[number, number] | null>(null);
  const [diagOpen, setDiagOpen] = useState(false);
  const [mousePressure, setMousePressureState] = useState(() => {
    try {
      return parseFloat(localStorage.getItem('linseed.mousePressure') ?? '0.65') || 0.65;
    } catch {
      return 0.65;
    }
  });
  const setMousePressure = useCallback((v: number) => {
    setMousePressureState(v);
    try {
      localStorage.setItem('linseed.mousePressure', String(v));
    } catch {
      /* ignore */
    }
  }, []);

  const setBrush = useCallback((next: BrushState | ((b: BrushState) => BrushState)) => {
    setBrushState((prev) => {
      const v = typeof next === 'function' ? next(prev) : next;
      brushRef.current = v;
      try {
        localStorage.setItem(BRUSH_KEY, JSON.stringify(v));
      } catch {
        /* ignore */
      }
      return v;
    });
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2200);
  }, []);

  // ---- test harness hooks (headless runs and the Lab)
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('headless') !== '1' && !lab) return;
    const w = window as Window & { __linseed?: unknown };
    w.__linseed = {
      engine,
      readFrame: () => engine.readFrame(),
      exportPixels: () => engine.exportPixels(),
      stats: () => engine.stats,
      paintVolume: () => engine.paintVolume(),
      diagnostics: () => ({
        events: [...engine.diagnostics.events],
        errorCount: engine.diagnostics.errorCount,
      }),
      paint: (
        samples: Parameters<typeof paintStroke>[1],
        start?: Partial<Parameters<typeof paintStroke>[2]>,
      ) =>
        paintStroke(engine, samples, {
          brushId: brushRef.current.brushId,
          size: brushRef.current.size,
          load: brushRef.current.load,
          ...start,
        }),
      scene: (id: string, paced = false) => {
        const s = sceneById(engine, id);
        return s ? playScene(engine, s, brushRef.current.brushId, paced) : Promise.resolve();
      },
      setBrush: (b: Partial<BrushState>) => setBrush((cur) => ({ ...cur, ...b })),
      ready: true,
    };
    return () => {
      delete w.__linseed;
    };
  }, [engine, lab, setBrush]);

  // ---- engine change events re-render the chrome (undo state, title…)
  useEffect(() => engine.on('change', () => bump((n) => n + 1)), [engine]);
  useEffect(
    () =>
      engine.on('lost', () => {
        showToast('GPU device lost — recovering…');
        void engine.recover().then((ok) => {
          if (ok) showToast('Recovered from local storage.');
          else showToast('Could not recover the GPU — reload the page (your work is saved).');
        });
      }),
    [engine, showToast],
  );

  useEffect(
    () =>
      engine.on('storage-full', () =>
        showToast('Local storage is full — the painting may not be saved. Delete old paintings.'),
      ),
    [engine, showToast],
  );

  // Keep the screen awake while painting (iOS 16.4+, Chrome).
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: {
        request(type: 'screen'): Promise<{
          release(): Promise<void>;
          addEventListener(t: 'release', cb: () => void): void;
        }>;
      };
    };
    const acquire = async () => {
      if (lock || !nav.wakeLock || document.visibilityState !== 'visible') return;
      try {
        const l = await nav.wakeLock.request('screen');
        l.addEventListener('release', () => {
          if (lock === l) lock = null;
        });
        lock = l;
      } catch {
        /* denied or unsupported */
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    void acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release();
    };
  }, []);

  // ---- view helpers
  const fitView = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const sw = c.width;
    const sh = c.height;
    const cw = engine.canvasWidth;
    const ch = engine.canvasHeight;
    const scale = Math.min(sw / cw, sh / ch) * 0.9;
    engine.view = { scale, rotation: 0, tx: (sw - cw * scale) / 2, ty: (sh - ch * scale) / 2 };
  }, [canvasRef, engine]);

  // ---- surface sizing + render loop
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    let fitted = false;
    const resize = () => {
      const dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(c.clientWidth * dpr));
      const h = Math.max(1, Math.round(c.clientHeight * dpr));
      if (c.width === w && c.height === h && fitted) return;
      // Keep the canvas centre where it was across resizes / rotation.
      const prevW = c.width;
      const prevH = c.height;
      c.width = w;
      c.height = h;
      engine.resizeSurface(w, h);
      if (captureRef.current) captureRef.current.dpr = dpr;
      if (!fitted) {
        fitView();
        fitted = true;
      } else {
        const v = engine.view;
        engine.view = { ...v, tx: v.tx + (w - prevW) / 2, ty: v.ty + (h - prevH) / 2 };
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(c);
    window.addEventListener('orientationchange', resize);
    let raf = 0;
    const loop = (t: number) => {
      engine.frame(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      ro.disconnect();
      window.removeEventListener('orientationchange', resize);
      cancelAnimationFrame(raf);
    };
  }, [canvasRef, engine, fitView]);

  // ---- pointer input
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const cap = new PointerCapture(c, {
      getView: () => engine.view,
      setView: (v: ViewTransform) => {
        engine.view = v;
      },
      onStrokeBegin: (s) => {
        setInspector(null);
        setMenuOpen(false);
        const b = brushRef.current;
        engine.beginStroke({ brushId: b.brushId, size: b.size, load: b.load }, s);
      },
      onStrokeExtend: (s) => engine.extendStroke(s),
      onStrokeEnd: () => engine.endStroke(),
      onPenSeen: () => {
        if (!readFlag(PENCIL_KEY, false)) {
          try {
            localStorage.setItem(PENCIL_KEY, '1');
          } catch {
            /* ignore */
          }
          if (localStorage.getItem(FINGER_KEY) === null) setFingerPaintsState(false);
        }
      },
      onTap: (sx, sy) => {
        setInspector(null);
        setMenuOpen(false);
        setProbeAt([sx, sy]);
      },
      onTwoFingerTap: () => engine.undo(),
      onThreeFingerTap: () => engine.redo(),
      onHover: (sx, sy, visible) => {
        const el = cursorRef.current;
        if (!el) return;
        const dpr = cap.dpr;
        el.dataset.visible = String(visible);
        if (visible) {
          const d = Math.max(4, (brushRef.current.size * engine.view.scale) / dpr);
          el.style.width = `${d}px`;
          el.style.height = `${d}px`;
          el.style.transform = `translate(${sx / dpr - d / 2}px, ${sy / dpr - d / 2}px)`;
        }
      },
    });
    cap.dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    captureRef.current = cap;
    return () => {
      cap.destroy();
      captureRef.current = null;
    };
  }, [canvasRef, engine]);

  useEffect(() => {
    if (captureRef.current) captureRef.current.fingerPaints = fingerPaints;
  }, [fingerPaints]);
  useEffect(() => {
    if (captureRef.current) captureRef.current.mousePressure = mousePressure;
  }, [mousePressure]);

  const setFingerPaints = useCallback((v: boolean) => {
    setFingerPaintsState(v);
    try {
      localStorage.setItem(FINGER_KEY, v ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, []);

  // ---- save when backgrounded
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        if (engine.isPainting) engine.endStroke();
        void engine.saveNow();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onVis);
    };
  }, [engine]);

  // ---- keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      if (meta && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) engine.redo();
        else engine.undo();
      } else if (e.key === 'f' && !meta) fitView();
      else if (e.key === '[')
        setBrush((b) => ({
          ...b,
          size: Math.max(brushById(b.brushId).sizeRange[0], Math.round(b.size * 0.9)),
        }));
      else if (e.key === ']')
        setBrush((b) => ({
          ...b,
          size: Math.min(brushById(b.brushId).sizeRange[1], Math.round(b.size * 1.1) + 1),
        }));
      else if (e.key === 'Escape') {
        setInspector(null);
        setMenuOpen(false);
      } else if (/^[1-8]$/.test(e.key) && !meta && !(e.target instanceof HTMLInputElement)) {
        const b = BRUSHES[parseInt(e.key, 10) - 1];
        if (b)
          setBrush((cur) => ({
            ...cur,
            brushId: b.id,
            size: Math.min(b.sizeRange[1], Math.max(b.sizeRange[0], cur.size)),
          }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, fitView, setBrush]);

  const setViewMode = useCallback(
    (m: ViewMode) => {
      engine.viewMode = m;
      setViewModeState(m);
    },
    [engine],
  );

  const toggleLab = useCallback(() => {
    setLab((v) => {
      const next = !v;
      try {
        localStorage.setItem('linseed.lab', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      engine.collectTimings = next;
      if (!next) setViewMode('rendered');
      return next;
    });
  }, [engine, setViewMode]);

  useEffect(() => {
    engine.collectTimings = lab;
  }, [engine, lab]);

  const onExport = useCallback(async () => {
    if (engine.isPainting) engine.endStroke();
    showToast('Rendering export…');
    try {
      const px = await engine.exportPixels();
      await exportPng(px, `${engine.doc.title.replace(/[^\w-]+/g, '-') || 'linseed'}.png`);
      showToast('Exported');
    } catch (err) {
      console.error(err);
      showToast('Export failed');
    }
  }, [engine, showToast]);

  const onNew = useCallback(
    async (spec: NewPaintingSpec) => {
      setMenuOpen(false);
      await engine.newDocument(
        { width: spec.size, height: spec.size, substratePreset: spec.substrate },
        spec.title,
      );
      fitView();
      showToast(`New ${spec.size} px canvas`);
    },
    [engine, fitView, showToast],
  );

  const onDelete = useCallback(
    async (id: string) => {
      const wasCurrent = id === engine.doc.id;
      await engine.deleteDocument(id);
      if (wasCurrent) fitView();
      showToast('Painting deleted');
    },
    [engine, fitView, showToast],
  );

  const onOpen = useCallback(
    async (id: string) => {
      const ok = await engine.loadDocument(id);
      setMenuOpen(false);
      if (ok) {
        fitView();
        showToast(`Opened ${engine.doc.title}`);
      }
    },
    [engine, fitView, showToast],
  );

  const preset = useMemo(() => brushById(brush.brushId), [brush.brushId]);

  return (
    <div className="chrome">
      <TopBar
        title={engine.doc.title}
        strokes={engine.doc.undoCursor}
        canUndo={engine.canUndo}
        canRedo={engine.canRedo}
        onUndo={() => engine.undo()}
        onRedo={() => engine.redo()}
        onFit={fitView}
        onExport={onExport}
        onMenu={() => {
          setMenuOpen((v) => !v);
          setInspector(null);
        }}
        menuOpen={menuOpen}
      />
      {menuOpen && (
        <Menu
          engine={engine}
          persistence={persistence}
          fingerPaints={fingerPaints}
          setFingerPaints={setFingerPaints}
          lab={lab}
          toggleLab={toggleLab}
          mousePressure={mousePressure}
          setMousePressure={setMousePressure}
          onDiagnostics={() => {
            setMenuOpen(false);
            setDiagOpen(true);
          }}
          onNew={onNew}
          onOpen={onOpen}
          onDelete={onDelete}
          onRename={(t) => engine.setTitle(t)}
          onClose={() => setMenuOpen(false)}
        />
      )}
      <Dock
        brush={brush}
        preset={preset}
        active={inspector}
        onPick={(k) => {
          setMenuOpen(false);
          setInspector((cur) => (cur === k ? null : k));
        }}
        onClean={() => {
          setBrush((b) => ({ ...b, load: { ...b.load, secondary: null } }));
          showToast('Brush cleaned');
        }}
      />
      {inspector && (
        <Inspector
          kind={inspector}
          brush={brush}
          preset={preset}
          setBrush={setBrush}
          engine={engine}
          onClose={() => setInspector(null)}
        />
      )}
      <LightDial engine={engine} />
      <BrushCursor ref={cursorRef} />
      {diagOpen && (
        <div className="sheet diagsheet">
          <Diagnostics engine={engine} onClose={() => setDiagOpen(false)} />
        </div>
      )}
      {lab && (
        <Lab
          engine={engine}
          viewMode={viewMode}
          setViewMode={setViewMode}
          brush={brush}
          probeAt={probeAt}
          onClose={toggleLab}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
