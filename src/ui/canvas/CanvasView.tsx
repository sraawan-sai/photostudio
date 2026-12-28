/**
 * Document window: rulers, the view canvas and pointer routing for navigation
 * tools, eyedropper and guides. Pixel tools plug in here through the tool engine
 * from Phase 3 onward.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CanvasRenderer, getTool, snapValue, docCommands, unitsPerInch, niceTickStep, formatUnit, layerContentBounds, xform,
  imageOps, selections, paint, nextRevision,
  type PSDocument, type Viewport, type Guide, type ToolId, type Rect, type TransformState, type Layer, type LayerPixels,
  type Selection, type SelectionMode,
} from '@engine/index';
import { bgColor, fgColor } from '../../app/editCommands';
import { gradientStops } from '../../app/gradients';
import { useBrushDynamics } from '../panels/BrushPanels';
import { useTransform } from '../../store/transformStore';
import { useView } from '../../store/viewStore';
import { useTools } from '../../store/toolStore';
import { useInfo } from '../../store/infoStore';
import { useWorkspace } from '../../store/workspaceStore';

const initialised = new WeakSet<Viewport>();
const RULER = 20;

/** Space = temporary Hand, Ctrl/Cmd+Space = Zoom In, Alt+Space = Zoom Out (Photoshop convention). */
const temp = { space: false, mod: false, alt: false };
function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

function cssVar(name: string, fallback: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

type Drag =
  | { kind: 'pan'; lastX: number; lastY: number }
  | { kind: 'rotate'; startAngle: number; startRotation: number }
  | { kind: 'zoom-scrub'; startX: number; startZoom: number; anchor: { x: number; y: number }; moved: boolean; alt: boolean }
  | { kind: 'sample'; alt: boolean }
  | { kind: 'guide'; guide: Guide | null; orientation: 'h' | 'v'; from: number | null; pos: number; outside: boolean }
  /** Move tool: the layer follows the pointer by whole pixels; one history step on release */
  | { kind: 'move'; layerId: string; from: { x: number; y: number }; x0: number; y0: number; bounds: Rect | null; dx: number; dy: number }
  /** Free Transform: drag a handle, the box (move) or outside it (rotate); always from the drag's start state */
  | { kind: 'xf-handle'; index: number; start: TransformState }
  | { kind: 'xf-move'; start: TransformState; from: { x: number; y: number } }
  | { kind: 'xf-rotate'; start: TransformState; from: { x: number; y: number } }
  /** Marquee: drawing a new shape. Shift/Alt held from the start pick add/subtract; pressed later they constrain / draw from the centre. */
  | { kind: 'marquee'; shape: 'rect' | 'ellipse'; mode: SelectionMode; start: Pt; cur: Pt; shiftFromStart: boolean; altFromStart: boolean; constrain: boolean; center: boolean; moved: boolean; screen0: Pt }
  /** Marquee: dragging inside the selection moves its outline only */
  | { kind: 'sel-move'; from: Pt; dx: number; dy: number }
  /** Move tool with a selection: the selected pixels float and follow the pointer (Alt: a copy) */
  | { kind: 'float'; layerId: string; piece: LayerPixels; from: Pt; dx: number; dy: number; duplicate: boolean }
  /** Brush, Pencil, Eraser, Clone Stamp */
  | { kind: 'paint'; tool: ToolId; stroke: import('@engine/index').paint.PaintStroke; smoother: import('@engine/index').paint.Smoother; pen: boolean }
  /** Gradient tool: dragging the gradient line */
  | { kind: 'gradient'; start: Pt; cur: Pt };

type Pt = { x: number; y: number };

const PAINT_TOOLS = new Set<ToolId>(['brush', 'pencil', 'eraser', 'clone-stamp']);
const STROKE_LABEL: Partial<Record<ToolId, string>> = { brush: 'Brush Tool', pencil: 'Pencil', eraser: 'Eraser', 'clone-stamp': 'Clone Stamp' };

/** Brush tip from the options bar and Brush Settings panel. */
function currentTip(tool: ToolId): { tip: import('@engine/index').BrushTip; spacing: number; pressure: boolean } {
  const b = useTools.getState().brush, d = useBrushDynamics.getState();
  const pencil = tool === 'pencil';
  return {
    tip: { size: b.size, hardness: pencil ? 1 : b.hardness / 100, roundness: d.roundness / 100, angle: d.angle, aliased: pencil },
    spacing: pencil ? 0.1 : Math.max(0.01, d.spacing / 100),
    pressure: d.sizeControl === 'pressure',
  };
}

/** Marching-ants outlines, computed once per selection. */
const outlineCache = new WeakMap<Selection, Float32Array>();
function outlineOf(sel: Selection): Float32Array {
  let o = outlineCache.get(sel);
  if (!o) { o = selections.outline(sel); outlineCache.set(sel, o); }
  return o;
}

function pixelsCanvas(px: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
  return c;
}

/** Curved-arrow cursor shown outside the transform box, where dragging rotates. */
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="none" stroke-linecap="round" stroke-linejoin="round">'
  + '<path d="M5 15a8 8 0 0 1 13-9" stroke="#fff" stroke-width="4"/><path d="M15 3l4 3-4 3" stroke="#fff" stroke-width="4"/>'
  + '<path d="M5 15a8 8 0 0 1 13-9" stroke="#000" stroke-width="1.6"/><path d="M15 3l4 3-4 3" stroke="#000" stroke-width="1.6"/></g></svg>',
)}") 12 12, crosshair`;

/** Screen-pixel radius for grabbing a transform handle. */
const HANDLE_HIT = 7;

/** Topmost visible layer with a non-transparent pixel at a document point. */
function layerAt(doc: PSDocument, x: number, y: number): Layer | null {
  const xi = Math.floor(x), yi = Math.floor(y);
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const l = doc.layers[i]!;
    if (!l.visible || l.opacity <= 0) continue;
    const lx = xi - l.x, ly = yi - l.y;
    if (lx < 0 || ly < 0 || lx >= l.width || ly >= l.height) continue;
    if (l.pixels[(ly * l.width + lx) * 4 + 3]! > 0) return l;
  }
  return null;
}

