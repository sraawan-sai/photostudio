import { useEffect, useRef, useState } from 'react';
import {
  AlignStartVertical, AlignCenterVertical, AlignEndVertical, AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal,
  Crosshair, ArrowLeftRight, FileDown, Save, ImageDown, Layers, Printer, Maximize, ZoomIn, ZoomOut, ArrowLeft, Ruler as RulerIcon, Link2, Unlink2,
} from 'lucide-react';
import {
  frameRects, framePxBoxes, imageRectInFrame, visibleRect, effectivePpi, pageSizeMm, pageSizePx, validateLayout, fmtMm, PAPER_SIZES,
  FRAME_COUNTS, gridOf, frameName, type Margins, type PaperName,
} from '@engine/index';
import { usePrint } from '../../store/printStore';
import { useInfo } from '../../store/infoStore';
import { useDialogs } from '../../store/dialogStore';
import { PageView, loadFilesIntoFrames, type PageViewHandle } from './PageView';
import { PrintPreview } from './PrintPreview';
import { exportPdfBytes, exportPngBytes, exportPrintPsdBytes } from '../../app/printRender';
import { saveBytes } from '../../app/platform';
import { saveLayoutAs } from '../../app/session';

const MM = ({ value, onCommit, testId, min = 0, max = 2000, disabled, title }: { value: number; onCommit(v: number): void; testId?: string; min?: number; max?: number; disabled?: boolean; title?: string }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = parseFloat(draft.replace(',', '.'));
    if (Number.isFinite(v) && v >= min && v <= max) onCommit(v);
    setDraft(null);
  };
  return (
    <span className="mm-input" title={title}>
      <input type="text" inputMode="decimal" value={draft ?? fmtMm(value)} disabled={disabled} data-testid={testId}
        onFocus={(e) => { setDraft(fmtMm(value)); e.target.select(); }} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setDraft(null); (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }} />
      <span>mm</span>
    </span>
  );
};

let exportDpi = 300;

async function doExport(kind: 'pdf' | 'png' | 'psd', dpi: number) {
  const l = usePrint.getState().layout;
  const errs = validateLayout(l);
  if (errs.length) { useDialogs.getState().showAlert('Layout problem', errs.join(' ')); return; }
  const tag = `${l.paper}-${l.orientation}`;
  const status = (m: string) => useInfo.getState().set({ message: m });
  try {
    status(`Rendering ${kind.toUpperCase()}…`);
    await new Promise((r) => setTimeout(r, 30));
    if (kind === 'pdf') {
      const bytes = await exportPdfBytes(l, `PhotoStudio ${tag}`);
      const saved = await saveBytes(`PhotoStudio-${tag}.pdf`, bytes, 'application/pdf');
      if (saved) status(`Exported ${saved} (${(bytes.length / 1048576).toFixed(1)} MB, ${l.dpi} DPI)`);
    } else if (kind === 'psd') {
      const bytes = await exportPrintPsdBytes(l, l.dpi);
      const px = pageSizePx(l, l.dpi);
      const n = l.frames.filter((f) => f.image).length;
      const saved = await saveBytes(`PhotoStudio-${tag}.psd`, bytes, 'image/vnd.adobe.photoshop');
      if (saved) status(`Exported ${saved} (${px.w} × ${px.h} px, ${l.dpi} DPI, ${n + 1} layers)`);
    } else {
      const bytes = await exportPngBytes(l, dpi);
      const px = pageSizePx(l, dpi);
      const saved = await saveBytes(`PhotoStudio-${tag}-${dpi}dpi.png`, bytes, 'image/png');
      if (saved) status(`Exported ${saved} (${px.w} × ${px.h} px, ${dpi} DPI)`);
    }
  } catch (e) {
    useDialogs.getState().showAlert('Export failed', (e as Error).message);
    status('');
  }
}

