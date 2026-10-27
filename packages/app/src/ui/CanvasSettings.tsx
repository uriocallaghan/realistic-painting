import { useState } from 'react';
import type { Engine } from '@linseed/engine';
import type { CanvasSpec } from '@linseed/schema';
import { DEFAULT_GROUND } from '@linseed/schema';
import './sidepanel.css';

type Substrate = CanvasSpec['substratePreset'];

/** Scanned grounds show a lit crop of the real height map, tinted with the ground colour. */
function ScanArt({ id }: { id: Substrate }) {
  return (
    <span className="tex scan" aria-hidden="true">
      <img src={`/texture-thumbs/${id}.jpg`} alt="" draggable={false} />
    </span>
  );
}

/** Photogrammetry scans of real cloth and paper (CC0, Poly Haven and ambientCG). */
const SCANNED: { id: Substrate; name: string }[] = [
  { id: 'scan-linen-raw', name: 'Raw linen' },
  { id: 'scan-linen-fine', name: 'Fine linen' },
  { id: 'scan-canvas-heavy', name: 'Heavy canvas' },
  { id: 'scan-burlap', name: 'Burlap' },
  { id: 'scan-paper', name: 'Oil paper' },
];

/** Generated grounds: clean, seeded weaves. */
const GENERATED: { id: Substrate; name: string }[] = [
  { id: 'linen-fine', name: 'Fine weave' },
  { id: 'linen-medium', name: 'Medium weave' },
  { id: 'cotton-coarse', name: 'Coarse cotton' },
  { id: 'jute-coarse', name: 'Jute' },
  { id: 'oil-paper', name: 'Paper tooth' },
  { id: 'panel-smooth', name: 'Smooth panel' },
  { id: 'xuan-raw', name: 'Raw xuan' },
  { id: 'xuan-sized', name: 'Sized xuan' },
];

/** Every ground by name, scans first. */
export const SUBSTRATE_NAMES = Object.fromEntries(
  [...SCANNED, ...GENERATED].map((t) => [t.id, t.name]),
) as Record<Substrate, string>;

/** Grounds painters actually prime with: white gesso and a few toned imprimaturas. */
const GROUNDS: { hex: string; name: string }[] = [
  { hex: '#f4f1ea', name: 'White gesso' },
  { hex: DEFAULT_GROUND, name: 'Primed linen' },
  { hex: '#c8b28c', name: 'Raw linen' },
  { hex: '#7d8891', name: 'Blue grey' },
  { hex: '#c59a55', name: 'Ochre imprimatura' },
  { hex: '#6e5a45', name: 'Umber' },
];

export const FORMATS: { id: string; name: string; ratio: number }[] = [
  { id: '1:1', name: 'Square', ratio: 1 },
  { id: '4:5', name: '4:5', ratio: 4 / 5 },
  { id: '3:4', name: '3:4', ratio: 3 / 4 },
  { id: '2:3', name: '2:3', ratio: 2 / 3 },
  { id: 'A', name: 'A paper (1:√2)', ratio: 1 / Math.SQRT2 },
  { id: '9:16', name: '9:16', ratio: 9 / 16 },
];

/**
 * The sheet: one of the scanned grounds and its primer colour. The generated
 * grounds are offered when a painting is created, from the menu.
 */
export function GroundSettings({ engine }: { engine: Engine }) {
  const [, tick] = useState(0);
  const spec = engine.doc.canvas;
  const set = (patch: Parameters<Engine['setGround']>[0]) => {
    void engine.setGround(patch);
    tick((n) => n + 1);
  };
  const ground = spec.ground.toLowerCase();
  const named = GROUNDS.find((g) => g.hex.toLowerCase() === ground);

  return (
    <div className="ground-settings" data-testid="canvas-settings">
      <h4 className="head">
        Canvas <span>{SUBSTRATE_NAMES[spec.substratePreset]}</span>
      </h4>
      <div className="tex-row" role="radiogroup" aria-label="Canvas texture">
        {SCANNED.map((t) => (
          <button
            key={t.id}
            className="tex-chip"
            role="radio"
            aria-checked={spec.substratePreset === t.id}
            aria-pressed={spec.substratePreset === t.id}
            aria-label={t.name}
            title={t.name}
            data-testid={`texture-${t.id}`}
            style={{ '--g': spec.ground } as React.CSSProperties}
            onClick={() => set({ substratePreset: t.id })}
          >
            <ScanArt id={t.id} />
          </button>
        ))}
      </div>

      <h4 className="head">
        Ground <span>{named?.name ?? 'Custom'}</span>
      </h4>
      <div className="ground-grid" role="radiogroup" aria-label="Ground colour">
        {GROUNDS.map((g) => (
          <button
            key={g.hex}
            className="ground"
            role="radio"
            aria-checked={g === named}
            aria-pressed={g === named}
            aria-label={g.name}
            title={g.name}
            style={{ background: g.hex }}
            onClick={() => set({ ground: g.hex })}
          />
        ))}
        <label
          className="ground custom"
          aria-pressed={!named}
          title="Any colour"
          style={!named ? { background: spec.ground } : undefined}
        >
          <input
            type="color"
            value={spec.ground}
            aria-label="Custom ground colour"
            onChange={(e) => set({ ground: e.target.value })}
          />
        </label>
      </div>
    </div>
  );
}
