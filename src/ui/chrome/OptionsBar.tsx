import { getTool, getViewport } from '@engine/index';
import { useTools } from '../../store/toolStore';
import { useDocuments } from '../../store/documentStore';
import { useView } from '../../store/viewStore';
import { ToolIcon } from '../icons';
import { BLEND_MODES, FONT_FAMILIES, GRADIENT_PRESETS } from '../presets';
import { runCommand } from '../../app/commands';
import { AlignCenter, AlignLeft, AlignRight, AlignJustify, Check, X } from 'lucide-react';
import { useTransform } from '../../store/transformStore';
import { xform, imageOps, getDocument, type TransformState } from '@engine/index';
import { useCrop, CROP_RATIOS, cropAspect, useSamplers, useRuler, measureLine, straightenAngle, MAX_SAMPLERS } from '../../store/canvasToolStore';
import { bgColor } from '../../app/editCommands';
import { useInfo } from '../../store/infoStore';

/** Free Transform in progress: exact values (editable) plus apply/cancel. */
function TransformOptions({ t }: { t: TransformState }) {
  const xf = useTransform.getState();
  const set = (p: Partial<TransformState>) => xf.update({ ...t, ...p });
  const pct = (v: number) => Math.round(v * 1000) / 10;
  const linked = Math.abs(Math.abs(t.sx) - Math.abs(t.sy)) < 1e-9;
  return (
    <>
      <Num label="X:" value={Math.round(t.cx * 10) / 10} min={-100000} max={100000} step={1} suffix="px" onChange={(v) => set({ cx: v })} />
      <Num label="Y:" value={Math.round(t.cy * 10) / 10} min={-100000} max={100000} step={1} suffix="px" onChange={(v) => set({ cy: v })} />
      <div className="vsep" />
      <Num label="W:" value={pct(t.sx)} min={-10000} max={10000} step={1} suffix="%"
        onChange={(v) => { if (v === 0) return; set(linked ? { sx: v / 100, sy: (Math.sign(t.sy) * Math.abs(v)) / 100 } : { sx: v / 100 }); }} />
      <Num label="H:" value={pct(t.sy)} min={-10000} max={10000} step={1} suffix="%"
        onChange={(v) => { if (v === 0) return; set(linked ? { sy: v / 100, sx: (Math.sign(t.sx) * Math.abs(v)) / 100 } : { sy: v / 100 }); }} />
      <span className="muted" title="Result size in pixels">{Math.round(Math.abs(t.sx) * t.source.width)} × {Math.round(Math.abs(t.sy) * t.source.height)} px</span>
      <div className="vsep" />
      <Num label="Angle:" value={Math.round(t.rotation * 10) / 10} min={-180} max={180} step={1} suffix="°" onChange={(v) => set({ rotation: v })} />
      <button className="btn" onClick={() => set({ sx: -t.sx })} title="Flip horizontal">Flip H</button>
      <button className="btn" onClick={() => set({ sy: -t.sy })} title="Flip vertical">Flip V</button>
      <button className="btn" onClick={() => xf.update(xform.initialTransform(t.source))} title="Back to the original size and position">Reset</button>
      <div style={{ marginLeft: 'auto' }} />
      <button className="icon-btn" onClick={() => xf.cancel()} title="Cancel transform (Esc)" data-testid="transform-cancel"><X size={16} /></button>
      <button className="icon-btn" onClick={() => xf.commit()} title="Commit transform (Enter)" data-testid="transform-commit"><Check size={16} /></button>
    </>
  );
}

