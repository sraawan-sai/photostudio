import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Lock, Unlock, Plus, Trash2, Copy, FolderPlus, Link, Sparkles, Circle, SlidersHorizontal, Search } from 'lucide-react';
import { docCommands, type PSDocument, type Layer } from '@engine/index';
import { useActiveDocument } from '../../store/documentStore';
import { BLEND_MODES } from '../presets';

/** Live-preview a numeric layer property while dragging, then commit one undoable step. */
function useScrubCommit(doc: PSDocument | undefined, layer: Layer | undefined) {
  const start = useRef<number | null>(null);
  return {
    preview(v: number) {
      if (!doc || !layer) return;
      if (start.current === null) start.current = layer.opacity;
      layer.opacity = v;
      doc.touch('view', true);
    },
    commit(v: number) {
      if (!doc || !layer) return;
      const before = start.current ?? layer.opacity;
      start.current = null;
      layer.opacity = before;
      if (before !== v) docCommands.setLayerProps(doc, layer.id, { opacity: v });
      else doc.touch('view', true);
    },
  };
}

function Thumb({ doc, layer }: { doc: PSDocument; layer: Layer }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tw = 34, th = 34;
  const s = Math.min(tw / doc.width, th / doc.height);
  const w = Math.max(1, Math.round(doc.width * s)), h = Math.max(1, Math.round(doc.height * s));
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    // sample the layer down without allocating a full-size canvas
    const out = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
      const sy = Math.min(doc.height - 1, Math.floor((y + 0.5) / s));
      for (let x = 0; x < w; x++) {
        const sx = Math.min(doc.width - 1, Math.floor((x + 0.5) / s));
        const lx = sx - layer.x, ly = sy - layer.y;
        if (lx < 0 || ly < 0 || lx >= layer.width || ly >= layer.height) continue;
        const si = (ly * layer.width + lx) * 4, di = (y * w + x) * 4;
        out.data[di] = layer.pixels[si]!; out.data[di + 1] = layer.pixels[si + 1]!;
        out.data[di + 2] = layer.pixels[si + 2]!; out.data[di + 3] = layer.pixels[si + 3]!;
      }
    }
    c.getContext('2d')!.putImageData(out, 0, 0);
  }, [doc, layer, layer.revision, layer.x, layer.y, w, h, s]);
  return <canvas ref={ref} width={w} height={h} style={{ width: w, height: h }} />;
}

