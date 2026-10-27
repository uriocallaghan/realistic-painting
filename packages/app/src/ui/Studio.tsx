import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Engine, Persistence, ViewMode, ViewTransform } from '@linseed/engine';
import {
  BRUSHES,
  DEFAULT_PALETTE_ID,
  PALETTES,
  brushById,
  customPigmentId,
  paletteById,
  withEdits,
} from '@linseed/engine';
import type { PaletteEdits } from '@linseed/engine';
import { pigmentById, pigmentHex } from '@linseed/engine';
import type { BrushLoad } from '@linseed/schema';
import { PointerCapture } from '../input/PointerCapture';
import { TopBar } from './TopBar';
import { Dock, type InspectorKind } from './Dock';
import { PaletteBox } from './PaletteBox';
import { Inspector } from './Inspector';
import { ToolBox } from './ToolBox';
import { Rail } from './Rail';
import { Menu, type NewPaintingSpec } from './Menu';
import { Lab } from '../lab/Lab';
import { exportPng } from './exportPng';
import { BrushCursor } from './BrushCursor';
import { Diagnostics } from './Diagnostics';
import { ColourPicker } from './ColourPicker';
import { SidePanel } from './SidePanel';
import { GestureHint } from './GestureHint';
import { ZoomBadge } from './ZoomBadge';
import { useSheetGestures } from './useSheetGestures';
import type { CanvasFormat } from './CanvasSettings';
import { paintStroke, playScene, sceneById } from '../lab/scenes';

export interface BrushState {
  brushId: string;
  size: number;
  load: BrushLoad;
}

const BRUSH_KEY = 'linseed.brush.v2';
/** Before the tools grew their bigger default sizes: the size saved there is dropped. */
const OLD_BRUSH_KEY = 'linseed.brush.v1';
const PALETTE_KEY = 'linseed.palette.v1';
/** Colours the painter changed, per palette: { paletteId: { slot: '#rrggbb' } }. */
const EDITS_KEY = 'linseed.paletteEdits.v1';
/** "Let it dry" advances document time by a day: oil is touch-dry overnight. */
const DRY_SECONDS = 86400;
const PENCIL_KEY = 'linseed.pencilSeen';
const FINGER_KEY = 'linseed.fingerPaints';
const DPR_CAP = 2;

function isTyping(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLInputElement ||
    t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement ||
    (t instanceof HTMLElement && t.isContentEditable)
  );
}
const HINT_KEY = 'linseed.gestureHint.v1';
/** Panels are bottom sheets at phone widths. */
const isPhone = () => matchMedia('(max-width: 720px)').matches;

