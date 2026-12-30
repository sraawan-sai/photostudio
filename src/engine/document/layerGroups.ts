/**
 * Working with several layers at once: multi-layer selection, linked layers and layer groups.
 *
 * Groups hold no pixels. A layer belongs to its innermost group through `groupId`, groups nest
 * through `parentId`, and a group's layers always sit next to each other in `doc.layers`
 * (every command here re-orders the stack to keep that true). Structural edits are recorded as
 * one undo step that restores the whole layer structure.
 */
import type { PSDocument, Layer, LayerGroup, LayerNode } from './Document';
import type { LayerPixels } from './commands';
import { uid } from '../util/id';

// ---------------------------------------------------------------------------------------------
// structure snapshots (order, groups, links, selection) for undo

interface Structure {
  order: Layer[];
  groupOf: Map<Layer, string | undefined>;
  linkOf: Map<Layer, string | undefined>;
  groups: LayerGroup[];
  groupProps: Map<LayerGroup, LayerGroup>;
  active: string | null;
  selected: string[];
  activeGroup: string | null;
}

function snapshot(doc: PSDocument): Structure {
  return {
    order: doc.layers.slice(),
    groupOf: new Map(doc.layers.map((l) => [l, l.groupId])),
    linkOf: new Map(doc.layers.map((l) => [l, l.linkId])),
    groups: doc.groups.slice(),
    groupProps: new Map(doc.groups.map((g) => [g, { ...g }])),
    active: doc.activeLayerId,
    selected: doc.selectedLayerIds.slice(),
    activeGroup: doc.activeGroupId,
  };
}

function setOpt<T extends object, K extends keyof T>(o: T, k: K, v: T[K] | undefined): void {
  if (v === undefined) delete o[k]; else o[k] = v;
}

function restore(doc: PSDocument, s: Structure): void {
  doc.layers = s.order.slice();
  for (const [l, g] of s.groupOf) setOpt(l, 'groupId', g);
  for (const [l, k] of s.linkOf) setOpt(l, 'linkId', k);
  doc.groups = s.groups.slice();
  for (const [g, p] of s.groupProps) { Object.assign(g, p); if (p.parentId === undefined) delete g.parentId; }
  doc.activeLayerId = s.active;
  doc.selectedLayerIds = s.selected.slice();
  doc.activeGroupId = s.activeGroup;
  doc.touch('layers', true);
}

/** Run `mutate`, then record the change as one undoable step. Returns false when nothing changed. */
function structural(doc: PSDocument, label: string, mutate: () => void, bytes?: number): boolean {
  const before = snapshot(doc);
  mutate();
  normalizeOrder(doc);
  const after = snapshot(doc);
  if (sameStructure(before, after)) return false;
  restore(doc, before);
  doc.history.push({ label, bytes, do: () => restore(doc, after), undo: () => restore(doc, before) });
  return true;
}

function sameStructure(a: Structure, b: Structure): boolean {
  if (a.order.length !== b.order.length || a.order.some((l, i) => l !== b.order[i])) return false;
  for (const l of a.order) if (a.groupOf.get(l) !== b.groupOf.get(l) || a.linkOf.get(l) !== b.linkOf.get(l)) return false;
  if (a.groups.length !== b.groups.length) return false;
  for (const g of a.groups) {
    const p = a.groupProps.get(g), q = b.groupProps.get(g);
    if (!p || !q || JSON.stringify(p) !== JSON.stringify(q)) return false;
  }
  return a.active === b.active && a.activeGroup === b.activeGroup && a.selected.join() === b.selected.join();
}

/** Put the stack in tree order, so every group's layers are next to each other. */
export function normalizeOrder(doc: PSDocument): void {
  const out: Layer[] = [];
  const walk = (nodes: LayerNode[]) => { for (const n of nodes) if (n.type === 'layer') out.push(n.layer); else walk(n.children); };
  walk(doc.layerTree());
  doc.layers = out;
  // a group may not end up inside itself
  for (const g of doc.groups) {
    const seen = new Set<string>([g.id]);
    let p = doc.getGroup(g.parentId);
    while (p) { if (seen.has(p.id)) { delete g.parentId; break; } seen.add(p.id); p = doc.getGroup(p.parentId); }
  }
}

