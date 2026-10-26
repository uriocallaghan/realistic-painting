import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BrushCollection, BrushPreset } from '@linseed/engine';
import { BRUSHES, COLLECTIONS } from '@linseed/engine';
import { artHeight, toolArt, useToolArt } from './toolArt';

/**
 * Where each tool's drawing sits in its 60 × 300 mm frame (working end up): `tip` is where the drawing starts,
 * `end` where its head and ferrule end, `w` its widest part, all in mm. The drawings are radiographs, in
 * `public/tools/`.
 */
const ART: Record<string, { tip: number; end: number; w: number; trait: string }> = {
  'hog-flat': { tip: 14.2, end: 82, w: 15.4, trait: 'Ridged, loaded strokes' },
  'hog-bright': { tip: 36.2, end: 82, w: 16, trait: 'Thick dabs, clean edge' },
  filbert: { tip: 19.2, end: 82, w: 14.6, trait: 'Tapered, blended edges' },
  round: { tip: 24.2, end: 82, w: 11, trait: 'Thin to thick with pressure' },
  fan: { tip: 18.2, end: 82, w: 46, trait: 'Fine parallel marks' },
  'sable-flat': { tip: 28.2, end: 82, w: 11.4, trait: 'Smooth films and glazes' },
  'palette-knife': { tip: 19, end: 128, w: 18.6, trait: 'Spreads thick, scrapes back' },
  'dry-brush': { tip: 18.8, end: 82, w: 21, trait: 'Scumbles over the weave' },
  rigger: { tip: 3.2, end: 82, w: 6.4, trait: 'Long, fine lines' },
  blender: { tip: 22.2, end: 82, w: 21, trait: 'Softens, adds no paint' },
  rag: { tip: 9, end: 96, w: 51.5, trait: 'Wipes back to the canvas' },
  'pencil-2h': { tip: 18.5, end: 70, w: 7.2, trait: 'Light, crisp lines' },
  'pencil-hb': { tip: 21.5, end: 70, w: 7.2, trait: 'Sketching and hatching' },
  'pencil-6b': { tip: 25, end: 70, w: 7.2, trait: 'Dark, soft, grainy' },
  'charcoal-pencil': { tip: 25.5, end: 70, w: 7.2, trait: 'Velvet-matte blacks' },
  'colour-pencil': { tip: 23.8, end: 70, w: 7.2, trait: 'Waxy layers of colour' },
  'graphite-stick': { tip: 18, end: 70, w: 9.5, trait: 'Broad tone on the weave' },
  'oil-pastel': { tip: 20, end: 86, w: 11.6, trait: 'Creamy, catches the grain' },
  'soft-oil-pastel': { tip: 24, end: 82, w: 13.6, trait: 'Buttery, buries the grain' },
  'pastel-side': { tip: 18.4, end: 53.6, w: 11, trait: 'Wide, skipping passes' },
  'wax-crayon': { tip: 16, end: 70, w: 8.6, trait: 'Thin, waxy, grainy' },
  'oil-bar': { tip: 18, end: 80, w: 17.6, trait: 'Wet impasto in a stick' },
  'colour-shaper': { tip: 22, end: 82, w: 7.2, trait: 'Smudges, adds no colour' },
  'lanzhu-brush': { tip: 12, end: 58, w: 9, trait: 'Leaves and stems: press, lift, turn' },
  'goat-brush': { tip: 9, end: 70, w: 15, trait: 'Wet, full strokes that bloom' },
  'leaf-vein-brush': { tip: 10, end: 50, w: 5.6, trait: 'Long, fine, even lines' },
  'mountain-horse-brush': { tip: 14, end: 62, w: 11, trait: 'Texture strokes, flying white' },
  paibi: { tip: 18, end: 72, w: 36.4, trait: 'Broad washes, skies and mist' },
  'water-brush': { tip: 12, end: 60, w: 10, trait: 'Spreads and softens wet ink' },
};

/** The current tool laid on its side, its head and ferrule fitted into the dock button. */
function iconLayout(id: string) {
  const a = ART[id] ?? ART['hog-flat']!;
  const s = Math.min(84 / (a.end - a.tip + 4), 44 / a.w);
  const left = (92 - (a.end - a.tip) * s) / 2 - a.tip * s;
  const crop = (92 - left) / s; // the button ends there
  return { s, left, crop };
}

export function ToolIcon({ id }: { id: string }) {
  useToolArt();
  const { s, left, crop } = iconLayout(id);
  return (
    <img
      className="toolicon"
      src={toolArt(id, 60 * s, crop, true)}
      alt=""
      draggable={false}
      style={{ left, top: 26 + 30 * s, width: 60 * s, height: artHeight(60 * s, crop) }}
    />
  );
}

const PAD = 16; // box edge to the first slot
const GAP = 22; // between the Paint and Move paint compartments
const FOOT = 25; // every drawing starts this far below the top of its slot, so handles end level behind the dock
const RISE = 24; // how far the picked tool comes up
const PILL_H = 36;
const CAPS_H = 52; // the band of collection capsules along the top of the box