export function PrintBar({ view }: { view: React.RefObject<PageViewHandle> }) {
  usePrint((s) => s.tick);
  const l = usePrint((s) => s.layout);
  const [dpi, setDpi] = useState(exportDpi);
  const pg = pageSizeMm(l);
  return (
    <div className="optionsbar" data-testid="print-bar">
      <div className="tool-badge"><RulerIcon size={15} /> Print Layout</div>
      <span className="muted">{l.paper} {l.orientation} · {fmtMm(pg.w)} × {fmtMm(pg.h)} mm</span>
      <div className="vsep" />
      <button className="icon-btn" title="Zoom out" onClick={() => view.current?.zoomBy(1 / 1.25)}><ZoomOut size={15} /></button>
      <span className="muted" style={{ width: 44, textAlign: 'center' }}>{view.current ? Math.round((view.current.zoom() / (96 / 25.4)) * 100) : 100}%</span>
      <button className="icon-btn" title="Zoom in" onClick={() => view.current?.zoomBy(1.25)}><ZoomIn size={15} /></button>
      <button className="btn" onClick={() => view.current?.fit()}><Maximize size={12} style={{ verticalAlign: -2 }} /> Fit Page</button>
      <button className="btn" onClick={() => view.current?.actualSize()} title="100% = 96 CSS px per inch">Actual Size</button>
      <div className="vsep" />
      <button className="btn" onClick={() => void saveLayoutAs()} data-testid="save-layout" title="Keep this layout with its pictures so you can open it again (File › Open) and change it"><Save size={12} style={{ verticalAlign: -2 }} /> Save Layout</button>
      <button className="btn" onClick={() => usePrint.getState().setPreview(true)} data-testid="print-preview-btn"><Printer size={12} style={{ verticalAlign: -2 }} /> Print Preview</button>
      <button className="btn primary" onClick={() => doExport('pdf', l.dpi)} data-testid="export-pdf"><FileDown size={12} style={{ verticalAlign: -2 }} /> Export PDF ({l.dpi} DPI)</button>
      <button className="btn" onClick={() => doExport('psd', l.dpi)} data-testid="export-psd" title="Layered PSD to send or open in Photoshop: Paper + one layer per image, with guides. To change the layout later, use Save Layout."><Layers size={12} style={{ verticalAlign: -2 }} /> Export PSD</button>
      <button className="btn" onClick={() => doExport('png', dpi)} data-testid="export-png"><ImageDown size={12} style={{ verticalAlign: -2 }} /> Export PNG</button>
      <select value={dpi} onChange={(e) => { exportDpi = Number(e.target.value); setDpi(exportDpi); }} title="PNG resolution" data-testid="png-dpi">
        {[150, 300, 600].map((d) => <option key={d} value={d}>{d} DPI ({pageSizePx(l, d).w}×{pageSizePx(l, d).h})</option>)}
      </select>
      <div style={{ marginLeft: 'auto' }} />
      <button className="btn" onClick={() => usePrint.getState().setMode('edit')}><ArrowLeft size={12} style={{ verticalAlign: -2 }} /> Back to Editor</button>
    </div>
  );
}

