/** One row of the cheat sheet: how many fingers, tap or drag, and what it does. */
function Row(p: { fingers: number; tap?: boolean; title: string; sub: string }) {
  return (
    <li>
      <span className="fingers" aria-hidden="true" data-tap={p.tap ? 'true' : undefined}>
        {Array.from({ length: p.fingers }, (_, i) => (
          <i key={i} />
        ))}
      </span>
      <span className="what">
        <b>{p.title}</b>
        <span>{p.sub}</span>
      </span>
    </li>
  );
}

/**
 * The touch gestures, once, the first time the studio opens on a touch device
 * (and again from the menu). Dismissed by the button, by the first
 * two-finger gesture or by painting.
 */
export function GestureHint(p: { fingerPaints: boolean; onDismiss: () => void }) {
  return (
    <div className="hint-card glass" role="dialog" aria-label="Gestures" data-testid="gesture-hint">
      <ul>
        {p.fingerPaints ? (
          <Row fingers={1} title="Paint" sub="Drag with one finger" />
        ) : (
          <Row fingers={1} title="Move the canvas" sub="Drag with one finger" />
        )}
        <Row fingers={2} title="Move, zoom, rotate" sub="Two fingers" />
        <Row fingers={2} tap title="Undo" sub="Tap with two fingers" />
        <Row fingers={3} tap title="Redo" sub="Tap with three fingers" />
      </ul>
      <button className="btn primary" onClick={p.onDismiss} data-testid="gesture-hint-ok">
        Got it
      </button>
    </div>
  );
}
