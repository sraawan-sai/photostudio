import { describe, it, expect } from 'vitest';
import { PSDocument, compositeNormal } from './document/Document';
import * as cmd from './document/commands';
import { History } from './history/History';
import { Viewport } from './view/Viewport';
import { pxToUnit, unitToPx, niceTickStep } from './view/units';
import { snapValue } from './view/snap';
import { eventToAccelerator, normalizeAccelerator, findConflicts, displayAccelerator } from './shortcuts/keymap';
import { rgbToHex, hexToRgb, rgbToHsv, hsvToRgb } from './color/color';
import { TOOLS, toolsForKey, TOOL_GROUP_ORDER } from './tools/registry';

const spec = { name: 'T', width: 4, height: 3, resolution: 72, colorMode: 'RGB' as const, bitDepth: 8 as const, background: 'white' as const };

describe('PSDocument', () => {
  it('creates a locked white Background layer', () => {
    const d = new PSDocument(spec);
    expect(d.layers).toHaveLength(1);
    expect(d.layers[0]!.name).toBe('Background');
    expect(d.layers[0]!.locked).toBe(true);
    expect(d.sampleComposite(0, 0)).toEqual([255, 255, 255, 255]);
  });
  it('transparent documents start empty', () => {
    const d = new PSDocument({ ...spec, background: 'transparent' });
    expect(d.sampleComposite(1, 1)).toEqual([0, 0, 0, 0]);
    expect(d.sampleComposite(10, 1)).toBeNull();
  });
  it('rejects invalid sizes', () => {
    expect(() => new PSDocument({ ...spec, width: 0 })).toThrow();
    expect(() => new PSDocument({ ...spec, width: 1.5 })).toThrow();
  });
  it('composites layers with opacity', () => {
    const d = new PSDocument(spec);
    const l = cmd.addLayer(d);
    for (let i = 0; i < l.pixels.length; i += 4) { l.pixels[i] = 0; l.pixels[i + 3] = 255; }
    d.invalidate(l.id);
    cmd.setLayerProps(d, l.id, { opacity: 0.5 });
    const [r, g, b, a] = d.sampleComposite(0, 0)!;
    expect(a).toBe(255);
    expect(r).toBeGreaterThanOrEqual(127); expect(r).toBeLessThanOrEqual(128);
    expect(g).toBe(r); expect(b).toBe(r);
    cmd.setLayerProps(d, l.id, { visible: false });
    expect(d.sampleComposite(0, 0)).toEqual([255, 255, 255, 255]);
  });
  it('compositeNormal: opaque source replaces destination', () => {
    const dst = new Uint8ClampedArray([10, 20, 30, 255]);
    compositeNormal(dst, new Uint8ClampedArray([200, 100, 50, 255]), 1);
    expect([...dst]).toEqual([200, 100, 50, 255]);
  });
});

describe('layer commands + undo', () => {
  it('add/delete/move/rename are undoable', () => {
    const d = new PSDocument(spec);
    const a = cmd.addLayer(d, 'A');
    const b = cmd.addLayer(d, 'B');
    expect(d.layers.map((l) => l.name)).toEqual(['Background', 'A', 'B']);
    cmd.moveLayer(d, b.id, 1);
    expect(d.layers.map((l) => l.name)).toEqual(['Background', 'B', 'A']);
    cmd.setLayerProps(d, a.id, { name: 'Renamed' });
    cmd.deleteLayer(d, b.id);
    expect(d.layers.map((l) => l.name)).toEqual(['Background', 'Renamed']);
    d.history.undo(); d.history.undo(); d.history.undo();
    expect(d.layers.map((l) => l.name)).toEqual(['Background', 'A', 'B']);
    d.history.redo();
    expect(d.layers.map((l) => l.name)).toEqual(['Background', 'B', 'A']);
    d.history.jumpTo(0);
    expect(d.layers).toHaveLength(1);
  });
  it('never deletes the last layer', () => {
    const d = new PSDocument(spec);
    expect(cmd.deleteLayer(d, d.layers[0]!.id)).toBe(false);
  });
  it('guides are undoable', () => {
    const d = new PSDocument(spec);
    const g = cmd.addGuide(d, 'v', 2);
    cmd.moveGuide(d, g.id, 2, 3);
    expect(d.guides[0]!.position).toBe(3);
    d.history.undo();
    expect(d.guides[0]!.position).toBe(2);
    cmd.clearGuides(d);
    expect(d.guides).toHaveLength(0);
    d.history.undo();
    expect(d.guides).toHaveLength(1);
  });
});

describe('History', () => {
  it('drops redo branch and respects state limit', () => {
    const h = new History(3);
    let v = 0;
    const inc = (n: number) => ({ label: `+${n}`, do: () => { v += n; }, undo: () => { v -= n; } });
    h.push(inc(1)); h.push(inc(2)); h.undo();
    h.push(inc(10));
    expect(v).toBe(11);
    expect(h.canRedo).toBe(false);
    h.push(inc(100)); h.push(inc(1000));
    expect(h.entries()).toHaveLength(3);
    expect(h.entries()[0]!.label).toBe('+10');
  });
  it('respects memory budget', () => {
    const h = new History(100, 100);
    for (let i = 0; i < 5; i++) h.push({ label: String(i), bytes: 40, do() {}, undo() {} });
    expect(h.entries()).toHaveLength(2);
  });
});

