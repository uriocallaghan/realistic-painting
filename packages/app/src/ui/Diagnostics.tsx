import { useState } from 'react';
import type { Engine } from '@linseed/engine';

export function collectDiagnostics(
  engine: Engine | null,
  extra: Record<string, unknown> = {},
): string {
  const nav = navigator as Navigator & { gpu?: unknown; standalone?: boolean };
  const lines: string[] = [
    `Linseed ${__APP_VERSION__}`,
    `url: ${location.href}`,
    `ua: ${navigator.userAgent}`,
    `webgpu: ${nav.gpu ? 'present' : 'absent'} · standalone: ${nav.standalone === true || matchMedia('(display-mode: standalone)').matches}`,
    `screen: ${screen.width}×${screen.height} @${devicePixelRatio} · viewport ${innerWidth}×${innerHeight} · touch points ${navigator.maxTouchPoints}`,
  ];
  for (const [k, v] of Object.entries(extra))
    lines.push(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
  if (engine) {
    const a = engine.caps.adapter;
    lines.push(
      `adapter: ${a.vendor} ${a.architecture} ${a.description}${a.isFallback ? ' (fallback)' : ''}`,
    );
    lines.push(
      `features: timestamp-query ${engine.caps.timestampQuery}, shader-f16 ${engine.caps.shaderF16}`,
    );
    lines.push(`limits: ${JSON.stringify(engine.caps.limits)}`);
    lines.push(
      `document: ${engine.doc.canvas.width}×${engine.doc.canvas.height} · ${engine.doc.strokes.length} strokes · lost: ${engine.deviceLost ?? 'no'}`,
    );
    lines.push(
      `stats: fps ${engine.stats.fps}, frame ${engine.stats.frameMs.toFixed(2)} ms, gpu mem ${(engine.stats.gpuMemoryBytes / 1048576).toFixed(0)} MB`,
    );
    lines.push(
      `gpu events (${engine.diagnostics.events.length}, errors ${engine.diagnostics.errorCount}):`,
    );
    for (const e of engine.diagnostics.events)
      lines.push(`  [${e.kind}] ${new Date(e.time).toISOString().slice(11, 19)} ${e.message}`);
  }
  return lines.join('\n');
}

export function Diagnostics({
  engine,
  extra,
  onClose,
}: {
  engine: Engine | null;
  extra?: Record<string, unknown>;
  onClose?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const text = collectDiagnostics(engine, extra);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the text is selectable */
    }
  };
  return (
    <div className="diag" data-testid="diagnostics">
      <header>
        <h3>Diagnostics</h3>
        <div>
          <button className="btn label" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          {onClose && (
            <button className="btn label" onClick={onClose} aria-label="Close">
              Close
            </button>
          )}
        </div>
      </header>
      <pre>{text}</pre>
    </div>
  );
}
