/**
 * Canvas 2D view renderer (Phase 1).
 * Draws the document through the viewport transform: pasteboard, transparency
 * checkerboard, layers, pixel grid, grid and guides.
 *
 * Each layer is uploaded once into an offscreen canvas and re-uploaded only when
 * its `revision` changes. Phase 2 swaps this for a tiled WebGL/WebGPU renderer
 * behind the same `render()` contract.
 */
import type { PSDocument, Layer, LayerNode } from '../document/Document';
import type { Viewport } from '../view/Viewport';

export interface RenderOptions {
  showGrid: boolean;
  /** grid spacing in document pixels */
  gridSize: number;
  gridSubdivisions: number;
  showGuides: boolean;
  showPixelGrid: boolean;
  colors: { pasteboard: string; grid: string; guide: string; border: string };
  /** guide id currently being dragged (drawn highlighted) */
  activeGuideId?: string | null;
  /** Free Transform preview: draw these layers' `clip` rectangle through `matrix` (document → document). */
  transform?: { layerIds: string[]; matrix: [number, number, number, number, number, number]; clip: { x: number; y: number; width: number; height: number } } | null;
  /**
   * Moving selected pixels: draw `base` (the layer with the selection cut out) in place of the
   * layer, then `piece` at (x, y), both at the layer's place in the stack.
   */
  floating?: { layerId: string; base: CanvasImageSource; baseX: number; baseY: number; piece: CanvasImageSource; x: number; y: number } | null;
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

interface LayerCache { canvas: AnyCanvas; revision: number }

function makeCanvas(w: number, h: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export class CanvasRenderer {
  private cache = new Map<string, LayerCache>();
  private checker: CanvasPattern | null = null;
  /** document-sized scratch canvases for groups below 100 % opacity, one per nesting depth */
  private groupCanvases: AnyCanvas[] = [];

  private groupCanvas(doc: PSDocument, depth: number): AnyCanvas {
    let c = this.groupCanvases[depth];
    if (!c || c.width !== doc.width || c.height !== doc.height) { c = makeCanvas(doc.width, doc.height); this.groupCanvases[depth] = c; }
    return c;
  }

  /** Draw layers and groups (bottom → top) into a context already set up in document coordinates. */
  private drawNodes(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, doc: PSDocument, nodes: LayerNode[], opt: RenderOptions, depth: number): void {
    for (const n of nodes) {
      if (n.type === 'group') {
        const g = n.group;
        if (!g.visible || g.opacity <= 0) continue;
        if (g.opacity >= 1) { this.drawNodes(ctx, doc, n.children, opt, depth); continue; }
        // a group below 100 % is flattened on its own first, then blended at the group's opacity
        const off = this.groupCanvas(doc, depth);
        const octx = off.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
        octx.setTransform(1, 0, 0, 1, 0, 0);
        octx.globalAlpha = 1;
        octx.clearRect(0, 0, off.width, off.height);
        octx.imageSmoothingEnabled = false;
        this.drawNodes(octx, doc, n.children, opt, depth + 1);
        ctx.globalAlpha = g.opacity;
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(off as CanvasImageSource, 0, 0);
        continue;
      }
      const layer = n.layer;
      if (!layer.visible || layer.opacity <= 0) continue;
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = 'source-over'; // full blend modes: Phase 6 (GPU compositor)
      const t = opt.transform?.layerIds.includes(layer.id) ? opt.transform : null;
      if (t) {
        ctx.save();
        ctx.transform(...t.matrix);
        ctx.beginPath(); ctx.rect(t.clip.x, t.clip.y, t.clip.width, t.clip.height); ctx.clip();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(this.layerCanvas(doc, layer) as CanvasImageSource, layer.x, layer.y);
        ctx.restore();
      } else if (opt.floating?.layerId === layer.id) {
        const f = opt.floating;
        ctx.drawImage(f.base, f.baseX, f.baseY);
        ctx.drawImage(f.piece, f.x, f.y);
      } else {
        ctx.drawImage(this.layerCanvas(doc, layer) as CanvasImageSource, layer.x, layer.y);
      }
    }
  }

  private layerCanvas(doc: PSDocument, layer: Layer): AnyCanvas {
    let entry = this.cache.get(layer.id);
    if (!entry || entry.canvas.width !== layer.width || entry.canvas.height !== layer.height) {
      entry = { canvas: makeCanvas(layer.width, layer.height), revision: -1 };
      this.cache.set(layer.id, entry);
    }
    if (entry.revision !== layer.revision) {
      const ctx = entry.canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
      ctx.putImageData(new ImageData(layer.pixels as unknown as Uint8ClampedArray<ArrayBuffer>, layer.width, layer.height), 0, 0);
      entry.revision = layer.revision;
    }
    return entry.canvas;
  }

  /**
   * Upload only part of a layer (brush strokes): the cached canvas is patched and marked current,
   * instead of re-uploading the whole layer.
   */
  patchLayer(layer: Layer, rect: { x: number; y: number; width: number; height: number }): void {
    const entry = this.cache.get(layer.id);
    if (!entry || entry.canvas.width !== layer.width || entry.canvas.height !== layer.height) return; // full upload on next render
    const ctx = entry.canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    const img = new ImageData(layer.pixels as unknown as Uint8ClampedArray<ArrayBuffer>, layer.width, layer.height);
    ctx.putImageData(img, 0, 0, rect.x, rect.y, rect.width, rect.height);
    entry.revision = layer.revision;
  }

  /** Free caches for layers that no longer exist. */
  prune(doc: PSDocument): void {
    const live = new Set(doc.layers.map((l) => l.id));
    for (const id of this.cache.keys()) if (!live.has(id)) this.cache.delete(id);
  }

  private checkerPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    if (this.checker) return this.checker;
    const c = makeCanvas(16, 16);
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 16, 16);
    g.fillStyle = '#cccccc'; g.fillRect(0, 0, 8, 8); g.fillRect(8, 8, 8, 8);
    this.checker = ctx.createPattern(c as CanvasImageSource, 'repeat');
    return this.checker;
  }