// ---------------------------------------------------------------------------------------------
// selection (not undoable, like picking a layer)

/** Select several layers. `active` (default: the topmost) is the one tools paint on. */
export function selectLayers(doc: PSDocument, ids: string[], active?: string, groupId: string | null = null): void {
  const valid = doc.layers.filter((l) => ids.includes(l.id)).map((l) => l.id);
  if (!valid.length) return;
  const act = active && valid.includes(active) ? active : valid[valid.length - 1]!;
  doc.activeLayerId = act;
  doc.selectedLayerIds = valid;
  doc.activeGroupId = groupId && doc.getGroup(groupId) ? groupId : null;
  doc.touch('view');
}

/** Pick a group in the Layers panel: all its layers are selected and move together. */
export function selectGroup(doc: PSDocument, groupId: string): void {
  const members = doc.groupLayers(groupId);
  if (!members.length) return;
  selectLayers(doc, members.map((l) => l.id), members[members.length - 1]!.id, groupId);
}

/** The selected layers plus every layer linked to one of them (bottom → top). */
export function withLinked(doc: PSDocument, layers: Layer[]): Layer[] {
  const links = new Set(layers.map((l) => l.linkId).filter(Boolean));
  const ids = new Set(layers.map((l) => l.id));
  return doc.layers.filter((l) => ids.has(l.id) || (l.linkId && links.has(l.linkId)));
}

/** What Move and Free Transform act on: the selected layers and the layers linked to them. */
export function movingLayers(doc: PSDocument): Layer[] {
  return withLinked(doc, doc.selectedLayers());
}

// ---------------------------------------------------------------------------------------------
// groups

function nextGroupName(doc: PSDocument): string {
  let n = doc.groups.length + 1;
  for (;;) {
    const name = `Group ${n}`;
    if (!doc.groups.some((g) => g.name === name)) return name;
    n++;
  }
}

/** The direct child of `parent` (a layer or a group) that contains this layer. */
function itemUnder(doc: PSDocument, layer: Layer, parent: string | undefined): { kind: 'layer'; layer: Layer } | { kind: 'group'; group: LayerGroup } | null {
  if (layer.groupId === parent) return { kind: 'layer', layer };
  for (const g of doc.groupChain(layer.groupId)) if (g.parentId === parent) return { kind: 'group', group: g };
  return null;
}

/**
 * Layer › Group Layers (Ctrl+G): put the selected layers in a new group, placed where the
 * topmost of them is. Groups they are in that sit inside the same parent move in whole.
 */
export function groupLayers(doc: PSDocument, ids?: string[]): LayerGroup | null {
  const layers = ids ? doc.layers.filter((l) => ids.includes(l.id)) : doc.selectedLayers();
  if (!layers.length) return null;
  const top = layers[layers.length - 1]!;
  const parent = top.groupId && layers.every((l) => doc.groupChain(l.groupId).some((g) => g.id === top.groupId)) ? top.groupId : commonParent(doc, layers);
  const group: LayerGroup = { id: uid('group'), name: nextGroupName(doc), visible: true, locked: false, opacity: 1, collapsed: false, ...(parent ? { parentId: parent } : {}) };
  const ok = structural(doc, 'Group Layers', () => {
    // decide what moves before changing anything
    const items = layers.map((l) => itemUnder(doc, l, parent));
    doc.groups.push(group);
    const moved = new Set<Layer>();
    for (const item of items) {
      if (!item) continue;
      if (item.kind === 'layer') { item.layer.groupId = group.id; moved.add(item.layer); }
      else { item.group.parentId = group.id; for (const m of doc.groupLayers(item.group.id)) moved.add(m); }
    }
    // gather the grouped layers at the position of the topmost one
    const at = doc.layers.indexOf(top);
    const below = doc.layers.slice(0, at + 1).filter((l) => !moved.has(l));
    const above = doc.layers.slice(at + 1).filter((l) => !moved.has(l));
    doc.layers = [...below, ...doc.layers.filter((l) => moved.has(l)), ...above];
    doc.selectedLayerIds = [...moved].map((l) => l.id);
    doc.activeLayerId = top.id;
    doc.activeGroupId = group.id;
  });
  return ok ? group : null;
}

