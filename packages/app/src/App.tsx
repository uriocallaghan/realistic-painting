import { useEffect, useRef, useState } from 'react';
import { Engine, Persistence } from '@linseed/engine';
import { Compatibility } from './ui/Compatibility';
import { Studio } from './ui/Studio';
import { BootScreen } from './ui/BootScreen';

type Boot =
  | { state: 'booting' }
  | { state: 'unsupported' }
  | { state: 'error'; message: string }
  | { state: 'ready'; engine: Engine; persistence: Persistence | null };

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [boot, setBoot] = useState<Boot>(() =>
    Engine.isSupported() ? { state: 'booting' } : { state: 'unsupported' },
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !Engine.isSupported()) return;
    let cancelled = false;
    let engine: Engine | null = null;
    (async () => {
      try {
        if (!(await Engine.hasAdapter())) {
          if (!cancelled) setBoot({ state: 'unsupported' });
          return;
        }
        const persistence = Persistence.isSupported() ? await Persistence.open() : null;
        const lastId = persistence ? await persistence.getMeta<string>('lastDocId') : undefined;
        const document =
          lastId && persistence
            ? ((await persistence.loadDocument(lastId)) ?? undefined)
            : undefined;
        // Phones have less GPU memory headroom: halve the undo atlas there.
        const phone = Math.min(screen.width, screen.height) < 700;
        engine = await Engine.create({
          canvas,
          persistence,
          document,
          historyBudgetTiles: phone ? 512 : 1024,
          // Headless test harness: render into an offscreen texture (no swapchain).
          offscreen: new URLSearchParams(location.search).get('headless') === '1',
        });
        if (lastId && document && persistence) {
          const tiles = await persistence.loadTiles(lastId);
          if (tiles.length) await engine.loadDocument(lastId);
        }
        if (cancelled) {
          engine.destroy();
          return;
        }
        setBoot({ state: 'ready', engine, persistence });
      } catch (err) {
        console.error(err);
        if (!cancelled)
          setBoot({ state: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => {
      cancelled = true;
      engine?.destroy();
    };
  }, []);

  return (
    <div className="app" data-state={boot.state}>
      <canvas ref={canvasRef} className="surface" aria-label="Painting canvas" />
      {boot.state === 'booting' && <BootScreen />}
      {boot.state === 'unsupported' && <Compatibility reason="unsupported" />}
      {boot.state === 'error' && <Compatibility reason="error" message={boot.message} />}
      {boot.state === 'ready' && (
        <Studio engine={boot.engine} persistence={boot.persistence} canvasRef={canvasRef} />
      )}
    </div>
  );
}
