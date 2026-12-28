/** Colour stops for the Gradient tool from the preset list (fg/bg presets use the current colours). */
import type { GradientStop, RGBA } from '@engine/index';
import { GRADIENT_PRESETS } from '../ui/presets';
import { useTools } from '../store/toolStore';

const NAMED: Record<string, string> = { red: '#ff0000', lime: '#00ff00', cyan: '#00ffff', blue: '#0000ff', black: '#000000', white: '#ffffff' };

function hex(h: string): RGBA {
  let s = h.slice(1);
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  const n = parseInt(s, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 255 };
}

/** Parse the colours (and optional % positions) out of a preset's `linear-gradient(...)` CSS. */
function parseCss(css: string): GradientStop[] {
  const first = css.split('),')[0]!; // ignore checkerboard backgrounds after the gradient
  const re = /(#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|\b(?:red|lime|cyan|blue|black|white)\b)(?:\s+(\d+(?:\.\d+)?)%)?/gi;
  const found: { color: RGBA; pos: number | null }[] = [];
  for (const m of first.matchAll(re)) {
    const c = m[1]!.toLowerCase();
    found.push({ color: hex(NAMED[c] ?? c), pos: m[2] ? Number(m[2]) / 100 : null });
  }
  // stops without a position are spread evenly between their neighbours, as CSS does
  return found.map((f, i) => ({ color: f.color, pos: f.pos ?? (found.length > 1 ? i / (found.length - 1) : 0) }));
}

export function gradientStops(id: string): GradientStop[] {
  const t = useTools.getState();
  const fg = { ...t.foreground, a: 255 }, bg = { ...t.background, a: 255 };
  if (id === 'fg-bg') return [{ pos: 0, color: fg }, { pos: 1, color: bg }];
  if (id === 'fg-transparent') return [{ pos: 0, color: fg }, { pos: 1, color: { ...fg, a: 0 } }];
  const p = GRADIENT_PRESETS.find((g) => g.id === id);
  const stops = p ? parseCss(p.css) : [];
  return stops.length >= 2 ? stops : [{ pos: 0, color: fg }, { pos: 1, color: bg }];
}