/** The innermost group that holds all these layers, or undefined for the top level. */
function commonParent(doc: PSDocument, layers: Layer[]): string | undefined {
  const chains = layers.map((l) => doc.groupChain(l.groupId).map((g) => g.id));
  const first = chains[0] ?? [];
  return first.find((id) => chains.every((c) => c.includes(id)));
}

/** Layer › Ungroup Layers (Ctrl+Shift+G): the group's contents move up one level. */
export function ungroup(doc: PSDocument, groupId: string): boolean {
  const g = doc.getGroup(groupId);
  if (!g) return false;
  const members = doc.groupLayers(groupId);
  return structural(doc, 'Ungroup Layers', () => {
    for (const l of doc.layers) if (l.groupId === g.id) setOpt(l, 'groupId', g.parentId);
    for (const c of doc.groups) if (c.parentId === g.id) setOpt(c, 'parentId', g.parentId);
    doc.groups = doc.groups.filter((x) => x !== g);
    if (members.length) { doc.selectedLayerIds = members.map((l) => l.id); doc.activeLayerId = members[members.length - 1]!.id; }
    doc.activeGroupId = null;
  });
}

type GroupProps = Partial<Pick<LayerGroup, 'name' | 'visible' | 'locked' | 'opacity' | 'collapsed'>>;

export function setGroupProps(doc: PSDocument, groupId: string, props: GroupProps, label?: string): void {
  const g = doc.getGroup(groupId);
  if (!g) return;
  const before: GroupProps = {};
  for (const k of Object.keys(props) as (keyof GroupProps)[]) (before as Record<string, unknown>)[k] = g[k];
  const apply = (p: GroupProps) => { Object.assign(g, p); doc.touch('layers', true); };
  if ('collapsed' in props && Object.keys(props).length === 1) { apply(props); return; } // opening a folder is not an edit
  const auto = 'visible' in props ? (props.visible ? 'Show Group' : 'Hide Group')
    : 'name' in props ? 'Rename Group' : 'opacity' in props ? 'Group Opacity' : 'locked' in props ? (props.locked ? 'Lock Group' : 'Unlock Group') : 'Group Properties';
  doc.history.push({ label: label ?? auto, do: () => apply(props), undo: () => apply(before) });
}

// ---------------------------------------------------------------------------------------------
// several layers at once

/** Link the layers, or unlink them when they are already all linked together. */
export function toggleLink(doc: PSDocument, ids?: string[]): 'linked' | 'unlinked' | null {
  const layers = ids ? doc.layers.filter((l) => ids.includes(l.id)) : doc.selectedLayers();
  const allLinked = layers.length > 0 && layers[0]!.linkId !== undefined && layers.every((l) => l.linkId === layers[0]!.linkId);
  if (allLinked) {
    // unlinking the whole set, or a few layers out of it
    structural(doc, 'Unlink Layers', () => {
      for (const l of layers) delete l.linkId;
      const rest = doc.layers.filter((l) => l.linkId === layers[0]!.linkId);
      if (rest.length === 1) delete rest[0]!.linkId; // a link of one is no link
    });
    return 'unlinked';
  }
  if (layers.length < 2) return null;
  const id = uid('link');
  const old = new Set(layers.map((l) => l.linkId).filter(Boolean));
  structural(doc, 'Link Layers', () => {
    // joining links merges them
    for (const l of doc.layers) if (layers.includes(l) || (l.linkId && old.has(l.linkId))) l.linkId = id;
  });
  return 'linked';
}

