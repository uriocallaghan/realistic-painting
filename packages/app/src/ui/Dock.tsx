import { useRef } from 'react';
import type { BrushPreset, Palette } from '@linseed/engine';
import { pigmentHex } from '@linseed/engine';
import type { BrushState } from './Studio';
import { Icons } from './icons';
import { ToolIcon } from './ToolBox';

export type InspectorKind = 'brush' | 'paint' | 'palettes' | 'light';

const LONG_PRESS_MS = 380;

/**
 * One colour of the active palette. Tap loads it; tapping it again (once it is
 * loaded) opens the colour picker; long-press adds it as the second colour.
 */
function Swatch(p: {
  id: string;
  hex: string;
  label: string;
  role: 'primary' | 'secondary' | null;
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
      className="sw"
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
  active: InspectorKind | null;
  mix: boolean;
  onPick: (k: InspectorKind) => void;
  onColour: (id: string, asSecond: boolean) => void;
  /** Open the colour picker on a slot of the active palette. */
  onEdit: (slot: number) => void;
  onMix: () => void;
}) {
  const { brush, palette } = p;
  const hasSecond = brush.load.secondary !== null;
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
        <ToolIcon id={p.preset.id} />
      </button>
      <div className="sep" />
      <div className="colours" data-inactive={!p.preset.loadsPaint}>
        <div className="swatches" data-testid="palette" data-mix={p.mix}>
          {palette.pigments.map((pig, i) => (
            <Swatch
              key={i}
              id={pig.id}
              hex={pigmentHex(pig)}
              label={`${palette.name}, colour ${i + 1}`}
              role={
                brush.load.primary === pig.id
                  ? 'primary'
                  : brush.load.secondary === pig.id
                    ? 'secondary'
                    : null
              }
              onTap={() =>
                brush.load.primary === pig.id && !p.mix && p.preset.loadsPaint
                  ? p.onEdit(i)
                  : p.onColour(pig.id, p.mix)
              }
              onLongPress={() => p.onColour(pig.id, true)}
            />
          ))}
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
