/**
 * Print preview: shows the exact raster that is exported/printed (same renderer),
 * with page and frame dimensions, and prints it at true physical size.
 */
import { useEffect, useMemo, useState } from 'react';
import { frameRects, pageSizeMm, fmtMm } from '@engine/index';
import { usePrint } from '../../store/printStore';
import { renderPage } from '../../app/printRender';

export function PrintPreview({ onClose }: { onClose(): void }) {
  const l = usePrint((s) => s.layout);
  const [actual, setActual] = useState(false);
  const [showFrames, setShowFrames] = useState(false);
  const pg = pageSizeMm(l);
  const url = useMemo(() => renderPage(l, Math.min(l.dpi, 150)).toDataURL('image/png'), [l]);
  const rects = frameRects(l);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);

  const print = () => {
    // full-resolution raster, sized in physical mm on a zero-margin page
    const src = renderPage(l, l.dpi).toDataURL('image/png');
    const sheet = document.createElement('div');
    sheet.id = 'print-sheet';
    const img = document.createElement('img');
    img.src = src;
    img.style.width = `${pg.w}mm`; img.style.height = `${pg.h}mm`;
    sheet.appendChild(img);
    const style = document.createElement('style');
    style.id = 'print-page-style';
    style.textContent = `@page { size: ${pg.w}mm ${pg.h}mm; margin: 0 }`;
    document.head.appendChild(style);
    document.body.appendChild(sheet);
    document.body.classList.add('printing');
    const cleanup = () => { document.body.classList.remove('printing'); sheet.remove(); style.remove(); window.removeEventListener('afterprint', cleanup); };
    window.addEventListener('afterprint', cleanup);
    img.onload = () => { window.print(); setTimeout(cleanup, 1000); };
  };

  const h = 'calc(88vh - 180px)';
  const bodyH = 'calc(88vh - 150px)';
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal" style={{ width: actual ? '92vw' : 'auto', maxWidth: '92vw' }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Print Preview" data-testid="print-preview">
        <header>Print Preview — {l.paper} {l.orientation}, {fmtMm(pg.w)} × {fmtMm(pg.h)} mm, {l.dpi} DPI</header>
        <div className="mbody" style={{ background: 'var(--bg-pasteboard)', display: 'flex', justifyContent: 'center', alignItems: actual ? 'flex-start' : 'center', overflow: 'auto', maxHeight: bodyH }}>
          <div style={{ position: 'relative', boxShadow: '0 4px 18px rgba(0,0,0,.5)', lineHeight: 0 }}>
            <img src={url} alt="Print preview" data-testid="preview-image"
              style={actual ? { width: `${pg.w}mm`, height: `${pg.h}mm` } : { height: h, aspectRatio: `${pg.w} / ${pg.h}` }} />
            {showFrames && rects.map((r, i) => (
              <div key={i} style={{ position: 'absolute', left: `${(r.x / pg.w) * 100}%`, top: `${(r.y / pg.h) * 100}%`, width: `${(r.w / pg.w) * 100}%`, height: `${(r.h / pg.h) * 100}%`, outline: '1px dashed #00c8ff', outlineOffset: -1, lineHeight: 1.2 }}>
                <span style={{ background: 'rgba(0,0,0,.6)', color: '#fff', fontSize: 11, padding: '1px 5px' }}>{fmtMm(r.w)} × {fmtMm(r.h)} mm</span>
              </div>
            ))}
          </div>
        </div>
        <footer>
          <label style={{ display: 'flex', alignItems: 'center', marginRight: 10 }}><input type="checkbox" checked={showFrames} onChange={(e) => setShowFrames(e.target.checked)} />Show frame outlines (not printed)</label>
          <label style={{ display: 'flex', alignItems: 'center', marginRight: 'auto' }} title="Uses the CSS millimetre (96 px/in); physical accuracy depends on your display"><input type="checkbox" checked={actual} onChange={(e) => setActual(e.target.checked)} />Actual size on screen</label>
          <span className="muted small">Printer: set scaling to 100% / “Actual size”, borderless if available.</span>
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn primary" onClick={print} data-testid="print-btn">Print…</button>
        </footer>
      </div>
    </div>
  );
}
