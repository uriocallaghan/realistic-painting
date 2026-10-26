import { Icons } from './icons';

export function TopBar(p: {
  title: string;
  strokes: number;
  canUndo: boolean;
  canRedo: boolean;
  menuOpen: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFit: () => void;
  onExport: () => void;
  onDry: () => void;
  onMenu: () => void;
  lightOpen: boolean;
  onLight: () => void;
}) {
  return (
    <div className="topbar" data-testid="topbar">
      <div className="group glass">
        <button
          className="logo"
          onClick={p.onMenu}
          aria-label="Menu"
          aria-pressed={p.menuOpen}
          data-testid="menu-button"
        >
          <Icons.mark />
        </button>
        <button className="title" onClick={p.onMenu} aria-label="Paintings and settings">
          <b>{p.title}</b>
          <span>
            {p.strokes} {p.strokes === 1 ? 'stroke' : 'strokes'}
          </span>
        </button>
      </div>
      <div className="group glass">
        <button
          className="btn icon"
          onClick={p.onDry}
          aria-label="Let the paint dry"
          title="Let the paint dry (a day passes)"
          data-testid="dry"
        >
          <Icons.dry />
        </button>
        <span className="divider hide-phone" />
        <button
          className="btn icon"
          onClick={p.onUndo}
          disabled={!p.canUndo}
          aria-label="Undo"
          data-testid="undo"
        >
          <Icons.undo />
        </button>
        <button
          className="btn icon"
          onClick={p.onRedo}
          disabled={!p.canRedo}
          aria-label="Redo"
          data-testid="redo"
        >
          <Icons.redo />
        </button>
        <span className="divider hide-phone" />
        <button className="btn icon hide-phone" onClick={p.onFit} aria-label="Fit canvas to screen">
          <Icons.fit />
        </button>
        <button
          className="btn icon"
          onClick={p.onExport}
          aria-label="Export PNG"
          data-testid="export"
        >
          <Icons.export />
        </button>
        <span className="divider" />
        <button
          className="btn icon"
          onClick={p.onLight}
          aria-pressed={p.lightOpen}
          aria-label="Canvas and light"
          title="Canvas & light: texture, ground, lamp, relief"
          data-testid="surface-button"
        >
          <Icons.surface />
        </button>
      </div>
    </div>
  );
}
