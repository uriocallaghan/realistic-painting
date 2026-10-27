import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BrushCollection, BrushPreset } from '@linseed/engine';
import { BRUSHES, COLLECTIONS } from '@linseed/engine';
import { artHeight, toolArt, useToolArt, type Load } from './toolArt';

/**
 * Where each tool's drawing sits in its 60 × 300 mm frame (working end up): `tip` is where the drawing starts,
 * `end` where its head and ferrule end, `w` its widest part, all in mm. The drawings are radiographs, in
 * `public/tools/`.
 */
const ART: Record<
  string,
  { tip: number; end: number; w: number; trait: string; load?: [number, number, boolean?] }
> = {
  'hog-flat': { tip: 14.2, end: 82, w: 15.4, trait: 'Ridged, loaded strokes', load: [14, 43] },
  'hog-bright': { tip: 36.2, end: 82, w: 16, trait: 'Thick dabs, clean edge', load: [36, 48] },
  filbert: { tip: 19.2, end: 82, w: 14.6, trait: 'Tapered, blended edges', load: [19, 44] },
  round: { tip: 24.2, end: 82, w: 11, trait: 'Thin to thick with pressure', load: [24, 50] },
  fan: { tip: 18.2, end: 82, w: 46, trait: 'Fine parallel marks', load: [18, 48] },
  'sable-flat': { tip: 28.2, end: 82, w: 11.4, trait: 'Smooth films and glazes', load: [28, 49] },
  'palette-knife': {
    tip: 19,
    end: 128,
    w: 18.6,
    trait: 'Spreads thick, scrapes back',
    load: [19, 70],
  },
  'dry-brush': { tip: 18.8, end: 82, w: 21, trait: 'Scumbles over the weave', load: [18, 43] },
  rigger: { tip: 3.2, end: 82, w: 6.4, trait: 'Long, fine lines', load: [3, 52] },
  blender: { tip: 22.2, end: 82, w: 21, trait: 'Softens, adds no paint' },
  rag: { tip: 8, end: 100, w: 50, trait: 'Wipes back to the canvas' },
  'pencil-2h': { tip: 15, end: 70, w: 7.2, trait: 'Light, crisp lines', load: [15, 24, true] },
  'pencil-hb': {
    tip: 21,
    end: 70,
    w: 7.2,
    trait: 'Sketching and hatching',
    load: [21, 27, true],
  },
  'pencil-6b': { tip: 26.8, end: 70, w: 7.2, trait: 'Dark, soft, grainy', load: [26.8, 30, true] },
  'charcoal-pencil': {
    tip: 28.4,
    end: 70,
    w: 7.2,
    trait: 'Velvet-matte blacks',
    load: [28.4, 32, true],
  },
  'colour-pencil': {
    tip: 23.5,
    end: 70,
    w: 7.2,
    trait: 'Waxy layers of colour',
    load: [23.5, 28, true],
  },
  'graphite-stick': {
    tip: 18,
    end: 70,
    w: 9.5,
    trait: 'Broad tone on the weave',
    load: [18, 40, true],
  },
  'oil-pastel': {
    tip: 20,
    end: 86,
    w: 11.6,
    trait: 'Creamy, catches the grain',
    load: [20, 36, true],
  },
  'soft-oil-pastel': {
    tip: 24,
    end: 82,
    w: 13.6,
    trait: 'Buttery, buries the grain',
    load: [24, 39, true],
  },
  'pastel-side': {
    tip: 18.4,
    end: 53.6,
    w: 11,
    trait: 'Wide, skipping passes',
    load: [18.4, 53, true],
  },
  'wax-crayon': { tip: 16, end: 70, w: 8.6, trait: 'Thin, waxy, grainy', load: [16, 30, true] },
  'oil-bar': { tip: 18, end: 80, w: 17.6, trait: 'Wet impasto in a stick', load: [18, 41, true] },
  'colour-shaper': { tip: 22, end: 82, w: 7.2, trait: 'Smudges, adds no colour' },
  'lanzhu-brush': {
    tip: 12,
    end: 58,
    w: 9,
    trait: 'Leaves and stems: press, lift, turn',
    load: [12, 46],
  },
  'goat-brush': { tip: 9, end: 70, w: 15, trait: 'Wet, full strokes that bloom', load: [9, 59] },
  'leaf-vein-brush': { tip: 10, end: 50, w: 5.6, trait: 'Long, fine, even lines', load: [10, 38] },
  'mountain-horse-brush': {
    tip: 14,
    end: 62,
    w: 11,
    trait: 'Texture strokes, flying white',
    load: [14, 50],
  },
  paibi: { tip: 18, end: 72, w: 36.4, trait: 'Broad washes, skies and mist', load: [18, 56] },
  'water-brush': { tip: 12, end: 60, w: 10, trait: 'Spreads and softens wet ink' },
};

