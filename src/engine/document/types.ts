export type ColorMode = 'RGB' | 'Grayscale' | 'CMYK';
export type BitDepth = 8 | 16 | 32;
export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
  | 'color-dodge' | 'color-burn' | 'difference' | 'exclusion' | 'soft-light'
  | 'hard-light' | 'hue' | 'saturation' | 'color' | 'luminosity';

export type BackgroundContents = 'white' | 'black' | 'transparent' | 'background-color';

export interface Guide { id: string; orientation: 'h' | 'v'; position: number }

export interface DocumentSpec {
  name: string;
  width: number;
  height: number;
  /** pixels per inch */
  resolution: number;
  colorMode: ColorMode;
  bitDepth: BitDepth;
  background: BackgroundContents;
  backgroundColor?: { r: number; g: number; b: number };
}
