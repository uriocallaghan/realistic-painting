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
  onMenu: () => void;
}) {
  return (
    <div className="topbar" data-testid="topbar">
      <div className="group">
        <button
          className="btn"
          onClick={p.onMenu}
          aria-label="Menu"
          aria-pressed={p.menuOpen}
          data-testid="menu-button"
        >
          <Icons.menu />
        </button>
        <div className="title">
          <b>{p.title}</b> · {p.strokes} {p.strokes === 1 ? 'stroke' : 'strokes'}
        </div>
      </div>
      <div className="group">
        <button
          className="btn"
          onClick={p.onUndo}
          disabled={!p.canUndo}
          aria-label="Undo"
          data-testid="undo"
        >
          <Icons.undo />
        </button>
        <button
          className="btn"
          onClick={p.onRedo}
          disabled={!p.canRedo}
          aria-label="Redo"
          data-testid="redo"
        >
          <Icons.redo />
        </button>
        <button className="btn" onClick={p.onFit} aria-label="Fit canvas to screen">
          <Icons.fit />
        </button>
        <button className="btn" onClick={p.onExport} aria-label="Export PNG" data-testid="export">
          <Icons.export />
        </button>
      </div>
    </div>
  );
}
