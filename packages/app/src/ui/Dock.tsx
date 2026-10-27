import { useEffect, useRef, useState } from 'react';
import type { BrushPreset, Palette } from '@linseed/engine';
import { customPigmentId, pigmentHex } from '@linseed/engine';
import type { BrushState } from './Studio';
import { Icons } from './icons';
import { ToolIcon, usePrewarmTools } from './ToolBox';
import { shadesOf } from './shades';

export type InspectorKind = 'brush' | 'paint' | 'palettes' | 'light';

const LONG_PRESS_MS = 380;
/** How long the tones take to fold back in (matches .sw.tone[data-leaving]). */
const TONES_OUT_MS = 220;

/**
 * One colour of the active palette. Tap loads it; tapping it again (once it is
 * loaded) unfolds two darker and two lighter tones beside it; a third tap opens
 * the colour picker. Long-press adds it as the second colour.
 */
function Swatch(p: {
  id: string;
  hex: string;
  label: string;
  role: 'primary' | 'secondary' | null;
  /** A tone beside its colour: 1 next to it, 2 farthest out. */
  tone?: number;
  leaving?: boolean;
  onTap: () => void;
  onLongPress: () => void;
}) {
  const timer = useRef<number | null>(null);
  const longFired = useRef(false);
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return (
    <button
      className={p.tone ? 'sw tone' : 'sw'}
      style={{ background: p.hex, ['--d' as string]: p.tone ?? 0 }}
      data-leaving={p.leaving || undefined}
      aria-label={p.label}
      aria-pressed={p.role !== null}
      data-role={p.role ?? undefined}
      data-testid={`swatch-${p.id}`}
      onPointerDown={() => {
        longFired.current = false;
        clear();
        timer.current = window.setTimeout(() => {
          longFired.current = true;
          p.onLongPress();
        }, LONG_PRESS_MS);
      }}
      onPointerUp={clear}
      onPointerLeave={clear}
      onPointerCancel={clear}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (!longFired.current) p.onTap();
      }}
    >
      {p.role === 'secondary' && <span className="badge">2</span>}
    </button>
  );
}

export function Dock(p: {
  brush: BrushState;
  preset: BrushPreset;
  palette: Palette;
  /** The colour on the brush, drawn on the tool in the button. */
  loadedHex: string;
  active: InspectorKind | null;
  mix: boolean;
  onPick: (k: InspectorKind) => void;
  onColour: (id: string, asSecond: boolean) => void;
  /** Open the colour picker on a slot of the active palette. */
  onEdit: (slot: number) => void;
  onMix: () => void;
}) {
  const { brush, palette } = p;
  usePrewarmTools(p.preset.id, p.loadedHex);
  const hasSecond = brush.load.secondary !== null;
  const roleOf = (id: string) =>
    brush.load.primary === id ? 'primary' : brush.load.secondary === id ? 'secondary' : null;

  // The colour whose tones are unfolded, and whether they are folding away.
  const [unfolded, setTones] = useState<{
    palette: string;
    slot: number;
    leaving: boolean;
  } | null>(null);
  // Another palette has other colours: its tones are simply gone.
  const tones = unfolded?.palette === palette.id ? unfolded : null;
  const strip = useRef<HTMLDivElement>(null);
  const foldTones = () => setTones((t) => (t && !t.leaving ? { ...t, leaving: true } : t));
  useEffect(() => {
    if (!unfolded?.leaving) return;
    const id = window.setTimeout(() => setTones(null), TONES_OUT_MS);
    return () => window.clearTimeout(id);
  }, [unfolded]);
  // Keep the unfolded colour in view while its tones push the strip apart.
  useEffect(() => {
    if (tones === null || tones.leaving) return;
    const pig = palette.pigments[tones.slot];
    const id = window.setTimeout(() => {
      if (!pig) return;
      strip.current
        ?.querySelector(`[data-testid="swatch-${pig.id}"]`)
        ?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }, 120);
    return () => window.clearTimeout(id);
  }, [tones, palette]);

  const tapColour = (i: number, id: string) => {
    const canEdit = !p.mix && p.preset.loadsPaint;
    const open = tones !== null && tones.slot === i && !tones.leaving;
    if (open) {
      if (brush.load.primary === id && canEdit) {
        foldTones();
        p.onEdit(i);
      } else p.onColour(id, p.mix);
    } else if (brush.load.primary === id && canEdit) {
      setTones({ palette: palette.id, slot: i, leaving: false });
    } else {
      foldTones();
      p.onColour(id, p.mix);
    }
  };
  return (
    <div className="dock glass" data-testid="dock">
      <button
        className="tool brushbtn"
        aria-pressed={p.active === 'brush'}
        onClick={() => p.onPick('brush')}
        aria-label={`Tool: ${p.preset.name}`}
        title={p.preset.name}
        data-testid="brush-tool"
      >
        <ToolIcon id={p.preset.id} hex={p.loadedHex} />
      </button>
      <div className="sep" />
      <div className="colours" data-inactive={!p.preset.loadsPaint}>
        <div className="swatches" data-testid="palette" data-mix={p.mix} ref={strip}>
          {palette.pigments.map((pig, i) => {
            const hex = pigmentHex(pig);
            const swatch = (
              <Swatch
                key={i}
                id={pig.id}
                hex={hex}
                label={`${palette.name}, colour ${i + 1}`}
                role={roleOf(pig.id)}
                onTap={() => tapColour(i, pig.id)}
                onLongPress={() => p.onColour(pig.id, true)}
              />
            );
            if (tones?.slot !== i) return swatch;
            const [d2, d1, l1, l2] = shadesOf(hex);
            const tone = (h: string, n: number, side: string) => {
              const id = customPigmentId(h);
              return (
                <Swatch
                  key={`${i}-${side}${n}`}
                  id={`tone-${side}${n}`}
                  hex={h}
                  label={`${side === 'd' ? 'Darker' : 'Lighter'} tone ${n}`}
                  role={roleOf(id)}
                  tone={n}
                  leaving={tones.leaving}
                  onTap={() => p.onColour(id, p.mix)}
                  onLongPress={() => p.onColour(id, true)}
                />
              );
            };
            return [tone(d2, 2, 'd'), tone(d1, 1, 'd'), swatch, tone(l1, 1, 'l'), tone(l2, 2, 'l')];
          })}
        </div>
        <button
          className="mix"
          aria-pressed={p.mix || p.active === 'paint'}
          // With two colours loaded, + opens their balance and wetness instead.
          onClick={hasSecond && !p.mix ? () => p.onPick('paint') : p.onMix}
          aria-label={hasSecond ? 'Two colours on the brush' : 'Add a second colour'}
          title={
            hasSecond
              ? 'Two colours: balance, wetness, remove'
              : 'Second colour: tap +, then a colour (or long-press a colour)'
          }
          data-testid="mix"
        >
          <Icons.plus />
        </button>
      </div>
      <div className="sep" />
      <button
        className="tool compact"
        aria-pressed={p.active === 'palettes'}
        onClick={() => p.onPick('palettes')}
        aria-label={`Palettes (${palette.name})`}
        title={palette.name}
        data-testid="palette-button"
      >
        <span className="ic">
          <Icons.palette />
        </span>
      </button>
    </div>
  );
}