/** A collection's tools in their compartments: the ones that lay colour, then the ones that only move it. */
const groupsOf = (c: BrushCollection) => {
  const tools = BRUSHES.filter((b) => b.collection === c);
  return [tools.filter((b) => b.loadsPaint), tools.filter((b) => !b.loadsPaint)].filter(
    (g) => g.length > 0,
  );
};
const GROUPS = new Map(COLLECTIONS.map((c) => [c.id, groupsOf(c.id)]));
const ORDER = COLLECTIONS.flatMap((c) => GROUPS.get(c.id)!.flat());
/** Every collection's slots are as wide as the biggest one's, so the tools keep their size from case to case. */
const MOST = Math.max(...COLLECTIONS.map((c) => GROUPS.get(c.id)!.flat().length));

/** How the box sits over a dock of this size. */
function boxLayout(dock: DOMRect) {
  const n = MOST;
  // Slots share the dock's width; on a narrow screen they keep a usable size and the row scrolls.
  const slot = Math.max(56, (dock.width - 2 * PAD - GAP) / n);
  const mm = Math.min(1.6, slot / 48); // px per mm: the fan, the widest brush, still fits its slot
  const shown = FOOT + 105 * mm; // the head, the ferrule and a little handle stand above the dock
  const height = shown + dock.height / 2;
  // Of each drawing only what stands above the bottom of the box, raised, can be seen.
  const crop = (height - FOOT + RISE) / mm;
  return { n, slot, mm, shown, height, crop };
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
      const home = ORDER[cur]?.collection;
      // Outwards from the tool in hand, its own case first: the ones beside it are seen first.
      const near = ORDER.map((b, i) => ({
        b,
        d: Math.abs(i - cur) + (b.collection === home ? 0 : 99),
      })).sort((x, y) => x.d - y.d);
      for (const { b } of near) {
        toolArt(b.id, 60 * mm, crop);
        const icon = iconLayout(b.id);
        toolArt(b.id, 60 * icon.s, icon.crop);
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
      <img
        src={p.src}
        alt=""
        draggable={false}
        decoding="async"
        style={{
          left: (slot - 60 * mm) / 2,
          top: FOOT,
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
 * The tool picker: every tool stands in a box behind the dock like pencils in a case, working end up. The one in
 * hand rises out of its slot and its name floats above the box. Capsules along the top switch between the cases
 * (oil, pencils, oil pastel, ink). Tools that carry no paint have their own compartment.
 */
export function ToolBox(p: { brushId: string; onPick: (id: string) => void; onClose: () => void }) {
  useToolArt();
  const dock = useDockRect();
  const picked = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const ready = dock !== null;
  const held = BRUSHES.find((b) => b.id === p.brushId) ?? BRUSHES[0]!;
  // The box opens on the case of the tool in hand.
  const [shown, setShown] = useState<BrushCollection>(held.collection);
  // A stable handler, so a pick re-renders only the two slots that change.
  const live = useRef(p);
  live.current = p;
  const [onTap] = useState(
    () => (id: string, on: boolean) => (on ? live.current.onClose() : live.current.onPick(id)),
  );
  // On a narrow screen the row scrolls: bring the tool in hand into view when the box opens.
  useEffect(() => {
    if (ready) picked.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [ready]);
  // Another case starts at its first tool, or at the tool in hand when it is in there.
  useEffect(() => {
    if (picked.current) picked.current.scrollIntoView({ block: 'nearest', inline: 'center' });
    else row.current?.scrollTo({ left: 0 });
  }, [shown]);
  if (!dock) return null;
  const { slot, mm, shown: standUp, height, crop } = boxLayout(dock);
  const top = dock.top - standUp - CAPS_H;
  const cur = held;
  const groups = GROUPS.get(shown)!;
  const count = groups.reduce((k, g) => k + g.length, 0);
  const width = 2 * PAD + (groups.length - 1) * GAP + count * slot;
  const scrolls = width > dock.width;
  // A case with fewer tools than the biggest stands in the middle of the box.
  const inset = scrolls ? 0 : (dock.width - width) / 2;
  const index = groups.flat().indexOf(cur);
  const centre = inset + PAD + (index + 0.5) * slot + (cur.loadsPaint ? 0 : GAP);
  const trait = ART[cur.id]?.trait ?? cur.blurb;
  const pillW = 30 + (cur.name.length + trait.length) * 6.9; // estimate, only to keep the pill over the box
  const pillX =
    scrolls || index < 0
      ? dock.width / 2
      : Math.min(dock.width - pillW / 2, Math.max(pillW / 2, centre));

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
            onClick={() => setShown(c.id)}
          >
            {c.name}
          </button>
        ))}
      </div>
      <div
        ref={row}
        key={shown}
        className="tb-row"
        style={{
          top: 12 + CAPS_H,
          paddingLeft: PAD + inset,
          paddingRight: PAD,
          gap: GAP,
        }}
      >
        {groups.map((group, gi) => (
          <div
            key={gi}
            className="tb-grp"
            role="listbox"
            aria-label={group[0]!.loadsPaint ? 'Paint' : 'Move paint'}
          >
            {group.map((b) => {
              const on = b.id === cur.id;
              return (
                <Slot
                  key={b.id}
                  b={b}
                  on={on}
                  slot={slot}
                  mm={mm}
                  crop={crop}
                  src={toolArt(b.id, 60 * mm, crop, true)}
                  onTap={onTap}
                  innerRef={on ? picked : undefined}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="toolpill glass" aria-live="polite" style={{ left: pillX, top: -PILL_H - 10 }}>
        <b>{cur.name}</b>
        <span>{trait}</span>
      </div>
    </div>
  );
}
