import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BRUSHES } from '@linseed/engine';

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
};

const toolSrc = (id: string) => `${import.meta.env.BASE_URL}tools/${id}.svg`;

/** The current tool laid on its side, its head and ferrule fitted into the dock button. */
export function ToolIcon({ id }: { id: string }) {
  const a = ART[id] ?? ART['hog-flat']!;
  const s = Math.min(84 / (a.end - a.tip + 4), 44 / a.w);
  return (
    <img
      className="toolicon"
      src={toolSrc(id)}
      alt=""
      draggable={false}
      style={{
        left: (92 - (a.end - a.tip) * s) / 2 - a.tip * s,
        top: 26 + 30 * s,
        width: 60 * s,
        height: 300 * s,
      }}
    />
  );
}

const PAD = 16; // box edge to the first slot
const GAP = 22; // between the Paint and Move paint compartments
const FOOT = 25; // every drawing starts this far below the top of its slot, so handles end level behind the dock
const RISE = 24; // how far the picked tool comes up
const PILL_H = 36;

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
 * hand rises out of its slot and its name floats above the box. Tools that carry no paint have their own
 * compartment.
 */
export function ToolBox(p: { brushId: string; onPick: (id: string) => void; onClose: () => void }) {
  const dock = useDockRect();
  const picked = useRef<HTMLButtonElement>(null);
  const ready = dock !== null;
  // On a narrow screen the row scrolls: bring the tool in hand into view when the box opens.
  useEffect(() => {
    if (ready) picked.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [ready]);
  if (!dock) return null;
  const n = BRUSHES.length;
  // Slots share the dock's width; on a narrow screen they keep a usable size and the row scrolls.
  const slot = Math.max(56, (dock.width - 2 * PAD - GAP) / n);
  const mm = Math.min(1.6, slot / 48); // px per mm: the fan, the widest brush, still fits its slot
  const shown = FOOT + 105 * mm; // the head, the ferrule and a little handle stand above the dock
  const top = dock.top - shown;
  const height = shown + dock.height / 2;
  const groups = [BRUSHES.filter((b) => b.loadsPaint), BRUSHES.filter((b) => !b.loadsPaint)];
  const cur = BRUSHES.find((b) => b.id === p.brushId) ?? BRUSHES[0]!;
  const index = groups.flat().indexOf(cur);
  const centre = PAD + (index + 0.5) * slot + (cur.loadsPaint ? 0 : GAP);
  const trait = ART[cur.id]?.trait ?? cur.blurb;
  const pillW = 30 + (cur.name.length + trait.length) * 6.9; // estimate, only to keep the pill over the box
  const scrolls = 2 * PAD + GAP + n * slot > dock.width;
  const pillX = scrolls
    ? dock.width / 2
    : Math.min(dock.width - pillW / 2, Math.max(pillW / 2, centre));

  return (
    <div
      className="toolbox"
      data-testid="brush-picker"
      style={{ left: dock.left, top, width: dock.width, height }}
    >
      <div className="tb-tray" aria-hidden="true" />
      <div className="tb-row" style={{ paddingLeft: PAD, paddingRight: PAD, gap: GAP }}>
        {groups.map((group, gi) => (
          <div
            key={gi}
            className="tb-grp"
            role="listbox"
            aria-label={gi === 0 ? 'Paint' : 'Move paint'}
          >
            {group.map((b) => {
              const on = b.id === cur.id;
              return (
                <button
                  key={b.id}
                  ref={on ? picked : undefined}
                  className="tb-slot"
                  style={{ width: slot }}
                  role="option"
                  aria-selected={on}
                  aria-label={b.name}
                  title={`${b.name}: ${ART[b.id]?.trait ?? b.blurb}`}
                  data-testid={`brush-${b.id}`}
                  onClick={() => (on ? p.onClose() : p.onPick(b.id))}
                >
                  <img
                    src={toolSrc(b.id)}
                    alt=""
                    draggable={false}
                    style={{
                      left: (slot - 60 * mm) / 2,
                      top: FOOT,
                      width: 60 * mm,
                      height: 300 * mm,
                      transform: on ? `translateY(${-RISE}px)` : undefined,
                    }}
                  />
                </button>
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
