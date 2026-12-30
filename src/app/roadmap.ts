export interface RoadmapPhase { phase: number; title: string; status: 'done' | 'in-progress' | 'planned' }
export const ROADMAP: RoadmapPhase[] = [
  { phase: 1, title: 'Desktop foundation, complete interface and A4 print layout (two-image arrangement, PDF/PNG export, preview)', status: 'done' },
  { phase: 2, title: 'Document engine and multi-layer canvas (groups, linked layers, multi-layer selection, merge, image/canvas size; tiled GPU renderer to come)', status: 'in-progress' },
  { phase: 3, title: 'Selection, transformation and navigation (marquee, lasso, wand, move, crop, free transform)', status: 'done' },
  { phase: 4, title: 'Brush, eraser and painting engine', status: 'done' },
  { phase: 5, title: 'Text, shapes and vector tools', status: 'planned' },
  { phase: 6, title: 'Masks, blend modes and layer effects', status: 'planned' },
  { phase: 7, title: 'Adjustments, filters and retouching', status: 'planned' },
  { phase: 8, title: 'Advanced selections and compositing', status: 'planned' },
  { phase: 9, title: 'PSD compatibility and file formats', status: 'in-progress' },
  { phase: 10, title: 'Camera Raw and color management', status: 'planned' },
  { phase: 11, title: 'Advanced print production (multi-page, bleed, CMYK/PDF-X, automatic grids beyond two frames)', status: 'planned' },
  { phase: 12, title: 'AI editing', status: 'planned' },
  { phase: 13, title: 'Automation, plugins and scripting', status: 'planned' },
  { phase: 14, title: 'Optimization, testing and production packaging', status: 'planned' },
];
