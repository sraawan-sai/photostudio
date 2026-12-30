/**
 * Tool registry. Defines every tool, its toolbar group, shortcut and the phase
 * in which its engine lands. `available` tools are fully functional now; others
 * are listed in the toolbar and clearly labelled with their target phase.
 */
export type ToolId =
  | 'move' | 'artboard'
  | 'marquee-rect' | 'marquee-ellipse' | 'marquee-row' | 'marquee-col'
  | 'lasso' | 'lasso-poly' | 'lasso-magnetic'
  | 'object-select' | 'quick-select' | 'magic-wand'
  | 'crop' | 'crop-perspective' | 'slice'
  | 'eyedropper' | 'color-sampler' | 'ruler'
  | 'spot-healing' | 'healing' | 'patch' | 'red-eye'
  | 'brush' | 'pencil' | 'color-replacement' | 'mixer-brush'
  | 'clone-stamp' | 'pattern-stamp'
  | 'history-brush'
  | 'eraser' | 'eraser-background' | 'eraser-magic'
  | 'gradient' | 'paint-bucket'
  | 'blur' | 'sharpen' | 'smudge'
  | 'dodge' | 'burn' | 'sponge'
  | 'pen' | 'pen-freeform' | 'anchor-add' | 'anchor-delete' | 'anchor-convert'
  | 'type-h' | 'type-v'
  | 'path-select' | 'direct-select'
  | 'shape-rect' | 'shape-ellipse' | 'shape-polygon' | 'shape-line' | 'shape-custom'
  | 'hand' | 'rotate-view' | 'zoom';

export interface ToolDef {
  id: ToolId;
  name: string;
  /** toolbar slot; tools in the same group share a flyout */
  group: string;
  /** single-key shortcut; Shift+key cycles within the group */
  key?: string;
  icon: string;
  phase: number;
  available: boolean;
  description: string;
}

const t = (id: ToolId, name: string, group: string, key: string | undefined, icon: string, phase: number, description: string, available = false): ToolDef =>
  ({ id, name, group, key, icon, phase, available, description });