export function CanvasView({ doc, vp }: { doc: PSDocument; vp: Viewport }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hRuler = useRef<HTMLCanvasElement>(null);
  const vRuler = useRef<HTMLCanvasElement>(null);
  const renderer = useRef(new CanvasRenderer());
  const drag = useRef<Drag | null>(null);
  const cursorScreen = useRef<{ x: number; y: number } | null>(null);
  const raf = useRef(0);
  const [tempTool, setTempTool] = useState<ToolId | null>(null);
  /** cursor over the Free Transform box (handle direction, move, rotate) */
  const [xfCursor, setXfCursor] = useState<string | null>(null);
  const xfSession = useTransform((s) => (s.session?.docId === doc.id ? s.session : null));
  /** selected pixels being moved (drawn in place of the layer while dragging) */
  const floatRef = useRef<{ layerId: string; base: CanvasImageSource; baseX: number; baseY: number; piece: CanvasImageSource; x: number; y: number } | null>(null);
  const antsPhase = useRef(0);
  /** brush-size circle drawn on its own canvas so hovering does not redraw the document */
  const cursorRef = useRef<HTMLCanvasElement>(null);
  const hoverRef = useRef<Pt | null>(null);
  /** Clone Stamp source (Alt-click) and, with Aligned, the source−destination offset kept between strokes */
  const cloneSrc = useRef<Pt | null>(null);
  const cloneOffset = useRef<Pt | null>(null);
  /** end of the last stroke per layer, for Shift-click straight lines */
  const lastEnd = useRef<{ layerId: string; pt: Pt } | null>(null);

  const prefs = useView();
  const active = useTools((s) => s.active);
  const theme = useWorkspace((s) => s.theme);
  const tool = tempTool ?? active;

  // ----- drawing -----
  const draw = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const c = canvasRef.current;
      if (!c) return;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const p = useView.getState();
      renderer.current.prune(doc);
      const xs = useTransform.getState().session;
      const xt = xs && xs.docId === doc.id ? xs.state : null;
      renderer.current.render(ctx, doc, vp, {
        showGrid: p.showGrid, gridSize: p.gridSize, gridSubdivisions: p.gridSubdivisions, showGuides: p.showGuides,
        showPixelGrid: p.showPixelGrid,
        colors: { pasteboard: cssVar('--bg-pasteboard', '#282828'), grid: p.gridColor, guide: p.guideColor, border: 'rgba(0,0,0,0.6)' },
        activeGuideId: drag.current?.kind === 'guide' ? drag.current.guide?.id : null,
        transform: xt && xs ? { layerId: xs.layerId, matrix: xform.transformMatrix(xt), clip: xt.source } : null,
        floating: floatRef.current,
      }, dpr);
      if (xt) drawTransformBox(ctx, dpr, xt);
      drawSelection(ctx, dpr);
      if (drag.current?.kind === 'gradient') drawGradientLine(ctx, dpr, drag.current.start, drag.current.cur);
      // a new guide being dragged from a ruler is not in doc.guides yet
      const d = drag.current;
      if (d?.kind === 'guide' && !d.guide && !d.outside) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const s = vp.docToScreen(d.orientation === 'v' ? { x: d.pos, y: 0 } : { x: 0, y: d.pos });
        ctx.strokeStyle = p.guideColor; ctx.lineWidth = 1; ctx.beginPath();
        if (d.orientation === 'v') { ctx.moveTo(s.x + 0.5, 0); ctx.lineTo(s.x + 0.5, vp.viewHeight); }
        else { ctx.moveTo(0, s.y + 0.5); ctx.lineTo(vp.viewWidth, s.y + 0.5); }
        ctx.stroke();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      drawRulers();
    });
  }, [doc, vp]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Marching ants for the selection (moved with a drag in progress) and the marquee being drawn. */
  const drawSelection = (ctx: CanvasRenderingContext2D, dpr: number) => {
    const d = drag.current;
    const off = d?.kind === 'sel-move' || d?.kind === 'float' ? { x: d.dx, y: d.dy } : { x: 0, y: 0 };
    const path = new Path2D();
    let any = false;
    if (doc.selection) {
      const segs = outlineOf(doc.selection);
      for (let i = 0; i < segs.length; i += 4) {
        const a = vp.docToScreen({ x: segs[i]! + off.x, y: segs[i + 1]! + off.y }), b = vp.docToScreen({ x: segs[i + 2]! + off.x, y: segs[i + 3]! + off.y });
        path.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5); path.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5);
      }
      any = segs.length > 0;
    }
    if (d?.kind === 'marquee' && d.moved) {
      const r = marqueeRect(d);
      if (d.shape === 'rect') {
        const pts = [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }].map((p) => vp.docToScreen(p));
        pts.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
        path.closePath();
      } else {
        for (let i = 0; i <= 96; i++) {
          const t = (i / 96) * Math.PI * 2;
          const p = vp.docToScreen({ x: r.x + r.width / 2 + (Math.cos(t) * r.width) / 2, y: r.y + r.height / 2 + (Math.sin(t) * r.height) / 2 });
          if (i) path.lineTo(p.x, p.y); else path.moveTo(p.x, p.y);
        }
      }
      any = true;
    }
    if (!any) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#ffffff'; ctx.setLineDash([]); ctx.stroke(path);
    ctx.strokeStyle = '#000000'; ctx.setLineDash([4, 4]); ctx.lineDashOffset = -antsPhase.current; ctx.stroke(path);
    ctx.setLineDash([]); ctx.lineDashOffset = 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  const drawGradientLine = (ctx: CanvasRenderingContext2D, dpr: number, a: Pt, b: Pt) => {
    const p = vp.docToScreen(a), q = vp.docToScreen(b);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    for (const c of [p, q]) { ctx.beginPath(); ctx.arc(c.x, c.y, 4, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.stroke(); }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  /** Brush outline (and Clone Stamp source) on the cursor overlay. */
  const drawCursor = () => {
    const c = cursorRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(vp.viewWidth * dpr), h = Math.round(vp.viewHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; c.style.width = `${vp.viewWidth}px`; c.style.height = `${vp.viewHeight}px`; }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const pt = hoverRef.current;
    if (!pt || tempTool || !PAINT_TOOLS.has(tool) || xfSession) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = (useTools.getState().brush.size / 2) * vp.zoom;
    const ring = (x: number, y: number, rad: number) => {
      ctx.beginPath(); ctx.arc(x, y, Math.max(rad, 0.5), 0, Math.PI * 2);
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.stroke();
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.stroke();
    };
    const cross = (x: number, y: number, s: number) => {
      ctx.beginPath(); ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); ctx.moveTo(x, y - s); ctx.lineTo(x, y + s);
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.stroke(); ctx.lineWidth = 1; ctx.strokeStyle = '#fff'; ctx.stroke();
    };
    if (r >= 3) ring(pt.x, pt.y, r); else cross(pt.x, pt.y, 6);
    if (tool === 'clone-stamp') {
      // where the source is: while painting it follows the stroke; before, at the Alt-click point
      const d = drag.current, docPt = vp.screenToDoc(pt);
      const src = d?.kind === 'paint' && cloneOffset.current ? { x: docPt.x + cloneOffset.current.x, y: docPt.y + cloneOffset.current.y } : cloneSrc.current;
      if (src) { const s = vp.docToScreen(src); cross(s.x, s.y, 7); }
    }
  };

  /** Upload the painted area and redraw. */
  const flushPaint = (stroke: import('@engine/index').paint.PaintStroke) => {
    const r = stroke.takeDirty();
    if (!r) return;
    stroke.layer.revision = nextRevision();
    renderer.current.patchLayer(stroke.layer, r);
    draw();
  };

  const startPaint = (e: React.PointerEvent, docPt: Pt): void => {
    const info = (m: string) => useInfo.getState().set({ message: m });
    const layer = doc.layers.find((l) => l.id === doc.activeLayerId);
    if (!layer) { info('Select a layer to paint on.'); return; }
    if (tool === 'clone-stamp' && e.altKey) {
      cloneSrc.current = { x: docPt.x, y: docPt.y }; cloneOffset.current = null;
      info(`Clone source set at ${Math.round(docPt.x)}, ${Math.round(docPt.y)}. Now paint where you want the copy.`);
      drawCursor();
      return;
    }
    if (layer.locked && !imageOps.isBackground(doc, layer)) { info(`"${layer.name}" is locked. Unlock it in the Layers panel to paint on it.`); return; }
    if (!layer.visible) { info(`"${layer.name}" is hidden. Show it to paint on it.`); return; }
    const t = useTools.getState(), b = t.brush;
    let clone: import('@engine/index').StrokeOptions['clone'];
    if (tool === 'clone-stamp') {
      if (!cloneSrc.current) { info('Clone Stamp: Alt-click to set where to copy from, then paint.'); return; }
      const o = t.cloneOpts.aligned && cloneOffset.current ? cloneOffset.current
        : { x: Math.round(cloneSrc.current.x - docPt.x), y: Math.round(cloneSrc.current.y - docPt.y) };
      cloneOffset.current = o;
      const px = t.cloneOpts.allLayers ? doc.composite().slice() : paint.layerOnCanvas(doc, layer);
      clone = { pixels: px, width: doc.width, height: doc.height, dx: o.x, dy: o.y };
    }
    const stroke = new paint.PaintStroke(doc, layer, {
      kind: tool === 'eraser' ? 'erase' : tool === 'clone-stamp' ? 'clone' : 'paint',
      color: fgColor(), background: bgColor(), opacity: b.opacity / 100, flow: b.flow / 100, clone,
    });
    const { tip, spacing, pressure } = currentTip(tool);
    const pen = e.pointerType === 'pen';
    const p = pen ? e.pressure || 0.5 : 1;
    // Shift-click: straight line from where the last stroke on this layer ended
    if (e.shiftKey && lastEnd.current?.layerId === layer.id) stroke.lineTo(lastEnd.current.pt.x, lastEnd.current.pt.y, tip, spacing, p, pressure && pen);
    stroke.lineTo(docPt.x, docPt.y, tip, spacing, p, pressure && pen);
    drag.current = { kind: 'paint', tool, stroke, smoother: new paint.Smoother(tool === 'pencil' ? 0 : b.smoothing), pen };
    flushPaint(stroke);
  };

  /** The rectangle (document px) the marquee drag describes, honouring Fixed Ratio / Fixed Size, Shift and Alt. */
  const marqueeRect = (d: Extract<Drag, { kind: 'marquee' }>): Rect => {
    const m = useTools.getState().marquee;
    if (m.style === 'fixed-size') {
      const w = m.sizeW, h = m.sizeH;
      return d.center ? { x: d.cur.x - w / 2, y: d.cur.y - h / 2, width: w, height: h } : { x: d.cur.x, y: d.cur.y, width: w, height: h };
    }
    let w = d.cur.x - d.start.x, h = d.cur.y - d.start.y;
    const sw = w < 0 ? -1 : 1, sh = h < 0 ? -1 : 1;
    let aw = Math.abs(w), ah = Math.abs(h);
    const ratio = m.style === 'fixed-ratio' ? m.ratioW / m.ratioH : d.constrain ? 1 : 0;
    if (ratio > 0) { if (aw / Math.max(ah, 1e-9) > ratio) aw = ah * ratio; else ah = aw / ratio; }
    w = aw * sw; h = ah * sh;
    if (d.center) return { x: d.start.x - aw, y: d.start.y - ah, width: aw * 2, height: ah * 2 };
    return { x: Math.min(d.start.x, d.start.x + w), y: Math.min(d.start.y, d.start.y + h), width: aw, height: ah };
  };

  /** Turn a drawn shape into the new selection (with the options bar's Feather). */
  const applyShape = (mask: Uint8ClampedArray, mode: SelectionMode, label: string) => {
    const m = useTools.getState().marquee;
    let shape = mask;
    if (m.feather > 0) { const f = selections.fromMask(mask, doc.width, doc.height); shape = f ? (selections.feather(f, m.feather)?.mask ?? mask) : mask; }
    imageOps.setSelection(doc, selections.combine(doc.selection, shape, doc.width, doc.height, mode), label);
  };

  /** Bounding box, 8 handles and the centre point of the transform, in screen pixels. */
  const drawTransformBox = (ctx: CanvasRenderingContext2D, dpr: number, t: TransformState) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const corners = xform.cornerPoints(t).map((p) => vp.docToScreen(p));
    ctx.beginPath();
    corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.stroke();
    ctx.setLineDash([4, 3]); ctx.strokeStyle = '#ffffff'; ctx.stroke(); ctx.setLineDash([]);
    for (const h of xform.handlePoints(t).map((p) => vp.docToScreen(p))) {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(Math.round(h.x) - 4, Math.round(h.y) - 4, 8, 8);
      ctx.strokeStyle = '#1e6fd9'; ctx.strokeRect(Math.round(h.x) - 3.5, Math.round(h.y) - 3.5, 7, 7);
    }
    const c = vp.docToScreen({ x: t.cx, y: t.cy });
    ctx.beginPath(); ctx.arc(c.x, c.y, 4, 0, Math.PI * 2); ctx.strokeStyle = '#1e6fd9'; ctx.stroke();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  const drawRulers = () => {
    const p = useView.getState();
    if (!p.showRulers) return;
    const dpr = window.devicePixelRatio || 1;
    const bg = cssVar('--ruler', '#2e2e2e'), fg = cssVar('--ruler-fg', '#aaa');
    const pxPerUnit = doc.resolution / unitsPerInch(p.units, doc.resolution); // doc px per unit
    const screenPerUnit = pxPerUnit * vp.zoom;
    const major = niceTickStep(screenPerUnit, 64);
    const minorDiv = major * screenPerUnit > 160 ? 10 : major * screenPerUnit > 80 ? 5 : 2;
    const origin = vp.docToScreen({ x: 0, y: 0 });
    for (const [canvas, horiz] of [[hRuler.current, true], [vRuler.current, false]] as const) {
      if (!canvas) continue;
      const len = horiz ? vp.viewWidth : vp.viewHeight;
      const cw = Math.round((horiz ? len : RULER) * dpr), ch = Math.round((horiz ? RULER : len) * dpr);
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
      canvas.style.width = horiz ? `${len}px` : `${RULER}px`;
      canvas.style.height = horiz ? `${RULER}px` : `${len}px`;
      const g = canvas.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = bg; g.fillRect(0, 0, horiz ? len : RULER, horiz ? RULER : len);
      g.strokeStyle = fg; g.fillStyle = fg; g.lineWidth = 1; g.font = '9px system-ui, sans-serif';
      const o = horiz ? origin.x : origin.y;
      const firstUnit = Math.floor(-o / screenPerUnit / major) * major;
      g.beginPath();
      for (let u = firstUnit; ; u += major / minorDiv) {
        const s = o + u * screenPerUnit;
        if (s > len) break;
        const isMajor = Math.abs(u / major - Math.round(u / major)) < 1e-6;
        const tick = isMajor ? RULER : minorDiv === 10 && Math.abs((u * 2) / major - Math.round((u * 2) / major)) < 1e-6 ? 8 : 4;
        const x = Math.round(s) + 0.5;
        if (horiz) { g.moveTo(x, RULER); g.lineTo(x, RULER - tick); } else { g.moveTo(RULER, x); g.lineTo(RULER - tick, x); }
        if (isMajor) {
          const label = formatUnit(u, p.units);
          if (horiz) g.fillText(label, x + 2, 9);
          else { g.save(); g.translate(9, x + 2); g.rotate(-Math.PI / 2); g.textAlign = 'right'; g.fillText(label, 0, 0); g.restore(); }
        }
      }
      g.stroke();
      g.beginPath(); g.strokeStyle = cssVar('--border', '#222');
      if (horiz) { g.moveTo(0, RULER - 0.5); g.lineTo(len, RULER - 0.5); } else { g.moveTo(RULER - 0.5, 0); g.lineTo(RULER - 0.5, len); }
      g.stroke();
      const cur = cursorScreen.current;
      if (cur) {
        g.strokeStyle = '#ff4b4b'; g.beginPath();
        if (horiz) { g.moveTo(cur.x + 0.5, 0); g.lineTo(cur.x + 0.5, RULER); } else { g.moveTo(0, cur.y + 0.5); g.lineTo(RULER, cur.y + 0.5); }
        g.stroke();
      }
    }
  };

  // redraw triggers
  useEffect(() => draw(), [draw, prefs.tick, prefs.showGrid, prefs.showGuides, prefs.showPixelGrid, prefs.showRulers, prefs.units, prefs.gridSize, prefs.gridSubdivisions, prefs.gridColor, prefs.guideColor, theme]);
  useEffect(() => doc.events.on('changed', () => draw()), [doc, draw]);
  // brush circle follows [ ] size changes and tool switches
  const brushSize = useTools((t) => t.brush.size);
  useEffect(() => drawCursor(), [brushSize, tool, tempTool]); // eslint-disable-line react-hooks/exhaustive-deps
  // marching ants
  useEffect(() => {
    const t = window.setInterval(() => {
      if (!doc.selection && drag.current?.kind !== 'marquee') return;
      antsPhase.current = (antsPhase.current + 1) % 8;
      draw();
    }, 140);
    return () => window.clearInterval(t);
  }, [doc, draw]);

  // size tracking
  useEffect(() => {
    const el = wrapRef.current, c = canvasRef.current;
    if (!el || !c) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(r.width)), h = Math.max(1, Math.floor(r.height));
      if (vp.viewWidth && initialised.has(vp)) vp.panBy((w - vp.viewWidth) / 2, (h - vp.viewHeight) / 2);
      vp.setViewSize(w, h);
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      c.style.width = `${w}px`; c.style.height = `${h}px`;
      if (!initialised.has(vp)) { vp.fitOnScreen(); if (vp.zoom > 1) vp.actualPixels(); initialised.add(vp); }
      draw();
      useView.getState().redraw();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [vp, draw]);

  // temporary tools via Space / modifiers
  useEffect(() => {
    const update = () => setTempTool(temp.space ? (temp.mod ? 'zoom' : temp.alt ? 'zoom' : 'hand') : null);
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      temp.mod = e.ctrlKey || e.metaKey; temp.alt = e.altKey;
      if (e.code === 'Space') { e.preventDefault(); if (!temp.space) { temp.space = true; update(); } }
      if (e.key === 'Escape' && useTools.getState().active === 'rotate-view') { vp.rotation = 0; draw(); }
    };
    const up = (e: KeyboardEvent) => {
      temp.mod = e.ctrlKey || e.metaKey; temp.alt = e.altKey;
      if (e.code === 'Space') { temp.space = false; update(); }
    };
    const blur = () => { temp.space = false; update(); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, [vp, draw]);

  // wheel: zoom with Ctrl/Alt (and pinch), otherwise scroll
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const pt = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (e.ctrlKey || e.metaKey || e.altKey) {
        const factor = Math.exp(-e.deltaY * (e.ctrlKey && Math.abs(e.deltaY) < 50 ? 0.01 : 0.0025));
        vp.zoomAt(pt, vp.zoom * factor);
      } else if (e.shiftKey) vp.panBy(-e.deltaY, 0);
      else vp.panBy(-e.deltaX, -e.deltaY);
      draw();
      useView.getState().redraw();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [vp, draw]);

  // ----- helpers -----
  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const snapGuide = (orientation: 'h' | 'v', pos: number, selfId?: string, shift = false) => {
    const p = useView.getState();
    if (shift) return Math.round(pos);
    if (!p.snap) return Math.round(pos);
    const guides = p.snapToGuides ? doc.guides.filter((g) => g.orientation === orientation && g.id !== selfId).map((g) => g.position) : [];
    const edges = p.snapToBounds ? [0, orientation === 'v' ? doc.width : doc.height, (orientation === 'v' ? doc.width : doc.height) / 2] : [];
    const r = snapValue(pos, { guides, edges, gridSize: p.showGrid && p.snapToGrid ? p.gridSize / Math.max(1, p.gridSubdivisions) : 0 }, 6 / vp.zoom);
    return r.snapped ? r.value : Math.round(pos);
  };

  /** Snap a moving box's left/centre/right (or top/middle/bottom) to guides, canvas edges and grid; returns the corrected offset. */
  const snapOffset = (orientation: 'h' | 'v', start: number, size: number, delta: number): number => {
    const p = useView.getState();
    if (!p.snap) return delta;
    const docLen = orientation === 'v' ? doc.width : doc.height;
    const targets = {
      guides: p.snapToGuides && p.showGuides ? doc.guides.filter((g) => g.orientation === orientation).map((g) => g.position) : [],
      edges: p.snapToBounds ? [0, docLen / 2, docLen] : [],
      gridSize: p.showGrid && p.snapToGrid ? p.gridSize / Math.max(1, p.gridSubdivisions) : 0,
    };
    let best = delta, bestD = Infinity;
    for (const edge of [start, start + size / 2, start + size]) {
      const v = edge + delta, r = snapValue(v, targets, 6 / vp.zoom);
      if (r.snapped && Math.abs(r.value - v) < bestD) { bestD = Math.abs(r.value - v); best = delta + (r.value - v); }
    }
    return best;
  };

  /** What a pointer-down at this screen point grabs on the active transform. */
  const transformHit = (t: TransformState, screen: { x: number; y: number }, docPt: { x: number; y: number }): Drag => {
    const hs = xform.handlePoints(t).map((p) => vp.docToScreen(p));
    const i = hs.findIndex((h) => Math.hypot(h.x - screen.x, h.y - screen.y) <= HANDLE_HIT);
    if (i >= 0) return { kind: 'xf-handle', index: i, start: t };
    if (xform.containsPoint(t, docPt)) return { kind: 'xf-move', start: t, from: docPt };
    return { kind: 'xf-rotate', start: t, from: docPt };
  };

  const guideAt = (screen: { x: number; y: number }): Guide | null => {
    if (!useView.getState().showGuides) return null;
    const d = vp.screenToDoc(screen);
    const tol = 4 / vp.zoom;
    return doc.guides.find((g) => Math.abs((g.orientation === 'v' ? d.x : d.y) - g.position) <= tol) ?? null;
  };

  const sampleAt = (screen: { x: number; y: number }, alt: boolean) => {
    const d = vp.screenToDoc(screen);
    const size = { point: 0, '3x3': 1, '5x5': 2 }[useTools.getState().eyedropperSample];
    let r = 0, g = 0, b = 0, n = 0;
    for (let dy = -size; dy <= size; dy++) for (let dx = -size; dx <= size; dx++) {
      const px = doc.sampleComposite(d.x + dx, d.y + dy);
      if (!px || px[3] === 0) continue;
      r += px[0]; g += px[1]; b += px[2]; n++;
    }
    if (!n) return;
    const c = { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n) };
    if (alt) useTools.getState().setBackground(c); else useTools.getState().setForeground(c);
  };

  const updateInfo = (screen: { x: number; y: number } | null) => {
    cursorScreen.current = screen;
    if (!screen) { useInfo.getState().set({ docX: null, docY: null, rgba: null }); drawRulers(); return; }
    const d = vp.screenToDoc(screen);
    useInfo.getState().set({ docX: d.x, docY: d.y, rgba: doc.sampleComposite(d.x, d.y) });
    drawRulers();
  };

  // ----- pointer handling on the document canvas -----
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1) { drag.current = { kind: 'pan', lastX: e.clientX, lastY: e.clientY }; (e.target as Element).setPointerCapture(e.pointerId); return; }
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    wrapRef.current?.focus();
    const pt = local(e);
    const docPt = vp.screenToDoc(pt);
    // an active Free Transform takes every drag except the temporary Hand/Zoom (Space)
    const xs = useTransform.getState().session;
    if (xs && xs.docId === doc.id && !tempTool) { drag.current = transformHit(xs.state, pt, docPt); return; }
    // guides: Move tool, or Ctrl/Cmd-drag with any tool
    const g = (tool === 'move' || e.ctrlKey || e.metaKey) ? guideAt(pt) : null;
    if (g) { drag.current = { kind: 'guide', guide: g, orientation: g.orientation, from: g.position, pos: g.position, outside: false }; return; }

    switch (tool) {
      case 'hand': drag.current = { kind: 'pan', lastX: e.clientX, lastY: e.clientY }; break;
      case 'rotate-view': {
        const c = { x: vp.viewWidth / 2, y: vp.viewHeight / 2 };
        drag.current = { kind: 'rotate', startAngle: Math.atan2(pt.y - c.y, pt.x - c.x), startRotation: vp.rotation };
        break;
      }
      case 'zoom': {
        const alt = e.altKey || (tempTool === 'zoom' && temp.alt);
        drag.current = { kind: 'zoom-scrub', startX: e.clientX, startZoom: vp.zoom, anchor: pt, moved: false, alt };
        break;
      }
      case 'eyedropper': drag.current = { kind: 'sample', alt: e.altKey }; sampleAt(pt, e.altKey); break;
      case 'brush': case 'pencil': case 'eraser': case 'clone-stamp': startPaint(e, docPt); break;
      case 'gradient': {
        const layer = doc.layers.find((l) => l.id === doc.activeLayerId);
        if (!layer || (layer.locked && !imageOps.isBackground(doc, layer)) || !layer.visible) { useInfo.getState().set({ message: 'Select a visible, unlocked layer for the gradient.' }); break; }
        drag.current = { kind: 'gradient', start: docPt, cur: docPt };
        break;
      }
      case 'paint-bucket': case 'magic-wand': {
        const layer = doc.layers.find((l) => l.id === doc.activeLayerId);
        const t = useTools.getState(), o = t.fillOpts;
        if (docPt.x < 0 || docPt.y < 0 || docPt.x >= doc.width || docPt.y >= doc.height) break;
        if (!layer && !o.allLayers) break;
        const src = o.allLayers || !layer ? doc.composite() : paint.layerOnCanvas(doc, layer);
        const mask = paint.similarMask(src, doc.width, doc.height, docPt.x, docPt.y, t.tolerance, o.contiguous, o.antiAlias);
        if (tool === 'magic-wand') {
          const mode: SelectionMode = e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : t.marquee.mode;
          imageOps.setSelection(doc, selections.combine(doc.selection, mask, doc.width, doc.height, mode), 'Magic Wand');
          break;
        }
        if (!layer) break;
        if (layer.locked && !imageOps.isBackground(doc, layer)) { useInfo.getState().set({ message: `"${layer.name}" is locked.` }); break; }
        if (!layer.visible) { useInfo.getState().set({ message: `"${layer.name}" is hidden.` }); break; }
        if (!paint.paintMask(doc, layer, mask, fgColor(), o.opacity / 100, 'Paint Bucket')) useInfo.getState().set({ message: 'Nothing to fill there (outside the selection?).' });
        break;
      }
      case 'marquee-rect': case 'marquee-ellipse': case 'marquee-row': case 'marquee-col': {
        const m = useTools.getState().marquee;
        const mode: SelectionMode = e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : m.mode;
        if (tool === 'marquee-row' || tool === 'marquee-col') {
          const r = tool === 'marquee-row' ? { x: 0, y: Math.floor(docPt.y), width: doc.width, height: 1 } : { x: Math.floor(docPt.x), y: 0, width: 1, height: doc.height };
          applyShape(selections.rectMask(doc.width, doc.height, r), mode, tool === 'marquee-row' ? 'Single Row Marquee' : 'Single Column Marquee');
          break;
        }
        if (mode === 'new' && m.style !== 'fixed-size' && selections.isSelectedAt(doc.selection, docPt.x, docPt.y)) {
          drag.current = { kind: 'sel-move', from: docPt, dx: 0, dy: 0 };
          break;
        }
        drag.current = {
          kind: 'marquee', shape: tool === 'marquee-rect' ? 'rect' : 'ellipse', mode, start: docPt, cur: docPt,
          shiftFromStart: e.shiftKey, altFromStart: e.altKey, constrain: false, center: false, moved: m.style === 'fixed-size', screen0: pt,
        };
        break;
      }
      case 'move': {
        // Auto-Select (or Ctrl-click) picks the topmost layer with pixels under the pointer
        if (useTools.getState().moveAutoSelect !== (e.ctrlKey || e.metaKey)) {
          const hit = layerAt(doc, docPt.x, docPt.y);
          if (hit && hit.id !== doc.activeLayerId) docCommands.setActiveLayer(doc, hit.id);
        }
        const layer = doc.layers.find((l) => l.id === doc.activeLayerId);
        if (!layer) break;
        if (doc.selection) {
          // move (Alt: copy) the selected pixels; allowed on the Background layer too, as in Photoshop
          if (layer.locked && !imageOps.isBackground(doc, layer)) { useInfo.getState().set({ message: `"${layer.name}" is locked.` }); break; }
          if (!layer.visible) { useInfo.getState().set({ message: `"${layer.name}" is hidden. Show it to move it.` }); break; }
          const piece = imageOps.copyPixels(doc, layer);
          if (!piece) { useInfo.getState().set({ message: `The selected area of "${layer.name}" is empty.` }); break; }
          const duplicate = e.altKey;
          const base = duplicate ? layer.pixels : imageOps.clearedPixels(doc, layer, bgColor());
          floatRef.current = {
            layerId: layer.id, base: pixelsCanvas(base, layer.width, layer.height), baseX: layer.x, baseY: layer.y,
            piece: pixelsCanvas(piece.pixels, piece.width, piece.height), x: piece.x, y: piece.y,
          };
          drag.current = { kind: 'float', layerId: layer.id, piece, from: docPt, dx: 0, dy: 0, duplicate };
          break;
        }
        if (imageOps.isBackground(doc, layer)) { useInfo.getState().set({ message: 'The Background layer cannot be moved. Select an area first (Ctrl+A) to move its pixels, or duplicate it (Ctrl+J).' }); break; }
        if (layer.locked) { useInfo.getState().set({ message: `"${layer.name}" is locked. Unlock it in the Layers panel to move it.` }); break; }
        if (!layer.visible) { useInfo.getState().set({ message: `"${layer.name}" is hidden. Show it to move it.` }); break; }
        drag.current = { kind: 'move', layerId: layer.id, from: docPt, x0: layer.x, y0: layer.y, bounds: layerContentBounds(layer), dx: 0, dy: 0 };
        break;
      }
      default: {
        const def = getTool(tool);
        useInfo.getState().set({ message: `${def.name}: engine arrives in Phase ${def.phase}. Navigation, eyedropper and guides work now.` });
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const pt = local(e);
    updateInfo(pt);
    hoverRef.current = pt;
    drawCursor();
    const d = drag.current;
    if (d?.kind === 'paint') {
      const { tip, spacing, pressure } = currentTip(d.tool);
      const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [];
      const pts = events.length ? events : [e.nativeEvent as PointerEvent];
      const rect = wrapRef.current!.getBoundingClientRect();
      for (const ev of pts) {
        const q = d.smoother.push(ev.clientX - rect.left, ev.clientY - rect.top);
        const dp = vp.screenToDoc(q);
        d.stroke.lineTo(dp.x, dp.y, tip, spacing, d.pen ? ev.pressure || 0.5 : 1, pressure && d.pen);
      }
      flushPaint(d.stroke);
      return;
    }
    if (d?.kind === 'gradient') {
      let c = vp.screenToDoc(pt);
      if (e.shiftKey) { // 45° steps
        const a = Math.round(Math.atan2(c.y - d.start.y, c.x - d.start.x) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(c.x - d.start.x, c.y - d.start.y);
        c = { x: d.start.x + Math.cos(a) * len, y: d.start.y + Math.sin(a) * len };
      }
      d.cur = c;
      useInfo.getState().set({ message: `Gradient: ${Math.round(Math.hypot(c.x - d.start.x, c.y - d.start.y))} px, ${Math.round((Math.atan2(-(c.y - d.start.y), c.x - d.start.x) * 180) / Math.PI)}°` });
      draw();
      return;
    }
    if (!d && xfSession && !tempTool) {
      const hit = transformHit(xfSession.state, pt, vp.screenToDoc(pt));
      let c = 'move';
      if (hit.kind === 'xf-rotate') c = ROTATE_CURSOR;
      else if (hit.kind === 'xf-handle') {
        const h = vp.docToScreen(xform.handlePoints(xfSession.state)[hit.index]!), o = vp.docToScreen({ x: xfSession.state.cx, y: xfSession.state.cy });
        const a = ((Math.atan2(h.y - o.y, h.x - o.x) * 180) / Math.PI + 360) % 180;
        c = a < 22.5 || a >= 157.5 ? 'ew-resize' : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize';
      }
      if (c !== xfCursor) setXfCursor(c);
    }
    if (!d || (d.kind === 'guide' && !d.guide)) return; // ruler-created guides are handled by the ruler drag
    if (d.kind === 'pan') { vp.panBy(e.clientX - d.lastX, e.clientY - d.lastY); d.lastX = e.clientX; d.lastY = e.clientY; }
    else if (d.kind === 'rotate') {
      const c = { x: vp.viewWidth / 2, y: vp.viewHeight / 2 };
      let r = d.startRotation + ((Math.atan2(pt.y - c.y, pt.x - c.x) - d.startAngle) * 180) / Math.PI;
      r = ((r + 540) % 360) - 180;
      if (e.shiftKey) r = Math.round(r / 15) * 15;
      vp.rotation = r;
    } else if (d.kind === 'zoom-scrub') {
      const dx = e.clientX - d.startX;
      if (Math.abs(dx) > 3 && useTools.getState().zoomScrubby) { d.moved = true; vp.zoomAt(d.anchor, d.startZoom * Math.exp(dx * 0.01)); }
    } else if (d.kind === 'sample') sampleAt(pt, d.alt);
    else if (d.kind === 'marquee') {
      d.cur = vp.screenToDoc(pt);
      if (!e.shiftKey) d.shiftFromStart = false; // a Shift pressed again later constrains
      if (!e.altKey) d.altFromStart = false;
      d.constrain = e.shiftKey && !d.shiftFromStart;
      d.center = e.altKey && !d.altFromStart;
      if (Math.hypot(pt.x - d.screen0.x, pt.y - d.screen0.y) > 2) d.moved = true;
      const r = marqueeRect(d);
      useInfo.getState().set({ message: `${Math.round(r.width)} × ${Math.round(r.height)} px` });
    } else if (d.kind === 'sel-move' || d.kind === 'float') {
      const docPt = vp.screenToDoc(pt);
      let dx = docPt.x - d.from.x, dy = docPt.y - d.from.y;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (d.kind === 'float') {
        if (!e.shiftKey || dx !== 0) dx = snapOffset('v', d.piece.x, d.piece.width, dx);
        if (!e.shiftKey || dy !== 0) dy = snapOffset('h', d.piece.y, d.piece.height, dy);
      }
      d.dx = Math.round(dx); d.dy = Math.round(dy);
      if (d.kind === 'float' && floatRef.current) { floatRef.current.x = d.piece.x + d.dx; floatRef.current.y = d.piece.y + d.dy; }
      useInfo.getState().set({ message: `Move: ${d.dx >= 0 ? '+' : ''}${d.dx}, ${d.dy >= 0 ? '+' : ''}${d.dy} px` });
    } else if (d.kind === 'move') {
      const docPt = vp.screenToDoc(pt);
      let dx = docPt.x - d.from.x, dy = docPt.y - d.from.y;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } // constrain to one axis
      if (d.bounds) {
        if (!e.shiftKey || dx !== 0) dx = snapOffset('v', d.bounds.x, d.bounds.width, dx);
        if (!e.shiftKey || dy !== 0) dy = snapOffset('h', d.bounds.y, d.bounds.height, dy);
      }
      d.dx = Math.round(dx); d.dy = Math.round(dy);
      const layer = doc.getLayer(d.layerId);
      if (layer) { layer.x = d.x0 + d.dx; layer.y = d.y0 + d.dy; }
      useInfo.getState().set({ message: `Move: ${d.dx >= 0 ? '+' : ''}${d.dx}, ${d.dy >= 0 ? '+' : ''}${d.dy} px` });
    } else if (d.kind === 'xf-handle' || d.kind === 'xf-move' || d.kind === 'xf-rotate') {
      const docPt = vp.screenToDoc(pt);
      let next: TransformState;
      if (d.kind === 'xf-handle') {
        // corners keep the aspect ratio unless Shift is held; Alt scales about the centre
        next = xform.dragHandle(d.start, d.index, docPt, { proportional: !e.shiftKey, fromCenter: e.altKey });
      } else if (d.kind === 'xf-move') {
        let dx = docPt.x - d.from.x, dy = docPt.y - d.from.y;
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        next = { ...d.start, cx: d.start.cx + Math.round(dx), cy: d.start.cy + Math.round(dy) };
      } else {
        next = xform.dragRotate(d.start, d.from, docPt, e.shiftKey);
      }
      useTransform.getState().update(next);
    } else if (d.kind === 'guide') {
      const docPt = vp.screenToDoc(pt);
      d.outside = pt.x < 0 || pt.y < 0 || pt.x > vp.viewWidth || pt.y > vp.viewHeight;
      d.pos = snapGuide(d.orientation, d.orientation === 'v' ? docPt.x : docPt.y, d.guide?.id, e.shiftKey);
      if (d.guide) d.guide.position = d.pos;
    }
    draw();
    if (d.kind !== 'sample') useView.getState().redraw();
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || (d.kind === 'guide' && !d.guide)) return;
    drag.current = null;
    if (d.kind === 'zoom-scrub' && !d.moved) { if (d.alt) vp.zoomOut(d.anchor); else vp.zoomIn(d.anchor); }
    if (d.kind === 'move') {
      const layer = doc.getLayer(d.layerId);
      if (layer) { layer.x = d.x0; layer.y = d.y0; } // restore, then apply through history
      docCommands.translateLayer(doc, d.layerId, d.dx, d.dy);
      useInfo.getState().set({ message: '' });
    }
    if (d.kind === 'paint') {
      const end = d.stroke.end;
      d.stroke.commit(STROKE_LABEL[d.tool] ?? 'Paint');
      if (end) lastEnd.current = { layerId: d.stroke.layer.id, pt: end };
    }
    if (d.kind === 'gradient') {
      const layer = doc.layers.find((l) => l.id === doc.activeLayerId);
      if (layer && Math.hypot(d.cur.x - d.start.x, d.cur.y - d.start.y) >= 1) {
        const t = useTools.getState();
        paint.drawGradient(doc, layer, t.gradientOpts.type, d.start, d.cur, gradientStops(t.gradientId), t.brush.opacity / 100, t.gradientOpts.reverse);
      }
      useInfo.getState().set({ message: '' });
    }
    if (d.kind === 'marquee') {
      if (!d.moved) { if (d.mode === 'new' && doc.selection) imageOps.setSelection(doc, null, 'Deselect'); }
      else {
        const r = marqueeRect(d);
        if (r.width >= 0.5 && r.height >= 0.5) {
          const m = useTools.getState().marquee;
          const mask = d.shape === 'rect' ? selections.rectMask(doc.width, doc.height, r) : selections.ellipseMask(doc.width, doc.height, r, m.antiAlias);
          applyShape(mask, d.mode, d.shape === 'rect' ? 'Rectangular Marquee' : 'Elliptical Marquee');
        }
      }
      useInfo.getState().set({ message: '' });
    }
    if (d.kind === 'sel-move' && doc.selection && (d.dx || d.dy)) {
      imageOps.setSelection(doc, selections.translate(doc.selection, d.dx, d.dy), 'Move Selection');
    }
    if (d.kind === 'float') {
      floatRef.current = null;
      const layer = doc.getLayer(d.layerId);
      if (layer) imageOps.moveSelectedPixels(doc, layer, d.piece, d.dx, d.dy, bgColor(), d.duplicate);
      useInfo.getState().set({ message: '' });
    }
    if (d.kind === 'guide' && d.guide && d.from !== null) {
      const final = d.guide.position;
      d.guide.position = d.from; // restore, then apply through history
      if (d.outside) docCommands.removeGuide(doc, d.guide.id);
      else docCommands.moveGuide(doc, d.guide.id, d.from, final);
    }
    draw();
    useView.getState().redraw();
    void e;
  };

  // ----- new guides dragged from rulers -----
  const startRulerDrag = (orientation: 'h' | 'v') => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag.current = { kind: 'guide', guide: null, orientation, from: null, pos: 0, outside: true };
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (d?.kind !== 'guide') return;
      const pt = local(ev);
      d.outside = pt.x < 0 || pt.y < 0 || pt.x > vp.viewWidth || pt.y > vp.viewHeight;
      const docPt = vp.screenToDoc(pt);
      d.pos = snapGuide(orientation, orientation === 'v' ? docPt.x : docPt.y, undefined, ev.shiftKey);
      updateInfo(pt);
      draw();
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      const d = drag.current;
      drag.current = null;
      if (d?.kind === 'guide' && !d.outside) {
        if (!useView.getState().showGuides) useView.getState().toggle('showGuides');
        docCommands.addGuide(doc, orientation, d.pos);
      }
      draw();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  const cursor =
    xfSession && !tempTool ? (xfCursor ?? 'default')
    : tool === 'hand' ? (drag.current?.kind === 'pan' ? 'grabbing' : 'grab')
    : tool === 'zoom' ? ((tempTool === 'zoom' && temp.alt) ? 'zoom-out' : 'zoom-in')
    : tool === 'eyedropper' ? 'crosshair'
    : tool === 'rotate-view' ? 'alias'
    : tool === 'move' ? 'move'
    : tool.startsWith('marquee') || tool === 'magic-wand' || tool === 'gradient' || tool === 'paint-bucket' ? 'crosshair'
    : PAINT_TOOLS.has(tool) ? ((useTools.getState().brush.size * vp.zoom) / 2 >= 3 ? 'none' : 'crosshair')
    : getTool(tool).available ? 'default' : 'not-allowed';

  return (
    <div className={`canvas-wrap${prefs.showRulers ? '' : ' no-rulers'}`}>
      <div className="ruler-corner" title="Ruler origin" />
      <div className="ruler h" onPointerDown={startRulerDrag('h')} title="Drag to create a horizontal guide">
        {prefs.showRulers && <canvas ref={hRuler} />}
      </div>
      <div className="ruler v" onPointerDown={startRulerDrag('v')} title="Drag to create a vertical guide">
        {prefs.showRulers && <canvas ref={vRuler} />}
      </div>
      <div
        ref={wrapRef}
        className="viewport"
        tabIndex={0}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { updateInfo(null); hoverRef.current = null; drawCursor(); }}
        onContextMenu={(e) => e.preventDefault()}
        data-testid="viewport"
      >
        <canvas ref={canvasRef} />
        <canvas ref={cursorRef} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }} />
      </div>
    </div>
  );
}
