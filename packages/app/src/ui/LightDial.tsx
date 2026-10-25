import { useEffect, useRef, useState } from 'react';
import type { Engine } from '@linseed/engine';

/** A small lamp you drag around the canvas: angle = azimuth, distance from the centre = how raking the light is. */
export function LightDial({ engine, onChange }: { engine: Engine; onChange?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [, tick] = useState(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let dragging = false;
    const update = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const d = Math.min(1, Math.hypot(dx, dy) / (r.width / 2));
      // Screen y points down; azimuth π/2 means "from the top".
      const azimuth = Math.atan2(-dy, dx);
      const elevation = Math.PI / 2 - d * (Math.PI / 2 - 0.1);
      engine.setLight({ azimuth, elevation });
      tick((n) => n + 1);
      onChangeRef.current?.();
    };
    const down = (e: PointerEvent) => {
      dragging = true;
      el.setPointerCapture(e.pointerId);
      update(e);
      e.preventDefault();
    };
    const move = (e: PointerEvent) => {
      if (dragging) update(e);
    };
    const up = () => {
      dragging = false;
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
  }, [engine]);

  const l = engine.light;
  const d = (Math.PI / 2 - l.elevation) / (Math.PI / 2 - 0.1);
  const x = 50 + Math.cos(l.azimuth) * d * 42;
  const y = 50 - Math.sin(l.azimuth) * d * 42;
  return (
    <div
      ref={ref}
      className="dial"
      role="slider"
      aria-label="Studio light direction"
      aria-valuetext={`${Math.round((l.azimuth * 180) / Math.PI)} degrees`}
      data-testid="light-dial"
    >
      <div className="ring" />
      <div className="sun" style={{ left: `${x}%`, top: `${y}%` }} />
    </div>
  );
}
