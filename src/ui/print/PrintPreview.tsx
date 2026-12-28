/**
 * Print preview: shows the exact raster that is exported/printed (same renderer),
 * with page and frame dimensions, and prints it at true physical size.
 *
 * Two sources: the A4 Print Layout (PrintPreview) and the document open in the editor
 * (DocPrintPreview: at its own physical size from its resolution, or fitted on an A4 page).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { frameRects, pageSizeMm, fmtMm, type PSDocument } from '@engine/index';
import { usePrint } from '../../store/printStore';
import { renderPage, exportPdfBytes, pdfFromCanvas } from '../../app/printRender';
import { desktop, type PrinterEntry } from '../../app/platform';


/** Browser build (dev / tests): print the raster on a zero-margin page with window.print(). */
function printCanvas(c: HTMLCanvasElement, wMm: number, hMm: number): void {
  const sheet = document.createElement('div');
  sheet.id = 'print-sheet';
  const img = document.createElement('img');
  img.src = c.toDataURL('image/png');
  img.style.width = `${wMm}mm`; img.style.height = `${hMm}mm`;
  sheet.appendChild(img);
  const style = document.createElement('style');
  style.id = 'print-page-style';
  style.textContent = `@page { size: ${wMm}mm ${hMm}mm; margin: 0 }`;
  document.head.appendChild(style);
  document.body.appendChild(sheet);
  document.body.classList.add('printing');
  const cleanup = () => { document.body.classList.remove('printing'); sheet.remove(); style.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  img.onload = () => { window.print(); setTimeout(cleanup, 1000); };
}

const pngBytes = async (c: HTMLCanvasElement): Promise<Uint8Array> => {
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('could not encode the page (too large?)');
  return new Uint8Array(await blob.arrayBuffer());
};

/** The printer the list starts on: the Windows default, else the first paper printer. */
export function pickPrinter(list: PrinterEntry[]): string {
  return (list.find((p) => p.isDefault) ?? list.find((p) => !p.isVirtual) ?? list[0])?.name ?? '';
}

interface Page { canvas: HTMLCanvasElement; w: number; h: number }

function PrintSheet({ title, name, wMm, hMm, url, overlay, options, getPage, makePdf, onClose }: {
  title: string; name: string; wMm: number; hMm: number; url: string; overlay?: ReactNode; options?: ReactNode;
  /** the page at full print resolution */
  getPage(): Page;
  makePdf(): Promise<Uint8Array>;
  onClose(): void;
}) {
  const [actual, setActual] = useState(false);
  const [busy, setBusy] = useState<'' | 'print' | 'pdf'>('');
  const [note, setNote] = useState('');
  const [printers, setPrinters] = useState<PrinterEntry[] | null>(null);
  const [printer, setPrinter] = useState('');
  const [copies, setCopies] = useState(1);
  const direct = !!desktop?.printImage && !!desktop.listPrinters;

  useEffect(() => {
    if (!direct) return;
    let live = true;
    desktop!.listPrinters!().then((list) => { if (live) { setPrinters(list); setPrinter(pickPrinter(list)); } }, () => { if (live) setPrinters([]); });
    return () => { live = false; };
  }, [direct]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);

  const run = async (kind: 'print' | 'pdf') => {
    setBusy(kind); setNote('');
    await new Promise((r) => setTimeout(r, 30)); // let the button show its busy label first
    try {
      if (kind === 'print') {
        if (!direct) { const p = getPage(); printCanvas(p.canvas, p.w, p.h); return; }
        const p = getPage();
        const err = await desktop!.printImage!({ png: await pngBytes(p.canvas), widthMm: p.w, heightMm: p.h, deviceName: printer, copies });
        const shown = printers?.find((x) => x.name === printer)?.displayName ?? printer;
        setNote(err ? `Could not print on ${shown}: ${err}` : `Sent ${copies > 1 ? `${copies} copies` : 'the page'} to ${shown}.`);
      } else {
        const err = await desktop!.openPdfForPrint!(name, await makePdf());
        setNote(err ? `Could not open the PDF: ${err}` : 'Opened as PDF in your PDF viewer.');
      }
    } catch (e) { setNote(`Print failed: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setBusy(''); }
  };

  const sel = printers?.find((p) => p.name === printer);
  const onlyVirtual = !!printers && printers.length > 0 && printers.every((p) => p.isVirtual);
  const hint = !direct ? 'Printer: set scaling to 100% / “Actual size”, borderless if available.'
    : printers === null ? 'Looking for printers…'
    : printers.length === 0 ? 'No printers are installed. Add one in Windows Settings › Bluetooth & devices › Printers & scanners.'
    : onlyVirtual ? 'Only file printers (PDF/XPS/OneNote) are installed — no paper printer. Connect your printer and add it in Windows Settings › Printers & scanners.'
    : sel?.isVirtual ? `${sel.displayName} saves a file instead of printing on paper.`
    : `Prints at exact size (${fmtMm(wMm)} × ${fmtMm(hMm)} mm), no margins.`;

  const h = 'calc(88vh - 220px)';
  const bodyH = 'calc(88vh - 190px)';
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal" style={{ width: actual ? '92vw' : 'auto', maxWidth: '92vw' }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Print Preview" data-testid="print-preview">
        <header>{title}</header>
        <div className="mbody" style={{ background: 'var(--bg-pasteboard)', display: 'flex', justifyContent: 'center', alignItems: actual ? 'flex-start' : 'center', overflow: 'auto', maxHeight: bodyH }}>
          <div style={{ position: 'relative', boxShadow: '0 4px 18px rgba(0,0,0,.5)', lineHeight: 0 }}>
            <img src={url} alt="Print preview" data-testid="preview-image"
              style={actual ? { width: `${wMm}mm`, height: `${hMm}mm` } : { height: h, aspectRatio: `${wMm} / ${hMm}` }} />
            {overlay}
          </div>
        </div>
        {direct && (
          <div className="print-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>Printer
              <select value={printer} onChange={(e) => setPrinter(e.target.value)} disabled={!printers?.length} data-testid="printer-select" style={{ minWidth: 240 }}>
                {printers === null && <option value="">Looking for printers…</option>}
                {printers?.length === 0 && <option value="">No printers installed</option>}
                {printers?.map((p) => <option key={p.name} value={p.name}>{p.displayName}{p.isDefault ? ' (default)' : ''}{p.isVirtual ? ' — saves a file' : ''}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>Copies
              <input type="number" min={1} max={99} value={copies} style={{ width: 52 }} data-testid="print-copies"
                onChange={(e) => setCopies(Math.max(1, Math.min(99, Math.round(Number(e.target.value)) || 1)))} />
            </label>
            <span className="muted small" data-testid="print-note" style={{ flex: 1, minWidth: 200 }}>{note || hint}</span>
          </div>
        )}
        <footer>
          {options}
          <label style={{ display: 'flex', alignItems: 'center', marginRight: 'auto' }} title="Uses the CSS millimetre (96 px/in); physical accuracy depends on your display"><input type="checkbox" checked={actual} onChange={(e) => setActual(e.target.checked)} />Actual size on screen</label>
          {!direct && <span className="muted small" data-testid="print-note">{note || hint}</span>}
          <button className="btn" onClick={onClose}>Close</button>
          {desktop?.openPdfForPrint && <button className="btn" onClick={() => void run('pdf')} disabled={!!busy} data-testid="print-pdf-btn" title="Open the page as an exact-size PDF in your PDF viewer">{busy === 'pdf' ? 'Preparing PDF…' : 'Open as PDF'}</button>}
          <button className="btn primary" onClick={() => void run('print')} disabled={!!busy || (direct && !printer)} data-testid="print-btn">{busy === 'print' ? 'Printing…' : 'Print'}</button>
        </footer>
      </div>
    </div>
  );
}
/** Preview of the A4 Print Layout. */
export function PrintPreview({ onClose }: { onClose(): void }) {
  const l = usePrint((s) => s.layout);
  const [showFrames, setShowFrames] = useState(false);
  const pg = pageSizeMm(l);
  const url = useMemo(() => renderPage(l, Math.min(l.dpi, 150)).toDataURL('image/png'), [l]);
  const rects = frameRects(l);
  return (
    <PrintSheet title={`Print Preview — ${l.paper} ${l.orientation}, ${fmtMm(pg.w)} × ${fmtMm(pg.h)} mm, ${l.dpi} DPI`}
      name={`Print layout ${l.paper}`} wMm={pg.w} hMm={pg.h} url={url} onClose={onClose}
      getPage={() => ({ canvas: renderPage(l, l.dpi), w: pg.w, h: pg.h })}
      makePdf={() => exportPdfBytes(l, 'PhotoStudio print layout')}
      options={<label style={{ display: 'flex', alignItems: 'center', marginRight: 10 }}><input type="checkbox" checked={showFrames} onChange={(e) => setShowFrames(e.target.checked)} />Show frame outlines (not printed)</label>}
      overlay={showFrames && rects.map((r, i) => (
        <div key={i} style={{ position: 'absolute', left: `${(r.x / pg.w) * 100}%`, top: `${(r.y / pg.h) * 100}%`, width: `${(r.w / pg.w) * 100}%`, height: `${(r.h / pg.h) * 100}%`, outline: '1px dashed #00c8ff', outlineOffset: -1, lineHeight: 1.2 }}>
          <span style={{ background: 'rgba(0,0,0,.6)', color: '#fff', fontSize: 11, padding: '1px 5px' }}>{fmtMm(r.w)} × {fmtMm(r.h)} mm</span>
        </div>
      ))} />
  );
}

const A4 = { w: 210, h: 297 };
type DocFit = 'document' | 'a4';

/** Physical size of a document in mm, from its pixel size and resolution. */
export function docSizeMm(d: Pick<PSDocument, 'width' | 'height' | 'resolution'>): { w: number; h: number } {
  const ppi = d.resolution > 0 ? d.resolution : 72;
  let w = (d.width / ppi) * 25.4, h = (d.height / ppi) * 25.4;
  // pixel rounding leaves an A4 document at e.g. 209.97 × 297.01 mm: print it on exact A4 paper
  const near = (x: number, y: number) => Math.abs(x - y) < 1;
  if (near(w, A4.w) && near(h, A4.h)) { w = A4.w; h = A4.h; } else if (near(w, A4.h) && near(h, A4.w)) { w = A4.h; h = A4.w; }
  return { w, h };
}

/** The document at its own size if it fits on A4 (either way round, 1 mm slack), else fitted on A4. */
export function defaultDocFit(d: Pick<PSDocument, 'width' | 'height' | 'resolution'>): DocFit {
  const s = docSizeMm(d), lo = Math.min(s.w, s.h), hi = Math.max(s.w, s.h);
  return lo <= A4.w + 1 && hi <= A4.h + 1 ? 'document' : 'a4';
}

function docCanvas(d: PSDocument): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = d.width; c.height = d.height;
  c.getContext('2d')!.putImageData(new ImageData(d.composite().slice() as Uint8ClampedArray<ArrayBuffer>, d.width, d.height), 0, 0);
  return c;
}

/** The document fitted (centred, aspect kept) on a white A4 page turned to match it, at `dpi`. */
function fitOnA4(src: HTMLCanvasElement, dpi: number): { canvas: HTMLCanvasElement; w: number; h: number } {
  const land = src.width > src.height;
  const w = land ? A4.h : A4.w, h = land ? A4.w : A4.h;
  const c = document.createElement('canvas');
  c.width = Math.round((w / 25.4) * dpi); c.height = Math.round((h / 25.4) * dpi);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  const k = Math.min(c.width / src.width, c.height / src.height);
  const dw = src.width * k, dh = src.height * k;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
  return { canvas: c, w, h };
}

/** Preview and print the document open in the editor. */
export function DocPrintPreview({ doc, onClose }: { doc: PSDocument; onClose(): void }) {
  const [fit, setFit] = useState<DocFit>(() => defaultDocFit(doc));
  const full = useMemo(() => docCanvas(doc), [doc]);
  const page = useMemo(() => {
    if (fit === 'document') { const s = docSizeMm(doc); return { canvas: full, w: s.w, h: s.h }; }
    return fitOnA4(full, 150);
  }, [fit, full, doc]);
  const url = useMemo(() => {
    // the on-screen preview needs no more than ~1600 px on the long side
    const c = page.canvas, k = Math.min(1, 1600 / Math.max(c.width, c.height));
    if (k === 1) return c.toDataURL('image/png');
    const s = document.createElement('canvas');
    s.width = Math.round(c.width * k); s.height = Math.round(c.height * k);
    const ctx = s.getContext('2d')!; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(c, 0, 0, s.width, s.height);
    return s.toDataURL('image/png');
  }, [page]);
  const size = docSizeMm(doc);
  return (
    <PrintSheet title={`Print — ${doc.name}, ${fmtMm(page.w)} × ${fmtMm(page.h)} mm${fit === 'document' ? `, ${doc.resolution} ppi` : ' (fitted on A4)'}`}
      name={doc.name} wMm={page.w} hMm={page.h} url={url} onClose={onClose}
      getPage={() => (fit === 'document' ? page : fitOnA4(full, 300))}
      makePdf={() => { const p = fit === 'document' ? page : fitOnA4(full, 300); return pdfFromCanvas(p.canvas, p.w, p.h, doc.name); }}
      options={(
        <div className="seg" style={{ marginRight: 10 }} title="Paper size">
          <button className={fit === 'document' ? 'on' : ''} onClick={() => setFit('document')} data-testid="print-fit-document">Document size ({fmtMm(size.w)} × {fmtMm(size.h)} mm)</button>
          <button className={fit === 'a4' ? 'on' : ''} onClick={() => setFit('a4')} data-testid="print-fit-a4">Fit on A4</button>
        </div>
      )} />
  );
}