/** The part of a tool that holds the loaded colour; tools that only move paint stay bare. */
const loadOf = (id: string): Load | undefined => {
  const l = ART[id]?.load;
  return l ? { from: l[0], to: l[1], solid: l[2] } : undefined;
};

/** A tool's bitmap, with the colour laid over its mask (see `.toolart`): a new colour costs nothing. */
function ArtImg(p: {
  src: string;
  mask?: string;
  hex?: string;
  className?: string;
  style: React.CSSProperties;
}) {
  return (
    <span className={p.className ? `toolart ${p.className}` : 'toolart'} style={p.style}>
      <img src={p.src} alt="" draggable={false} decoding="async" />
      {p.mask && p.hex && (
        <i
          style={{
            background: p.hex,
            maskImage: `url(${p.mask})`,
            WebkitMaskImage: `url(${p.mask})`,
          }}
        />
      )}
    </span>
  );
}

/** Where a tool's drawing starts in its frame, in mm: the box lines the tools up by their tips. */
const tipOf = (id: string) => (ART[id] ?? ART['hog-flat']!).tip;

/** The current tool laid on its side, its head and ferrule fitted into the dock button. */
function iconLayout(id: string) {
  const a = ART[id] ?? ART['hog-flat']!;
  const s = Math.min(84 / (a.end - a.tip + 4), 44 / a.w);
  const left = (92 - (a.end - a.tip) * s) / 2 - a.tip * s;
  const crop = (92 - left) / s; // the button ends there
  return { s, left, crop };
}

export function ToolIcon({ id, hex }: { id: string; hex?: string }) {
  useToolArt();
  const { s, left, crop } = iconLayout(id);
  const art = toolArt(id, 60 * s, crop, true, loadOf(id));
  return (
    <ArtImg
      className="toolicon"
      src={art.src}
      mask={art.mask}
      hex={hex}
      style={{ left, top: 26 + 30 * s, width: 60 * s, height: artHeight(60 * s, crop) }}
    />
  );
}

const PAD = 12; // box edge to the first slot
const SEP = 13; // the hairline between two compartments, with room either side
const FOOT = 22; // every tool's working end stands this far below the top of its slot, raised or not
const RISE = 16; // how far the picked tool comes up
const PILL_H = 36;
const CAPS_H = 48; // the band of collection capsules along the top of the box, clear of the tools
const MM = 1.3; // px per mm
const SHOWN = 72; // mm of each tool that stands above the dock, from its tip: the head and the ferrule

/** A collection's tools in their compartments: the ones that lay colour, then the ones that only move it. */
const groupsOf = (c: BrushCollection) => {
  const tools = BRUSHES.filter((b) => b.collection === c);
  return [tools.filter((b) => b.loadsPaint), tools.filter((b) => !b.loadsPaint)].filter(
    (g) => g.length > 0,
  );
};
/** Every compartment of every case, end to end, in one row. */
const GROUPS = COLLECTIONS.flatMap((c) => groupsOf(c.id).map((tools) => ({ c: c.id, tools })));
const ORDER = GROUPS.flatMap((g) => g.tools);

