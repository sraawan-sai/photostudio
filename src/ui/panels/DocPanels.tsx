import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Square, Circle, FolderPlus, Plus, Trash2, Camera } from 'lucide-react';
import { getViewport, pxToUnit, formatUnit, rgbToHsv, type PSDocument } from '@engine/index';
import { useActiveDocument } from '../../store/documentStore';
import { useView } from '../../store/viewStore';
import { useInfo } from '../../store/infoStore';
import { useTools } from '../../store/toolStore';
import { BLEND_MODES } from '../presets';
import { useSamplers, useRuler, measureLine } from '../../store/canvasToolStore';
import { docCommands } from '@engine/index';

function useThumbnail(doc: PSDocument | undefined, maxW: number, maxH: number) {
  const key = doc ? `${doc.id}|${doc.compositeKey()}|${maxW}x${maxH}` : '';
  return useMemo(() => (doc ? doc.thumbnail(maxW, maxH) : null), [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

function ThumbCanvas({ thumb, style, channel }: { thumb: { width: number; height: number; data: Uint8ClampedArray } | null; style?: React.CSSProperties; channel?: 0 | 1 | 2 }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current || !thumb) return;
    const img = new ImageData(thumb.width, thumb.height);
    for (let i = 0; i < thumb.data.length; i += 4) {
      if (channel === undefined) { img.data.set(thumb.data.subarray(i, i + 4), i); continue; }
      const v = thumb.data[i + channel]!;
      img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = thumb.data[i + 3]!;
    }
    ref.current.getContext('2d')!.putImageData(img, 0, 0);
  }, [thumb, channel]);
  if (!thumb) return null;
  return <canvas ref={ref} width={thumb.width} height={thumb.height} style={{ background: 'repeating-conic-gradient(#ccc 0% 25%, #fff 0% 50%) 50% / 8px 8px', ...style }} />;
}

export function PropertiesPanel() {
  const doc = useActiveDocument();
  const units = useView((s) => s.units);
  if (!doc) return <div className="pbody muted">No properties.</div>;
  const layer = doc.layers.find((l) => l.id === doc.activeLayerId);
  const u = (px: number) => `${formatUnit(pxToUnit(px, units, doc.resolution), units)} ${units}`;
  return (
    <div className="pbody">
      <div className="plabel" style={{ fontWeight: 600, marginBottom: 6 }}>Document</div>
      <div className="form-grid" style={{ gridTemplateColumns: '90px 1fr' }}>
        <label>Width</label><span>{u(doc.width)}</span>
        <label>Height</label><span>{u(doc.height)}</span>
        <label>Resolution</label><span>{doc.resolution} ppi</span>
        <label>Mode</label><span>{doc.colorMode} / {doc.bitDepth}-bit</span>
        <label>Memory</label><span>{(doc.memoryBytes() / 1048576).toFixed(1)} MB</span>
      </div>
      {layer && <>
        <div className="plabel" style={{ fontWeight: 600, margin: '12px 0 6px' }}>Pixel Layer: {layer.name}</div>
        <div className="form-grid" style={{ gridTemplateColumns: '90px 1fr' }}>
          <label>Blend</label>
          <select value={layer.blendMode} onChange={(e) => docCommands.setLayerProps(doc, layer.id, { blendMode: e.target.value as typeof layer.blendMode })}>
            {BLEND_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <label>Opacity</label><span>{Math.round(layer.opacity * 100)}%</span>
          <label>Visible</label><span>{layer.visible ? 'Yes' : 'No'}</span>
          <label>Locked</label><span>{layer.locked ? 'Yes' : 'No'}</span>
        </div>
      </>}
      <div className="plabel" style={{ fontWeight: 600, margin: '12px 0 6px' }}>Quick Actions</div>
      <div className="prow" style={{ flexWrap: 'wrap' }}>
        <button className="btn" disabled title="Phase 12">Remove Background</button>
        <button className="btn" disabled title="Phase 12">Select Subject</button>
        <button className="btn" disabled title="Phase 2">Image Size…</button>
      </div>
      <div className="note">Quick actions are enabled as their phases land (see Help › Feature Status).</div>
    </div>
  );
}

export function HistoryPanel() {
  const doc = useActiveDocument();
  if (!doc) return <div className="pbody muted">No history.</div>;
  const entries = doc.history.entries();
  const pos = doc.history.position;
  return (
    <div className="pbody flush" data-testid="history-panel" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ overflowY: 'auto', maxHeight: 320 }}>
        <div className={`list-row${pos === 0 ? ' active' : ''}`} onClick={() => doc.history.jumpTo(0)}>
          <Camera size={13} /> <span>{doc.name}</span>
        </div>
        {entries.map((e) => (
          <div key={e.index} className={`list-row${pos === e.index ? ' active' : ''}${e.index > pos ? ' future' : ''}`} onClick={() => doc.history.jumpTo(e.index)} data-history={e.label}>
            <span style={{ width: 13 }} />{e.label}
          </div>
        ))}
      </div>
      <div className="pfooter">
        <span className="small muted" style={{ marginRight: 'auto', paddingLeft: 4 }}>{entries.length} states · limit {doc.history.maxStates}</span>
        <button className="icon-btn" title="Delete states after current (undo then new action)" disabled={!doc.history.canRedo} onClick={() => doc.history.jumpTo(pos)}><Trash2 size={13} /></button>
      </div>
    </div>
  );
}

