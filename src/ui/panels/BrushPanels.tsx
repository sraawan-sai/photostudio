import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { rgbToHex } from '@engine/index';
import { useTools } from '../../store/toolStore';
import { load, save } from '../../store/persist';
import { BRUSH_PRESETS, type BrushPreset } from '../presets';

export interface BrushDynamics {
  angle: number; roundness: number; spacing: number;
  shapeDynamics: boolean; sizeJitter: number; sizeControl: 'off' | 'pressure' | 'tilt';
  scattering: boolean; scatter: number; count: number;
  texture: boolean; transfer: boolean; opacityJitter: number; flowJitter: number;
  wetEdges: boolean; buildUp: boolean; smoothing: boolean;
}
const DEFAULT_DYN: BrushDynamics = {
  angle: 0, roundness: 100, spacing: 25, shapeDynamics: false, sizeJitter: 0, sizeControl: 'pressure',
  scattering: false, scatter: 0, count: 1, texture: false, transfer: false, opacityJitter: 0, flowJitter: 0,
  wetEdges: false, buildUp: false, smoothing: true,
};
export const useBrushDynamics = create<BrushDynamics & { patch(v: Partial<BrushDynamics>): void }>((set, get) => ({
  ...load('brushDynamics', DEFAULT_DYN),
  patch(v) { set(v); const { patch: _p, ...rest } = { ...get(), ...v }; save('brushDynamics', rest); },
}));

/**
 * Stroke preview: stamps dabs along an S-curve using size, hardness, spacing,
 * roundness, angle and scatter. This is the same dab model the Phase 4 engine uses.
 */
function drawStroke(c: HTMLCanvasElement, p: { size: number; hardness: number; spacing: number; roundness?: number; angle?: number; scatter?: number; jitter?: number }, color: string, taper: boolean) {
  const ctx = c.getContext('2d')!;
  const W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);
  const maxSize = Math.min(H * 0.8, Math.max(2, p.size * 0.5));
  const step = Math.max(0.5, (maxSize * p.spacing) / 100);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pts: [number, number][] = [];
  for (let x = 8; x < W - 8; x += 1) pts.push([x, H / 2 + Math.sin(((x - 8) / (W - 16)) * Math.PI * 2) * H * 0.18]);
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!, [x1, y1] = pts[i]!;
    acc += Math.hypot(x1 - x0, y1 - y0);
    if (acc < step) continue;
    acc = 0;
    const t = i / pts.length;
    let r = (maxSize / 2) * (taper ? Math.sin(t * Math.PI) * 0.85 + 0.15 : 1);
    if (p.jitter) r *= 1 - (rnd() * p.jitter) / 100;
    const sc = ((p.scatter ?? 0) / 100) * maxSize;
    const cx = x1 + (rnd() - 0.5) * sc, cy = y1 + (rnd() - 0.5) * sc * 2;
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(0.5, r));
    const hard = Math.min(0.99, p.hardness / 100);
    g.addColorStop(0, color); g.addColorStop(hard, color); g.addColorStop(1, color + '00');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(((p.angle ?? 0) * Math.PI) / 180);
    ctx.scale(1, (p.roundness ?? 100) / 100);
    ctx.globalAlpha = p.hardness >= 100 ? 1 : 0.35;
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, Math.max(0.5, r), 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

function Preview({ preset, w = 150, h = 30 }: { preset: BrushPreset; w?: number; h?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) drawStroke(ref.current, preset, '#9a9a9a', preset.name.includes('Pressure')); }, [preset]);
  return <canvas ref={ref} width={w} height={h} />;
}