/** Crop tool: ratio, exact size, angle, Straighten, and apply / cancel. */
function CropOptions() {
  const c = useCrop();
  const s = c.session;
  const doc = s ? getDocument(s.docId) : undefined;
  if (!s || !doc) return <span className="muted">Open an image to crop it.</span>;
  const b = s.box;
  /** reshape the box to a ratio: the largest box of that ratio inside the current one, same centre */
  const applyRatio = (ratio: string, swapped: boolean) => {
    c.set({ ratio, swapped });
    const a = cropAspect(ratio, doc, swapped);
    if (!a) return;
    let w = b.width, h = b.height;
    if (w / h > a) w = h * a; else h = w / a;
    c.update({ ...b, width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) }, false);
  };
  const aspect = cropAspect(c.ratio, doc, c.swapped);
  const setW = (v: number) => c.update({ ...b, width: v, height: aspect ? Math.max(1, Math.round(v / aspect)) : b.height });
  const setH = (v: number) => c.update({ ...b, height: v, width: aspect ? Math.max(1, Math.round(v * aspect)) : b.width });
  return (
    <>
      <select value={c.ratio} onChange={(e) => applyRatio(e.target.value, c.swapped)} title="Keep the crop box to this shape" data-testid="crop-ratio">
        {CROP_RATIOS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
      <Num label="W:" value={Math.round(b.width)} min={1} max={30000} suffix="px" onChange={setW} />
      <button className="btn" title="Swap width and height (portrait / landscape)" onClick={() => { if (c.ratio === 'free') c.update({ ...b, width: b.height, height: b.width }); else applyRatio(c.ratio, !c.swapped); }}>⇄</button>
      <Num label="H:" value={Math.round(b.height)} min={1} max={30000} suffix="px" onChange={setH} />
      <Num label="Angle:" value={Math.round(b.angle * 10) / 10} min={-180} max={180} step={0.1} suffix="°" onChange={(v) => c.update({ ...b, angle: v })} />
      <div className="vsep" />
      <button className={`btn${c.straighten ? ' primary' : ''}`} onClick={() => c.set({ straighten: !c.straighten })} data-testid="crop-straighten"
        title="Draw a line along something that should be level (a horizon, a table edge); the image turns so it is">Straighten</button>
      <button className="btn" onClick={() => c.cancel()} title="Back to the whole canvas (Esc)">Reset</button>
      <span className="muted">{c.straighten ? 'Draw a line along the horizon or an edge' : s.fresh ? 'Drag a box · handles resize · then Enter' : 'Drag inside: move · outside: rotate · Shift-drag outside: new box · Enter / double-click: crop'}</span>
      <div style={{ marginLeft: 'auto' }} />
      <button className="icon-btn" onClick={() => c.cancel()} title="Cancel crop (Esc)" data-testid="crop-cancel"><X size={16} /></button>
      <button className="icon-btn" onClick={() => c.commit()} disabled={s.fresh} title="Crop (Enter)" data-testid="crop-commit"><Check size={16} /></button>
    </>
  );
}

const NO_POINTS: { x: number; y: number }[] = [];

/** Color Sampler: sample size (shared with the Eyedropper) and Clear All. */
function SamplerOptions() {
  const s = useTools();
  const docId = useDocuments((d) => d.activeId);
  const list = useSamplers((x) => (docId ? x.byDoc[docId] ?? NO_POINTS : NO_POINTS));
  return (
    <>
      <label><span>Sample Size:</span>
        <select value={s.eyedropperSample} onChange={(e) => s.set({ eyedropperSample: e.target.value as typeof s.eyedropperSample })}>
          <option value="point">Point Sample</option><option value="3x3">3 by 3 Average</option><option value="5x5">5 by 5 Average</option>
        </select>
      </label>
      <button className="btn" disabled={!list.length} onClick={() => docId && useSamplers.getState().clear(docId)} data-testid="sampler-clear">Clear All</button>
      <span className="muted">{list.length} of {MAX_SAMPLERS} · click to add · drag to move · Alt-click to remove · readouts in the Info panel</span>
    </>
  );
}

