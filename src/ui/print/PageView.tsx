/**
 * Interactive A4 page view: mm rulers, guides, frames, drag-and-drop images,
 * pan/scale images inside frames, drag the divider to change the split.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { frameRects, contentRect, pageSizeMm, niceTickStep, fmtMm, type PrintLayout, type RectMm } from '@engine/index';
import { usePrint } from '../../store/printStore';
import { drawFrames } from '../../app/printRender';
import { getPrintBitmap, isImageFile, loadPrintImage } from '../../app/printImages';
import { useDialogs } from '../../store/dialogStore';

const RULER = 20;
export interface PageViewHandle { fit(): void; actualSize(): void; zoomBy(f: number): void; zoom(): number }

function cssVar(n: string, f: string) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || f; }

/**
 * Put images into frames: the first into `first`, the rest into the following
 * frames, empty ones first, so dropping 6 files on a 6-image page fills it.
 */
export async function loadFilesIntoFrames(files: File[], first: number) {
  const st = usePrint.getState();
  const n = st.layout.frames.length;
  const imgs = files.filter(isImageFile).slice(0, n);
  const after = Array.from({ length: n - 1 }, (_, k) => (first + 1 + k) % n);
  const empty = after.filter((i) => !st.layout.frames[i]!.image), filled = after.filter((i) => st.layout.frames[i]!.image);
  const order = [first, ...empty, ...filled];
  for (let k = 0; k < imgs.length; k++) {
    const target = order[k]!;
    try {
      st.placeImage(target, await loadPrintImage(imgs[k]!, imgs[k]!.name));
      st.select(target);
    } catch {
      useDialogs.getState().showAlert('Could not load image', `${imgs[k]!.name} is not a supported image.`);
    }
  }
  if (files.length && !imgs.length) useDialogs.getState().showAlert('Not an image', 'Drop PNG, JPEG, WebP, GIF or BMP files.');
}