export function BrushesPanel() {
  const brush = useTools((s) => s.brush);
  const categories = [...new Set(BRUSH_PRESETS.map((b) => b.category))];
  return (
    <div className="pbody" data-testid="brushes-panel">
      <div className="prow">
        <label>Size</label>
        <input type="range" min={1} max={500} value={Math.min(500, brush.size)} onChange={(e) => useTools.getState().patch('brush', { size: Number(e.target.value) })} />
        <input type="number" min={1} max={5000} value={brush.size} onChange={(e) => useTools.getState().patch('brush', { size: Math.max(1, Number(e.target.value)) })} />
      </div>
      <div className="prow">
        <label>Hardness</label>
        <input type="range" min={0} max={100} value={brush.hardness} onChange={(e) => useTools.getState().patch('brush', { hardness: Number(e.target.value) })} />
        <input type="number" min={0} max={100} value={brush.hardness} onChange={(e) => useTools.getState().patch('brush', { hardness: Number(e.target.value) })} />
      </div>
      {categories.map((cat) => (
        <div key={cat}>
          <div className="plabel small" style={{ margin: '8px 0 2px' }}>{cat}</div>
          {BRUSH_PRESETS.filter((b) => b.category === cat).map((b) => (
            <div key={b.id} className={`brush-item${brush.presetId === b.id ? ' on' : ''}`}
              onClick={() => { useTools.getState().patch('brush', { presetId: b.id, size: b.size, hardness: b.hardness }); useBrushDynamics.getState().patch({ spacing: b.spacing, scattering: !!b.scatter, scatter: b.scatter ?? 0, texture: !!b.texture }); }}>
              <Preview preset={b} />
              <span className="small">{b.name}<br /><span className="muted">{b.size} px</span></span>
            </div>
          ))}
        </div>
      ))}
      <div className="note">Custom brush creation and .abr import/export arrive in Phase 4.</div>
    </div>
  );
}

export function BrushSettingsPanel() {
  const brush = useTools((s) => s.brush);
  const d = useBrushDynamics();
  const fg = rgbToHex(useTools((s) => s.foreground));
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawStroke(ref.current, {
      size: brush.size, hardness: brush.hardness, spacing: d.spacing, roundness: d.roundness, angle: d.angle,
      scatter: d.scattering ? d.scatter : 0, jitter: d.shapeDynamics ? d.sizeJitter : 0,
    }, fg.toLowerCase() === '#000000' ? '#dddddd' : fg, d.shapeDynamics && d.sizeControl !== 'off');
  }, [brush, d, fg]);
  const slider = (label: string, key: keyof BrushDynamics, min: number, max: number, suffix = '%') => (
    <div className="prow">
      <label>{label}</label>
      <input type="range" min={min} max={max} value={d[key] as number} onChange={(e) => d.patch({ [key]: Number(e.target.value) })} />
      <span className="small" style={{ width: 40, textAlign: 'right' }}>{d[key] as number}{suffix}</span>
    </div>
  );
  const check = (label: string, key: keyof BrushDynamics) => (
    <label style={{ display: 'flex', alignItems: 'center', margin: '6px 0', fontWeight: 600 }}>
      <input type="checkbox" checked={d[key] as boolean} onChange={(e) => d.patch({ [key]: e.target.checked })} />{label}
    </label>
  );
  return (
    <div className="pbody">
      <div className="plabel" style={{ fontWeight: 600, marginBottom: 4 }}>Brush Tip Shape</div>
      {slider('Angle', 'angle', -180, 180, '°')}
      {slider('Roundness', 'roundness', 1, 100)}
      {slider('Spacing', 'spacing', 1, 1000)}
      {check('Shape Dynamics', 'shapeDynamics')}
      {d.shapeDynamics && <>
        {slider('Size Jitter', 'sizeJitter', 0, 100)}
        <div className="prow"><label>Control</label>
          <select value={d.sizeControl} onChange={(e) => d.patch({ sizeControl: e.target.value as BrushDynamics['sizeControl'] })}>
            <option value="off">Off</option><option value="pressure">Pen Pressure</option><option value="tilt">Pen Tilt</option>
          </select>
        </div>
      </>}
      {check('Scattering', 'scattering')}
      {d.scattering && <>{slider('Scatter', 'scatter', 0, 1000)}{slider('Count', 'count', 1, 16, '')}</>}
      {check('Texture', 'texture')}
      {check('Transfer', 'transfer')}
      {d.transfer && <>{slider('Opacity Jitter', 'opacityJitter', 0, 100)}{slider('Flow Jitter', 'flowJitter', 0, 100)}</>}
      {check('Wet Edges', 'wetEdges')}
      {check('Build-up', 'buildUp')}
      {check('Smoothing', 'smoothing')}
      <canvas ref={ref} width={250} height={60} style={{ width: '100%', background: 'var(--bg-input)', borderRadius: 3, marginTop: 6 }} />
      <div className="note">Preview uses the dab model; painting on layers arrives in Phase 4.</div>
    </div>
  );
}
