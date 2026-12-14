import { getTool, getViewport } from '@engine/index';
import { useTools } from '../../store/toolStore';
import { useDocuments } from '../../store/documentStore';
import { useView } from '../../store/viewStore';
import { ToolIcon } from '../icons';
import { BLEND_MODES, FONT_FAMILIES, GRADIENT_PRESETS } from '../presets';
import { runCommand } from '../../app/commands';
import { AlignCenter, AlignLeft, AlignRight, AlignJustify } from 'lucide-react';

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

function Pending({ phase }: { phase: number }) {
  return <span className="pending-note" title="Options are stored now and used once the tool engine lands">Tool engine arrives in Phase {phase} — options are saved</span>;
}

export function OptionsBar() {
  const s = useTools();
  useView((v) => v.tick);
  const tool = getTool(s.active);
  const vp = getViewport(useDocuments((d) => d.activeId));
  const g = tool.group;

  let body: React.ReactNode = <span className="muted">{tool.description}</span>;

  if (tool.id === 'hand') body = <ViewButtons />;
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
        <button className="btn" disabled>Select and Mask…</button>
        <Pending phase={tool.phase} />
      </>
    );
  } else if (['brush', 'eraser', 'stamp', 'history-brush', 'healing', 'focus', 'toning'].includes(g)) {
    body = (
      <>
        <Num label="Size:" value={s.brush.size} min={1} max={5000} suffix="px" onChange={(v) => s.patch('brush', { size: v })} />
        <Num label="Hardness:" value={s.brush.hardness} min={0} max={100} suffix="%" onChange={(v) => s.patch('brush', { hardness: v })} />
        <label><span>Mode:</span>
          <select value={s.brush.mode} onChange={(e) => s.patch('brush', { mode: e.target.value })}>
            {BLEND_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
        <Num label="Opacity:" value={s.brush.opacity} min={1} max={100} suffix="%" onChange={(v) => s.patch('brush', { opacity: v })} />
        <Num label="Flow:" value={s.brush.flow} min={1} max={100} suffix="%" onChange={(v) => s.patch('brush', { flow: v })} />
        <Num label="Smoothing:" value={s.brush.smoothing} min={0} max={100} suffix="%" onChange={(v) => s.patch('brush', { smoothing: v })} />
        <Pending phase={tool.phase} />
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
        <Num label="Opacity:" value={s.brush.opacity} min={1} max={100} suffix="%" onChange={(v) => s.patch('brush', { opacity: v })} />
        <Pending phase={tool.phase} />
      </>
    );
  } else if (tool.id === 'paint-bucket' || tool.id === 'magic-wand' || tool.id === 'eraser-magic') {
    body = (
      <>
        <Num label="Tolerance:" value={s.tolerance} min={0} max={255} onChange={(v) => s.set({ tolerance: v })} />
        <label><input type="checkbox" defaultChecked />Anti-alias</label>
        <label><input type="checkbox" defaultChecked />Contiguous</label>
        <label><input type="checkbox" />All Layers</label>
        <Pending phase={tool.phase} />
      </>
    );
  } else if (!tool.available) {
    body = <><span className="muted">{tool.description}</span><Pending phase={tool.phase} /></>;
  }

  return (
    <div className="optionsbar" data-testid="options-bar">
      <div className="tool-badge"><ToolIcon name={tool.icon} /> {tool.name.replace(/ Tool$/, '')}</div>
      {body}
    </div>
  );
}
