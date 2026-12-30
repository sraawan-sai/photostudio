import { describe, it, expect } from 'vitest';
import { PSDocument, type Layer } from './Document';
import { addLayer } from './commands';
import * as lg from './layerGroups';

const doc = (w = 4, h = 4) =>
  new PSDocument({ name: 't', width: w, height: h, resolution: 72, colorMode: 'RGB', bitDepth: 8, background: 'white' });

function fill(l: Layer, r: number, g: number, b: number, a = 255) {
  for (let i = 0; i < l.pixels.length; i += 4) { l.pixels[i] = r; l.pixels[i + 1] = g; l.pixels[i + 2] = b; l.pixels[i + 3] = a; }
}
const names = (d: PSDocument) => d.layers.map((l) => l.name);

/** Background + A, B, C (bottom → top) */
function abc() {
  const d = doc();
  const a = addLayer(d, 'A'), b = addLayer(d, 'B'), c = addLayer(d, 'C');
  return { d, a, b, c };
}

describe('multi-layer selection', () => {
  it('selects several layers; picking one layer goes back to one', () => {
    const { d, a, c } = abc();
    lg.selectLayers(d, [a.id, c.id]);
    expect(d.selectedLayers().map((l) => l.name)).toEqual(['A', 'C']);
    expect(d.activeLayerId).toBe(c.id);
    addLayer(d, 'D'); // a new layer becomes the only selection
    expect(d.selectedLayers().map((l) => l.name)).toEqual(['D']);
  });

  it('moves the selected layers together in one undo step', () => {
    const { d, a, b } = abc();
    lg.selectLayers(d, [a.id, b.id]);
    lg.translateLayers(d, d.selectedLayers().map((l) => l.id), 3, -2);
    expect([a.x, a.y, b.x, b.y]).toEqual([3, -2, 3, -2]);
    d.history.undo();
    expect([a.x, a.y, b.x, b.y]).toEqual([0, 0, 0, 0]);
  });

  it('deletes and duplicates several layers', () => {
    const { d, a, c } = abc();
    lg.duplicateLayers(d, [a.id, c.id]);
    expect(names(d)).toEqual(['Background', 'A', 'B', 'C', 'A copy', 'C copy']);
    expect(d.selectedLayers().map((l) => l.name)).toEqual(['A copy', 'C copy']);
    lg.deleteLayers(d, d.selectedLayers().map((l) => l.id));
    expect(names(d)).toEqual(['Background', 'A', 'B', 'C']);
    d.history.undo();
    expect(names(d)).toHaveLength(6);
    expect(lg.deleteLayers(d, d.layers.map((l) => l.id))).toBe(false); // a document keeps one layer
  });
});

describe('linked layers', () => {
  it('link, move one, the linked ones follow; unlink', () => {
    const { d, a, c } = abc();
    expect(lg.toggleLink(d, [a.id, c.id])).toBe('linked');
    expect(a.linkId).toBeDefined();
    expect(a.linkId).toBe(c.linkId);
    d.activeLayerId = a.id; d.selectedLayerIds = [a.id];
    expect(lg.movingLayers(d).map((l) => l.name)).toEqual(['A', 'C']);
    expect(lg.toggleLink(d, [a.id, c.id])).toBe('unlinked');
    expect(a.linkId).toBeUndefined();
    d.history.undo();
    expect(a.linkId).toBe(c.linkId);
    const b = d.layers.find((l) => l.name === 'B')!;
    expect(lg.toggleLink(d, [b.id])).toBe(null); // one layer alone cannot be linked
  });

  it('a duplicate is not linked', () => {
    const { d, a, b } = abc();
    lg.toggleLink(d, [a.id, b.id]);
    const [copy] = lg.duplicateLayers(d, [a.id]);
    expect(copy!.linkId).toBeUndefined();
  });
});

