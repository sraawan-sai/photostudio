import { useEffect, useState } from 'react';
import { X, FolderOpen, FilePlus, Printer } from 'lucide-react';
import { usePrint } from '../../store/printStore';
import { getDocument, getViewport, pxToUnit, formatUnit } from '@engine/index';
import { useDocuments } from '../../store/documentStore';
import { useView } from '../../store/viewStore';
import { useInfo } from '../../store/infoStore';
import { useDialogs } from '../../store/dialogStore';
import { CanvasView } from './CanvasView';
import { DOC_PRESETS } from '../presets';
import { openImages } from '../../app/commands';
import { requestClose } from '../../app/fileCommands';
import { desktop } from '../../app/platform';

function StatusBar({ docId }: { docId: string }) {
  useView((s) => s.tick);
  useDocuments((s) => s.rev);
  const msg = useInfo((s) => s.message);
  const units = useView((s) => s.units);
  const doc = getDocument(docId), vp = getViewport(docId);
  const [draft, setDraft] = useState<string | null>(null);
  if (!doc || !vp) return null;
  const pct = Math.round(vp.zoom * 10000) / 100;
  const commit = () => {
    const v = parseFloat(draft ?? '');
    if (Number.isFinite(v) && v > 0) { vp.zoomAt({ x: vp.viewWidth / 2, y: vp.viewHeight / 2 }, v / 100); useView.getState().redraw(); }
    setDraft(null);
  };
  const u = (px: number) => formatUnit(pxToUnit(px, units, doc.resolution), units);
  return (
    <div className="statusbar" data-testid="statusbar">
      <input type="text" value={draft ?? `${pct}%`} onFocus={() => setDraft(String(pct))} onChange={(e) => setDraft(e.target.value)}
        onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }} aria-label="Zoom level" />
      <span>{u(doc.width)} {units} × {u(doc.height)} {units} ({doc.resolution} ppi)</span>
      <span>{doc.colorMode}/{doc.bitDepth}</span>
      <span>Doc: {(doc.memoryBytes() / 1048576).toFixed(1)}M</span>
      {vp.rotation !== 0 && <span>Rotated {Math.round(vp.rotation)}°</span>}
      <span className="msg">{msg}</span>
    </div>
  );
}

function Home() {
  const show = useDialogs((s) => s.show);
  return (
    <div className="home">
      <div className="home-card">
        <h1>Welcome to PhotoStudio</h1>
        <div className="muted">Create a new document or open an image to get started.</div>
        <div className="actions">
          <button className="btn primary" onClick={() => show('new')} data-testid="home-new"><FilePlus size={13} style={{ verticalAlign: -2 }} /> New file</button>
          <button className="btn" onClick={() => openImages(false)}><FolderOpen size={13} style={{ verticalAlign: -2 }} /> Open…</button>
          <button className="btn" onClick={() => usePrint.getState().setMode('print')} data-testid="home-print"><Printer size={13} style={{ verticalAlign: -2 }} /> A4 Print Layout</button>
        </div>
        <div className="plabel" style={{ marginBottom: 8 }}>Quick start</div>
        <div className="preset-grid">
          {DOC_PRESETS.slice(0, 8).map((p) => {
            const ar = p.spec.width / p.spec.height;
            return (
              <div key={p.name} className="preset-card" data-preset={p.name}
                onClick={() => {
                  useDocuments.getState().createDocument({ name: `Untitled-${useDocuments.getState().docs.length + 1}`, colorMode: 'RGB', bitDepth: 8, background: 'white', ...p.spec });
                }}>
                <div className="shape" style={{ width: ar >= 1 ? 54 : 54 * ar, height: ar >= 1 ? 54 / ar : 54 }} />
                <div className="pn">{p.name}</div>
                <div className="small muted">{p.unitsLabel}</div>
              </div>
            );
          })}
        </div>
        {!desktop && <div className="note">Running in a browser window. Native file dialogs are used when launched as the desktop app.</div>}
      </div>
    </div>
  );
}

export function DocumentArea() {
  const { docs, activeId, setActive } = useDocuments();
  useView((s) => s.tick);
  useDocuments((s) => s.rev);
  const doc = getDocument(activeId);
  const vp = getViewport(activeId);

  useEffect(() => {
    const title = doc ? `${doc.name}${doc.dirty ? '*' : ''} @ ${Math.round((vp?.zoom ?? 1) * 100)}% — PhotoStudio` : 'PhotoStudio';
    document.title = title;
    desktop?.setTitle(title);
  });

  return (
    <div className="docarea">
      {docs.length > 0 && (
        <div className="doctabs" role="tablist">
          {docs.map((d) => {
            const dv = getViewport(d.id);
            return (
              <div key={d.id} className={`doctab${d.id === activeId ? ' on' : ''}`} onMouseDown={(e) => { if (e.button === 1) requestClose(d.id); else setActive(d.id); }} role="tab" data-doc-tab={d.name}>
                <span className="tname">{d.name}{d.dirty ? '*' : ''} @ {Math.round((dv?.zoom ?? 1) * 100)}% (RGB/8)</span>
                <button className="icon-btn" title="Close" onMouseDown={(e) => e.stopPropagation()} onClick={() => requestClose(d.id)}><X size={11} /></button>
              </div>
            );
          })}
        </div>
      )}
      {doc && vp ? (
        <>
          <CanvasView key={doc.id} doc={doc} vp={vp} />
          <StatusBar docId={doc.id} />
        </>
      ) : <Home />}
    </div>
  );
}
