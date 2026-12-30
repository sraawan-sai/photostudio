/** File › Export As… and the "Save changes?" question before a document with unsaved work closes (Phase 9). */
import { useState } from 'react';
import { getDocument } from '@engine/index';
import { activeDocument } from '../../store/documentStore';
import { useDialogs } from '../../store/dialogStore';
import { EXPORT_FORMATS, exportAs, answerUnsaved, type ExportFormat } from '../../app/fileCommands';
import { Modal } from './Dialogs';

const hex = (c: { r: number; g: number; b: number }) => `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const fromHex = (h: string) => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) });

/** Remembered between exports in one session. */
let last: { format: ExportFormat; quality: number; scale: number; matte: string } = { format: 'jpg', quality: 90, scale: 100, matte: '#ffffff' };

export function ExportAsDialog({ onClose }: { onClose: () => void }) {
  const doc = activeDocument()!;
  const [format, setFormat] = useState<ExportFormat>(last.format);
  const [quality, setQuality] = useState(last.quality);
  const [scale, setScale] = useState(last.scale);
  const [matte, setMatte] = useState(last.matte);
  const [busy, setBusy] = useState(false);
  const info = EXPORT_FORMATS.find((f) => f.id === format)!;
  const w = Math.max(1, Math.round((doc.width * scale) / 100)), h = Math.max(1, Math.round((doc.height * scale) / 100));
  const mm = (px: number) => ((px / doc.resolution) * 25.4).toFixed(1);
  const okScale = scale >= 1 && scale <= 1000;
  const run = async () => {
    last = { format, quality, scale, matte };
    setBusy(true);
    const done = await exportAs({ format, quality: quality / 100, scale, matte: fromHex(matte) });
    setBusy(false);
    if (done) onClose();
  };
  return (
    <Modal title="Export As" onClose={onClose} width={440} testId="export-dialog"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !okScale} onClick={() => void run()} data-testid="dialog-ok">{busy ? 'Exporting…' : 'Export…'}</button></>}>
      <div className="form-grid">
        <label>Format</label>
        <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} data-testid="export-format">
          {EXPORT_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
        {info.quality && <>
          <label>Quality</label>
          <div className="prow" style={{ margin: 0 }}>
            <input type="range" min={1} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
            <input type="number" min={1} max={100} value={quality} style={{ width: 56 }} onChange={(e) => setQuality(Math.max(1, Math.min(100, Number(e.target.value))))} data-testid="export-quality" />
          </div>
        </>}
        {format !== 'psd' && <>
          <label>Size</label>
          <div className="prow" style={{ margin: 0 }}>
            <input type="number" min={1} max={1000} value={scale} style={{ width: 64 }} onChange={(e) => setScale(Number(e.target.value))} data-testid="export-scale" /> %
            <span className="muted small" style={{ marginLeft: 8 }}>{w} × {h} px</span>
          </div>
        </>}
        {!info.alpha && <>
          <label>Matte</label>
          <div className="prow" style={{ margin: 0 }}>
            <input type="color" value={matte} onChange={(e) => setMatte(e.target.value)} />
            <span className="muted small">behind transparent areas</span>
          </div>
        </>}
      </div>
      <p className="muted small">{info.note}</p>
      {format !== 'psd' && <p className="muted small">Prints at {mm(doc.width)} × {mm(doc.height)} mm ({doc.resolution} ppi{scale !== 100 ? `, ${Math.round(doc.resolution * scale) / 100} ppi after resizing` : ''}).</p>}
      <p className="muted small">To keep every layer for later editing, use File › Save (.pstudio).</p>
    </Modal>
  );
}

export function UnsavedDialog() {
  const ask = useDialogs((s) => s.unsaved);
  if (!ask) return null;
  const doc = getDocument(ask.docId);
  const name = doc?.name ?? 'this document';
  return (
    <Modal title="Save changes?" onClose={() => void answerUnsaved('cancel')} width={420} testId="unsaved-dialog"
      footer={<>
        <button className="btn" onClick={() => void answerUnsaved('discard')} data-testid="unsaved-discard">Don't Save</button>
        <button className="btn" onClick={() => void answerUnsaved('cancel')} data-testid="unsaved-cancel">Cancel</button>
        <button className="btn primary" autoFocus onClick={() => void answerUnsaved('save')} data-testid="unsaved-save">Save</button>
      </>}>
      <p style={{ margin: 0 }}>Save the changes to “{name}” before closing?</p>
      <p className="muted small">Save keeps every layer in a PhotoStudio document (.pstudio). Don't Save loses the changes.</p>
    </Modal>
  );
}