describe('layer groups', () => {
  it('Group Layers gathers the layers where the topmost one is; Ungroup restores', () => {
    const { d, a, c } = abc();
    const g = lg.groupLayers(d, [a.id, c.id])!;
    expect(g.name).toBe('Group 1');
    expect(names(d)).toEqual(['Background', 'B', 'A', 'C']);
    expect(d.groupLayers(g.id).map((l) => l.name)).toEqual(['A', 'C']);
    const tree = d.layerTree();
    expect(tree.map((n) => (n.type === 'layer' ? n.layer.name : `[${n.group.name}]`))).toEqual(['Background', 'B', '[Group 1]']);
    lg.ungroup(d, g.id);
    expect(a.groupId).toBeUndefined();
    expect(d.groups).toHaveLength(0);
    d.history.undo(); // back in the group
    expect(a.groupId).toBe(g.id);
    d.history.undo(); // before grouping
    expect(names(d)).toEqual(['Background', 'A', 'B', 'C']);
    expect(a.groupId).toBeUndefined();
  });

  it('nested groups; grouping a whole group moves it in', () => {
    const { d, a, b, c } = abc();
    const inner = lg.groupLayers(d, [a.id, b.id])!;
    const outer = lg.groupLayers(d, [a.id, b.id, c.id])!;
    expect(inner.parentId).toBe(outer.id);
    expect(c.groupId).toBe(outer.id);
    expect(d.groupLayers(outer.id).map((l) => l.name)).toEqual(['A', 'B', 'C']);
    expect(d.groupChain(a.groupId).map((g) => g.id)).toEqual([inner.id, outer.id]);
    lg.ungroup(d, outer.id);
    expect(inner.parentId).toBeUndefined();
    expect(c.groupId).toBeUndefined();
  });

  it('a hidden group hides its layers; a group at 50 % blends as one', () => {
    const d = doc(1, 1);
    const red = addLayer(d, 'red'), blue = addLayer(d, 'blue');
    fill(red, 255, 0, 0); fill(blue, 0, 0, 255);
    const g = lg.groupLayers(d, [red.id, blue.id])!;
    expect(d.composite().slice(0, 4)).toEqual(new Uint8ClampedArray([0, 0, 255, 255]));
    lg.setGroupProps(d, g.id, { visible: false });
    expect(d.isLayerShown(blue)).toBe(false);
    expect(Array.from(d.composite().slice(0, 4))).toEqual([255, 255, 255, 255]);
    lg.setGroupProps(d, g.id, { visible: true, opacity: 0.5 });
    // the group is flattened first (blue covers red), then blended at 50 %: no red shows through
    const px = Array.from(d.composite().slice(0, 4));
    expect(px[0]).toBeGreaterThan(120); expect(px[0]).toBeLessThan(135);
    expect(px[1]).toBe(px[0]);
    expect(px[2]).toBe(255);
    expect(d.sampleComposite(0, 0)).toEqual(px);
    d.history.undo();
    expect(Array.from(d.composite().slice(0, 4))).toEqual([255, 255, 255, 255]);
  });

  it('a locked group locks its layers; new layers join the picked group', () => {
    const { d, a, b } = abc();
    const g = lg.groupLayers(d, [a.id, b.id])!;
    lg.setGroupProps(d, g.id, { locked: true });
    expect(d.isLayerLocked(a)).toBe(true);
    lg.selectGroup(d, g.id);
    expect(d.selectedLayers().map((l) => l.name)).toEqual(['A', 'B']);
    const n = addLayer(d, 'N');
    expect(n.groupId).toBe(g.id);
    expect(names(d)).toEqual(['Background', 'A', 'B', 'N', 'C']);
    expect(d.groupLayers(g.id).map((l) => l.name)).toEqual(['A', 'B', 'N']);
  });

  it('dragging layers into and out of groups keeps groups together', () => {
    const { d, a, b, c } = abc();
    const g = lg.groupLayers(d, [a.id, b.id])!;
    // C goes into the group, at its top
    lg.moveItems(d, { layerIds: [c.id] }, { groupId: g.id }, 'inside');
    expect(c.groupId).toBe(g.id);
    // A goes out, below the group
    lg.moveItems(d, { layerIds: [a.id] }, { groupId: g.id }, 'below');
    expect(a.groupId).toBeUndefined();
    expect(names(d)).toEqual(['Background', 'A', 'B', 'C']);
    // the whole group goes below A
    lg.moveItems(d, { layerIds: [], groupId: g.id }, { layerId: a.id }, 'below');
    expect(names(d)).toEqual(['Background', 'B', 'C', 'A']);
    // a group cannot go into itself
    const inner = lg.groupLayers(d, [b.id])!;
    expect(lg.moveItems(d, { layerIds: [], groupId: g.id }, { groupId: inner.id }, 'inside')).toBe(false);
    d.history.undo(); d.history.undo(); d.history.undo(); d.history.undo();
    expect(names(d)).toEqual(['Background', 'A', 'B', 'C']);
    expect(c.groupId).toBeUndefined();
  });

  it('deleting a group removes its layers; undo brings them back in the group', () => {
    const { d, a, b } = abc();
    const g = lg.groupLayers(d, [a.id, b.id])!;
    lg.deleteGroup(d, g.id);
    expect(names(d)).toEqual(['Background', 'C']);
    d.history.undo();
    expect(d.groupLayers(g.id).map((l) => l.name)).toEqual(['A', 'B']);
  });
});
