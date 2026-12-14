/** Unit conversion and ruler tick spacing. */
export type Unit = 'px' | 'in' | 'cm' | 'mm' | 'pt';

export const UNIT_LABELS: Record<Unit, string> = { px: 'Pixels', in: 'Inches', cm: 'Centimeters', mm: 'Millimeters', pt: 'Points' };

export function unitsPerInch(unit: Unit, ppi: number): number {
  switch (unit) {
    case 'px': return ppi;
    case 'in': return 1;
    case 'cm': return 2.54;
    case 'mm': return 25.4;
    case 'pt': return 72;
  }
}

export function pxToUnit(px: number, unit: Unit, ppi: number): number {
  return (px / ppi) * unitsPerInch(unit, ppi);
}

export function unitToPx(v: number, unit: Unit, ppi: number): number {
  return (v / unitsPerInch(unit, ppi)) * ppi;
}

/**
 * Choose a "nice" major tick step (in units) so ticks are at least `minScreenPx` apart.
 * @param pxPerUnitOnScreen screen pixels per one unit at current zoom
 */
export function niceTickStep(pxPerUnitOnScreen: number, minScreenPx = 60): number {
  const raw = minScreenPx / pxPerUnitOnScreen;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}

export function formatUnit(v: number, unit: Unit): string {
  if (unit === 'px') return String(Math.round(v));
  return (Math.round(v * 100) / 100).toString();
}
