/**
 * View transform for one document window: zoom, pan and view rotation.
 * screen = R(rotation) * (doc * zoom) + pan, with rotation about the view centre.
 */
export interface Point { x: number; y: number }

export const ZOOM_STEPS = [
  0.01, 0.02, 0.0313, 0.0417, 0.0625, 0.0833, 0.125, 0.1667, 0.25, 0.3333, 0.5, 0.6667,
  1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 32,
];
export const MIN_ZOOM = 0.01;
export const MAX_ZOOM = 32;

export class Viewport {
  zoom = 1;
  panX = 0;
  panY = 0;
  /** degrees */
  rotation = 0;
  viewWidth = 0;
  viewHeight = 0;

  constructor(public docWidth: number, public docHeight: number) {}

  setViewSize(w: number, h: number): void {
    this.viewWidth = w;
    this.viewHeight = h;
  }

  private get rad(): number { return (this.rotation * Math.PI) / 180; }
  private get cx(): number { return this.viewWidth / 2; }
  private get cy(): number { return this.viewHeight / 2; }

  docToScreen(p: Point): Point {
    const x = p.x * this.zoom + this.panX - this.cx;
    const y = p.y * this.zoom + this.panY - this.cy;
    const c = Math.cos(this.rad), s = Math.sin(this.rad);
    return { x: x * c - y * s + this.cx, y: x * s + y * c + this.cy };
  }

  screenToDoc(p: Point): Point {
    const x = p.x - this.cx, y = p.y - this.cy;
    const c = Math.cos(-this.rad), s = Math.sin(-this.rad);
    const ux = x * c - y * s + this.cx, uy = x * s + y * c + this.cy;
    return { x: (ux - this.panX) / this.zoom, y: (uy - this.panY) / this.zoom };
  }

  /** Zoom so that the document point under `screen` stays fixed. */
  zoomAt(screen: Point, newZoom: number): void {
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, newZoom));
    const before = this.screenToDoc(screen);
    this.zoom = z;
    const after = this.docToScreen(before);
    // correct pan in unrotated space
    const dx = screen.x - after.x, dy = screen.y - after.y;
    const c = Math.cos(-this.rad), s = Math.sin(-this.rad);
    this.panX += dx * c - dy * s;
    this.panY += dx * s + dy * c;
  }

  zoomIn(center?: Point): void {
    const next = ZOOM_STEPS.find((z) => z > this.zoom + 1e-6) ?? MAX_ZOOM;
    this.zoomAt(center ?? { x: this.cx, y: this.cy }, next);
  }

  zoomOut(center?: Point): void {
    const prev = [...ZOOM_STEPS].reverse().find((z) => z < this.zoom - 1e-6) ?? MIN_ZOOM;
    this.zoomAt(center ?? { x: this.cx, y: this.cy }, prev);
  }

  /** Pan by a screen-space delta. */
  panBy(dx: number, dy: number): void {
    const c = Math.cos(-this.rad), s = Math.sin(-this.rad);
    this.panX += dx * c - dy * s;
    this.panY += dx * s + dy * c;
  }

  centerDocument(): void {
    this.panX = (this.viewWidth - this.docWidth * this.zoom) / 2;
    this.panY = (this.viewHeight - this.docHeight * this.zoom) / 2;
  }

  fitOnScreen(margin = 40): void {
    if (this.viewWidth <= 0 || this.viewHeight <= 0) return;
    const z = Math.min((this.viewWidth - margin * 2) / this.docWidth, (this.viewHeight - margin * 2) / this.docHeight);
    this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    this.rotation = 0;
    this.centerDocument();
  }

  actualPixels(): void {
    this.zoom = 1;
    this.centerDocument();
  }
}