  render(ctx: CanvasRenderingContext2D, doc: PSDocument, vp: Viewport, opt: RenderOptions, dpr = 1): void {
    const { viewWidth: W, viewHeight: H } = vp;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = opt.colors.pasteboard;
    ctx.fillRect(0, 0, W, H);

    // view transform: rotate about centre, then pan+zoom
    const rad = (vp.rotation * Math.PI) / 180;
    ctx.translate(W / 2, H / 2);
    ctx.rotate(rad);
    ctx.translate(-W / 2, -H / 2);
    ctx.translate(vp.panX, vp.panY);
    ctx.scale(vp.zoom, vp.zoom);

    // drop shadow + checkerboard (checker drawn in screen-ish scale so squares stay constant size)
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, doc.width, doc.height);
    ctx.restore();
    const pat = this.checkerPattern(ctx);
    if (pat) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, doc.width, doc.height); ctx.clip();
      ctx.scale(1 / vp.zoom, 1 / vp.zoom);
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, doc.width * vp.zoom, doc.height * vp.zoom);
      ctx.restore();
    }

    ctx.imageSmoothingEnabled = vp.zoom < 1;
    ctx.imageSmoothingQuality = 'high';
    // layers are clipped to the canvas; content past the edge is kept but not shown
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, doc.width, doc.height); ctx.clip();
    this.drawNodes(ctx, doc, doc.layerTree(), opt, 0);
    ctx.restore();
    ctx.globalAlpha = 1;

    const px = 1 / vp.zoom; // one screen pixel in document units

    if (opt.showPixelGrid && vp.zoom >= 8) {
      const tl = vp.screenToDoc({ x: 0, y: 0 }), br = vp.screenToDoc({ x: W, y: H });
      const x0 = Math.max(0, Math.floor(Math.min(tl.x, br.x))), x1 = Math.min(doc.width, Math.ceil(Math.max(tl.x, br.x)));
      const y0 = Math.max(0, Math.floor(Math.min(tl.y, br.y))), y1 = Math.min(doc.height, Math.ceil(Math.max(tl.y, br.y)));
      ctx.beginPath();
      for (let x = x0; x <= x1; x++) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
      for (let y = y0; y <= y1; y++) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
      ctx.strokeStyle = 'rgba(128,128,128,0.35)';
      ctx.lineWidth = px;
      ctx.stroke();
    }

    if (opt.showGrid && opt.gridSize > 0) {
      const sub = opt.gridSize / Math.max(1, opt.gridSubdivisions);
      if (sub * vp.zoom >= 4) {
        ctx.beginPath();
        for (let x = 0; x <= doc.width + 1e-6; x += sub) { ctx.moveTo(x, 0); ctx.lineTo(x, doc.height); }
        for (let y = 0; y <= doc.height + 1e-6; y += sub) { ctx.moveTo(0, y); ctx.lineTo(doc.width, y); }
        ctx.strokeStyle = opt.colors.grid; ctx.globalAlpha = 0.35; ctx.lineWidth = px; ctx.stroke();
      }
      ctx.beginPath();
      for (let x = 0; x <= doc.width + 1e-6; x += opt.gridSize) { ctx.moveTo(x, 0); ctx.lineTo(x, doc.height); }
      for (let y = 0; y <= doc.height + 1e-6; y += opt.gridSize) { ctx.moveTo(0, y); ctx.lineTo(doc.width, y); }
      ctx.strokeStyle = opt.colors.grid; ctx.globalAlpha = 0.8; ctx.lineWidth = px; ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.strokeStyle = opt.colors.border;
    ctx.lineWidth = px;
    ctx.strokeRect(0, 0, doc.width, doc.height);

    if (opt.showGuides) {
      // guides extend across the whole pasteboard
      const ext = (Math.max(W, H) * 4) / vp.zoom;
      for (const g of doc.guides) {
        ctx.beginPath();
        if (g.orientation === 'v') { ctx.moveTo(g.position, -ext); ctx.lineTo(g.position, doc.height + ext); }
        else { ctx.moveTo(-ext, g.position); ctx.lineTo(doc.width + ext, g.position); }
        ctx.strokeStyle = g.id === opt.activeGuideId ? '#ff3b6b' : opt.colors.guide;
        ctx.lineWidth = px;
        ctx.stroke();
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Render a small preview of the composite (Navigator / thumbnails). */
  static thumbnail(doc: PSDocument, maxW: number, maxH: number): HTMLCanvasElement {
    const s = Math.min(maxW / doc.width, maxH / doc.height, 1);
    const w = Math.max(1, Math.round(doc.width * s)), h = Math.max(1, Math.round(doc.height * s));
    const src = document.createElement('canvas');
    src.width = doc.width; src.height = doc.height;
    src.getContext('2d')!.putImageData(new ImageData(doc.composite() as unknown as Uint8ClampedArray<ArrayBuffer>, doc.width, doc.height), 0, 0);
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const g = out.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, w, h);
    return out;
  }
}
