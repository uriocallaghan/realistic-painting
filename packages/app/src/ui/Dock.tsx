import { useRef, useState } from 'react';
import type { BrushPreset, Palette } from '@linseed/engine';
import { customPigmentId, pigmentHex } from '@linseed/engine';
import type { BrushState } from './Studio';
import { Icons } from './icons';
import { ToolIcon, usePrewarmTools } from './ToolBox';
import { shadesOf } from './shades';

export type InspectorKind = 'brush' | 'paint' | 'palettes' | 'light';

const LONG_PRESS_MS = 380;

/**
 * One colour of the active palette. Tap loads it; tapping it again (once it is
 * loaded) opens the colour picker. Long-press adds it as the second colour.
 */
function Swatch(p: {
  id: string;
  hex: string;
  label: string;
  role: 'primary' | 'secondary' | null;
  /** A tone in the tones bar, drawn a little smaller than its colour. */
  tone?: boolean;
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
      style={{ background: p.hex }}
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
  /** Keep the tones bar out of the way of the layers drawer. */
  hideTones?: boolean;
}) {
  const { brush, palette } = p;
  usePrewarmTools(p.preset.id);
  const hasSecond = brush.load.secondary !== null;
  const roleOf = (id: string) =>
    brush.load.primary === id ? 'primary' : brush.load.secondary === id ? 'secondary' : null;

  // The palette colour the tones bar shades. It stays while one of its own
  // tones is on the brush, so the bar does not drift tone by tone.
  const [kept, setBase] = useState<{ id: string; hex: string } | null>(null);
  const inPalette = palette.pigments.find((x) => x.id === brush.load.primary);
  const base = inPalette
    ? { id: inPalette.id, hex: pigmentHex(inPalette) }
    : kept && shadesOf(kept.hex).some((h) => customPigmentId(h) === brush.load.primary)
      ? kept
      : null;

  const tapColour = (i: number, id: string) => {
    const canEdit = !p.mix && p.preset.loadsPaint;
    if (brush.load.primary === id && canEdit) p.onEdit(i);
    else p.onColour(id, p.mix);
  };
  const tone = (h: string, label: string, id = customPigmentId(h)) => {
    return (
      <Swatch
        key={label}
        id={`tone-${label}`}
        hex={h}
        label={label}
        role={roleOf(id)}
        tone
        onTap={() => {
          setBase(base);
          p.onColour(id, p.mix);
        }}
        onLongPress={() => p.onColour(id, true)}
      />
    );
  };
  const shades = base ? shadesOf(base.hex) : null;
  return (
    <>
      {shades && base && !p.hideTones && (
        <div
          className="tonebar glass"
          data-testid="tones"
          data-inactive={!p.preset.loadsPaint}
          aria-label="Tones of the loaded colour"
        >
          {tone(shades[3], 'Lightest')}
          {tone(shades[2], 'Lighter')}
          {tone(base.hex, 'Colour', base.id)}
          {tone(shades[1], 'Darker')}
          {tone(shades[0], 'Darkest')}
        </div>
      )}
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
          <div className="swatches" data-testid="palette" data-mix={p.mix}>
            {palette.pigments.map((pig, i) => {
              const hex = pigmentHex(pig);
              return (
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
    </>
  );
}
