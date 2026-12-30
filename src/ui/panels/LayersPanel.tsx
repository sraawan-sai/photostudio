import { useEffect, useRef, useState } from 'react';
import {
  Eye, EyeOff, Lock, Unlock, Plus, Trash2, Copy, FolderPlus, Link, Sparkles, Circle, SlidersHorizontal, Search,
  ChevronRight, ChevronDown, Folder, FolderOpen,
} from 'lucide-react';
import { docCommands, layerGroups, type PSDocument, type Layer, type LayerGroup, type LayerNode } from '@engine/index';
import { useActiveDocument } from '../../store/documentStore';
import { BLEND_MODES } from '../presets';
import * as ed from '../../app/editCommands';

/** Something with an opacity the panel can scrub: a layer or a group. */
type Target = { kind: 'layer'; layer: Layer } | { kind: 'group'; group: LayerGroup };

/** Live-preview opacity while dragging, then commit one undoable step. */
function useScrubCommit(doc: PSDocument | undefined, target: Target | undefined) {
  const start = useRef<number | null>(null);
  const obj = target ? (target.kind === 'layer' ? target.layer : target.group) : undefined;
  return {
    preview(v: number) {
      if (!doc || !obj) return;
      if (start.current === null) start.current = obj.opacity;
      obj.opacity = v;
      doc.touch('view', true);
    },
    commit(v: number) {
      if (!doc || !obj || !target) return;
      const before = start.current ?? obj.opacity;
      start.current = null;
      obj.opacity = before;
      if (before === v) { doc.touch('view', true); return; }
      if (target.kind === 'layer') docCommands.setLayerProps(doc, target.layer.id, { opacity: v });
      else layerGroups.setGroupProps(doc, target.group.id, { opacity: v });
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

/** One row of the panel, top of the list = top of the stack. */
type Row = { kind: 'layer'; layer: Layer; depth: number } | { kind: 'group'; group: LayerGroup; depth: number; open: boolean };

function rowsOf(nodes: LayerNode[], depth: number, out: Row[]): Row[] {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]!;
    if (n.type === 'layer') { out.push({ kind: 'layer', layer: n.layer, depth }); continue; }
    out.push({ kind: 'group', group: n.group, depth, open: !n.group.collapsed });
    if (!n.group.collapsed) rowsOf(n.children, depth + 1, out);
  }
  return out;
}

interface DragState { layerIds: string[]; groupId?: string; over: string | null; place: 'above' | 'below' | 'inside' }

export function LayersPanel() {
  const doc = useActiveDocument();
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const activeGroup = doc?.getGroup(doc.activeGroupId);
  const activeLayer = doc?.layers.find((l) => l.id === doc.activeLayerId);
  const target: Target | undefined = activeGroup ? { kind: 'group', group: activeGroup } : activeLayer ? { kind: 'layer', layer: activeLayer } : undefined;
  const scrub = useScrubCommit(doc, target);

  if (!doc) return <div className="pbody muted">Open or create a document to see its layers.</div>;

  const selected = new Set(doc.selectedLayers().map((l) => l.id));
  const rows: Row[] = query
    ? [...doc.layers].reverse().filter((l) => l.name.toLowerCase().includes(query.toLowerCase())).map((l) => ({ kind: 'layer' as const, layer: l, depth: 0 }))
    : rowsOf(doc.layerTree(), 0, []);
  const rowKey = (r: Row) => (r.kind === 'layer' ? r.layer.id : `g:${r.group.id}`);
  const opacity = target ? (target.kind === 'layer' ? target.layer.opacity : target.group.opacity) : 1;
  const locked = target ? (target.kind === 'layer' ? target.layer.locked : target.group.locked) : false;
  const many = selected.size > 1;
  const allLinked = many && (() => { const ls = doc.selectedLayers(); return !!ls[0]!.linkId && ls.every((l) => l.linkId === ls[0]!.linkId); })();

  /** Click a layer: alone; Ctrl: add or remove it; Shift: everything between it and the active layer. */
  const clickLayer = (e: React.MouseEvent, l: Layer) => {
    if (e.ctrlKey || e.metaKey) {
      const ids = new Set(selected);
      if (ids.has(l.id) && ids.size > 1) {
        ids.delete(l.id);
        const keep = doc.layers.filter((x) => ids.has(x.id));
        layerGroups.selectLayers(doc, [...ids], l.id === doc.activeLayerId ? keep[keep.length - 1]!.id : doc.activeLayerId ?? undefined);
      } else {
        ids.add(l.id);
        layerGroups.selectLayers(doc, [...ids], l.id);
      }
      return;
    }
    if (e.shiftKey && doc.activeLayerId) {
      const order = rows.filter((r): r is Extract<Row, { kind: 'layer' }> => r.kind === 'layer').map((r) => r.layer.id);
      const a = order.indexOf(doc.activeLayerId), b = order.indexOf(l.id);
      if (a >= 0 && b >= 0) {
        const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
        layerGroups.selectLayers(doc, [...new Set([...selected, ...range])], l.id);
        return;
      }
    }
    docCommands.setActiveLayer(doc, l.id);
  };

  const clickGroup = (e: React.MouseEvent, g: LayerGroup) => {
    if (e.ctrlKey || e.metaKey) {
      const ids = new Set([...selected, ...doc.groupLayers(g.id).map((l) => l.id)]);
      layerGroups.selectLayers(doc, [...ids]);
      return;
    }
    layerGroups.selectGroup(doc, g.id);
  };

  const startDrag = (e: React.DragEvent, r: Row) => {
    e.dataTransfer.setData('text/x-layer', rowKey(r));
    e.dataTransfer.effectAllowed = 'move';
    if (r.kind === 'group') setDrag({ layerIds: [], groupId: r.group.id, over: null, place: 'above' });
    else setDrag({ layerIds: selected.has(r.layer.id) ? [...selected] : [r.layer.id], over: null, place: 'above' });
  };

  const overRow = (e: React.DragEvent, r: Row) => {
    if (!drag) return;
    e.preventDefault();
    const b = e.currentTarget.getBoundingClientRect(), f = (e.clientY - b.top) / b.height;
    // a group row: top third above it, middle into it, bottom third below it
    const place: DragState['place'] = r.kind === 'group' ? (f < 0.3 ? 'above' : f > 0.7 && !r.open ? 'below' : 'inside') : f < 0.5 ? 'above' : 'below';
    if (drag.over !== rowKey(r) || drag.place !== place) setDrag({ ...drag, over: rowKey(r), place });
  };

  const drop = (e: React.DragEvent, r: Row) => {
    e.preventDefault();
    if (!drag) return;
    const item = { layerIds: drag.layerIds, groupId: drag.groupId };
    if (r.kind === 'group') layerGroups.moveItems(doc, item, { groupId: r.group.id }, drag.place);
    else if (!drag.layerIds.includes(r.layer.id)) layerGroups.moveItems(doc, item, { layerId: r.layer.id }, drag.place === 'inside' ? 'above' : drag.place);
    setDrag(null);
  };

  const rename = (r: Row, v: string) => {
    if (r.kind === 'layer') { if (v && v !== r.layer.name) docCommands.setLayerProps(doc, r.layer.id, { name: v }); }
    else if (v && v !== r.group.name) layerGroups.setGroupProps(doc, r.group.id, { name: v });
    setRenaming(null);
  };

  const nameBox = (r: Row, name: string, italic: boolean) => (
    <div className="lname" onDoubleClick={() => setRenaming(rowKey(r))}>
      {renaming === rowKey(r) ? (
        <input type="text" autoFocus defaultValue={name}
          onBlur={(e) => rename(r, e.target.value.trim())}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); e.stopPropagation(); }} />
      ) : (
        <span style={{ fontStyle: italic ? 'italic' : undefined }}>{name}</span>
      )}
    </div>
  );

  const dropClass = (r: Row) => (drag?.over === rowKey(r) ? ` drop-${drag.place}` : '');

  return (
    <div className="pbody flush" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }} data-testid="layers-panel">
      <div className="layers-top">
        <label style={{ gridColumn: '1 / -1' }}><Search size={12} />
          <input type="text" placeholder="Filter by name" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <select
          value={target?.kind === 'layer' ? target.layer.blendMode : 'normal'}
          disabled={target?.kind !== 'layer'}
          title={target?.kind === 'group' ? 'Groups pass their layers\u2019 blending through' : 'Blend mode (non-Normal modes render from Phase 6)'}
          onChange={(e) => target?.kind === 'layer' && docCommands.setLayerProps(doc, target.layer.id, { blendMode: e.target.value as Layer['blendMode'] })}
        >
          {BLEND_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <label>Opacity
          <input type="number" min={0} max={100} value={Math.round(opacity * 100)} disabled={!target} data-testid="layer-opacity"
            onChange={(e) => { const v = Math.min(100, Math.max(0, Number(e.target.value))) / 100; scrub.preview(v); scrub.commit(v); }} />
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          <input type="range" min={0} max={100} value={Math.round(opacity * 100)} disabled={!target}
            onChange={(e) => scrub.preview(Number(e.target.value) / 100)}
            onPointerUp={(e) => scrub.commit(Number((e.target as HTMLInputElement).value) / 100)}
            onKeyUp={(e) => scrub.commit(Number((e.target as HTMLInputElement).value) / 100)} />
        </label>
        <label>Lock
          <button className={`icon-btn${locked ? ' on' : ''}`} disabled={!target} title={target?.kind === 'group' ? 'Lock group' : 'Lock all'}
            onClick={() => {
              if (target?.kind === 'group') layerGroups.setGroupProps(doc, target.group.id, { locked: !target.group.locked });
              else if (target) docCommands.setLayerProps(doc, target.layer.id, { locked: !target.layer.locked }, target.layer.locked ? 'Unlock Layer' : 'Lock Layer');
            }}>
            {locked ? <Lock size={13} /> : <Unlock size={13} />}
          </button>
        </label>
        <label title="Fill opacity arrives with layer effects (Phase 6)">Fill <input type="number" value={100} disabled /></label>
      </div>
      <div style={{ overflowY: 'auto', flex: 1, minHeight: 60 }} onDragEnd={() => setDrag(null)}>
        {rows.map((r) => {
          const indent = <span className="indent" style={{ width: r.depth * 14 }} />;
          if (r.kind === 'group') {
            const g = r.group;
            const hiddenAbove = doc.groupChain(g.parentId).some((p) => !p.visible);
            return (
              <div key={rowKey(r)} data-group={g.name}
                className={`layer-row group-row${doc.activeGroupId === g.id ? ' active' : ''}${dropClass(r)}${hiddenAbove ? ' dimmed' : ''}`}
                onClick={(e) => clickGroup(e, g)}
                draggable={renaming !== rowKey(r)} onDragStart={(e) => startDrag(e, r)} onDragOver={(e) => overRow(e, r)} onDrop={(e) => drop(e, r)}>
                <button className="icon-btn eye" title={g.visible ? 'Hide group' : 'Show group'}
                  onClick={(e) => { e.stopPropagation(); layerGroups.setGroupProps(doc, g.id, { visible: !g.visible }); }}>
                  {g.visible ? <Eye size={14} /> : <EyeOff size={14} className="muted" />}
                </button>
                {indent}
                <span className="twisty" title={r.open ? 'Close group' : 'Open group'} data-testid="group-twisty"
                  onClick={(e) => { e.stopPropagation(); layerGroups.setGroupProps(doc, g.id, { collapsed: r.open }); }}>
                  {r.open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </span>
                {r.open ? <FolderOpen size={16} className="folder" /> : <Folder size={16} className="folder" />}
                {nameBox(r, g.name, false)}
                {g.opacity < 1 && <span className="small muted">{Math.round(g.opacity * 100)}%</span>}
                {g.locked && <Lock size={12} className="muted" />}
              </div>
            );
          }
          const l = r.layer;
          const dimmed = doc.groupChain(l.groupId).some((p) => !p.visible);
          return (
            <div
              key={rowKey(r)}
              className={`layer-row${l.id === doc.activeLayerId && !doc.activeGroupId ? ' active' : selected.has(l.id) ? ' selected' : ''}${dropClass(r)}${dimmed ? ' dimmed' : ''}`}
              onClick={(e) => clickLayer(e, l)}
              draggable={renaming !== rowKey(r)}
              onDragStart={(e) => startDrag(e, r)} onDragOver={(e) => overRow(e, r)} onDrop={(e) => drop(e, r)}
              data-layer={l.name}
              data-selected={selected.has(l.id) ? 'true' : undefined}
            >
              <button className="icon-btn eye" title={l.visible ? 'Hide layer' : 'Show layer'}
                onClick={(e) => { e.stopPropagation(); docCommands.setLayerProps(doc, l.id, { visible: !l.visible }); }}>
                {l.visible ? <Eye size={14} /> : <EyeOff size={14} className="muted" />}
              </button>
              {indent}
              <Thumb doc={doc} layer={l} />
              {nameBox(r, l.name, l.name === 'Background')}
              {l.linkId && <span className="linked" title="Linked: moves with the other linked layers"><Link size={12} /></span>}
              {l.blendMode !== 'normal' && <span className="small muted" title="Blend mode set; renders from Phase 6">{l.blendMode}</span>}
              {l.locked && <Lock size={12} className="muted" />}
            </div>
          );
        })}
        {rows.length === 0 && <div className="pbody muted">No layers match “{query}”.</div>}
      </div>
      <div className="pfooter">
        <button className={`icon-btn${allLinked ? ' on' : ''}`} data-testid="link-layers" disabled={!many && !activeLayer?.linkId}
          title={allLinked || (!many && activeLayer?.linkId) ? 'Unlink layers' : 'Link layers (select two or more with Ctrl-click or Shift-click)'}
          onClick={ed.toggleLinkLayers}><Link size={14} /></button>
        <button className="icon-btn" disabled title="Layer style (Phase 6)"><Sparkles size={14} /></button>
        <button className="icon-btn" disabled title="Add mask (Phase 6)"><Circle size={14} /></button>
        <button className="icon-btn" disabled title="New adjustment layer (Phase 7)"><SlidersHorizontal size={14} /></button>
        <button className="icon-btn" data-testid="group-layers" title="Group the selected layers (Ctrl+G)" onClick={ed.groupSelectedLayers}><FolderPlus size={14} /></button>
        <button className="icon-btn" title="Duplicate (Ctrl+J)" onClick={() => ed.duplicateOrViaCopy(docCommands.duplicateLayer)}><Copy size={14} /></button>
        <button className="icon-btn" title="Create a new layer" data-testid="new-layer" onClick={() => docCommands.addLayer(doc)}><Plus size={14} /></button>
        <button className="icon-btn" title={activeGroup ? 'Delete group and its layers' : many ? 'Delete the selected layers' : 'Delete layer'} data-testid="delete-layer"
          disabled={doc.layers.length < 2} onClick={ed.deleteSelectedLayers}><Trash2 size={14} /></button>
      </div>
    </div>
  );
}
