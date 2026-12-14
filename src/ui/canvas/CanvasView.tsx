/**
 * Document window: rulers, the view canvas and pointer routing for navigation
 * tools, eyedropper and guides. Pixel tools plug in here through the tool engine
 * from Phase 3 onward.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CanvasRenderer, getTool, snapValue, docCommands, unitsPerInch, niceTickStep, formatUnit,
  type PSDocument, type Viewport, type Guide, type ToolId,
} from '@engine/index';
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
  | { kind: 'guide'; guide: Guide | null; orientation: 'h' | 'v'; from: number | null; pos: number; outside: boolean };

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
      renderer.current.render(ctx, doc, vp, {
        showGrid: p.showGrid, gridSize: p.gridSize, gridSubdivisions: p.gridSubdivisions, showGuides: p.showGuides,
        showPixelGrid: p.showPixelGrid,
        colors: { pasteboard: cssVar('--bg-pasteboard', '#282828'), grid: p.gridColor, guide: p.guideColor, border: 'rgba(0,0,0,0.6)' },
        activeGuideId: drag.current?.kind === 'guide' ? drag.current.guide?.id : null,
      }, dpr);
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
      default: {
        const def = getTool(tool);
        useInfo.getState().set({ message: `${def.name}: engine arrives in Phase ${def.phase}. Navigation, eyedropper and guides work now.` });
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const pt = local(e);
    updateInfo(pt);
    const d = drag.current;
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
    else if (d.kind === 'guide') {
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
    tool === 'hand' ? (drag.current?.kind === 'pan' ? 'grabbing' : 'grab')
    : tool === 'zoom' ? ((tempTool === 'zoom' && temp.alt) ? 'zoom-out' : 'zoom-in')
    : tool === 'eyedropper' ? 'crosshair'
    : tool === 'rotate-view' ? 'alias'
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
        onPointerLeave={() => updateInfo(null)}
        onContextMenu={(e) => e.preventDefault()}
        data-testid="viewport"
      >
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
}
