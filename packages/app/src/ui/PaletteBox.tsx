import { useEffect, useRef } from 'react';
import type { Palette } from '@linseed/engine';
import { pigmentHex } from '@linseed/engine';
import { useDockRect } from './ToolBox';

/**
 * The palette picker: a tray that rises out of the dock, as wide as the dock, with every palette as a strip of
 * its colours. Picking one loads it into the dock and leaves the tray open to compare; tapping the loaded one
 * closes it.
 */
export function PaletteBox(p: {
  palette: Palette;
  palettes: readonly Palette[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const dock = useDockRect();
  const picked = useRef<HTMLButtonElement>(null);
  const ready = dock !== null;
  useEffect(() => {
    if (ready) picked.current?.scrollIntoView({ block: 'nearest' });
  }, [ready]);
  if (!dock) return null;
  // The tray runs down behind the dock to its middle, like the tool box.
  const bottom = window.innerHeight - (dock.top + dock.height / 2);
  return (
    <div
      className="palbox"
      data-testid="palette-picker"
      role="listbox"
      aria-label="Palettes"
      style={{ left: dock.left, bottom, width: dock.width, paddingBottom: dock.height / 2 + 14 }}
    >
      <div className="pb-grid">
        {p.palettes.map((pal) => {
          const on = pal.id === p.palette.id;
          return (
            <button
              key={pal.id}
              ref={on ? picked : undefined}
              className="pb-pal"
              role="option"
              aria-selected={on}
              aria-label={pal.name}
              data-testid={`palette-${pal.id}`}
              onClick={() => (on ? p.onClose() : p.onPick(pal.id))}
            >
              <span className="pb-strip" aria-hidden="true">
                {pal.pigments.map((pig, i) => (
                  <i key={i} style={{ background: pigmentHex(pig) }} />
                ))}
              </span>
              <span className="pb-name">{pal.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
