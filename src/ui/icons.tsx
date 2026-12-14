import {
  Move, Frame, SquareDashed, CircleDashed, RectangleHorizontal, RectangleVertical, Lasso, LassoSelect, Magnet,
  SquareDashedMousePointer, WandSparkles, Wand2, Crop, Slice, Pipette, Crosshair, Ruler, Bandage, Puzzle, Eye, Brush,
  Pencil, Replace, Palette, Stamp, Grid3x3, History, Eraser, PaintBucket, Blend, Droplet, Triangle, Fingerprint, Sun,
  Flame, Waves, PenTool, PenLine, CirclePlus, CircleMinus, Spline, Type, ArrowDownUp, MousePointer2, MousePointer, Square,
  Circle, Hexagon, Slash, Shapes, Hand, RotateCw, ZoomIn, Sparkle, type LucideIcon,
} from 'lucide-react';

const MAP: Record<string, LucideIcon> = {
  move: Move, artboard: Frame,
  'marquee-rect': SquareDashed, 'marquee-ellipse': CircleDashed, 'marquee-row': RectangleHorizontal, 'marquee-col': RectangleVertical,
  lasso: Lasso, 'lasso-poly': LassoSelect, 'lasso-magnetic': Magnet,
  'object-select': SquareDashedMousePointer, 'quick-select': Wand2, 'magic-wand': WandSparkles,
  crop: Crop, 'crop-perspective': Grid3x3, slice: Slice,
  eyedropper: Pipette, 'color-sampler': Crosshair, ruler: Ruler,
  'spot-healing': Sparkle, healing: Bandage, patch: Puzzle, 'red-eye': Eye,
  brush: Brush, pencil: Pencil, 'color-replacement': Replace, 'mixer-brush': Palette,
  'clone-stamp': Stamp, 'pattern-stamp': Grid3x3, 'history-brush': History,
  eraser: Eraser, 'eraser-background': Eraser, 'eraser-magic': Eraser,
  gradient: Blend, 'paint-bucket': PaintBucket,
  blur: Droplet, sharpen: Triangle, smudge: Fingerprint,
  dodge: Sun, burn: Flame, sponge: Waves,
  pen: PenTool, 'pen-freeform': PenLine, 'anchor-add': CirclePlus, 'anchor-delete': CircleMinus, 'anchor-convert': Spline,
  'type-h': Type, 'type-v': ArrowDownUp,
  'path-select': MousePointer2, 'direct-select': MousePointer,
  'shape-rect': Square, 'shape-ellipse': Circle, 'shape-polygon': Hexagon, 'shape-line': Slash, 'shape-custom': Shapes,
  hand: Hand, 'rotate-view': RotateCw, zoom: ZoomIn,
};

export function ToolIcon({ name, size = 16 }: { name: string; size?: number }) {
  const I = MAP[name] ?? Square;
  return <I size={size} strokeWidth={1.6} />;
}