export function ChannelsPanel() {
  const doc = useActiveDocument();
  const thumb = useThumbnail(doc, 32, 32);
  if (!doc) return <div className="pbody muted">No channels.</div>;
  const rows: { name: string; ch?: 0 | 1 | 2; key: string }[] = [
    { name: doc.colorMode === 'Grayscale' ? 'Gray' : 'RGB', key: 'Mod+2' },
    { name: 'Red', ch: 0, key: 'Mod+3' }, { name: 'Green', ch: 1, key: 'Mod+4' }, { name: 'Blue', ch: 2, key: 'Mod+5' },
  ];
  return (
    <div className="pbody flush">
      {rows.map((r, i) => (
        <div key={r.name} className={`list-row${i === 0 ? ' active' : ''}`} style={{ height: 40 }}>
          <ThumbCanvas thumb={thumb} channel={r.ch} />
          <span style={{ flex: 1 }}>{r.name}</span>
          <span className="small muted">{r.key.replace('Mod', 'Ctrl')}</span>
        </div>
      ))}
      <div className="pbody note">Alpha channels and saved selections arrive in Phase 8; per-channel editing in Phase 7.</div>
    </div>
  );
}

export function PathsPanel() {
  return (
    <div className="pbody">
      <div className="muted">No paths in this document.</div>
      <div className="note">Paths are created with the Pen and Shape tools, which arrive in Phase 5 (Bézier path engine, work paths, vector masks).</div>
    </div>
  );
}