/** Ruler: live readouts, Straighten Layer and Clear. */
function RulerOptions() {
  const docId = useDocuments((d) => d.activeId);
  const l = useRuler((x) => (docId ? x.byDoc[docId] ?? null : null));
  const m = l ? measureLine(l) : null;
  const f = (v: number) => (Math.round(v * 10) / 10).toString();
  const straighten = () => {
    const doc = docId ? getDocument(docId) : undefined;
    if (!doc || !l) return;
    const angle = straightenAngle(l);
    if (Math.abs(angle) < 0.01) { useInfo.getState().set({ message: 'The line is already level.' }); return; }
    try {
      imageOps.cropBox(doc, imageOps.straightenBox(doc.width, doc.height, angle), bgColor(), 'Straighten');
      useRuler.getState().set(doc.id, null);
      useInfo.getState().set({ message: `Straightened by ${f(angle)}° and cropped to ${doc.width} × ${doc.height} px` });
    } catch (e) { useInfo.getState().set({ message: (e as Error).message }); }
  };
  return (
    <>
      <span data-testid="ruler-readout">X: {l ? f(l.a.x) : '—'}  Y: {l ? f(l.a.y) : '—'}  W: {m ? f(m.w) : '—'}  H: {m ? f(-m.h) : '—'}  A: {m ? f(m.angle) + '°' : '—'}  L1: {m ? f(m.length) : '—'} px</span>
      <div className="vsep" />
      <button className="btn" disabled={!l} onClick={straighten} title="Turn the image so the ruler line is level (or upright), then crop off the empty corners" data-testid="ruler-straighten">Straighten Layer</button>
      <button className="btn" disabled={!l} onClick={() => docId && useRuler.getState().set(docId, null)}>Clear</button>
      <span className="muted">Drag to measure · Shift: 45° · drag an end to adjust</span>
    </>
  );
}

function Num({ label, value, min, max, step = 1, suffix, onChange }: { label: string; value: number; min: number; max: number; step?: number; suffix?: string; onChange: (v: number) => void }) {
  return (
    <label>
      <span>{label}</span>
      <input type="number" value={value} min={min} max={max} step={step}
        onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v))); }} />
      {suffix && <span>{suffix}</span>}
    </label>
  );
}

function ViewButtons() {
  const vpAction = (fn: 'fit' | 'actual' | 'fill') => {
    const vp = getViewport(useDocuments.getState().activeId);
    if (!vp) return;
    if (fn === 'fit') vp.fitOnScreen();
    else if (fn === 'actual') vp.actualPixels();
    else { vp.zoom = Math.max(vp.viewWidth / vp.docWidth, vp.viewHeight / vp.docHeight); vp.centerDocument(); }
    useView.getState().redraw();
  };
  return (
    <>
      <button className="btn" onClick={() => vpAction('actual')}>100%</button>
      <button className="btn" onClick={() => vpAction('fit')}>Fit Screen</button>
      <button className="btn" onClick={() => vpAction('fill')}>Fill Screen</button>
    </>
  );
}

/** On narrow screens the bar scrolls sideways; let the ordinary mouse wheel do that (not while over a number field). */
function wheelScroll(e: React.WheelEvent<HTMLDivElement>) {
  const el = e.currentTarget;
  if (el.scrollWidth <= el.clientWidth || (e.target as HTMLElement).tagName === 'INPUT') return;
  el.scrollLeft += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
}

function Pending({ phase }: { phase: number }) {
  return <span className="pending-note" title="Options are stored now and used once the tool engine lands">Tool engine arrives in Phase {phase} — options are saved</span>;
}