function PageSettings() {
  const l = usePrint((s) => s.layout);
  const p = usePrint.getState();
  const [linked, setLinked] = useState(true);
  const m = l.margins;
  const setMargin = (k: keyof Margins, v: number) => p.patchLayout({ margins: linked ? { top: v, right: v, bottom: v, left: v } : { ...m, [k]: v } });
  const marginPreset = m.top === 0 && m.right === 0 && m.bottom === 0 && m.left === 0 ? 'none' : [m.top, m.right, m.bottom, m.left].every((x) => x === 8.55) ? '8.55' : 'custom';
  const errs = validateLayout(l);
  const rects = frameRects(l), boxes = framePxBoxes(l), pg = pageSizeMm(l), px = pageSizePx(l);
  // with no gap, neighbouring frames share their edges exactly (frameRects builds them from the same edge values)
  const touching = l.gap === 0;
  const grid = gridOf(l);
  return (
    <div className="print-side" data-testid="page-settings">
      <h4>Page</h4>
      <div className="prow"><label>Paper</label>
        <select value={l.paper} onChange={(e) => p.patchLayout({ paper: e.target.value as PaperName })}>
          {(Object.keys(PAPER_SIZES) as PaperName[]).map((k) => <option key={k} value={k}>{k} ({PAPER_SIZES[k].w} × {PAPER_SIZES[k].h} mm)</option>)}
        </select>
      </div>
      <div className="prow"><label>Orientation</label>
        <div className="seg">
          <button className={l.orientation === 'portrait' ? 'on' : ''} onClick={() => p.patchLayout({ orientation: 'portrait' })} data-testid="orient-portrait">Portrait</button>
          <button className={l.orientation === 'landscape' ? 'on' : ''} onClick={() => p.patchLayout({ orientation: 'landscape' })} data-testid="orient-landscape">Landscape</button>
        </div>
      </div>
      <h4>Images per page</h4>
      <div className="seg" style={{ marginBottom: 4 }} data-testid="frame-count">
        {FRAME_COUNTS.map((n) => (
          <button key={n} className={l.count === n ? 'on' : ''} onClick={() => p.patchLayout({ count: n })} data-testid={`count-${n}`}
            title={n === 2 ? 'Two halves' : `${n} equal frames`}>{n}</button>
        ))}
      </div>
      <div className="muted small" style={{ marginBottom: 8 }} data-testid="grid-shape">
        {grid.cols} column{grid.cols > 1 ? 's' : ''} × {grid.rows} row{grid.rows > 1 ? 's' : ''}{l.count > 2 ? ' · switch Orientation to swap rows and columns' : ''}
      </div>
      {l.count === 2 && <>
      <h4>Split into two halves</h4>
      <div className="split-pick">
        <button className={l.split === 'horizontal' ? 'on' : ''} onClick={() => p.patchLayout({ split: 'horizontal' })} data-testid="split-horizontal" title="Two horizontal sections, one above the other">
          <span className="ico h" />Top / Bottom
        </button>
        <button className={l.split === 'vertical' ? 'on' : ''} onClick={() => p.patchLayout({ split: 'vertical' })} data-testid="split-vertical" title="Two vertical sections, side by side">
          <span className="ico v" />Left / Right
        </button>
      </div>
      <div className="prow"><label>First half</label>
        <input type="number" min={5} max={95} step={0.1} value={Math.round(l.ratio * 1000) / 10} onChange={(e) => { const v = Number(e.target.value); if (v >= 5 && v <= 95) p.patchLayout({ ratio: v / 100 }); }} style={{ width: 64 }} />%
        <button className={`btn${l.ratio === 0.5 ? ' primary' : ''}`} onClick={() => p.patchLayout({ ratio: 0.5 })} data-testid="exact-5050" title="Distribute the two frames evenly">Exact 50/50</button>
      </div>
      </>}
      <div className="prow"><label>Gap</label><MM value={l.gap} onCommit={(v) => p.patchLayout({ gap: v })} testId="gap" max={100} /></div>
      <h4>Margins</h4>
      <div className="seg" style={{ marginBottom: 6 }}>
        <button className={marginPreset === 'none' ? 'on' : ''} onClick={() => p.patchLayout({ margins: { top: 0, right: 0, bottom: 0, left: 0 } })} data-testid="margins-none">None</button>
        <button className={marginPreset === '8.55' ? 'on' : ''} onClick={() => p.patchLayout({ margins: { top: 8.55, right: 8.55, bottom: 8.55, left: 8.55 } })} data-testid="margins-855">8.55 mm</button>
        <button className={marginPreset === 'custom' ? 'on' : ''} disabled>Custom</button>
      </div>
      <div className="margin-grid">
        {(['top', 'right', 'bottom', 'left'] as const).map((k) => (
          <div key={k} className="prow"><label style={{ textTransform: 'capitalize' }}>{k}</label><MM value={m[k]} onCommit={(v) => setMargin(k, v)} testId={`margin-${k}`} max={140} /></div>
        ))}
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--fg-dim)', cursor: 'pointer' }} onClick={() => setLinked(!linked)} data-testid="margins-link">
          {linked ? <Link2 size={14} /> : <Unlink2 size={14} />}{linked ? 'Linked: editing one sets all four' : 'Independent margins'}
        </label>
      </div>
      <h4>Output</h4>
      <div className="prow"><label>Resolution</label>
        <select value={l.dpi} onChange={(e) => p.patchLayout({ dpi: Number(e.target.value) })} data-testid="dpi">
          {[72, 150, 300, 600].map((d) => <option key={d} value={d}>{d} DPI</option>)}
        </select>
      </div>
      <div className="dims-box" data-testid="print-dimensions">
        <div><b>Page</b> {fmtMm(pg.w)} × {fmtMm(pg.h)} mm <span className="muted">({px.w} × {px.h} px)</span></div>
        {rects.map((r, i) => (
          <div key={i} data-testid={`frame-dims-${i}`}><b>Image {i + 1}</b> {fmtMm(r.w)} × {fmtMm(r.h)} mm <span className="muted">at x {fmtMm(r.x)}, y {fmtMm(r.y)} · {boxes[i]!.x1 - boxes[i]!.x0} × {boxes[i]!.y1 - boxes[i]!.y0} px</span></div>
        ))}
        <div className={touching ? 'ok' : 'muted'} data-testid="edge-status">{touching ? '✓ Edge-to-edge: no gap, no overlap' : `Gap between images: ${fmtMm(l.gap)} mm`}</div>
      </div>
      {errs.map((e) => <div key={e} className="note warn">{e}</div>)}
      <div className="prow" style={{ marginTop: 10 }}><button className="btn" onClick={() => p.reset()}>Reset page setup</button></div>
    </div>
  );
}

