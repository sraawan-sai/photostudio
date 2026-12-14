/** Built-in presets: blend modes, fonts, swatches, gradients, brushes, document sizes. */
import type { BlendMode, DocumentSpec } from '@engine/index';

export const BLEND_MODES: { id: BlendMode; label: string; sep?: boolean }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'darken', label: 'Darken', sep: true }, { id: 'multiply', label: 'Multiply' }, { id: 'color-burn', label: 'Color Burn' },
  { id: 'lighten', label: 'Lighten', sep: true }, { id: 'screen', label: 'Screen' }, { id: 'color-dodge', label: 'Color Dodge' },
  { id: 'overlay', label: 'Overlay', sep: true }, { id: 'soft-light', label: 'Soft Light' }, { id: 'hard-light', label: 'Hard Light' },
  { id: 'difference', label: 'Difference', sep: true }, { id: 'exclusion', label: 'Exclusion' },
  { id: 'hue', label: 'Hue', sep: true }, { id: 'saturation', label: 'Saturation' }, { id: 'color', label: 'Color' }, { id: 'luminosity', label: 'Luminosity' },
];

export const FONT_FAMILIES = [
  'Arial', 'Helvetica', 'Segoe UI', 'Roboto', 'Inter', 'Georgia', 'Times New Roman', 'Garamond', 'Verdana', 'Tahoma',
  'Trebuchet MS', 'Courier New', 'Consolas', 'Impact', 'Palatino', 'Futura', 'Gill Sans', 'Optima',
];

export const SWATCHES = [
  '#000000', '#1f1f1f', '#404040', '#606060', '#808080', '#a0a0a0', '#c0c0c0', '#e0e0e0', '#ffffff',
  '#ff0000', '#ff8000', '#ffff00', '#80ff00', '#00ff00', '#00ff80', '#00ffff', '#0080ff', '#0000ff', '#8000ff', '#ff00ff', '#ff0080',
  '#7f0000', '#7f4000', '#7f7f00', '#407f00', '#007f00', '#007f40', '#007f7f', '#00407f', '#00007f', '#40007f', '#7f007f', '#7f0040',
  '#f4cccc', '#fce5cd', '#fff2cc', '#d9ead3', '#d0e0e3', '#cfe2f3', '#d9d2e9', '#ead1dc',
  '#e06666', '#f6b26b', '#ffd966', '#93c47d', '#76a5af', '#6fa8dc', '#8e7cc3', '#c27ba0',
  '#c8a27a', '#a67b5b', '#8b5a2b', '#5c3a1e', '#f1c27d', '#e0ac69', '#c68642', '#8d5524',
];

export interface GradientPreset { id: string; name: string; css: string; stops: { pos: number; color: string }[] }
export const GRADIENT_PRESETS: GradientPreset[] = [
  { id: 'fg-bg', name: 'Foreground to Background', css: 'linear-gradient(90deg, var(--fgc, #000), var(--bgc, #fff))', stops: [] },
  { id: 'fg-transparent', name: 'Foreground to Transparent', css: 'linear-gradient(90deg, var(--fgc, #000), transparent), repeating-conic-gradient(#ccc 0% 25%, #fff 0% 50%) 50% / 8px 8px', stops: [] },
  { id: 'bw', name: 'Black, White', css: 'linear-gradient(90deg, #000, #fff)', stops: [{ pos: 0, color: '#000000' }, { pos: 1, color: '#ffffff' }] },
  { id: 'spectrum', name: 'Spectrum', css: 'linear-gradient(90deg, red, #ff0, lime, cyan, blue, #f0f, red)', stops: [] },
  { id: 'sunset', name: 'Sunset', css: 'linear-gradient(90deg, #2b1055, #d53369, #daae51)', stops: [] },
  { id: 'ocean', name: 'Ocean', css: 'linear-gradient(90deg, #003973, #00a3cc, #e5e5be)', stops: [] },
  { id: 'copper', name: 'Copper', css: 'linear-gradient(90deg, #3d1e0f, #b87333, #f2c49b, #8a4b25)', stops: [] },
  { id: 'chrome', name: 'Chrome', css: 'linear-gradient(90deg, #2c2c2c, #f5f5f5 30%, #5b5b5b 50%, #fafafa 70%, #3a3a3a)', stops: [] },
  { id: 'violet-orange', name: 'Violet, Orange', css: 'linear-gradient(90deg, #6a00f4, #ff7a00)', stops: [] },
  { id: 'teal-pink', name: 'Teal, Pink', css: 'linear-gradient(90deg, #11998e, #ee9ca7)', stops: [] },
];