describe('Viewport', () => {
  it('round-trips coordinates with rotation', () => {
    const v = new Viewport(1000, 800);
    v.setViewSize(1200, 900);
    v.zoom = 2.5; v.panX = 37; v.panY = -12; v.rotation = 33;
    const p = { x: 123.4, y: 567.8 };
    const back = v.screenToDoc(v.docToScreen(p));
    expect(back.x).toBeCloseTo(p.x, 6); expect(back.y).toBeCloseTo(p.y, 6);
  });
  it('zoomAt keeps the anchor point fixed', () => {
    const v = new Viewport(1000, 800);
    v.setViewSize(800, 600); v.fitOnScreen(); v.rotation = 20;
    const anchor = { x: 300, y: 200 };
    const before = v.screenToDoc(anchor);
    v.zoomAt(anchor, 4);
    const after = v.screenToDoc(anchor);
    expect(after.x).toBeCloseTo(before.x, 6); expect(after.y).toBeCloseTo(before.y, 6);
  });
  it('fit centres the document', () => {
    const v = new Viewport(400, 200);
    v.setViewSize(1000, 1000); v.fitOnScreen(0);
    expect(v.zoom).toBeCloseTo(2.5);
    const c = v.docToScreen({ x: 200, y: 100 });
    expect(c.x).toBeCloseTo(500); expect(c.y).toBeCloseTo(500);
  });
  it('zoom steps', () => {
    const v = new Viewport(100, 100); v.setViewSize(100, 100);
    v.zoom = 1; v.zoomIn(); expect(v.zoom).toBe(2);
    v.zoomOut(); v.zoomOut(); expect(v.zoom).toBeCloseTo(0.6667);
  });
});

describe('units & snapping', () => {
  it('converts A4 at 300 ppi', () => {
    expect(Math.round(unitToPx(210, 'mm', 300))).toBe(2480);
    expect(pxToUnit(300, 'in', 300)).toBe(1);
  });
  it('picks nice tick steps', () => {
    expect(niceTickStep(1, 60)).toBe(100);
    expect(niceTickStep(10, 60)).toBe(10);
    expect(niceTickStep(0.3, 60)).toBe(200);
  });
  it('snaps to nearest target within tolerance', () => {
    expect(snapValue(98, { guides: [100], edges: [0], gridSize: 0 }, 5)).toEqual({ value: 100, snapped: true });
    expect(snapValue(90, { guides: [100], edges: [0] }, 5)).toEqual({ value: 90, snapped: false });
    expect(snapValue(52, { guides: [], edges: [], gridSize: 25 }, 4).value).toBe(50);
  });
});

describe('keymap', () => {
  const ev = (key: string, m: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey', boolean>> = {}) =>
    ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...m });
  it('maps events to accelerators per platform', () => {
    expect(eventToAccelerator(ev('z', { ctrlKey: true, shiftKey: true }), false)).toBe('Mod+Shift+Z');
    expect(eventToAccelerator(ev('z', { metaKey: true }), true)).toBe('Mod+Z');
    expect(eventToAccelerator(ev('Shift', { shiftKey: true }), false)).toBeNull();
    expect(eventToAccelerator(ev(' '), false)).toBe('Space');
  });
  it('normalises and displays', () => {
    expect(normalizeAccelerator('shift+ctrl+z')).toBe('Mod+Shift+Z');
    expect(displayAccelerator('Mod+Shift+Z', true)).toBe('⌘⇧Z');
    expect(displayAccelerator('Mod+Shift+Z', false)).toBe('Ctrl+Shift+Z');
  });
  it('finds conflicts', () => {
    expect(findConflicts({ a: 'Mod+Z', b: 'Mod+Z', c: 'B', d: '' })).toEqual({ 'Mod+Z': ['a', 'b'] });
  });
});

describe('colour', () => {
  it('hex and hsv round-trip', () => {
    expect(rgbToHex({ r: 255, g: 128, b: 0 })).toBe('#ff8000');
    expect(hexToRgb('#f80')).toEqual({ r: 255, g: 136, b: 0 });
    expect(hexToRgb('nope')).toBeNull();
    for (const c of [{ r: 12, g: 200, b: 99 }, { r: 255, g: 0, b: 0 }, { r: 40, g: 40, b: 40 }]) {
      expect(hsvToRgb(rgbToHsv(c))).toEqual(c);
    }
  });
});

describe('tool registry', () => {
  it('has every tool listed in the spec', () => {
    expect(TOOLS.length).toBeGreaterThanOrEqual(50);
    const ids = new Set(TOOLS.map((t) => t.id));
    expect(ids.size).toBe(TOOLS.length);
    for (const g of new Set(TOOLS.map((t) => t.group))) expect(TOOL_GROUP_ORDER).toContain(g);
  });
  it('cycles tools by key', () => {
    expect(toolsForKey('m').map((t) => t.id)).toEqual(['marquee-rect', 'marquee-ellipse']);
  });
});

describe('thumbnail + point sampling', () => {
  it('matches the full compositor', () => {
    const d = new PSDocument({ ...spec, width: 8, height: 6 });
    const l = cmd.addLayer(d);
    for (let i = 0; i < l.pixels.length; i += 8) { l.pixels[i] = 200; l.pixels[i + 3] = 128; }
    d.invalidate(l.id);
    const p = d.sampleComposite(2, 1);
    const full = d.composite();
    const i = (1 * 8 + 2) * 4;
    expect(p).toEqual([full[i], full[i + 1], full[i + 2], full[i + 3]]);
    const t = d.thumbnail(4, 4);
    expect(t.width).toBe(4); expect(t.height).toBe(3);
  });
});