function ImageProperties({ onPick }: { onPick(i: number): void }) {
  const l = usePrint((s) => s.layout);
  const sel = usePrint((s) => s.selected);
  const p = usePrint.getState();
  const frame = l.frames[sel] ?? l.frames[0]!;
  const fr = frameRects(l)[sel] ?? frameRects(l)[0]!;
  const ir = imageRectInFrame(frame, fr);
  const vis = ir ? visibleRect(ir, fr) : null;
  const ppi = effectivePpi(frame, fr);
  return (
    <div className="print-side" data-testid="image-props">
      {l.count === 2 ? (
        <div className="seg" style={{ marginBottom: 8 }}>
          {l.frames.map((_, i) => <button key={i} className={sel === i ? 'on' : ''} onClick={() => p.select(i)} data-testid={`select-frame-${i}`}>Image {i + 1} · {frameName(l, i)}</button>)}
        </div>
      ) : (
        <>
          <div className="frame-pick" style={{ display: 'grid', gridTemplateColumns: `repeat(${gridOf(l).cols}, 1fr)`, gap: 3, marginBottom: 4 }}>
            {l.frames.map((f, i) => (
              <button key={i} className={`btn${sel === i ? ' primary' : ''}`} onClick={() => p.select(i)} data-testid={`select-frame-${i}`}
                title={`Image ${i + 1} · ${frameName(l, i)}${f.image ? ` – ${f.image.name}` : ' (empty)'}`}>
                {i + 1}{f.image ? ' ✓' : ''}
              </button>
            ))}
          </div>
          <div className="muted small" style={{ marginBottom: 8 }}>Image {sel + 1} · {frameName(l, sel)}</div>
        </>
      )}
      <h4>Frame</h4>
      <div className="kv"><span>Size</span><b data-testid="sel-frame-size">{fmtMm(fr.w)} × {fmtMm(fr.h)} mm</b></div>
      <div className="kv"><span>Position</span><span>x {fmtMm(fr.x)} · y {fmtMm(fr.y)} mm</span></div>
      <h4>Image</h4>
      {!frame.image ? (
        <>
          <div className="muted" style={{ marginBottom: 8 }}>Empty. Drag an image onto the page, or choose a file.</div>
          <button className="btn primary" onClick={() => onPick(sel)}>Choose Image…</button>
        </>
      ) : (
        <>
          <div className="kv"><span>File</span><span title={frame.image.name} style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{frame.image.name}</span></div>
          <div className="kv"><span>Pixels</span><span>{frame.image.pxW} × {frame.image.pxH}</span></div>
          <div className="prow" style={{ marginTop: 6 }}><label>Placement</label>
            <div className="seg">
              {(['fit', 'fill', 'crop'] as const).map((m) => (
                <button key={m} className={frame.mode === m ? 'on' : ''} onClick={() => p.fitMode(sel, m)} data-testid={`mode-${m}`}
                  title={{ fit: 'Whole image visible, aspect preserved', fill: 'Frame completely covered, excess cropped', crop: 'Free size and position; drag to pan, Alt+wheel to scale' }[m]}>
                  {m[0]!.toUpperCase() + m.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div className="prow"><label>Width</label><MM value={ir!.w} onCommit={(v) => p.sizeMm(sel, 'w', v)} testId="img-w" min={1} max={5000} /></div>
          <div className="prow"><label>Height</label><MM value={ir!.h} onCommit={(v) => p.sizeMm(sel, 'h', v)} testId="img-h" min={1} max={5000} /></div>
          <div className="prow"><label>Offset X</label><MM value={ir!.x} min={-5000} max={5000} onCommit={(v) => p.pan(sel, v - ir!.x, 0)} testId="img-x" /></div>
          <div className="prow"><label>Offset Y</label><MM value={ir!.y} min={-5000} max={5000} onCommit={(v) => p.pan(sel, 0, v - ir!.y)} testId="img-y" /></div>
          <div className="muted small" style={{ marginBottom: 6 }}>Aspect ratio is always preserved. Printed area: {fmtMm(vis!.w)} × {fmtMm(vis!.h)} mm</div>
          <div className="prow"><label>Align</label>
            <button className="icon-btn" title="Align left" onClick={() => p.align(sel, 'left')}><AlignStartVertical size={15} /></button>
            <button className="icon-btn" title="Align horizontal centre" onClick={() => p.align(sel, 'center')}><AlignCenterVertical size={15} /></button>
            <button className="icon-btn" title="Align right" onClick={() => p.align(sel, 'right')}><AlignEndVertical size={15} /></button>
            <button className="icon-btn" title="Align top" onClick={() => p.align(sel, undefined, 'top')}><AlignStartHorizontal size={15} /></button>
            <button className="icon-btn" title="Align vertical centre" onClick={() => p.align(sel, undefined, 'middle')}><AlignCenterHorizontal size={15} /></button>
            <button className="icon-btn" title="Align bottom" onClick={() => p.align(sel, undefined, 'bottom')}><AlignEndHorizontal size={15} /></button>
          </div>
          <div className="prow"><label />
            <button className="btn" onClick={() => p.align(sel, 'center', 'middle')} data-testid="center-image"><Crosshair size={12} style={{ verticalAlign: -2 }} /> Center in frame</button>
          </div>
          <div className={`kv ppi ${Math.round(ppi!) >= 300 ? 'ok' : Math.round(ppi!) >= 150 ? 'warn' : 'bad'}`}>
            <span>Effective</span><b>{Math.round(ppi!)} ppi</b>
          </div>
          {Math.round(ppi!) < 300 && <div className="note warn">Below 300 ppi at this size; the print may look soft.</div>}
          <div className="prow" style={{ marginTop: 8 }}>
            <button className="btn" onClick={() => onPick(sel)}>Replace…</button>
            <button className="btn" onClick={() => p.removeImage(sel)}>Remove</button>
          </div>
        </>
      )}
      <h4>Arrange</h4>
      <div className="prow">
        <button className="btn" onClick={() => p.swap()} disabled={!l.frames.some((f) => f.image)} data-testid="swap"
          title={l.count === 2 ? 'Swap the two images' : `Swap image ${sel + 1} with image ${(sel + 1) % l.frames.length + 1}`}>
          <ArrowLeftRight size={12} style={{ verticalAlign: -2 }} /> {l.count === 2 ? 'Swap images' : 'Swap with next'}
        </button>
        <button className="btn" onClick={() => { l.frames.forEach((_, i) => { p.fitMode(i, 'fill'); p.align(i, 'center', 'middle'); }); }} title="Fill every frame and centre every image">Fill &amp; center all</button>
      </div>
      <div className="note">Tips: drop several images at once to fill the empty frames in order. Drag inside a frame to reposition the image (switches to Crop). Alt+wheel scales the image.{l.count === 2 ? ' Drag the divider to change the split; it snaps back to exactly 50/50.' : ''}</div>
    </div>
  );
}

export function PrintWorkspace() {
  const view = useRef<PageViewHandle>(null);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef(0);
  const preview = usePrint((s) => s.preview);
  const count = usePrint((s) => s.layout.count);
  const msg = useInfo((s) => s.message);
  const pick = (i: number) => { target.current = i; input.current?.click(); };
  useEffect(() => { useInfo.getState().set({ message: '' }); }, []);
  return (
    <div className="print-ws">
      <PrintBar view={view} />
      <div className="print-main">
        <PageSettings />
        <div className="print-center">
          <PageView ref={view} onPickFile={pick} />
          <div className="statusbar"><span>{count === 2 ? 'Drop two images onto the page — one per half.' : `Drop up to ${count} images onto the page — they fill the frames in order.`}</span><span className="msg" data-testid="print-status">{msg}</span></div>
        </div>
        <ImageProperties onPick={pick} />
      </div>
      <input ref={input} type="file" accept="image/*" multiple style={{ display: 'none' }} data-testid="print-file"
        onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void loadFilesIntoFrames(f, target.current); }} />
      {preview && <PrintPreview onClose={() => usePrint.getState().setPreview(false)} />}
    </div>
  );
}