export interface BrushPreset { id: string; name: string; size: number; hardness: number; spacing: number; scatter?: number; texture?: boolean; category: string }
export const BRUSH_PRESETS: BrushPreset[] = [
  { id: 'soft-round', name: 'Soft Round', size: 30, hardness: 0, spacing: 25, category: 'General' },
  { id: 'hard-round', name: 'Hard Round', size: 30, hardness: 100, spacing: 25, category: 'General' },
  { id: 'soft-round-pressure', name: 'Soft Round Pressure Size', size: 45, hardness: 0, spacing: 25, category: 'General' },
  { id: 'hard-round-pressure', name: 'Hard Round Pressure Opacity', size: 13, hardness: 100, spacing: 25, category: 'General' },
  { id: 'airbrush', name: 'Soft Airbrush', size: 100, hardness: 0, spacing: 10, category: 'General' },
  { id: 'pencil-hb', name: 'Sketch Pencil', size: 6, hardness: 90, spacing: 15, texture: true, category: 'Dry Media' },
  { id: 'charcoal', name: 'Charcoal', size: 40, hardness: 60, spacing: 20, texture: true, scatter: 20, category: 'Dry Media' },
  { id: 'ink', name: 'Inking Pen', size: 8, hardness: 100, spacing: 5, category: 'Ink' },
  { id: 'watercolor', name: 'Watercolor Wash', size: 80, hardness: 20, spacing: 15, texture: true, category: 'Wet Media' },
  { id: 'spatter', name: 'Spatter', size: 60, hardness: 80, spacing: 60, scatter: 120, category: 'Special Effects' },
];

export interface DocPreset { name: string; category: string; spec: Omit<DocumentSpec, 'name' | 'colorMode' | 'bitDepth' | 'background'>; unitsLabel: string }
const mm = (v: number, ppi: number) => Math.round((v / 25.4) * ppi);
const inch = (v: number, ppi: number) => Math.round(v * ppi);
export const DOC_PRESETS: DocPreset[] = [
  { name: 'Default Photoshop Size', category: 'Photo', spec: { width: 1920, height: 1080, resolution: 72 }, unitsLabel: '1920 × 1080 px' },
  { name: 'A4', category: 'Print', spec: { width: mm(210, 300), height: mm(297, 300), resolution: 300 }, unitsLabel: '210 × 297 mm @ 300 ppi' },
  { name: 'A3', category: 'Print', spec: { width: mm(297, 300), height: mm(420, 300), resolution: 300 }, unitsLabel: '297 × 420 mm @ 300 ppi' },
  { name: 'A5', category: 'Print', spec: { width: mm(148, 300), height: mm(210, 300), resolution: 300 }, unitsLabel: '148 × 210 mm @ 300 ppi' },
  { name: 'US Letter', category: 'Print', spec: { width: inch(8.5, 300), height: inch(11, 300), resolution: 300 }, unitsLabel: '8.5 × 11 in @ 300 ppi' },
  { name: 'Instagram Post', category: 'Web', spec: { width: 1080, height: 1080, resolution: 72 }, unitsLabel: '1080 × 1080 px' },
  { name: 'Full HD', category: 'Film & Video', spec: { width: 1920, height: 1080, resolution: 72 }, unitsLabel: '1920 × 1080 px' },
  { name: '4K UHD', category: 'Film & Video', spec: { width: 3840, height: 2160, resolution: 72 }, unitsLabel: '3840 × 2160 px' },
];