/** How the box sits over a dock of this size, and where every slot and case starts along the row. */
function boxLayout(dock: DOMRect) {
  const mm = MM;
  const seps = (GROUPS.length - 1) * SEP;
  // Slots fill the dock's width when every tool fits; otherwise they keep their size and the row scrolls.
  const slot = Math.max(47 * mm, (dock.width - 2 * PAD - seps) / ORDER.length);
  const shown = FOOT + SHOWN * mm;
  const height = shown + dock.height / 2;
  // Of each drawing only what stands above the bottom of the box, raised, can be seen: from the frame's top,
  // that is this much more than the tool's tip.
  const crop = (height - FOOT + RISE) / mm;
  const at = new Map<string, number>(); // slot centre, from the row's left edge
  const cases: { c: BrushCollection; from: number; to: number }[] = [];
  let x = PAD;
  GROUPS.forEach((g, i) => {
    if (i > 0) x += SEP;
    const last = cases[cases.length - 1];
    if (last?.c === g.c) last.to = x + g.tools.length * slot;
    else cases.push({ c: g.c, from: x, to: x + g.tools.length * slot });
    for (const b of g.tools) {
      at.set(b.id, x + slot / 2);
      x += slot;
    }
  });
  return { slot, mm, shown, height, crop, at, cases, width: x + PAD };
}

/**
 * Draws every tool's bitmap for the box ahead of time, while nothing else is happening, so the box opens on
 * finished pictures. The tool in hand comes first.
 */
export function usePrewarmTools(brushId: string) {
  const dock = useDockRect();
  useEffect(() => {
    if (!dock) return;
    const { mm, crop } = boxLayout(dock);
    const id = window.setTimeout(() => {
      const cur = ORDER.findIndex((b) => b.id === brushId);
      // Outwards from the tool in hand along the row: the ones beside it are seen first.
      const near = ORDER.map((b, i) => ({ b, d: Math.abs(i - cur) })).sort((x, y) => x.d - y.d);
      for (const { b } of near) {
        toolArt(b.id, 60 * mm, crop + tipOf(b.id), false, loadOf(b.id));
        const icon = iconLayout(b.id);
        toolArt(b.id, 60 * icon.s, icon.crop, false, loadOf(b.id));
      }
    }, 400);
    return () => window.clearTimeout(id);
  }, [dock?.width, dock?.height]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** One tool in its slot. Only the slots whose tool is picked or put down re-render. */
const Slot = memo(function Slot(p: {
  b: BrushPreset;
  on: boolean;
  slot: number;
  mm: number;
  crop: number;
  src: string;
  mask?: string;
  hex?: string;
  onTap: (id: string, on: boolean) => void;
  innerRef?: React.Ref<HTMLButtonElement>;
}) {
  const { b, on, slot, mm } = p;
  return (
    <button
      ref={p.innerRef}
      className="tb-slot"
      style={{ width: slot }}
      role="option"
      aria-selected={on}
      aria-label={b.name}
      title={`${b.name}: ${ART[b.id]?.trait ?? b.blurb}`}
      data-testid={`brush-${b.id}`}
      onClick={() => p.onTap(b.id, on)}
    >
      <ArtImg
        src={p.src}
        mask={p.mask}
        hex={p.hex}
        style={{
          left: (slot - 60 * mm) / 2,
          top: FOOT - tipOf(b.id) * mm,
          width: 60 * mm,
          height: artHeight(60 * mm, p.crop),
          transform: on ? `translateY(${-RISE}px)` : undefined,
        }}
      />
    </button>
  );
});

/** The dock's box on screen, kept current as it resizes or the window turns. */
export function useDockRect() {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    const dock = document.querySelector<HTMLElement>('[data-testid="dock"]');
    if (!dock) return;
    const read = () => setRect(dock.getBoundingClientRect());
    read();
    const ro = new ResizeObserver(read);
    ro.observe(dock);
    window.addEventListener('resize', read);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', read);
    };
  }, []);
  return rect;
}

/**
 * The tool picker: every tool stands in a box behind the dock like pencils in a case, working end up, all the
 * cases (oil, pencils, oil pastel, ink) end to end in one row, a hairline between compartments. The one in hand
 * rises out of its slot and its name floats over the middle of the box. The capsules along the top follow the row
 * as it scrolls, and a tap on one brings its case into view.
 */