export const TOOLS: ToolDef[] = [
  t('move', 'Move Tool', 'move', 'V', 'move', 3, 'Move layers and selections', true),
  t('artboard', 'Artboard Tool', 'move', 'V', 'artboard', 11, 'Create and resize artboards'),

  t('marquee-rect', 'Rectangular Marquee Tool', 'marquee', 'M', 'marquee-rect', 3, 'Rectangular selections', true),
  t('marquee-ellipse', 'Elliptical Marquee Tool', 'marquee', 'M', 'marquee-ellipse', 3, 'Elliptical selections', true),
  t('marquee-row', 'Single Row Marquee Tool', 'marquee', undefined, 'marquee-row', 3, '1-pixel-tall row selection', true),
  t('marquee-col', 'Single Column Marquee Tool', 'marquee', undefined, 'marquee-col', 3, '1-pixel-wide column selection', true),

  t('lasso', 'Lasso Tool', 'lasso', 'L', 'lasso', 3, 'Freehand selections', true),
  t('lasso-poly', 'Polygonal Lasso Tool', 'lasso', 'L', 'lasso-poly', 3, 'Straight-edged selections', true),
  t('lasso-magnetic', 'Magnetic Lasso Tool', 'lasso', 'L', 'lasso-magnetic', 8, 'Edge-snapping selections'),

  t('object-select', 'Object Selection Tool', 'select-ai', 'W', 'object-select', 12, 'Select an object inside a region'),
  t('quick-select', 'Quick Selection Tool', 'select-ai', 'W', 'quick-select', 8, 'Paint a selection that grows to edges'),
  t('magic-wand', 'Magic Wand Tool', 'select-ai', 'W', 'magic-wand', 3, 'Select similar colours', true),

  t('crop', 'Crop Tool', 'crop', 'C', 'crop', 3, 'Crop and straighten', true),
  t('crop-perspective', 'Perspective Crop Tool', 'crop', 'C', 'crop-perspective', 8, 'Crop while correcting perspective'),
  t('slice', 'Slice Tool', 'crop', 'C', 'slice', 11, 'Divide an image into slices for export'),

  t('eyedropper', 'Eyedropper Tool', 'eyedropper', 'I', 'eyedropper', 1, 'Sample the foreground colour (Alt: background)', true),
  t('color-sampler', 'Color Sampler Tool', 'eyedropper', 'I', 'color-sampler', 3, 'Place up to 10 colour readouts', true),
  t('ruler', 'Ruler Tool', 'eyedropper', 'I', 'ruler', 3, 'Measure distances and angles', true),

  t('spot-healing', 'Spot Healing Brush Tool', 'healing', 'J', 'spot-healing', 7, 'Remove blemishes automatically'),
  t('healing', 'Healing Brush Tool', 'healing', 'J', 'healing', 7, 'Paint with sampled texture, blended to surroundings'),
  t('patch', 'Patch Tool', 'healing', 'J', 'patch', 7, 'Repair a selected area with another'),
  t('red-eye', 'Red Eye Tool', 'healing', 'J', 'red-eye', 7, 'Remove red-eye'),

  t('brush', 'Brush Tool', 'brush', 'B', 'brush', 4, 'Paint with the foreground colour', true),
  t('pencil', 'Pencil Tool', 'brush', 'B', 'pencil', 4, 'Hard-edged, aliased painting', true),
  t('color-replacement', 'Color Replacement Tool', 'brush', 'B', 'color-replacement', 7, 'Replace colours while keeping texture'),
  t('mixer-brush', 'Mixer Brush Tool', 'brush', 'B', 'mixer-brush', 4, 'Simulate wet paint mixing'),

  t('clone-stamp', 'Clone Stamp Tool', 'stamp', 'S', 'clone-stamp', 7, 'Paint with pixels from another area', true),
  t('pattern-stamp', 'Pattern Stamp Tool', 'stamp', 'S', 'pattern-stamp', 7, 'Paint with a pattern'),

  t('history-brush', 'History Brush Tool', 'history-brush', 'Y', 'history-brush', 4, 'Paint from a history state'),

  t('eraser', 'Eraser Tool', 'eraser', 'E', 'eraser', 4, 'Erase pixels', true),
  t('eraser-background', 'Background Eraser Tool', 'eraser', 'E', 'eraser-background', 7, 'Erase sampled colours to transparency'),
  t('eraser-magic', 'Magic Eraser Tool', 'eraser', 'E', 'eraser-magic', 7, 'Erase similar colours with one click'),

  t('gradient', 'Gradient Tool', 'fill', 'G', 'gradient', 4, 'Draw gradients', true),
  t('paint-bucket', 'Paint Bucket Tool', 'fill', 'G', 'paint-bucket', 4, 'Fill similar colours', true),

  t('blur', 'Blur Tool', 'focus', undefined, 'blur', 7, 'Locally soften'),
  t('sharpen', 'Sharpen Tool', 'focus', undefined, 'sharpen', 7, 'Locally sharpen'),
  t('smudge', 'Smudge Tool', 'focus', undefined, 'smudge', 7, 'Smear pixels'),

  t('dodge', 'Dodge Tool', 'toning', 'O', 'dodge', 7, 'Lighten areas'),
  t('burn', 'Burn Tool', 'toning', 'O', 'burn', 7, 'Darken areas'),
  t('sponge', 'Sponge Tool', 'toning', 'O', 'sponge', 7, 'Saturate or desaturate'),

  t('pen', 'Pen Tool', 'pen', 'P', 'pen', 5, 'Draw Bézier paths'),
  t('pen-freeform', 'Freeform Pen Tool', 'pen', 'P', 'pen-freeform', 5, 'Draw paths freehand'),
  t('anchor-add', 'Add Anchor Point Tool', 'pen', undefined, 'anchor-add', 5, 'Add anchor points'),
  t('anchor-delete', 'Delete Anchor Point Tool', 'pen', undefined, 'anchor-delete', 5, 'Remove anchor points'),
  t('anchor-convert', 'Convert Point Tool', 'pen', undefined, 'anchor-convert', 5, 'Toggle smooth/corner points'),

  t('type-h', 'Horizontal Type Tool', 'type', 'T', 'type-h', 5, 'Add horizontal text'),
  t('type-v', 'Vertical Type Tool', 'type', 'T', 'type-v', 5, 'Add vertical text'),

  t('path-select', 'Path Selection Tool', 'path-select', 'A', 'path-select', 5, 'Select whole paths'),
  t('direct-select', 'Direct Selection Tool', 'path-select', 'A', 'direct-select', 5, 'Select anchor points'),

  t('shape-rect', 'Rectangle Tool', 'shape', 'U', 'shape-rect', 5, 'Draw rectangles'),
  t('shape-ellipse', 'Ellipse Tool', 'shape', 'U', 'shape-ellipse', 5, 'Draw ellipses'),
  t('shape-polygon', 'Polygon Tool', 'shape', 'U', 'shape-polygon', 5, 'Draw polygons and stars'),
  t('shape-line', 'Line Tool', 'shape', 'U', 'shape-line', 5, 'Draw lines and arrows'),
  t('shape-custom', 'Custom Shape Tool', 'shape', 'U', 'shape-custom', 5, 'Draw custom shapes'),

  t('hand', 'Hand Tool', 'hand', 'H', 'hand', 1, 'Pan the view (hold Space anywhere)', true),
  t('rotate-view', 'Rotate View Tool', 'hand', 'R', 'rotate-view', 1, 'Rotate the canvas view (Esc resets)', true),
  t('zoom', 'Zoom Tool', 'zoom', 'Z', 'zoom', 1, 'Click to zoom in, Alt-click to zoom out, drag to scrub', true),
];

export const TOOL_GROUP_ORDER = [
  'move', 'marquee', 'lasso', 'select-ai', 'crop', 'eyedropper',
  '|', 'healing', 'brush', 'stamp', 'history-brush', 'eraser', 'fill', 'focus', 'toning',
  '|', 'pen', 'type', 'path-select', 'shape',
  '|', 'hand', 'zoom',
];

export function getTool(id: ToolId): ToolDef {
  const d = TOOLS.find((x) => x.id === id);
  if (!d) throw new Error(`Unknown tool ${id}`);
  return d;
}

export function toolsInGroup(group: string): ToolDef[] {
  return TOOLS.filter((x) => x.group === group);
}

/** Tools reachable by a single key, in cycling order. */
export function toolsForKey(key: string): ToolDef[] {
  return TOOLS.filter((x) => x.key === key.toUpperCase());
}
