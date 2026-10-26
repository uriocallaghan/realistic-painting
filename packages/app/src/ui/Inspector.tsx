import type { Engine, Palette } from '@linseed/engine';
import { BRUSHES, paletteOfPigment, pigmentById, pigmentHex } from '@linseed/engine';
import { BrushPreview } from './BrushPreview';
import type { BrushState } from './Studio';
import type { InspectorKind } from './Dock';
import { Icons } from './icons';
import { Slider } from './Slider';
import { SurfacePanel } from './SurfacePanel';
import type { CanvasFormat } from './CanvasSettings';

/** Where a pigment lives, for people: "Riso · 3". */
function colourLabel(id: string): string {
  const pal = paletteOfPigment(id);
  if (!pal) return pigmentById(id).name;
  const i = pal.pigments.findIndex((x) => x.id === id);
  return `${pal.name} · ${i + 1}`;
}

const TITLES: Record<InspectorKind, [string, string]> = {
  brush: ['Tools', 'Each tile is a real mark the tool made.'],
  paint: ['Paint on the brush', 'Two colours stay separate on the hairs and mix on the canvas.'],
  palettes: ['Palettes', ''],
  light: ['Canvas & light', 'The sheet you paint on and the lamp you see it by.'],
};

export function Inspector(p: {
  kind: InspectorKind;
  brush: BrushState;
  palette: Palette;
  /** Every palette, with the painter's own colours in place. */
  palettes: readonly Palette[];
  setBrush: (f: (b: BrushState) => BrushState) => void;
  setPalette: (id: string) => void;
  onMix: () => void;
  engine: Engine;
  onNewCanvas: (f: CanvasFormat) => void;
  onClose: () => void;
}) {
  const { kind, brush, setBrush, engine } = p;
  const prim = pigmentById(brush.load.primary);
  const sec = brush.load.secondary ? pigmentById(brush.load.secondary) : null;
  return (
    <div
      className={`sheet ${kind === 'palettes' ? 'wide' : kind === 'light' ? 'side' : ''}`}
      data-testid={`inspector-${kind}`}
      role="dialog"
      aria-label={TITLES[kind][0]}
    >
      <header hidden={kind === 'brush'}>
        <div className="t">
          <h3>{TITLES[kind][0]}</h3>
          {TITLES[kind][1] && <span className="hint">{TITLES[kind][1]}</span>}
        </div>
        <button className="btn icon label" onClick={p.onClose} aria-label="Close">
          <Icons.close />
        </button>
      </header>
      <div className="body">
        {kind === 'brush' && (
          <div data-testid="brush-picker" role="listbox" aria-label="Tools">
            {[BRUSHES.filter((b) => b.loadsPaint), BRUSHES.filter((b) => !b.loadsPaint)].map(
              (group, gi) => (
                <div key={gi} className="brushes">
                  {group.map((b) => (
                    <button
                      key={b.id}
                      className="brushcard"
                      role="option"
                      aria-selected={brush.brushId === b.id}
                      aria-pressed={brush.brushId === b.id}
                      aria-label={b.name}
                      title={`${b.name} — ${b.blurb}`}
                      data-testid={`brush-${b.id}`}
                      onClick={() => {
                        setBrush((cur) => ({
                          ...cur,
                          brushId: b.id,
                          size:
                            cur.brushId === b.id
                              ? cur.size
                              : Math.min(
                                  b.sizeRange[1],
                                  Math.max(b.sizeRange[0], cur.size || b.defaultSize),
                                ),
                        }));
                        p.onClose();
                      }}
                    >
                      <BrushPreview id={b.id} />
                    </button>
                  ))}
                </div>
              ),
            )}
          </div>
        )}

        {kind === 'paint' && (
          <>
            <div className="pair">
              <div className="slot">
                <span className="disc" style={{ background: pigmentHex(prim) }} />
                <span>
                  <b>First colour</b>
                  <span>{colourLabel(prim.id)}</span>
                </span>
              </div>
              {sec ? (
                <button
                  className="slot"
                  onClick={() => setBrush((b) => ({ ...b, load: { ...b.load, secondary: null } }))}
                  aria-label="Remove the second colour"
                  data-testid="remove-second"
                >
                  <span className="disc" style={{ background: pigmentHex(sec) }} />
                  <span>
                    <b>Second colour</b>
                    <span>{colourLabel(sec.id)} · tap to remove</span>
                  </span>
                </button>
              ) : (
                <button
                  className="slot"
                  onClick={() => {
                    p.onMix();
                    p.onClose();
                  }}
                >
                  <span className="disc empty" />
                  <span>
                    <b>Add a second colour</b>
                    <span>Tap + in the dock, then a colour</span>
                  </span>
                </button>
              )}
            </div>
            {sec && (
              <Slider
                label="Balance"
                value={brush.load.ratio}
                min={0}
                max={1}
                format={(v) => `${Math.round((1 - v) * 100)}:${Math.round(v * 100)}`}
                onChange={(v) => setBrush((b) => ({ ...b, load: { ...b.load, ratio: v } }))}
              />
            )}
            <Slider
              label="Amount"
              value={brush.load.amount}
              min={0.05}
              max={1}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setBrush((b) => ({ ...b, load: { ...b.load, amount: v } }))}
            />
            <Slider
              label="Wetness"
              value={brush.load.wetness}
              min={0.1}
              max={1}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setBrush((b) => ({ ...b, load: { ...b.load, wetness: v } }))}
            />
          </>
        )}

        {kind === 'palettes' && (
          <div className="palettes" data-testid="palette-picker">
            {p.palettes.map((pal) => {
              const on = pal.id === p.palette.id;
              return (
                <button
                  key={pal.id}
                  className="palcard"
                  aria-pressed={on}
                  aria-label={pal.name}
                  data-testid={`palette-${pal.id}`}
                  onClick={() => {
                    p.setPalette(pal.id);
                    p.onClose();
                  }}
                >
                  <span className="meta">
                    <span className="name">{pal.name}</span>
                    {on && (
                      <span className="check">
                        <Icons.check />
                      </span>
                    )}
                  </span>
                  <span
                    className="chips"
                    aria-hidden="true"
                    style={{ '--n': pal.pigments.length } as React.CSSProperties}
                  >
                    {pal.pigments.map((pig, i) => (
                      <i key={i} style={{ background: pigmentHex(pig) }} />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {kind === 'light' && <SurfacePanel engine={engine} onNewCanvas={p.onNewCanvas} />}
      </div>
    </div>
  );
}
