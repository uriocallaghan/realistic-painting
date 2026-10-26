import { useEffect, useState } from 'react';
import type { Engine, ViewTransform } from '@linseed/engine';
import { Icons } from './icons';

/** The canvas is "fitted" when it sits where Fit would put it. */
function isFitted(v: ViewTransform, fit: ViewTransform): boolean {
  return (
    Math.abs(v.scale / fit.scale - 1) < 0.015 &&
    Math.hypot(v.tx - fit.tx, v.ty - fit.ty) < 6 &&
    Math.abs(Math.sin(v.rotation / 2)) < 0.005
  );
}

/**
 * Zoom and rotation of the view, as a pill under the top bar. It appears only
 * when the canvas is not fitted; tap it to glide back to Fit.
 */
export function ZoomBadge(p: {
  engine: Engine;
  /** device pixels per CSS pixel */
  dpr: number;
  getFit: () => ViewTransform;
  onFit: () => void;
}) {
  const { engine, dpr, getFit } = p;
  const [info, setInfo] = useState({ pct: 0, deg: 0, fitted: true });
  useEffect(() => {
    let raf = 0;
    let last = '';
    const loop = () => {
      const v = engine.view;
      const pct = Math.round((v.scale / dpr) * 100);
      const deg = Math.round((((v.rotation * 180) / Math.PI + 540) % 360) - 180);
      const fitted = isFitted(v, getFit());
      const key = `${pct}|${deg}|${fitted}`;
      if (key !== last) {
        last = key;
        setInfo({ pct, deg, fitted });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, dpr, getFit]);

  if (info.fitted) return null;
  return (
    <button
      className="zoombadge glass"
      onClick={p.onFit}
      aria-label="Fit the canvas to the screen"
      data-testid="zoom-badge"
    >
      <span className="pct">{info.pct}%</span>
      {info.deg !== 0 && <span className="deg">{info.deg}°</span>}
      <span className="fit">
        <Icons.fit />
        Fit
      </span>
    </button>
  );
}