export function deleteLayers(doc: PSDocument, ids: string[]): boolean {
  const gone = new Set(ids);
  const remaining = doc.layers.filter((l) => !gone.has(l.id));
  if (!remaining.length || remaining.length === doc.layers.length) return false;
  const bytes = doc.layers.filter((l) => gone.has(l.id)).reduce((s, l) => s + l.pixels.byteLength, 0);
  const lowest = doc.layers.findIndex((l) => gone.has(l.id));
  return structural(doc, ids.length > 1 ? 'Delete Layers' : 'Delete Layer', () => {
    doc.layers = remaining;
    const next = remaining[Math.max(0, Math.min(remaining.length - 1, lowest - 1))]!;
    doc.activeLayerId = next.id;
    doc.selectedLayerIds = [next.id];
    doc.activeGroupId = null;
  }, bytes);
}

/** Delete a group and everything in it. */
export function deleteGroup(doc: PSDocument, groupId: string): boolean {
  return deleteLayers(doc, doc.groupLayers(groupId).map((l) => l.id));
}

/** Duplicate the layers (Ctrl+J); the copies sit above the top one and become the selection. */
export function duplicateLayers(doc: PSDocument, ids: string[]): Layer[] {
  const src = doc.layers.filter((l) => ids.includes(l.id));
  if (!src.length) return [];
  const copies = src.map((l): Layer => {
    const { linkId: _drop, ...rest } = l;
    return { ...rest, id: uid('layer'), name: `${l.name} copy`, locked: false, pixels: l.pixels.slice(), revision: 0 };
  });
  const top = src[src.length - 1]!;
  structural(doc, src.length > 1 ? 'Duplicate Layers' : 'Duplicate Layer', () => {
    const at = doc.layers.indexOf(top) + 1;
    // copies of layers in other groups join the top layer's group, so they stay together
    for (const c of copies) setOpt(c, 'groupId', top.groupId);
    doc.layers.splice(at, 0, ...copies);
    doc.selectedLayerIds = copies.map((c) => c.id);
    doc.activeLayerId = copies[copies.length - 1]!.id;
    doc.activeGroupId = null;
  }, copies.reduce((s, c) => s + c.pixels.byteLength, 0));
  return copies;
}

/** Move several layers by whole pixels in one undo step. */
export function translateLayers(doc: PSDocument, ids: string[], dx: number, dy: number, label = 'Move'): void {
  dx = Math.round(dx); dy = Math.round(dy);
  const layers = doc.layers.filter((l) => ids.includes(l.id));
  if (!layers.length || (dx === 0 && dy === 0)) return;
  const start = layers.map((l) => ({ l, x: l.x, y: l.y }));
  const set = (ox: number, oy: number) => {
    for (const s of start) { s.l.x = s.x + ox; s.l.y = s.y + oy; s.l.revision += 1; }
    doc.touch('layers', true);
  };
  doc.history.push({ label, do: () => set(dx, dy), undo: () => set(0, 0) });
}

/** Replace several layers' pixels in one undo step (Free Transform of linked or selected layers). */
export function setLayersPixels(doc: PSDocument, next: Map<string, LayerPixels>, label: string): void {
  const entries = [...next].map(([id, p]) => ({ layer: doc.getLayer(id), next: p })).filter((e): e is { layer: Layer; next: LayerPixels } => !!e.layer);
  if (!entries.length) return;
  const prev = entries.map((e) => ({ layer: e.layer, p: { x: e.layer.x, y: e.layer.y, width: e.layer.width, height: e.layer.height, pixels: e.layer.pixels } }));
  const apply = (list: { layer: Layer; p: LayerPixels }[]) => {
    for (const { layer, p } of list) { layer.x = p.x; layer.y = p.y; layer.width = p.width; layer.height = p.height; layer.pixels = p.pixels; doc.invalidate(layer.id); }
  };
  const after = entries.map((e) => ({ layer: e.layer, p: e.next }));
  const bytes = entries.reduce((s, e) => s + e.next.pixels.byteLength + e.layer.pixels.byteLength, 0);
  doc.history.push({ label, bytes, do: () => apply(after), undo: () => apply(prev) });
}

