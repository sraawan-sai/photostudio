import { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { create } from 'zustand';
import { hexToRgb, hsvToRgb, rgbToHex, rgbToHsv, type RGB } from '@engine/index';
import { useTools } from '../../store/toolStore';
import { load, save } from '../../store/persist';
import { GRADIENT_PRESETS, SWATCHES } from '../presets';

interface UserLibrary { swatches: string[]; libColors: { name: string; hex: string }[]; set(v: Partial<Omit<UserLibrary, 'set'>>): void }
const useLibrary = create<UserLibrary>((set, get) => ({
  ...load('library', { swatches: [] as string[], libColors: [] as { name: string; hex: string }[] }),
  set(v) { set(v); const { swatches, libColors } = { ...get(), ...v }; save('library', { swatches, libColors }); },
}));

function drag(el: HTMLElement, e: React.PointerEvent, fn: (fx: number, fy: number) => void) {
  const r = el.getBoundingClientRect();
  const apply = (cx: number, cy: number) => fn(Math.min(1, Math.max(0, (cx - r.left) / r.width)), Math.min(1, Math.max(0, (cy - r.top) / r.height)));
  apply(e.clientX, e.clientY);
  const move = (ev: PointerEvent) => apply(ev.clientX, ev.clientY);
  const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

export function ColorPanel() {
  const fg = useTools((s) => s.foreground);
  const bg = useTools((s) => s.background);
  const [target, setTarget] = useState<'fg' | 'bg'>('fg');
  const color = target === 'fg' ? fg : bg;
  const setColor = (c: RGB) => (target === 'fg' ? useTools.getState().setForeground(c) : useTools.getState().setBackground(c));
  // keep hue stable when saturation/value hit 0
  const hueRef = useRef(rgbToHsv(color).h);
  const hsv = rgbToHsv(color);
  if (hsv.s > 0 && hsv.v > 0) hueRef.current = hsv.h;
  const h = hueRef.current;
  const svRef = useRef<HTMLDivElement>(null);
  const hueBar = useRef<HTMLDivElement>(null);
  const [hexDraft, setHexDraft] = useState<string | null>(null);

  return (
    <div className="pbody" data-testid="color-panel">
      <div className="prow">
        <button className={`btn${target === 'fg' ? ' primary' : ''}`} onClick={() => setTarget('fg')}>Foreground</button>
        <button className={`btn${target === 'bg' ? ' primary' : ''}`} onClick={() => setTarget('bg')}>Background</button>
        <div style={{ width: 22, height: 22, marginLeft: 'auto', border: '1px solid var(--border)', background: rgbToHex(color) }} />
      </div>
      <div
        ref={svRef}
        className="color-sv"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h} 100% 50%))` }}
        onPointerDown={(e) => drag(svRef.current!, e, (fx, fy) => setColor(hsvToRgb({ h, s: fx * 100, v: (1 - fy) * 100 })))}
      >
        <div className="knob" style={{ left: `${hsv.s}%`, top: `${100 - hsv.v}%` }} />
      </div>
      <div ref={hueBar} className="hue-bar" onPointerDown={(e) => drag(hueBar.current!, e, (fx) => { hueRef.current = Math.min(359.9, fx * 360); setColor(hsvToRgb({ h: hueRef.current, s: Math.max(hsv.s, 1), v: Math.max(hsv.v, 1) })); })}>
        <div className="knob" style={{ left: `${(h / 360) * 100}%` }} />
      </div>
      {(['r', 'g', 'b'] as const).map((ch) => (
        <div className="prow" key={ch}>
          <label style={{ minWidth: 14 }}>{ch.toUpperCase()}</label>
          <input type="range" min={0} max={255} value={color[ch]} onChange={(e) => setColor({ ...color, [ch]: Number(e.target.value) })} />
          <input type="number" min={0} max={255} value={color[ch]} onChange={(e) => setColor({ ...color, [ch]: Math.min(255, Math.max(0, Number(e.target.value))) })} />
        </div>
      ))}
      <div className="prow">
        <label style={{ minWidth: 14 }}>#</label>
        <input type="text" value={hexDraft ?? rgbToHex(color).slice(1)} style={{ width: 80 }}
          onChange={(e) => { setHexDraft(e.target.value); const c = hexToRgb(e.target.value); if (c && e.target.value.length === 6) setColor(c); }}
          onBlur={() => setHexDraft(null)} />
        <span className="muted small">H {Math.round(h)}° S {Math.round(hsv.s)}% B {Math.round(hsv.v)}%</span>
      </div>
    </div>
  );
}

export function SwatchesPanel() {
  const lib = useLibrary();
  const fg = useTools((s) => s.foreground);
  const pick = (hex: string, e: React.MouseEvent) => {
    const c = hexToRgb(hex);
    if (!c) return;
    if (e.altKey) useTools.getState().setBackground(c); else useTools.getState().setForeground(c);
  };
  return (
    <div className="pbody" data-testid="swatches-panel">
      {lib.swatches.length > 0 && <>
        <div className="plabel small" style={{ marginBottom: 4 }}>Custom (right-click to delete)</div>
        <div className="grid-swatches" style={{ marginBottom: 8 }}>
          {lib.swatches.map((s, i) => (
            <button key={`${s}${i}`} style={{ background: s }} title={s} onClick={(e) => pick(s, e)}
              onContextMenu={(e) => { e.preventDefault(); lib.set({ swatches: lib.swatches.filter((_, j) => j !== i) }); }} />
          ))}
        </div>
      </>}
      <div className="grid-swatches">
        {SWATCHES.map((s) => <button key={s} style={{ background: s }} title={`${s} — click: foreground, Alt-click: background`} onClick={(e) => pick(s, e)} />)}
      </div>
      <div className="pfooter" style={{ margin: '8px -8px -8px' }}>
        <button className="icon-btn" title="Create new swatch from foreground" onClick={() => lib.set({ swatches: [...lib.swatches, rgbToHex(fg)] })}><Plus size={14} /></button>
      </div>
    </div>
  );
}

export function GradientsPanel() {
  const sel = useTools((s) => s.gradientId);
  const fg = rgbToHex(useTools((s) => s.foreground));
  const bg = rgbToHex(useTools((s) => s.background));
  return (
    <div className="pbody" style={{ ['--fgc' as string]: fg, ['--bgc' as string]: bg } as React.CSSProperties}>
      {GRADIENT_PRESETS.map((g) => (
        <div key={g.id} className={`grad-item${sel === g.id ? ' on' : ''}`} style={{ background: g.css }} onClick={() => useTools.getState().set({ gradientId: g.id })} title={g.name}>
          <span>{g.name}</span>
        </div>
      ))}
      <div className="note">The selected gradient is used by the Gradient tool and Gradient Map (Phases 4 &amp; 7).</div>
    </div>
  );
}

export function LibrariesPanel() {
  const lib = useLibrary();
  const fg = useTools((s) => s.foreground);
  return (
    <div className="pbody">
      <div className="plabel small" style={{ marginBottom: 6 }}>My Library — Colors</div>
      {lib.libColors.length === 0 && <div className="muted small" style={{ marginBottom: 6 }}>No assets yet. Add the current foreground colour below.</div>}
      {lib.libColors.map((c, i) => (
        <div key={i} className="list-row" onClick={() => { const rgb = hexToRgb(c.hex); if (rgb) useTools.getState().setForeground(rgb); }}>
          <span style={{ width: 16, height: 16, background: c.hex, border: '1px solid var(--border)' }} />
          <span style={{ flex: 1 }}>{c.name}</span>
          <button className="icon-btn" title="Remove" onClick={(e) => { e.stopPropagation(); lib.set({ libColors: lib.libColors.filter((_, j) => j !== i) }); }}><Trash2 size={12} /></button>
        </div>
      ))}
      <div className="prow" style={{ marginTop: 8 }}>
        <button className="btn" onClick={() => lib.set({ libColors: [...lib.libColors, { name: rgbToHex(fg).toUpperCase(), hex: rgbToHex(fg) }] })}>+ Add Foreground Color</button>
      </div>
      <div className="note">Graphics, character styles and layer styles in libraries arrive with Phases 5, 6 and 13.</div>
    </div>
  );
}