export function NavigatorPanel() {
  const doc = useActiveDocument();
  useView((s) => s.tick);
  const thumb = useThumbnail(doc, 250, 170);
  const wrap = useRef<HTMLDivElement>(null);
  const vp = getViewport(doc?.id);
  if (!doc || !vp || !thumb) return <div className="pbody muted">No document.</div>;
  const s = thumb.width / doc.width;
  const corners = [{ x: 0, y: 0 }, { x: vp.viewWidth, y: 0 }, { x: vp.viewWidth, y: vp.viewHeight }, { x: 0, y: vp.viewHeight }].map((p) => vp.screenToDoc(p));
  const poly = corners.map((p) => `${p.x * s},${p.y * s}`).join(' ');
  const centerOn = (e: React.PointerEvent) => {
    const el = wrap.current!.querySelector('canvas')!;
    const go = (cx: number, cy: number) => {
      const r = el.getBoundingClientRect();
      const dx = (cx - r.left) / s, dy = (cy - r.top) / s;
      const cur = vp.screenToDoc({ x: vp.viewWidth / 2, y: vp.viewHeight / 2 });
      const a = vp.docToScreen(cur), b = vp.docToScreen({ x: dx, y: dy });
      vp.panBy(a.x - b.x, a.y - b.y);
      useView.getState().redraw();
    };
    go(e.clientX, e.clientY);
    const move = (ev: PointerEvent) => go(ev.clientX, ev.clientY);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const zoomPct = Math.round(vp.zoom * 10000) / 100;
  const setZoom = (z: number) => { vp.zoomAt({ x: vp.viewWidth / 2, y: vp.viewHeight / 2 }, z); useView.getState().redraw(); };
  return (
    <div className="pbody" data-testid="navigator-panel">
      <div ref={wrap} style={{ position: 'relative', display: 'flex', justifyContent: 'center', background: 'var(--bg-pasteboard)', padding: 6, cursor: 'move' }} onPointerDown={centerOn}>
        <div style={{ position: 'relative' }}>
          <ThumbCanvas thumb={thumb} style={{ display: 'block' }} />
          <svg width={thumb.width} height={thumb.height} style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
            <polygon points={poly} fill="none" stroke="#ff2a2a" strokeWidth={1.5} />
          </svg>
        </div>
      </div>
      <div className="prow" style={{ marginTop: 6 }}>
        <input type="number" value={zoomPct} min={1} max={3200} style={{ width: 64 }} onChange={(e) => setZoom(Number(e.target.value) / 100)} />%
        <input type="range" min={0} max={1000} value={Math.round(((Math.log(vp.zoom) - Math.log(0.01)) / (Math.log(32) - Math.log(0.01))) * 1000)}
          onChange={(e) => setZoom(Math.exp(Math.log(0.01) + (Number(e.target.value) / 1000) * (Math.log(32) - Math.log(0.01))))} />
      </div>
    </div>
  );
}

export function InfoPanel() {
  const info = useInfo();
  const doc = useActiveDocument();
  const units = useView((s) => s.units);
  const fg = useTools((s) => s.foreground);
  const rgba = info.rgba;
  const hsv = rgba ? rgbToHsv({ r: rgba[0], g: rgba[1], b: rgba[2] }) : null;
  const fmt = (v: number | null) => (v === null || !doc ? '—' : formatUnit(pxToUnit(v, units, doc.resolution), units));
  return (
    <div className="pbody" data-testid="info-panel">
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div>
          <div className="plabel">RGB</div>
          <div>R: {rgba ? rgba[0] : '—'}</div><div>G: {rgba ? rgba[1] : '—'}</div><div>B: {rgba ? rgba[2] : '—'}</div>
          <div className="muted small">A: {rgba ? Math.round((rgba[3] / 255) * 100) + '%' : '—'}</div>
        </div>
        <div>
          <div className="plabel">HSB</div>
          <div>H: {hsv ? Math.round(hsv.h) + '°' : '—'}</div><div>S: {hsv ? Math.round(hsv.s) + '%' : '—'}</div><div>B: {hsv ? Math.round(hsv.v) + '%' : '—'}</div>
        </div>
        <div>
          <div className="plabel">Position ({units})</div>
          <div>X: {fmt(info.docX)}</div><div>Y: {fmt(info.docY)}</div>
        </div>
        <div>
          <div className="plabel">Document</div>
          <div>W: {doc ? fmt(doc.width) : '—'}</div><div>H: {doc ? fmt(doc.height) : '—'}</div>
        </div>
      </div>
      <SamplerReadouts doc={doc} />
      <div className="note">Foreground: rgb({fg.r}, {fg.g}, {fg.b}).{samplersHint(doc)}</div>
    </div>
  );
}

const NO_POINTS: { x: number; y: number }[] = [];
function samplersHint(doc: PSDocument | undefined): string {
  return doc && (useSamplers.getState().byDoc[doc.id] ?? []).length ? '' : ' Use the Color Sampler Tool (Shift+I) to keep up to 10 colour readouts here.';
}

/** Colour Sampler readouts (#1–#10) and the Ruler measurement; they follow edits to the image. */
function SamplerReadouts({ doc }: { doc: PSDocument | undefined }) {
  const list = useSamplers((s) => (doc ? s.byDoc[doc.id] ?? NO_POINTS : NO_POINTS));
  const line = useRuler((s) => (doc ? s.byDoc[doc.id] ?? null : null));
  const size = useTools((s) => s.eyedropperSample);
  const [, rerender] = useState(0);
  useEffect(() => doc?.events.on('changed', () => rerender((n) => n + 1)), [doc]);
  if (!doc || (!list.length && !line)) return null;
  const r = { point: 0, '3x3': 1, '5x5': 2 }[size];
  const sample = (p: { x: number; y: number }) => {
    let R = 0, G = 0, B = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const px = doc.sampleComposite(p.x + dx, p.y + dy);
      if (!px || px[3] === 0) continue;
      R += px[0]; G += px[1]; B += px[2]; n++;
    }
    return n ? [Math.round(R / n), Math.round(G / n), Math.round(B / n)] as const : null;
  };
  const m = line ? measureLine(line) : null;
  const f = (v: number) => (Math.round(v * 10) / 10).toString();
  return (
    <div style={{ marginTop: 8, borderTop: '1px solid var(--border-soft)', paddingTop: 6 }} data-testid="sampler-readouts">
      {m && <div style={{ marginBottom: 6 }}><span className="plabel">Ruler</span> A: {f(m.angle)}° · L: {f(m.length)} px · W: {f(m.w)} · H: {f(-m.h)}</div>}
      {list.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 8px' }}>
          {list.map((p, i) => {
            const c = sample(p);
            return (
              <div key={i} data-testid={`sampler-${i + 1}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 12, height: 12, border: '1px solid var(--border)', background: c ? `rgb(${c[0]},${c[1]},${c[2]})` : 'transparent', flex: 'none' }} />
                <span><b>#{i + 1}</b> {c ? `${c[0]}, ${c[1]}, ${c[2]}` : '—'}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ActionsPanel() {
  return (
    <div className="pbody flush">
      <div className="list-row" style={{ fontWeight: 600 }}><FolderPlus size={13} /> Default Actions</div>
      <div className="pbody muted small">No actions yet. Every edit already runs through the command system, so recorded actions (Phase 13) will replay the same commands shown in the History panel.</div>
      <div className="pfooter">
        <span className="small" style={{ marginRight: 'auto', paddingLeft: 4, color: 'var(--warn)' }}>Recording &amp; playback: Phase 13</span>
        <button className="icon-btn" disabled title="Stop"><Square size={12} /></button>
        <button className="icon-btn" disabled title="Record"><Circle size={12} /></button>
        <button className="icon-btn" disabled title="Play"><Play size={12} /></button>
        <button className="icon-btn" disabled title="New action"><Plus size={12} /></button>
      </div>
    </div>
  );
}