function loadBrush(): BrushState {
  try {
    const raw = localStorage.getItem(BRUSH_KEY);
    if (raw) {
      const b = JSON.parse(raw) as BrushState;
      if (BRUSHES.some((x) => x.id === b.brushId)) return b;
    }
    const old = localStorage.getItem(OLD_BRUSH_KEY);
    if (old) {
      const b = JSON.parse(old) as BrushState;
      if (BRUSHES.some((x) => x.id === b.brushId))
        return { ...b, size: brushById(b.brushId).defaultSize };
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
  /** Right-hand drawer with layers and the sheet settings. */
  const [sideOpen, setSideOpen] = useState(false);
  const [paletteId, setPaletteIdState] = useState<string>(() => {
    try {
      const id = localStorage.getItem(PALETTE_KEY);
      if (id && PALETTES.some((p) => p.id === id)) return id;
    } catch {
      /* ignore */
    }
    return DEFAULT_PALETTE_ID;
  });
  const [edits, setEditsState] = useState<Record<string, PaletteEdits>>(() => {
    try {
      return JSON.parse(localStorage.getItem(EDITS_KEY) ?? '{}') as Record<string, PaletteEdits>;
    } catch {
      return {};
    }
  });
  const palettes = useMemo(() => PALETTES.map((p) => withEdits(p, edits[p.id])), [edits]);
  const palette = useMemo(
    () => withEdits(paletteById(paletteId), edits[paletteId]),
    [paletteId, edits],
  );
  /** The colour on the brush, as the palette shows it: the tool box draws it on the tools. */
  const loadedHex = pigmentHex(
    palette.pigments.find((x) => x.id === brush.load.primary) ?? pigmentById(brush.load.primary),
  );
  /** Slot of the active palette open in the colour picker. */
  const [editing, setEditing] = useState<number | null>(null);
  const [mix, setMix] = useState(false);
  const lastPaintBrush = useRef(brush.brushId);
  useEffect(() => {
    if (brushById(brush.brushId).loadsPaint) lastPaintBrush.current = brush.brushId;
  }, [brush.brushId]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuNew, setMenuNew] = useState(false);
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
  const chromeRef = useRef<HTMLDivElement>(null);
  useSheetGestures(chromeRef);
  const [hint, setHint] = useState(
    () => matchMedia('(pointer: coarse)').matches && !readFlag(HINT_KEY, false),
  );
  const dismissHint = useCallback(() => {
    setHint(false);
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      /* ignore */
    }
  }, []);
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

  const setPalette = useCallback((id: string) => {
    setPaletteIdState(id);
    setEditing(null);
    try {
      localStorage.setItem(PALETTE_KEY, id);
    } catch {
      /* ignore */
    }
  }, []);

  /** Repaint one slot of the active palette (null puts the original back) and load it. */
  const setSlotColour = useCallback(
    (slot: number, hex: string | null) => {
      setEditsState((all) => {
        const mine = { ...all[paletteId] };
        if (hex) mine[slot] = hex.toLowerCase();
        else delete mine[slot];
        const next = { ...all, [paletteId]: mine };
        try {
          localStorage.setItem(EDITS_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
      const id = hex ? customPigmentId(hex) : paletteById(paletteId).pigments[slot]!.id;
      setBrush((b) => ({
        ...b,
        load: {
          ...b.load,
          primary: id,
          secondary: b.load.secondary === id ? null : b.load.secondary,
        },
      }));
    },
    [paletteId, setBrush],
  );

  /** Tap a colour: load it alone. As the second colour (after +, or long-press): add it beside the first. */
  const pickColour = useCallback(
    (id: string, asSecond: boolean) => {
      setMix(false);
      setInspector(null);
      setBrush((cur) => {
        // Picking a colour with a clean tool (blender, rag) goes back to the last painting brush.
        let b = cur;
        if (!brushById(cur.brushId).loadsPaint) {
          const back = brushById(lastPaintBrush.current);
          b = {
            ...cur,
            brushId: back.id,
            size: Math.min(back.sizeRange[1], Math.max(back.sizeRange[0], cur.size)),
          };
        }
        if (asSecond) {
          if (id === b.load.primary) return b;
          const secondary = b.load.secondary === id ? null : id;
          return { ...b, load: { ...b.load, secondary } };
        }
        return { ...b, load: { ...b.load, primary: id, secondary: null } };
      });
    },
    [setBrush],
  );

  const showToast = useCallback((msg: string, ms = 2200) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), ms);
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
  const getFit = useCallback((): ViewTransform => {
    const c = canvasRef.current;
    const sw = c?.width ?? 1;
    const sh = c?.height ?? 1;
    const cw = engine.canvasWidth;
    const ch = engine.canvasHeight;
    const scale = Math.min(sw / cw, sh / ch) * 0.9;
    return { scale, rotation: 0, tx: (sw - cw * scale) / 2, ty: (sh - ch * scale) / 2 };
  }, [canvasRef, engine]);
  const fitView = useCallback(() => {
    if (canvasRef.current) engine.view = getFit();
  }, [canvasRef, engine, getFit]);
  /** Fit with a glide (the Fit button, the zoom badge, F). */
  const fitSmooth = useCallback(() => {
    const cap = captureRef.current;
    if (cap) cap.animateTo(getFit());
    else fitView();
  }, [getFit, fitView]);
  const live = useRef({ overlay: false, hint: false, dismissHint, showToast });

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
      getBounds: () => ({
        cw: engine.canvasWidth,
        ch: engine.canvasHeight,
        sw: c.width,
        sh: c.height,
      }),
      isOverlayOpen: () => live.current.overlay,
      onNavigate: (active) => {
        if (active && live.current.hint) live.current.dismissHint();
      },
      onStrokeBegin: (s) => {
        setInspector(null);
        setMenuOpen(false);
        setEditing(null);
        if (isPhone()) setSideOpen(false);
        if (live.current.hint) live.current.dismissHint();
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
        setEditing(null);
        setDiagOpen(false);
        if (isPhone()) setSideOpen(false);
        setProbeAt([sx, sy]);
      },
      onTwoFingerTap: () => {
        if (live.current.hint) live.current.dismissHint();
        if (engine.canUndo) {
          engine.undo();
          live.current.showToast('Undo', 700);
        } else live.current.showToast('Nothing to undo', 700);
      },
      onThreeFingerTap: () => {
        if (live.current.hint) live.current.dismissHint();
        if (engine.canRedo) {
          engine.redo();
          live.current.showToast('Redo', 700);
        } else live.current.showToast('Nothing to redo', 700);
      },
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
    // A pinch (ctrl-wheel) over the floating chrome still zooms the canvas,
    // never the page; Safari's own page zoom is switched off.
    const ac = new AbortController();
    const opts = { passive: false, signal: ac.signal };
    window.addEventListener(
      'wheel',
      (e) => {
        if (e.target !== c && (e.ctrlKey || e.metaKey)) cap.handleWheel(e);
      },
      opts,
    );
    for (const t of ['gesturestart', 'gesturechange', 'gestureend'])
      document.addEventListener(t, (e) => e.target !== c && e.preventDefault(), opts);
    return () => {
      ac.abort();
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
      // Typing in a text field (painting title, hex colour) is not a shortcut.
      if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
      const meta = e.metaKey || e.ctrlKey;
      const cap = captureRef.current;
      if (
        meta &&
        (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '_' || e.key === '0')
      ) {
        // ⌘+ / ⌘− / ⌘0 zoom the canvas, not the page.
        e.preventDefault();
        if (e.key === '0') fitSmooth();
        else cap?.zoomBy(e.key === '-' || e.key === '_' ? 1 / 1.5 : 1.5);
      } else if (e.shiftKey && !meta && (e.code === 'Digit0' || e.code === 'Digit1')) {
        // ⇧0 actual pixels, ⇧1 fit (Figma).
        e.preventDefault();
        if (e.code === 'Digit1') fitSmooth();
        else if (cap)
          cap.zoomBy(Math.min(DPR_CAP, window.devicePixelRatio || 1) / engine.view.scale);
      } else if (e.code === 'Space' && !meta && !isTyping(e.target)) {
        // Hold space and drag to pan.
        e.preventDefault();
        if (cap && !cap.panMode) {
          cap.panMode = true;
          canvasRef.current?.classList.add('panning');
        }
      } else if (meta && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) engine.redo();
        else engine.undo();
      } else if (e.key === 'f' && !meta) fitSmooth();
      else if (!meta && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        captureRef.current?.zoomBy(1.5);
      } else if (!meta && (e.key === '-' || e.key === '_')) {
        e.preventDefault();
        captureRef.current?.zoomBy(1 / 1.5);
      } else if (e.key === '[')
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
        setEditing(null);
      } else if (/^[1-9]$/.test(e.key) && !meta && !(e.target instanceof HTMLInputElement)) {
        const b = BRUSHES[parseInt(e.key, 10) - 1];
        if (b)
          setBrush((cur) => ({
            ...cur,
            brushId: b.id,
            size: Math.min(b.sizeRange[1], Math.max(b.sizeRange[0], cur.size)),
          }));
      }
    };
    const endPan = () => {
      if (captureRef.current) captureRef.current.panMode = false;
      canvasRef.current?.classList.remove('panning');
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') endPan();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', endPan);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', endPan);
    };
  }, [engine, fitSmooth, setBrush, canvasRef]);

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
        { width: spec.width, height: spec.height, substratePreset: spec.substrate },
        spec.title,
      );
      fitView();
      showToast(`New ${spec.width} × ${spec.height} canvas`);
    },
    [engine, fitView, showToast],
  );

  const onNewCanvas = useCallback(
    async (f: CanvasFormat) => {
      await engine.newDocument({
        width: f.width,
        height: f.height,
        substratePreset: f.substratePreset,
        ground: f.ground,
        imperfections: f.imperfections,
      });
      fitView();
      showToast(`New ${f.width} × ${f.height} canvas`);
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

  const onDry = useCallback(() => {
    if (engine.isPainting) engine.endStroke();
    engine.advanceTime(DRY_SECONDS);
    void engine.saveNow();
    showToast('The paint is dry. A day has passed.');
  }, [engine, showToast]);

  const preset = useMemo(() => brushById(brush.brushId), [brush.brushId]);
  /** Take up another tool, keeping the size when it fits the new tool's range. */
  const pickTool = useCallback(
    (id: string) => {
      const b = brushById(id);
      setBrush((cur) => {
        // Within a case the size carries over; a pencil taken after a brush starts at a pencil's size.
        const same = BRUSHES.find((x) => x.id === cur.brushId)?.collection === b.collection;
        const size = same && cur.size ? cur.size : b.defaultSize;
        return {
          ...cur,
          brushId: id,
          size: Math.min(b.sizeRange[1], Math.max(b.sizeRange[0], size)),
        };
      });
    },
    [setBrush],
  );
  const dprNow = Math.min(DPR_CAP, window.devicePixelRatio || 1);
  useEffect(() => {
    live.current = {
      overlay:
        inspector !== null || menuOpen || editing !== null || diagOpen || (sideOpen && isPhone()),
      hint,
      dismissHint,
      showToast,
    };
  });

  return (
    <div className="chrome" ref={chromeRef}>
      <TopBar
        title={engine.doc.title}
        strokes={engine.doc.undoCursor}
        canUndo={engine.canUndo}
        canRedo={engine.canRedo}
        onUndo={() => engine.undo()}
        onRedo={() => engine.redo()}
        onFit={fitSmooth}
        onExport={onExport}
        onDry={onDry}
        onMenu={() => {
          setMenuNew(false);
          setMenuOpen((v) => !v || menuNew);
          setInspector(null);
          setEditing(null);
        }}
        onNew={() => {
          setMenuNew(true);
          setMenuOpen((v) => !v || !menuNew);
          setInspector(null);
          setEditing(null);
        }}
        menuOpen={menuOpen}
        lightOpen={inspector === 'light'}
        onLight={() => {
          setMenuOpen(false);
          setEditing(null);
          setMix(false);
          setInspector((cur) => (cur === 'light' ? null : 'light'));
          // Canvas & light docks on the right too.
          setSideOpen(false);
        }}
      />
      {menuOpen && (
        <Menu
          key={menuNew ? 'new' : 'root'}
          startNew={menuNew}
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
          onGestures={() => {
            setMenuOpen(false);
            setHint(true);
          }}
          onNew={onNew}
          onOpen={onOpen}
          onDelete={onDelete}
          onRename={(t) => engine.setTitle(t)}
          onClose={() => setMenuOpen(false)}
        />
      )}
      <Rail brush={brush} preset={preset} setBrush={setBrush} zoom={engine.view.scale / dprNow} />
      {inspector === 'brush' && (
        <ToolBox
          brushId={brush.brushId}
          hex={loadedHex}
          onPick={pickTool}
          onClose={() => setInspector(null)}
        />
      )}
      <Dock
        brush={brush}
        preset={preset}
        palette={palette}
        loadedHex={loadedHex}
        active={inspector}
        mix={mix}
        onPick={(k) => {
          setMenuOpen(false);
          setEditing(null);
          setMix(false);
          setInspector((cur) => (cur === k ? null : k));
        }}
        onColour={pickColour}
        onEdit={(slot) => {
          setMenuOpen(false);
          setInspector(null);
          setMix(false);
          setEditing((cur) => (cur === slot ? null : slot));
        }}
        onMix={() => setMix((m) => !m)}
      />
      {editing !== null && palette.pigments[editing] && (
        <ColourPicker
          key={`${palette.id}-${editing}`}
          value={pigmentHex(palette.pigments[editing]!)}
          original={pigmentHex(paletteById(palette.id).pigments[editing]!)}
          onChange={(hex) => setSlotColour(editing, hex)}
          onReset={() => setSlotColour(editing, null)}
          onClose={() => setEditing(null)}
        />
      )}
      {inspector === 'palettes' && (
        <PaletteBox
          palette={palette}
          palettes={palettes}
          onPick={setPalette}
          onClose={() => setInspector(null)}
        />
      )}
      {inspector && inspector !== 'brush' && inspector !== 'palettes' && (
        <Inspector
          kind={inspector}
          brush={brush}
          setBrush={setBrush}
          onMix={() => setMix(true)}
          engine={engine}
          onNewCanvas={onNewCanvas}
          onClose={() => setInspector(null)}
        />
      )}
      <SidePanel
        engine={engine}
        open={sideOpen}
        onOpenChange={(open) => {
          setSideOpen(open);
          if (open) {
            setMenuOpen(false);
            setEditing(null);
            setInspector((cur) => (cur === 'light' ? null : cur));
          }
        }}
      />
      <ZoomBadge engine={engine} dpr={dprNow} getFit={getFit} onFit={fitSmooth} />
      {hint && <GestureHint fingerPaints={fingerPaints} onDismiss={dismissHint} />}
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
