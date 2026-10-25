import { useRef, useState } from 'react';
import { Icons } from './icons';

interface Hsv {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

function hexToHsv(hex: string): Hsv {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: (h * 60 + 360) % 360, s: max === 0 ? 0 : d / max, v: max };
}

function hsvToHex({ h, s, v }: Hsv): string {
  const f = (k: number) => {
    const x = (k + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(x, 4 - x, 1));
  };
  return (
    '#' +
    [f(5), f(3), f(1)]
      .map((c) =>
        Math.round(c * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Pointer drag over an element, reported as 0..1 coordinates inside it. */
function useDrag(onMove: (x: number, y: number) => void) {
  const [active, setActive] = useState(false);
  const report = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onMove(clamp01((e.clientX - r.left) / r.width), clamp01((e.clientY - r.top) / r.height));
  };
  return {
    active,
    handlers: {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setActive(true);
        report(e);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) report(e);
      },
      onPointerUp: () => setActive(false),
      onPointerCancel: () => setActive(false),
    },
  };
}

/**
 * Repaint one colour of the palette: a saturation/brightness pad, a hue
 * track, the hex code, and the original colour beside the new one.
 */
export function ColourPicker(p: {
  title: string;
  value: string;
  original: string;
  onChange: (hex: string) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const [hsv, setHsvState] = useState<Hsv>(() => hexToHsv(p.value));
  const [text, setText] = useState(p.value.replace('#', ''));
  const editingText = useRef(false);
  const hex = hsvToHex(hsv);

  const setHsv = (next: Hsv) => {
    setHsvState(next);
    const h = hsvToHex(next);
    if (!editingText.current) setText(h.slice(1));
    p.onChange(h);
  };
  const pad = useDrag((x, y) => setHsv({ ...hsv, s: x, v: 1 - y }));
  const hue = useDrag((x) => setHsv({ ...hsv, h: x * 360 }));
  const nudge = (e: React.KeyboardEvent, axis: 'h' | 's' | 'v') => {
    const step = (e.shiftKey ? 10 : 1) * (axis === 'h' ? 1 : 0.01);
    const dir =
      e.key === 'ArrowRight' || e.key === 'ArrowUp'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
          ? -1
          : 0;
    if (!dir) return;
    e.preventDefault();
    // On the pad, up/down move brightness and left/right saturation.
    const k = axis === 'h' ? 'h' : e.key === 'ArrowUp' || e.key === 'ArrowDown' ? 'v' : 's';
    const max = k === 'h' ? 359.9 : 1;
    setHsv({ ...hsv, [k]: Math.min(max, Math.max(0, hsv[k] + dir * step)) });
  };
  const changed = hex.toLowerCase() !== p.original.toLowerCase();

  return (
    <div className="sheet picker" role="dialog" aria-label="Colour" data-testid="colour-picker">
      <header>
        <div className="t">
          <h3>{p.title}</h3>
        </div>
        <button className="btn icon label" onClick={p.onClose} aria-label="Close">
          <Icons.close />
        </button>
      </header>
      <div className="body">
        <div
          className="sv"
          data-active={pad.active}
          role="slider"
          tabIndex={0}
          aria-label="Saturation and brightness"
          aria-valuetext={`saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
          style={{ '--hue': `hsl(${hsv.h} 100% 50%)` } as React.CSSProperties}
          onKeyDown={(e) => nudge(e, 's')}
          {...pad.handlers}
          data-testid="picker-pad"
        >
          <span
            className="thumb"
            style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }}
          />
        </div>
        <div
          className="huetrack"
          data-active={hue.active}
          role="slider"
          tabIndex={0}
          aria-label="Hue"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(hsv.h)}
          onKeyDown={(e) => nudge(e, 'h')}
          {...hue.handlers}
          data-testid="picker-hue"
        >
          <span
            className="thumb"
            style={{ left: `${(hsv.h / 360) * 100}%`, background: `hsl(${hsv.h} 100% 50%)` }}
          />
        </div>
        <div className="pickrow">
          <span className="compare" aria-hidden="true">
            <i style={{ background: p.original }} />
            <i style={{ background: hex }} />
          </span>
          <label className="hexfield">
            <span>#</span>
            <input
              type="text"
              inputMode="text"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={6}
              aria-label="Hex colour"
              value={text}
              data-testid="picker-hex"
              onFocus={() => (editingText.current = true)}
              onBlur={() => {
                editingText.current = false;
                setText(hex.slice(1));
              }}
              onChange={(e) => {
                const t = e.target.value.replace(/[^0-9a-f]/gi, '').slice(0, 6);
                setText(t);
                if (t.length === 6) setHsv(hexToHsv(t));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
            />
          </label>
          <button
            className="btn label"
            disabled={!changed}
            onClick={() => {
              setHsvState(hexToHsv(p.original));
              setText(p.original.replace('#', ''));
              p.onReset();
            }}
            data-testid="picker-reset"
          >
            Original
          </button>
        </div>
      </div>
    </div>
  );
}