export function LayersPanel() {
  const doc = useActiveDocument();
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; over: string | null; below: boolean } | null>(null);
  const active = doc?.layers.find((l) => l.id === doc.activeLayerId);
  const scrub = useScrubCommit(doc, active);

  if (!doc) return <div className="pbody muted">Open or create a document to see its layers.</div>;

  const shown = [...doc.layers].reverse().filter((l) => !query || l.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="pbody flush" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }} data-testid="layers-panel">
      <div className="layers-top">
        <label style={{ gridColumn: '1 / -1' }}><Search size={12} />
          <input type="text" placeholder="Filter by name" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <select
          value={active?.blendMode ?? 'normal'}
          disabled={!active}
          title="Blend mode (non-Normal modes render from Phase 6)"
          onChange={(e) => active && docCommands.setLayerProps(doc, active.id, { blendMode: e.target.value as Layer['blendMode'] })}
        >
          {BLEND_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <label>Opacity
          <input type="number" min={0} max={100} value={Math.round((active?.opacity ?? 1) * 100)} disabled={!active}
            onChange={(e) => { const v = Math.min(100, Math.max(0, Number(e.target.value))) / 100; scrub.preview(v); scrub.commit(v); }} />
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          <input type="range" min={0} max={100} value={Math.round((active?.opacity ?? 1) * 100)} disabled={!active}
            onChange={(e) => scrub.preview(Number(e.target.value) / 100)}
            onPointerUp={(e) => scrub.commit(Number((e.target as HTMLInputElement).value) / 100)}
            onKeyUp={(e) => scrub.commit(Number((e.target as HTMLInputElement).value) / 100)} />
        </label>
        <label>Lock
          <button className={`icon-btn${active?.locked ? ' on' : ''}`} disabled={!active} title="Lock all"
            onClick={() => active && docCommands.setLayerProps(doc, active.id, { locked: !active.locked }, active.locked ? 'Unlock Layer' : 'Lock Layer')}>
            {active?.locked ? <Lock size={13} /> : <Unlock size={13} />}
          </button>
        </label>
        <label title="Fill opacity arrives with layer effects (Phase 6)">Fill <input type="number" value={100} disabled /></label>
      </div>
      <div style={{ overflowY: 'auto', flex: 1, minHeight: 60 }}>
        {shown.map((l) => (
          <div
            key={l.id}
            className={`layer-row${l.id === doc.activeLayerId ? ' active' : ''}${drag?.over === l.id ? (drag.below ? ' drop-below' : ' drop-above') : ''}`}
            onClick={() => docCommands.setActiveLayer(doc, l.id)}
            draggable={renaming !== l.id}
            onDragStart={(e) => { e.dataTransfer.setData('text/x-layer', l.id); setDrag({ id: l.id, over: null, below: false }); }}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              setDrag({ ...drag, over: l.id, below: e.clientY > r.top + r.height / 2 });
            }}
            onDragEnd={() => setDrag(null)}
            onDrop={(e) => {
              e.preventDefault();
              if (!drag || drag.id === l.id) { setDrag(null); return; }
              const targetIdx = doc.layers.findIndex((x) => x.id === l.id);
              const fromIdx = doc.layers.findIndex((x) => x.id === drag.id);
              // UI list is top→bottom; "below" in UI means lower stack index
              let to = drag.below ? targetIdx : targetIdx + 1;
              if (fromIdx < to) to -= 1;
              docCommands.moveLayer(doc, drag.id, to);
              setDrag(null);
            }}
            data-layer={l.name}
          >
            <button className="icon-btn eye" title={l.visible ? 'Hide layer' : 'Show layer'}
              onClick={(e) => { e.stopPropagation(); docCommands.setLayerProps(doc, l.id, { visible: !l.visible }); }}>
              {l.visible ? <Eye size={14} /> : <EyeOff size={14} className="muted" />}
            </button>
            <Thumb doc={doc} layer={l} />
            <div className="lname" onDoubleClick={() => setRenaming(l.id)}>
              {renaming === l.id ? (
                <input type="text" autoFocus defaultValue={l.name}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== l.name) docCommands.setLayerProps(doc, l.id, { name: v }); setRenaming(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); e.stopPropagation(); }} />
              ) : (
                <span style={{ fontStyle: l.name === 'Background' ? 'italic' : undefined }}>{l.name}</span>
              )}
            </div>
            {l.blendMode !== 'normal' && <span className="small muted" title="Blend mode set; renders from Phase 6">{l.blendMode}</span>}
            {l.locked && <Lock size={12} className="muted" />}
          </div>
        ))}
        {shown.length === 0 && <div className="pbody muted">No layers match “{query}”.</div>}
      </div>
      <div className="pfooter">
        <button className="icon-btn" disabled title="Link layers (Phase 2)"><Link size={14} /></button>
        <button className="icon-btn" disabled title="Layer style (Phase 6)"><Sparkles size={14} /></button>
        <button className="icon-btn" disabled title="Add mask (Phase 6)"><Circle size={14} /></button>
        <button className="icon-btn" disabled title="New adjustment layer (Phase 7)"><SlidersHorizontal size={14} /></button>
        <button className="icon-btn" disabled title="New group (Phase 2)"><FolderPlus size={14} /></button>
        <button className="icon-btn" title="Duplicate layer" onClick={() => active && docCommands.duplicateLayer(doc, active.id)}><Copy size={14} /></button>
        <button className="icon-btn" title="Create a new layer" data-testid="new-layer" onClick={() => docCommands.addLayer(doc)}><Plus size={14} /></button>
        <button className="icon-btn" title="Delete layer" disabled={doc.layers.length < 2} onClick={() => active && docCommands.deleteLayer(doc, active.id)}><Trash2 size={14} /></button>
      </div>
    </div>
  );
}
