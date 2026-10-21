import { useEffect, useState } from 'react';
import type { DocumentSummary, Engine, Persistence } from '@linseed/engine';

export function Menu(p: {
  engine: Engine;
  persistence: Persistence | null;
  fingerPaints: boolean;
  setFingerPaints: (v: boolean) => void;
  lab: boolean;
  toggleLab: () => void;
  onNew: () => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  useEffect(() => {
    void p.persistence?.listDocuments().then(setDocs);
  }, [p.persistence]);
  const a = p.engine.caps.adapter;
  return (
    <div className="sheet" data-testid="menu">
      <button className="menu-item" onClick={p.onNew}>
        <span>New painting</span>
        <span className="sub">2048 × 2048 · linen</span>
      </button>
      <button className="menu-item" onClick={() => p.setFingerPaints(!p.fingerPaints)}>
        <span>Finger painting</span>
        <span className="toggle" data-on={p.fingerPaints} />
      </button>
      <button className="menu-item" onClick={p.toggleLab} data-testid="lab-toggle">
        <span>Physical Paint Lab</span>
        <span className="toggle" data-on={p.lab} />
      </button>
      {docs.length > 1 && (
        <>
          <h4>Paintings</h4>
          <div className="doclist">
            {docs.map((d) => (
              <button
                key={d.id}
                className="menu-item"
                onClick={() => p.onOpen(d.id)}
                disabled={d.id === p.engine.doc.id}
              >
                <span>{d.title}</span>
                <span className="sub">
                  {d.strokes} strokes · {new Date(d.modifiedAt).toLocaleDateString()}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <h4>About</h4>
      <div
        className="menu-item"
        style={{
          cursor: 'default',
          height: 'auto',
          padding: '6px 10px 10px',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: 2,
        }}
      >
        <span>Linseed {__APP_VERSION__}</span>
        <span className="sub">
          {a.vendor || 'gpu'} {a.architecture} · {p.engine.pigmentModel.label}
        </span>
        <span className="sub">Physical oil paint simulation · WebGPU</span>
      </div>
    </div>
  );
}