/**
 * Drag in the Layers panel: move layers (or whole groups) next to a target row.
 * `place` is relative to the target as shown (top of the list = top of the stack);
 * 'inside' drops into a group, at its top.
 */
export function moveItems(doc: PSDocument, item: { layerIds: string[]; groupId?: string }, target: { layerId?: string; groupId?: string }, place: 'above' | 'below' | 'inside'): boolean {
  const moving = item.groupId ? doc.groupLayers(item.groupId) : doc.layers.filter((l) => item.layerIds.includes(l.id));
  if (!moving.length) return false;
  const movingSet = new Set(moving);
  // the group the items end up in, and the layer they go next to
  let parent: string | undefined;
  let anchor: Layer | undefined;
  let after: boolean; // put the items above the anchor in the stack
  if (target.groupId) {
    const tg = doc.getGroup(target.groupId);
    if (!tg) return false;
    if (item.groupId && doc.groupChain(tg.id).some((g) => g.id === item.groupId)) return false; // not into itself
    const members = doc.groupLayers(tg.id).filter((l) => !movingSet.has(l));
    if (place === 'inside') { parent = tg.id; anchor = members[members.length - 1]; after = true; }
    else { parent = tg.parentId; anchor = place === 'above' ? members[members.length - 1] : members[0]; after = place === 'above'; }
  } else {
    const tl = target.layerId ? doc.getLayer(target.layerId) : undefined;
    if (!tl || movingSet.has(tl)) return false;
    if (item.groupId && doc.groupChain(tl.groupId).some((g) => g.id === item.groupId)) return false;
    parent = tl.groupId; anchor = tl; after = place !== 'below';
  }
  return structural(doc, 'Layer Order', () => {
    if (item.groupId) { const g = doc.getGroup(item.groupId)!; setOpt(g, 'parentId', parent); }
    else for (const l of moving) setOpt(l, 'groupId', parent);
    const rest = doc.layers.filter((l) => !movingSet.has(l));
    let at = anchor ? rest.indexOf(anchor) + (after ? 1 : 0) : rest.length;
    if (at < 0) at = rest.length;
    doc.layers = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  });
}

/** Layer › Arrange: move the picked group, or the active layer, past its neighbours inside its own group. */
export function arrange(doc: PSDocument, how: 'forward' | 'backward' | 'front' | 'back'): boolean {
  const groupId = doc.activeGroupId ?? undefined;
  const layer = groupId ? undefined : doc.getLayer(doc.activeLayerId ?? '');
  if (!groupId && !layer) return false;
  const isItem = (n: LayerNode) => (n.type === 'group' ? n.group.id === groupId : n.layer === layer);
  const find = (nodes: LayerNode[]): LayerNode[] | null => {
    if (nodes.some(isItem)) return nodes;
    for (const n of nodes) if (n.type === 'group') { const r = find(n.children); if (r) return r; }
    return null;
  };
  const siblings = find(doc.layerTree());
  if (!siblings) return false;
  const i = siblings.findIndex(isItem);
  const j = how === 'forward' ? i + 1 : how === 'backward' ? i - 1 : how === 'front' ? siblings.length - 1 : 0;
  const other = siblings[j];
  if (!other || j === i) return false;
  const item = groupId ? { layerIds: [], groupId } : { layerIds: [layer!.id] };
  const target = other.type === 'group' ? { groupId: other.group.id } : { layerId: other.layer.id };
  return moveItems(doc, item, target, j > i ? 'above' : 'below');
}