export function OptionsBar() {
  const s = useTools();
  useView((v) => v.tick);
  const tool = getTool(s.active);
  const vp = getViewport(useDocuments((d) => d.activeId));
  const g = tool.group;

  const docId = useDocuments((d) => d.activeId);
  const xfState = useTransform((x) => (x.session && x.session.docId === docId ? x.session.state : null));

  let body: React.ReactNode = <span className="muted">{tool.description}</span>;

  if (xfState) {
    return (
      <div className="optionsbar" data-testid="options-bar" onWheel={wheelScroll}>
        <div className="tool-badge"><ToolIcon name="move" /> Free Transform</div>
        <TransformOptions t={xfState} />
      </div>
    );
  }

  if (tool.id === 'hand') body = <ViewButtons />;
  else if (tool.id === 'move') {
    body = (
      <>
        <label title="Click picks the topmost layer with pixels under the pointer (Ctrl-click does the opposite)">
          <input type="checkbox" checked={s.moveAutoSelect} onChange={(e) => s.set({ moveAutoSelect: e.target.checked })} />Auto-Select Layer
        </label>
        <button className="btn" onClick={() => runCommand('edit.freeTransform')} title="Scale, rotate and flip the active layer (Ctrl+T)">Free Transform</button>
        <span className="muted">Drag to move · Shift: straight line · Arrows: 1 px, Shift+Arrows: 10 px · snaps to guides and edges</span>
      </>
    );
  }
  else if (tool.id === 'zoom') {
    body = (
      <>
        <button className="btn" onClick={() => runCommand('view.zoomIn')}>Zoom In</button>
        <button className="btn" onClick={() => runCommand('view.zoomOut')}>Zoom Out</button>
        <label><input type="checkbox" checked={s.zoomScrubby} onChange={(e) => s.set({ zoomScrubby: e.target.checked })} />Scrubby Zoom</label>
        <div className="vsep" />
        <ViewButtons />
        <span className="muted">Alt-click to zoom out</span>
      </>
    );
  } else if (tool.id === 'rotate-view') {
    body = (
      <>
        <Num label="Rotation Angle:" value={Math.round(vp?.rotation ?? 0)} min={-180} max={180} suffix="°"
          onChange={(v) => { if (vp) { vp.rotation = v; useView.getState().redraw(); } }} />
        <button className="btn" onClick={() => runCommand('view.resetRotation')}>Reset View</button>
        <span className="muted">Shift-drag snaps to 15°</span>
      </>
    );
  } else if (tool.id === 'crop') {
    body = <CropOptions />;
  } else if (tool.id === 'color-sampler') {
    body = <SamplerOptions />;
  } else if (tool.id === 'ruler') {
    body = <RulerOptions />;
  } else if (tool.id === 'eyedropper') {
    body = (
      <>
        <label><span>Sample Size:</span>
          <select value={s.eyedropperSample} onChange={(e) => s.set({ eyedropperSample: e.target.value as typeof s.eyedropperSample })}>
            <option value="point">Point Sample</option><option value="3x3">3 by 3 Average</option><option value="5x5">5 by 5 Average</option>
          </select>
        </label>
        <label><span>Sample:</span><select disabled><option>All Layers</option></select></label>
        <span className="muted">Alt-click sets the background colour</span>
      </>
    );
  } else if (g === 'marquee' || g === 'lasso') {
    body = (
      <>
        {(['new', 'add', 'subtract', 'intersect'] as const).map((m) => (
          <button key={m} className={`btn${s.marquee.mode === m ? ' primary' : ''}`} onClick={() => s.patch('marquee', { mode: m })} title={`${m} selection`}>{m[0]!.toUpperCase() + m.slice(1)}</button>
        ))}
        <Num label="Feather:" value={s.marquee.feather} min={0} max={1000} suffix="px" onChange={(v) => s.patch('marquee', { feather: v })} />
        <label><input type="checkbox" checked={s.marquee.antiAlias} onChange={(e) => s.patch('marquee', { antiAlias: e.target.checked })} />Anti-alias</label>
        {g === 'marquee' && (
          <label><span>Style:</span>
            <select value={s.marquee.style} onChange={(e) => s.patch('marquee', { style: e.target.value as typeof s.marquee.style })}>
              <option value="normal">Normal</option><option value="fixed-ratio">Fixed Ratio</option><option value="fixed-size">Fixed Size</option>
            </select>
          </label>
        )}
        {g === 'marquee' && s.marquee.style === 'fixed-ratio' && (<>
          <Num label="W:" value={s.marquee.ratioW} min={0.01} max={1000} step={0.1} onChange={(v) => s.patch('marquee', { ratioW: v })} />
          <button className="btn" title="Swap width and height" onClick={() => s.patch('marquee', { ratioW: s.marquee.ratioH, ratioH: s.marquee.ratioW })}>⇄</button>
          <Num label="H:" value={s.marquee.ratioH} min={0.01} max={1000} step={0.1} onChange={(v) => s.patch('marquee', { ratioH: v })} />
        </>)}
        {g === 'marquee' && s.marquee.style === 'fixed-size' && (<>
          <Num label="W:" value={s.marquee.sizeW} min={1} max={30000} suffix="px" onChange={(v) => s.patch('marquee', { sizeW: v })} />
          <button className="btn" title="Swap width and height" onClick={() => s.patch('marquee', { sizeW: s.marquee.sizeH, sizeH: s.marquee.sizeW })}>⇄</button>
          <Num label="H:" value={s.marquee.sizeH} min={1} max={30000} suffix="px" onChange={(v) => s.patch('marquee', { sizeH: v })} />
        </>)}
        {g === 'marquee'
          ? <span className="muted">Shift: add / square · Alt: subtract / from centre · drag inside to move the outline</span>
          : tool.id === 'lasso'
            ? <span className="muted">Drag around the area; release to close · Shift: add · Alt: subtract</span>
            : tool.id === 'lasso-poly'
              ? <span className="muted">Click corners · click the first corner, double-click or Enter to close · Shift: 45° · Backspace: undo corner · Esc: cancel</span>
              : <Pending phase={tool.phase} />}
      </>
    );
  } else if (['brush', 'eraser', 'stamp', 'history-brush', 'healing', 'focus', 'toning'].includes(g)) {
    body = (
      <>
        <Num label="Size:" value={s.brush.size} min={1} max={5000} suffix="px" onChange={(v) => s.patch('brush', { size: v })} />
        {tool.id !== 'pencil' && <Num label="Hardness:" value={s.brush.hardness} min={0} max={100} suffix="%" onChange={(v) => s.patch('brush', { hardness: v })} />}
        <label><span>Mode:</span>
          <select value={s.brush.mode} onChange={(e) => s.patch('brush', { mode: e.target.value })}>
            {BLEND_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
        <Num label="Opacity:" value={s.brush.opacity} min={1} max={100} suffix="%" onChange={(v) => s.patch('brush', { opacity: v })} />
        <Num label="Flow:" value={s.brush.flow} min={1} max={100} suffix="%" onChange={(v) => s.patch('brush', { flow: v })} />
        {tool.id !== 'pencil' && <Num label="Smoothing:" value={s.brush.smoothing} min={0} max={100} suffix="%" onChange={(v) => s.patch('brush', { smoothing: v })} />}
        {tool.id === 'clone-stamp' && (<>
          <label title="Keep the same source offset for every stroke (off: each stroke starts again at the source point)"><input type="checkbox" checked={s.cloneOpts.aligned} onChange={(e) => s.patch('cloneOpts', { aligned: e.target.checked })} />Aligned</label>
          <label><span>Sample:</span>
            <select value={s.cloneOpts.allLayers ? 'all' : 'current'} onChange={(e) => s.patch('cloneOpts', { allLayers: e.target.value === 'all' })}>
              <option value="current">Current Layer</option><option value="all">All Layers</option>
            </select>
          </label>
          <span className="muted">Alt-click to set the source</span>
        </>)}
        {tool.available
          ? tool.id !== 'clone-stamp' && <span className="muted">[ ] size · Shift+[ ] hardness · 1–0 opacity · Shift-click: straight line</span>
          : <Pending phase={tool.phase} />}
      </>
    );
  } else if (g === 'type') {
    const ty = s.type;
    body = (
      <>
        <select value={ty.font} onChange={(e) => s.patch('type', { font: e.target.value })} style={{ width: 150, fontFamily: ty.font }}>
          {FONT_FAMILIES.map((f) => <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>)}
        </select>
        <select value={ty.style} onChange={(e) => s.patch('type', { style: e.target.value })}>
          {['Regular', 'Italic', 'Bold', 'Bold Italic'].map((x) => <option key={x}>{x}</option>)}
        </select>
        <Num label="" value={ty.size} min={1} max={1296} suffix="pt" onChange={(v) => s.patch('type', { size: v })} />
        <select value={ty.antiAlias} onChange={(e) => s.patch('type', { antiAlias: e.target.value as typeof ty.antiAlias })}>
          {['none', 'sharp', 'crisp', 'strong', 'smooth'].map((x) => <option key={x} value={x}>{x[0]!.toUpperCase() + x.slice(1)}</option>)}
        </select>
        {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight], ['justify', AlignJustify]] as const).map(([a, I]) => (
          <button key={a} className={`icon-btn${ty.align === a ? ' on' : ''}`} onClick={() => s.patch('type', { align: a })} title={`Align ${a}`}><I size={15} /></button>
        ))}
        <input type="color" value={ty.color} onChange={(e) => s.patch('type', { color: e.target.value })} title="Text colour" />
        <Pending phase={tool.phase} />
      </>
    );
  } else if (g === 'shape' || g === 'pen' || g === 'path-select') {
    body = (
      <>
        <label><span>Fill:</span><input type="color" value={s.shape.fill} onChange={(e) => s.patch('shape', { fill: e.target.value })} /></label>
        <label><span>Stroke:</span><input type="color" value={s.shape.stroke === 'none' ? '#000000' : s.shape.stroke} onChange={(e) => s.patch('shape', { stroke: e.target.value })} /></label>
        <Num label="" value={s.shape.strokeWidth} min={0} max={288} suffix="px" onChange={(v) => s.patch('shape', { strokeWidth: v })} />
        {tool.id === 'shape-rect' && <Num label="Radius:" value={s.shape.radius} min={0} max={10000} suffix="px" onChange={(v) => s.patch('shape', { radius: v })} />}
        {tool.id === 'shape-polygon' && <Num label="Sides:" value={s.shape.sides} min={3} max={100} onChange={(v) => s.patch('shape', { sides: v })} />}
        <Pending phase={tool.phase} />
      </>
    );
  } else if (g === 'fill' && tool.id === 'gradient') {
    body = (
      <>
        <label><span>Gradient:</span>
          <select value={s.gradientId} onChange={(e) => s.set({ gradientId: e.target.value })}>
            {GRADIENT_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <div className="seg" title="Gradient type">
          {(['linear', 'radial', 'angle', 'reflected', 'diamond'] as const).map((k) => (
            <button key={k} className={s.gradientOpts.type === k ? 'on' : ''} onClick={() => s.patch('gradientOpts', { type: k })}>{k[0]!.toUpperCase() + k.slice(1)}</button>
          ))}
        </div>
        <Num label="Opacity:" value={s.brush.opacity} min={1} max={100} suffix="%" onChange={(v) => s.patch('brush', { opacity: v })} />
        <label><input type="checkbox" checked={s.gradientOpts.reverse} onChange={(e) => s.patch('gradientOpts', { reverse: e.target.checked })} />Reverse</label>
        <span className="muted">Drag across the image · Shift: 45° steps</span>
      </>
    );
  } else if (tool.id === 'paint-bucket' || tool.id === 'magic-wand' || tool.id === 'eraser-magic') {
    const o = s.fillOpts;
    body = (
      <>
        {tool.id === 'paint-bucket' && <Num label="Opacity:" value={o.opacity} min={1} max={100} suffix="%" onChange={(v) => s.patch('fillOpts', { opacity: v })} />}
        <Num label="Tolerance:" value={s.tolerance} min={0} max={255} onChange={(v) => s.set({ tolerance: v })} />
        <label><input type="checkbox" checked={o.antiAlias} onChange={(e) => s.patch('fillOpts', { antiAlias: e.target.checked })} />Anti-alias</label>
        <label><input type="checkbox" checked={o.contiguous} onChange={(e) => s.patch('fillOpts', { contiguous: e.target.checked })} />Contiguous</label>
        <label><input type="checkbox" checked={o.allLayers} onChange={(e) => s.patch('fillOpts', { allLayers: e.target.checked })} />All Layers</label>
        {tool.id === 'magic-wand' && <span className="muted">Shift: add · Alt: subtract</span>}
        {!tool.available && <Pending phase={tool.phase} />}
      </>
    );
  } else if (!tool.available) {
    body = <><span className="muted">{tool.description}</span><Pending phase={tool.phase} /></>;
  }

  return (
    <div className="optionsbar" data-testid="options-bar" onWheel={wheelScroll}>
      <div className="tool-badge"><ToolIcon name={tool.icon} /> {tool.name.replace(/ Tool$/, '')}</div>
      {body}
    </div>
  );
}