export const PageView = forwardRef<PageViewHandle, { onPickFile(i: number): void }>(function PageView({ onPickFile }, ref) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const hr = useRef<HTMLCanvasElement>(null);
  const vr = useRef<HTMLCanvasElement>(null);
  const view = useRef({ z: 2, ox: 40, oy: 40, w: 0, h: 0, fitted: false, /** keep fitting when the window is resized, until the user zooms or pans */ auto: true });
  const cursor = useRef<{ x: number; y: number } | null>(null);
  const drag = useRef<null | { kind: 'pan-image'; i: number; lastX: number; lastY: number; moved: boolean } | { kind: 'pan-view'; lastX: number; lastY: number } | { kind: 'divider' } | { kind: 'click-empty'; i: number }>(null);
  const dropTarget = useRef<number | null>(null);
  const raf = useRef(0);
  const layout = usePrint((s) => s.layout);
  const selected = usePrint((s) => s.selected);
  const tick = usePrint((s) => s.tick);

  const fit = useCallback(() => {
    const v = view.current, pg = pageSizeMm(usePrint.getState().layout);
    if (!v.w) return;
    v.z = Math.min((v.w - 60) / pg.w, (v.h - 60) / pg.h);
    v.ox = (v.w - pg.w * v.z) / 2; v.oy = (v.h - pg.h * v.z) / 2;
    v.fitted = true; v.auto = true;
  }, []);

  const toMm = (sx: number, sy: number) => ({ x: (sx - view.current.ox) / view.current.z, y: (sy - view.current.oy) / view.current.z });
  const frameAt = (mx: number, my: number): number | null => {
    const rs = frameRects(usePrint.getState().layout);
    const i = rs.findIndex((r) => mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h);
    return i < 0 ? null : i;
  };
  /** the draggable divider only exists for two images */
  const nearDivider = (sx: number, sy: number) => {
    const l = usePrint.getState().layout;
    if (l.count !== 2) return false;
    const [a, b] = frameRects(l) as [RectMm, RectMm];
    const v = view.current;
    if (l.split === 'horizontal') {
      const ey = v.oy + ((a.y + a.h + b.y) / 2) * v.z;
      return Math.abs(sy - ey) <= 5 && sx >= v.ox + a.x * v.z && sx <= v.ox + (a.x + a.w) * v.z;
    }
    const ex = v.ox + ((a.x + a.w + b.x) / 2) * v.z;
    return Math.abs(sx - ex) <= 5 && sy >= v.oy + a.y * v.z && sy <= v.oy + (a.y + a.h) * v.z;
  };

  const draw = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const c = canvas.current; if (!c) return;
      const ctx = c.getContext('2d')!;
      const dpr = window.devicePixelRatio || 1;
      const v = view.current, l = usePrint.getState().layout, sel = usePrint.getState().selected;
      const pg = pageSizeMm(l), z = v.z;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = cssVar('--bg-pasteboard', '#282828'); ctx.fillRect(0, 0, v.w, v.h);
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 14; ctx.fillStyle = '#fff';
      ctx.fillRect(v.ox, v.oy, pg.w * z, pg.h * z); ctx.restore();
      const rects = frameRects(l);
      // empty frames
      rects.forEach((r, i) => {
        if (l.frames[i]!.image && getPrintBitmap(l.frames[i]!.image!.imageId)) return;
        ctx.fillStyle = dropTarget.current === i ? 'rgba(45,140,235,.18)' : '#f1f1f1';
        ctx.fillRect(v.ox + r.x * z, v.oy + r.y * z, r.w * z, r.h * z);
        ctx.fillStyle = '#8a8a8a'; ctx.textAlign = 'center';
        const cx = v.ox + (r.x + r.w / 2) * z, cy = v.oy + (r.y + r.h / 2) * z;
        if (l.count === 2) { ctx.font = '13px system-ui, sans-serif'; ctx.fillText(`Drop image ${i + 1} here or click to choose`, cx, cy); }
        else { ctx.font = '12px system-ui, sans-serif'; ctx.fillText(`Image ${i + 1}`, cx, cy - 8); ctx.fillText('drop or click', cx, cy + 10); }
      });
      drawFrames(ctx, l, z, v.ox, v.oy, false);
      // margin guides
      const c0 = contentRect(l);
      if (l.margins.top || l.margins.right || l.margins.bottom || l.margins.left) {
        ctx.setLineDash([5, 4]); ctx.strokeStyle = '#d63ad6'; ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(v.ox + c0.x * z) + 0.5, Math.round(v.oy + c0.y * z) + 0.5, c0.w * z, c0.h * z);
        ctx.setLineDash([]);
      }
      // frame boundaries + labels
      rects.forEach((r, i) => {
        const x = v.ox + r.x * z, y = v.oy + r.y * z, w = r.w * z, h = r.h * z;
        ctx.strokeStyle = i === sel ? '#2d8ceb' : 'rgba(0,200,255,.85)';
        ctx.lineWidth = i === sel ? 2 : 1;
        ctx.strokeRect(x + (i === sel ? 1 : 0.5), y + (i === sel ? 1 : 0.5), w - (i === sel ? 2 : 1), h - (i === sel ? 2 : 1));
        if (dropTarget.current === i) { ctx.strokeStyle = '#2d8ceb'; ctx.lineWidth = 3; ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3); }
        const label = `${i + 1} · ${fmtMm(r.w)} × ${fmtMm(r.h)} mm`;
        ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'left';
        const tw = ctx.measureText(label).width + 12;
        ctx.fillStyle = i === sel ? '#2d8ceb' : 'rgba(0,0,0,.6)';
        ctx.fillRect(x + 6, y + 6, tw, 18);
        ctx.fillStyle = '#fff'; ctx.fillText(label, x + 12, y + 19);
      });
      // divider (two images only: it can be dragged)
      const [a] = rects;
      if (l.count === 2 && a) {
        ctx.strokeStyle = 'rgba(0,200,255,.95)'; ctx.lineWidth = 1; ctx.beginPath();
        if (l.split === 'horizontal') { const yy = Math.round(v.oy + (a.y + a.h) * z) + 0.5; ctx.moveTo(v.ox - 12, yy); ctx.lineTo(v.ox + pg.w * z + 12, yy); }
        else { const xx = Math.round(v.ox + (a.x + a.w) * z) + 0.5; ctx.moveTo(xx, v.oy - 12); ctx.lineTo(xx, v.oy + pg.h * z + 12); }
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.strokeRect(Math.round(v.ox) - 0.5, Math.round(v.oy) - 0.5, pg.w * z + 1, pg.h * z + 1);
      drawRulers(l);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const drawRulers = (l: PrintLayout) => {
    const v = view.current, dpr = window.devicePixelRatio || 1;
    const major = niceTickStep(v.z, 50);
    const minor = major * v.z > 120 ? major / 10 : major / 5;
    const rects = frameRects(l), c0 = contentRect(l);
    const marks = { x: [c0.x, c0.x + c0.w, ...rects.flatMap((r) => [r.x, r.x + r.w])], y: [c0.y, c0.y + c0.h, ...rects.flatMap((r) => [r.y, r.y + r.h])] };
    for (const [cv, horiz] of [[hr.current, true], [vr.current, false]] as const) {
      if (!cv) continue;
      const len = horiz ? v.w : v.h;
      const W = horiz ? len : RULER, H = horiz ? RULER : len;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = `${W}px`; cv.style.height = `${H}px`; }
      const g = cv.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = cssVar('--ruler', '#2e2e2e'); g.fillRect(0, 0, W, H);
      const o = horiz ? v.ox : v.oy;
      g.strokeStyle = cssVar('--ruler-fg', '#aaa'); g.fillStyle = g.strokeStyle; g.font = '9px system-ui, sans-serif'; g.lineWidth = 1;
      g.beginPath();
      const start = Math.floor(-o / v.z / major) * major;
      for (let u = start; o + u * v.z <= len; u += minor) {
        const s = Math.round(o + u * v.z) + 0.5;
        const isMajor = Math.abs(u / major - Math.round(u / major)) < 1e-6;
        const t = isMajor ? RULER : Math.abs((u * 2) / major - Math.round((u * 2) / major)) < 1e-6 ? 8 : 4;
        if (horiz) { g.moveTo(s, RULER); g.lineTo(s, RULER - t); } else { g.moveTo(RULER, s); g.lineTo(RULER - t, s); }
        if (isMajor) {
          const lab = fmtMm(u);
          if (horiz) g.fillText(lab, s + 2, 9);
          else { g.save(); g.translate(9, s + 2); g.rotate(-Math.PI / 2); g.textAlign = 'right'; g.fillText(lab, 0, 0); g.restore(); }
        }
      }
      g.stroke();
      // frame/margin edges on the ruler
      g.strokeStyle = 'rgba(0,200,255,.9)'; g.beginPath();
      for (const m of horiz ? marks.x : marks.y) { const s = Math.round(o + m * v.z) + 0.5; if (horiz) { g.moveTo(s, 0); g.lineTo(s, 6); } else { g.moveTo(0, s); g.lineTo(6, s); } }
      g.stroke();
      if (cursor.current) {
        g.strokeStyle = '#ff4b4b'; g.beginPath();
        const s = (horiz ? cursor.current.x : cursor.current.y) + 0.5;
        if (horiz) { g.moveTo(s, 0); g.lineTo(s, RULER); } else { g.moveTo(0, s); g.lineTo(RULER, s); }
        g.stroke();
      }
    }
  };

  useImperativeHandle(ref, () => ({
    fit: () => { fit(); draw(); usePrint.setState((s) => ({ tick: s.tick + 1 })); },
    actualSize: () => {
      const v = view.current, pg = pageSizeMm(usePrint.getState().layout);
      v.auto = false; v.z = 96 / 25.4; v.ox = (v.w - pg.w * v.z) / 2; v.oy = 30; draw(); usePrint.setState((s) => ({ tick: s.tick + 1 }));
    },
    zoomBy: (f: number) => {
      const v = view.current, cx = v.w / 2, cy = v.h / 2, m = toMm(cx, cy);
      v.auto = false; v.z = Math.min(40, Math.max(0.3, v.z * f)); v.ox = cx - m.x * v.z; v.oy = cy - m.y * v.z; draw(); usePrint.setState((s) => ({ tick: s.tick + 1 }));
    },
    zoom: () => view.current.z,
  }));

  useEffect(() => draw(), [draw, layout, selected, tick]);
  // refit when the page shape changes
  useEffect(() => { fit(); draw(); }, [layout.orientation, layout.paper, fit, draw]);

  useEffect(() => {
    const el = wrap.current, c = canvas.current;
    if (!el || !c) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      const v = view.current;
      v.w = Math.floor(r.width); v.h = Math.floor(r.height);
      c.width = Math.round(v.w * dpr); c.height = Math.round(v.h * dpr);
      c.style.width = `${v.w}px`; c.style.height = `${v.h}px`;
      if (!v.fitted || v.auto) fit();
      draw();
    });
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
      const v = view.current, m = toMm(sx, sy);
      if (e.altKey) {
        const i = frameAt(m.x, m.y);
        const fr = i !== null ? frameRects(usePrint.getState().layout)[i] : undefined;
        if (i !== null && fr && usePrint.getState().layout.frames[i]!.image) {
          usePrint.getState().zoom(i, Math.exp(-e.deltaY * 0.002), m.x - fr.x, m.y - fr.y);
        }
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        v.auto = false; v.z = Math.min(40, Math.max(0.3, v.z * Math.exp(-e.deltaY * (Math.abs(e.deltaY) < 50 ? 0.01 : 0.0025))));
        v.ox = sx - m.x * v.z; v.oy = sy - m.y * v.z;
      } else { v.ox -= e.shiftKey ? e.deltaY : e.deltaX; v.oy -= e.shiftKey ? 0 : e.deltaY; }
      draw();
      usePrint.setState((s) => ({ tick: s.tick + 1 }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('wheel', onWheel); };
  }, [fit, draw]); // eslint-disable-line react-hooks/exhaustive-deps

  const local = (e: { clientX: number; clientY: number }) => { const r = wrap.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  const onDown = (e: React.PointerEvent) => {
    const p = local(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2) { drag.current = { kind: 'pan-view', lastX: p.x, lastY: p.y }; return; }
    if (nearDivider(p.x, p.y)) { drag.current = { kind: 'divider' }; return; }
    const m = toMm(p.x, p.y), i = frameAt(m.x, m.y);
    if (i === null) { drag.current = { kind: 'pan-view', lastX: p.x, lastY: p.y }; return; }
    usePrint.getState().select(i);
    if (usePrint.getState().layout.frames[i]!.image) drag.current = { kind: 'pan-image', i, lastX: p.x, lastY: p.y, moved: false };
    else drag.current = { kind: 'click-empty', i };
  };

  const onMove = (e: React.PointerEvent) => {
    const p = local(e);
    cursor.current = p;
    const d = drag.current, v = view.current;
    if (!d) {
      wrap.current!.style.cursor = nearDivider(p.x, p.y) ? (usePrint.getState().layout.split === 'horizontal' ? 'row-resize' : 'col-resize') : 'default';
      drawRulers(usePrint.getState().layout);
      return;
    }
    if (d.kind === 'pan-view') { v.auto = false; v.ox += p.x - d.lastX; v.oy += p.y - d.lastY; d.lastX = p.x; d.lastY = p.y; draw(); }
    else if (d.kind === 'pan-image') {
      const dx = (p.x - d.lastX) / v.z, dy = (p.y - d.lastY) / v.z;
      if (!d.moved && Math.hypot(p.x - d.lastX, p.y - d.lastY) < 2) return;
      d.moved = true; d.lastX = p.x; d.lastY = p.y;
      usePrint.getState().pan(d.i, dx, dy);
    } else if (d.kind === 'divider') {
      const l = usePrint.getState().layout, c0 = contentRect(l), m = toMm(p.x, p.y);
      const len = (l.split === 'horizontal' ? c0.h : c0.w) - l.gap;
      let ratio = ((l.split === 'horizontal' ? m.y - c0.y : m.x - c0.x)) / len;
      if (Math.abs(ratio - 0.5) * len < 1.5 && !e.shiftKey) ratio = 0.5; // snap to exact 50/50 within 1.5 mm
      usePrint.getState().patchLayout({ ratio: Math.min(0.95, Math.max(0.05, ratio)) });
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'click-empty') onPickFile(d.i);
  };

  return (
    <div className="print-view">
      <div className="ruler-corner" title="Millimetres" style={{ fontSize: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ruler-fg)' }}>mm</div>
      <div className="ruler h"><canvas ref={hr} /></div>
      <div className="ruler v"><canvas ref={vr} /></div>
      <div
        ref={wrap}
        className="viewport"
        data-testid="print-page"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => { cursor.current = null; drawRulers(usePrint.getState().layout); }}
        onContextMenu={(e) => e.preventDefault()}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
          const p = local(e), m = toMm(p.x, p.y), i = frameAt(m.x, m.y);
          if (dropTarget.current !== i) { dropTarget.current = i; draw(); }
        }}
        onDragLeave={() => { dropTarget.current = null; draw(); }}
        onDrop={(e) => {
          e.preventDefault();
          const p = local(e), m = toMm(p.x, p.y);
          const i = frameAt(m.x, m.y) ?? usePrint.getState().selected;
          dropTarget.current = null;
          void loadFilesIntoFrames([...e.dataTransfer.files], i);
        }}
      >
        <canvas ref={canvas} />
      </div>
    </div>
  );
});

