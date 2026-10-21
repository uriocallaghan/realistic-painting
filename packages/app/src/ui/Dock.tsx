import type { BrushPreset } from '@linseed/engine';
import { pigmentById, pigmentHex } from '@linseed/engine';
import type { BrushState } from './Studio';
import { Icons } from './icons';
import { BrushGlyph } from './BrushGlyph';

export type InspectorKind = 'brush' | 'size' | 'load' | 'pigment' | 'light';

export function Dock(p: {
  brush: BrushState;
  preset: BrushPreset;
  active: InspectorKind | null;
  onPick: (k: InspectorKind) => void;
  onClean: () => void;
}) {
  const { brush } = p;
  const prim = pigmentHex(pigmentById(brush.load.primary));
  const sec = brush.load.secondary ? pigmentHex(pigmentById(brush.load.secondary)) : null;
  const dot = Math.max(6, Math.min(26, brush.size * 0.5));
  return (
    <div className="dock" data-testid="dock">
      <button
        className="tool"
        aria-pressed={p.active === 'brush'}
        onClick={() => p.onPick('brush')}
        aria-label="Brush"
        data-testid="brush-tool"
      >
        <BrushGlyph shape={p.preset.shape} />
        <span className="k">{p.preset.name.replace('Hog Bristle ', '')}</span>
      </button>
      <button
        className="tool"
        aria-pressed={p.active === 'size'}
        onClick={() => p.onPick('size')}
        aria-label="Brush size"
      >
        <span className="sizedot" style={{ width: dot, height: dot }} />
        <span className="v">{Math.round(brush.size)} px</span>
      </button>
      <button
        className="tool"
        aria-pressed={p.active === 'load'}
        onClick={() => p.onPick('load')}
        aria-label="Paint load"
      >
        <span
          className="btn"
          style={{ height: 24, minWidth: 24, padding: 0, pointerEvents: 'none' }}
        >
          <Icons.drop />
        </span>
        <span className="v">{Math.round(brush.load.amount * 100)}%</span>
      </button>
      <div className="sep" />
      <button
        className="tool"
        aria-pressed={p.active === 'pigment'}
        onClick={() => p.onPick('pigment')}
        aria-label="Pigments"
        data-testid="pigments"
      >
        <span
          className={`swatch ${sec ? 'dual' : ''}`}
          style={sec ? ({ '--a': prim, '--b': sec } as React.CSSProperties) : { background: prim }}
        />
        <span className="k">{sec ? 'Two pigments' : pigmentById(brush.load.primary).name}</span>
      </button>
      <button
        className="tool"
        onClick={p.onClean}
        aria-label="Clean brush"
        disabled={!sec}
        style={{ opacity: sec ? 1 : 0.35 }}
      >
        <span
          className="btn"
          style={{ height: 24, minWidth: 24, padding: 0, pointerEvents: 'none' }}
        >
          <Icons.clean />
        </span>
        <span className="k">Clean</span>
      </button>
      <div className="sep" />
      <button
        className="tool"
        aria-pressed={p.active === 'light'}
        onClick={() => p.onPick('light')}
        aria-label="Studio light"
      >
        <span
          className="btn"
          style={{ height: 24, minWidth: 24, padding: 0, pointerEvents: 'none' }}
        >
          <Icons.light />
        </span>
        <span className="k">Light</span>
      </button>
    </div>
  );
}