export function ToolBox(p: {
  brushId: string;
  /** The colour loaded on the brush, shown on every tool that would carry it. */
  hex?: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  useToolArt();
  const dock = useDockRect();
  const picked = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const ready = dock !== null;
  const cur = BRUSHES.find((b) => b.id === p.brushId) ?? BRUSHES[0]!;
  // The case in view, lit in the capsules; it opens on the case of the tool in hand.
  const [shown, setShown] = useState<BrushCollection>(cur.collection);
  const tapped = useRef(0); // while a tapped case scrolls into view, the capsules keep to it
  // A stable handler, so a pick re-renders only the two slots that change.
  const live = useRef(p);
  live.current = p;
  const [onTap] = useState(
    () => (id: string, on: boolean) => (on ? live.current.onClose() : live.current.onPick(id)),
  );
  const layout = dock ? boxLayout(dock) : null;
  const curX = layout?.at.get(cur.id) ?? 0;

  /** The capsules follow the cases as the row scrolls. */
  const follow = () => {
    const el = row.current;
    if (!el || !layout || performance.now() < tapped.current) return;
    // A probe that runs from the row's left edge to its right edge as it scrolls from start to end, so the
    // first case lights at the start and the last at the end.
    const max = el.scrollWidth - el.clientWidth;
    const probe =
      el.scrollLeft + (max > 0 ? (el.scrollLeft / max) * el.clientWidth : el.clientWidth / 2);
    const c =
      layout.cases.find((k) => probe < k.to + SEP / 2) ?? layout.cases[layout.cases.length - 1]!;
    setShown(c.c);
  };
  // Bring the tool in hand into view when the box opens.
  useLayoutEffect(() => {
    if (!ready) return;
    const el = row.current;
    if (el) el.scrollLeft = curX - el.clientWidth / 2;
    follow();
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!dock || !layout) return null;
  const { slot, mm, shown: standUp, height, crop } = layout;
  const top = dock.top - standUp - CAPS_H;
  const trait = ART[cur.id]?.trait ?? cur.blurb;
  const go = (c: BrushCollection, now: number) => {
    const k = layout.cases.find((k) => k.c === c)!;
    tapped.current = now + 700; // the tap's time, on the same clock as performance.now()
    setShown(c);
    row.current?.scrollTo({ left: k.from - PAD, behavior: 'smooth' });
  };

  return (
    <div
      className="toolbox"
      data-testid="brush-picker"
      style={{ left: dock.left, top, width: dock.width, height: height + CAPS_H }}
    >
      <div className="tb-tray" aria-hidden="true" />
      <div className="tb-caps segment" role="tablist" aria-label="Collections">
        {COLLECTIONS.map((c) => (
          <button
            key={c.id}
            role="tab"
            aria-selected={c.id === shown}
            aria-pressed={c.id === shown}
            data-testid={`collection-${c.id}`}
            className={c.id === cur.collection ? 'holds' : undefined}
            onClick={(e) => go(c.id, e.timeStamp)}
          >
            {c.name}
          </button>
        ))}
      </div>
      <div
        ref={row}
        className="tb-row"
        style={{ top: CAPS_H, paddingLeft: PAD, paddingRight: PAD }}
        onScroll={follow}
      >
        {GROUPS.map((g, gi) => (
          <Fragment key={gi}>
            {gi > 0 && (
              <div
                className={`tb-sep${GROUPS[gi - 1]!.c === g.c ? '' : ' case'}`}
                style={{ width: SEP }}
                aria-hidden="true"
              />
            )}
            <div
              className="tb-grp"
              role="listbox"
              aria-label={`${COLLECTIONS.find((c) => c.id === g.c)!.name}: ${g.tools[0]!.loadsPaint ? 'paint' : 'move paint'}`}
            >
              {g.tools.map((b) => {
                const on = b.id === cur.id;
                const art = toolArt(b.id, 60 * mm, crop + tipOf(b.id), true, loadOf(b.id));
                return (
                  <Slot
                    key={b.id}
                    b={b}
                    on={on}
                    slot={slot}
                    mm={mm}
                    crop={crop + tipOf(b.id)}
                    src={art.src}
                    mask={art.mask}
                    hex={art.mask && p.hex}
                    onTap={onTap}
                    innerRef={on ? picked : undefined}
                  />
                );
              })}
            </div>
          </Fragment>
        ))}
      </div>
      <div
        className="toolpill glass"
        aria-live="polite"
        style={{ left: dock.width / 2, top: -PILL_H - 10 }}
      >
        <b>{cur.name}</b>
        <span>{trait}</span>
      </div>
    </div>
  );
}
