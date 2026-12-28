/** Image › Image Size / Canvas Size / Trim, Edit › Fill and Select › Modify dialogs. */
import { useMemo, useState } from 'react';
import { imageOps, unitToPx, pxToUnit, type Unit, type RGBA, type TrimBasis } from '@engine/index';
import { activeDocument } from '../../store/documentStore';
import { useTools } from '../../store/toolStore';
import { useDialogs, type DialogId } from '../../store/dialogStore';
import { Modal } from './Dialogs';
import * as ed from '../../app/editCommands';

type SizeUnit = Unit | 'percent';
const SIZE_UNITS: [SizeUnit, string][] = [['px', 'Pixels'], ['percent', 'Percent'], ['mm', 'Millimeters'], ['cm', 'Centimeters'], ['in', 'Inches']];

const toPx = (v: number, u: SizeUnit, ppi: number, base: number) => (u === 'percent' ? (v / 100) * base : unitToPx(v, u, ppi));
const fromPx = (px: number, u: SizeUnit, ppi: number, base: number) => (u === 'percent' ? (px / base) * 100 : pxToUnit(px, u, ppi));
const round = (v: number, u: SizeUnit) => (u === 'px' ? Math.round(v) : Math.round(v * 100) / 100);
const mb = (w: number, h: number) => `${((w * h * 4) / 1048576).toFixed(1)} MB`;

function Footer({ onClose, onOk, ok = 'OK', disabled }: { onClose: () => void; onOk: () => void; ok?: string; disabled?: boolean }) {
  return <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={disabled} onClick={onOk} data-testid="dialog-ok">{ok}</button></>;
}

function run(title: string, fn: () => void, onClose: () => void) {
  try { fn(); onClose(); } catch (e) { useDialogs.getState().showAlert(title, e instanceof Error ? e.message : String(e)); }
}

function ImageSizeDialog({ onClose }: { onClose: () => void }) {
  const doc = activeDocument()!;
  const W = doc.width, H = doc.height;
  const [w, setW] = useState(W), [h, setH] = useState(H), [res, setRes] = useState(doc.resolution);
  const [unit, setUnit] = useState<SizeUnit>('px');
  const [constrain, setConstrain] = useState(true), [resample, setResample] = useState(true);
  const shown = (px: number, base: number) => round(fromPx(px, unit, res, base), unit);

  const setWidth = (v: number) => {
    if (!(v > 0)) return;
    if (!resample) { // pixels fixed: the print width sets the resolution
      if (unit === 'px' || unit === 'percent') return;
      setRes(W / unitToPx(v, unit, 1)); return;
    }
    const px = toPx(v, unit, res, W);
    setW(px); if (constrain) setH((px * H) / W);
  };
  const setHeight = (v: number) => {
    if (!(v > 0)) return;
    if (!resample) { if (unit === 'px' || unit === 'percent') return; setRes(H / unitToPx(v, unit, 1)); return; }
    const px = toPx(v, unit, res, H);
    setH(px); if (constrain) setW((px * W) / H);
  };
  const setResolution = (v: number) => {
    if (!(v > 0)) return;
    // keep the print size: with resample the pixel count follows the resolution
    if (resample && unit !== 'px' && unit !== 'percent') { setW((w * v) / res); setH((h * v) / res); }
    setRes(v);
  };
  const pw = Math.round(w), ph = Math.round(h);
  return (
    <Modal title="Image Size" onClose={onClose} width={420} testId="image-size-dialog"
      footer={<Footer onClose={onClose} onOk={() => run('Image Size', () => imageOps.imageSize(doc, pw, ph, Math.round(res * 1000) / 1000, resample), onClose)} disabled={pw < 1 || ph < 1} />}>
      <p className="muted small" style={{ marginTop: 0 }}>Image size: {mb(pw, ph)} (was {mb(W, H)}) · {pw} × {ph} px · {pxToUnit(pw, 'mm', res).toFixed(1)} × {pxToUnit(ph, 'mm', res).toFixed(1)} mm at {Math.round(res)} ppi</p>
      <div className="form-grid">
        <label>Units</label>
        <select value={unit} onChange={(e) => setUnit(e.target.value as SizeUnit)} data-testid="size-unit">{SIZE_UNITS.map(([u, n]) => <option key={u} value={u}>{n}</option>)}</select>
        <label>Width</label>
        <input type="number" value={shown(w, W)} step={unit === 'px' ? 1 : 0.1} disabled={!resample && (unit === 'px' || unit === 'percent')} onChange={(e) => setWidth(Number(e.target.value))} data-testid="size-width" />
        <label>Height</label>
        <input type="number" value={shown(h, H)} step={unit === 'px' ? 1 : 0.1} disabled={!resample && (unit === 'px' || unit === 'percent')} onChange={(e) => setHeight(Number(e.target.value))} data-testid="size-height" />
        <label>Resolution</label>
        <div className="prow" style={{ margin: 0 }}><input type="number" value={Math.round(res * 100) / 100} step={1} onChange={(e) => setResolution(Number(e.target.value))} data-testid="size-res" /> ppi</div>
        <label />
        <label style={{ textAlign: 'left' }}><input type="checkbox" checked={constrain} disabled={!resample} onChange={(e) => setConstrain(e.target.checked)} /> Constrain proportions</label>
        <label />
        <label style={{ textAlign: 'left' }} title="Off: only the resolution (print size) changes; the pixels stay as they are">
          <input type="checkbox" checked={resample} onChange={(e) => { setResample(e.target.checked); if (!e.target.checked) { setW(W); setH(H); } }} /> Resample (change the pixel count)
        </label>
      </div>
    </Modal>
  );
}

const FILL_CHOICES = ['background', 'foreground', 'white', 'black', 'gray'] as const;
type FillChoice = typeof FILL_CHOICES[number] | 'color';
function choiceColor(c: FillChoice, custom: string): RGBA {
  const t = useTools.getState();
  switch (c) {
    case 'foreground': return { ...t.foreground, a: 255 };
    case 'background': return { ...t.background, a: 255 };
    case 'white': return { r: 255, g: 255, b: 255, a: 255 };
    case 'black': return { r: 0, g: 0, b: 0, a: 255 };
    case 'gray': return { r: 128, g: 128, b: 128, a: 255 };
    default: { const n = parseInt(custom.slice(1), 16); return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 255 }; }
  }
}
const CHOICE_LABEL: Record<FillChoice, string> = { foreground: 'Foreground Color', background: 'Background Color', color: 'Color…', black: 'Black', gray: '50% Gray', white: 'White' };

function ColorChoice({ value, onChange, custom, onCustom, testId }: { value: FillChoice; onChange: (v: FillChoice) => void; custom: string; onCustom: (v: string) => void; testId?: string }) {
  return (
    <div className="prow" style={{ margin: 0 }}>
      <select value={value} onChange={(e) => onChange(e.target.value as FillChoice)} data-testid={testId}>
        {(['foreground', 'background', 'color', 'black', 'gray', 'white'] as FillChoice[]).map((c) => <option key={c} value={c}>{CHOICE_LABEL[c]}</option>)}
      </select>
      {value === 'color' && <input type="color" value={custom} onChange={(e) => onCustom(e.target.value)} />}
    </div>
  );
}

const ANCHORS = [0, 0.5, 1].flatMap((y) => [0, 0.5, 1].map((x) => ({ x, y })));

function CanvasSizeDialog({ onClose }: { onClose: () => void }) {
  const doc = activeDocument()!;
  const W = doc.width, H = doc.height, ppi = doc.resolution;
  const [unit, setUnit] = useState<SizeUnit>('px');
  const [relative, setRelative] = useState(false);
  const [wv, setWv] = useState(W), [hv, setHv] = useState(H); // values in the chosen unit
  const [anchor, setAnchor] = useState({ x: 0.5, y: 0.5 });
  const [ext, setExt] = useState<FillChoice>('background'), [custom, setCustom] = useState('#ffffff');
  const changeUnit = (u: SizeUnit) => {
    const toU = (px: number, base: number) => round(fromPx(px, u, ppi, base), u);
    setWv(relative ? (u === 'percent' ? 0 : toU(newW - W, W)) : toU(newW, W));
    setHv(relative ? (u === 'percent' ? 0 : toU(newH - H, H)) : toU(newH, H));
    setUnit(u);
  };
  const newW = Math.round(relative ? (unit === 'percent' ? W * (1 + wv / 100) : W + toPx(wv, unit, ppi, W)) : toPx(wv, unit, ppi, W));
  const newH = Math.round(relative ? (unit === 'percent' ? H * (1 + hv / 100) : H + toPx(hv, unit, ppi, H)) : toPx(hv, unit, ppi, H));
  const hasBg = doc.layers.some((l) => imageOps.extendsWithCanvas(doc, l));
  return (
    <Modal title="Canvas Size" onClose={onClose} width={440} testId="canvas-size-dialog"
      footer={<Footer onClose={onClose} onOk={() => run('Canvas Size', () => imageOps.canvasSize(doc, newW, newH, anchor, choiceColor(ext, custom)), onClose)} disabled={newW < 1 || newH < 1} />}>
      <p className="muted small" style={{ marginTop: 0 }}>Current: {W} × {H} px ({pxToUnit(W, 'mm', ppi).toFixed(1)} × {pxToUnit(H, 'mm', ppi).toFixed(1)} mm) · New: {newW} × {newH} px ({pxToUnit(newW, 'mm', ppi).toFixed(1)} × {pxToUnit(newH, 'mm', ppi).toFixed(1)} mm)</p>
      <div className="form-grid">
        <label>Units</label>
        <select value={unit} onChange={(e) => changeUnit(e.target.value as SizeUnit)}>{SIZE_UNITS.map(([u, n]) => <option key={u} value={u}>{n}</option>)}</select>
        <label>Width</label><input type="number" value={wv} step={unit === 'px' ? 1 : 0.1} onChange={(e) => setWv(Number(e.target.value))} data-testid="canvas-width" />
        <label>Height</label><input type="number" value={hv} step={unit === 'px' ? 1 : 0.1} onChange={(e) => setHv(Number(e.target.value))} data-testid="canvas-height" />
        <label />
        <label style={{ textAlign: 'left' }}><input type="checkbox" checked={relative} onChange={(e) => { setRelative(e.target.checked); setWv(e.target.checked ? 0 : round(fromPx(W, unit, ppi, W), unit)); setHv(e.target.checked ? 0 : round(fromPx(H, unit, ppi, H), unit)); }} /> Relative (add to the current size)</label>
        <label>Anchor</label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 26px)', gap: 3 }}>
          {ANCHORS.map((a) => (
            <button key={`${a.x},${a.y}`} className={`btn${a.x === anchor.x && a.y === anchor.y ? ' primary' : ''}`} style={{ width: 26, height: 26, padding: 0 }}
              onClick={() => setAnchor(a)} title="Where the current image stays" data-testid={`anchor-${a.x}-${a.y}`}>
              {a.x === anchor.x && a.y === anchor.y ? '●' : ''}
            </button>
          ))}
        </div>
        <label>Extension color</label>
        {hasBg ? <ColorChoice value={ext} onChange={setExt} custom={custom} onCustom={setCustom} /> : <span className="muted small">Transparent (no Background layer)</span>}
      </div>
    </Modal>
  );
}

function TrimDialog({ onClose }: { onClose: () => void }) {
  const doc = activeDocument()!;
  const [basis, setBasis] = useState<TrimBasis>(() => (doc.composite().some((_, i) => i % 4 === 3 && _ < 255) ? 'transparent' : 'top-left'));
  const [sides, setSides] = useState({ top: true, left: true, bottom: true, right: true });
  const r = useMemo(() => imageOps.trimRect(doc, basis, sides), [doc, basis, sides]);
  const same = r && r.x === 0 && r.y === 0 && r.width === doc.width && r.height === doc.height;
  return (
    <Modal title="Trim" onClose={onClose} width={380} testId="trim-dialog"
      footer={<Footer onClose={onClose} disabled={!r || !!same} onOk={() => run('Trim', () => r && imageOps.crop(doc, r, 'Trim'), onClose)} />}>
      <div className="form-grid">
        <label>Based on</label>
        <select value={basis} onChange={(e) => setBasis(e.target.value as TrimBasis)}>
          <option value="transparent">Transparent Pixels</option><option value="top-left">Top Left Pixel Color</option><option value="bottom-right">Bottom Right Pixel Color</option>
        </select>
        <label>Trim away</label>
        <div style={{ display: 'flex', gap: 10 }}>
          {(['top', 'left', 'bottom', 'right'] as const).map((k) => (
            <label key={k}><input type="checkbox" checked={sides[k]} onChange={(e) => setSides({ ...sides, [k]: e.target.checked })} /> {k[0]!.toUpperCase() + k.slice(1)}</label>
          ))}
        </div>
      </div>
      <p className="muted small">{!r ? 'Nothing would be left.' : same ? 'Nothing to trim.' : `New size: ${r.width} × ${r.height} px (was ${doc.width} × ${doc.height}).`}</p>
    </Modal>
  );
}

function FillDialog({ onClose }: { onClose: () => void }) {
  const doc = activeDocument()!;
  const [choice, setChoice] = useState<FillChoice>('foreground'), [custom, setCustom] = useState('#ffffff');
  const [opacity, setOpacity] = useState(100), [preserve, setPreserve] = useState(false);
  return (
    <Modal title="Fill" onClose={onClose} width={380} testId="fill-dialog"
      footer={<Footer onClose={onClose} onOk={() => run('Fill', () => ed.fill(choiceColor(choice, custom), opacity / 100, preserve), onClose)} />}>
      <div className="form-grid">
        <label>Contents</label><ColorChoice value={choice} onChange={setChoice} custom={custom} onCustom={setCustom} testId="fill-contents" />
        <label>Opacity</label><div className="prow" style={{ margin: 0 }}><input type="number" min={1} max={100} value={opacity} onChange={(e) => setOpacity(Math.max(1, Math.min(100, Number(e.target.value))))} /> %</div>
        <label />
        <label style={{ textAlign: 'left' }}><input type="checkbox" checked={preserve} onChange={(e) => setPreserve(e.target.checked)} /> Preserve Transparency</label>
      </div>
      <p className="muted small">{doc.selection ? `Fills the selection (${doc.selection.bounds.width} × ${doc.selection.bounds.height} px).` : 'No selection: fills the whole layer.'}</p>
    </Modal>
  );
}

function StrokeDialog({ onClose }: { onClose: () => void }) {
  const [width, setWidth] = useState(3);
  const [choice, setChoice] = useState<FillChoice>('foreground'), [custom, setCustom] = useState('#000000');
  const [location, setLocation] = useState<'inside' | 'center' | 'outside'>('center');
  const [opacity, setOpacity] = useState(100);
  const ok = width >= 1 && width <= 250;
  return (
    <Modal title="Stroke" onClose={onClose} width={380} testId="stroke-dialog"
      footer={<Footer onClose={onClose} disabled={!ok} onOk={() => run('Stroke', () => ed.strokeSelection(width, choiceColor(choice, custom), location, opacity / 100), onClose)} />}>
      <div className="form-grid">
        <label>Width</label><div className="prow" style={{ margin: 0 }}><input type="number" autoFocus min={1} max={250} value={width} onChange={(e) => setWidth(Number(e.target.value))} data-testid="stroke-width" /> px</div>
        <label>Color</label><ColorChoice value={choice} onChange={setChoice} custom={custom} onCustom={setCustom} />
        <label>Location</label>
        <div className="seg">{(['inside', 'center', 'outside'] as const).map((l) => <button key={l} className={location === l ? 'on' : ''} onClick={() => setLocation(l)}>{l[0]!.toUpperCase() + l.slice(1)}</button>)}</div>
        <label>Opacity</label><div className="prow" style={{ margin: 0 }}><input type="number" min={1} max={100} value={opacity} onChange={(e) => setOpacity(Math.max(1, Math.min(100, Number(e.target.value))))} /> %</div>
      </div>
    </Modal>
  );
}

const MODIFY: Record<'modify-expand' | 'modify-contract' | 'modify-feather' | 'modify-border', { title: string; field: string; kind: ed.ModifyKind; def: number; min: number; max: number }> = {
  'modify-expand': { title: 'Expand Selection', field: 'Expand By', kind: 'expand', def: 10, min: 1, max: 500 },
  'modify-contract': { title: 'Contract Selection', field: 'Contract By', kind: 'contract', def: 10, min: 1, max: 500 },
  'modify-feather': { title: 'Feather Selection', field: 'Feather Radius', kind: 'feather', def: 5, min: 0.1, max: 1000 },
  'modify-border': { title: 'Border Selection', field: 'Width', kind: 'border', def: 10, min: 1, max: 200 },
};

function ModifyDialog({ id, onClose }: { id: keyof typeof MODIFY; onClose: () => void }) {
  const m = MODIFY[id];
  const [v, setV] = useState(m.def);
  const ok = v >= m.min && v <= m.max;
  return (
    <Modal title={m.title} onClose={onClose} width={340} testId="modify-dialog"
      footer={<Footer onClose={onClose} disabled={!ok} onOk={() => run(m.title, () => ed.modifySelection(m.kind, v), onClose)} />}>
      <div className="form-grid">
        <label>{m.field}</label>
        <div className="prow" style={{ margin: 0 }}><input type="number" autoFocus value={v} min={m.min} max={m.max} step={m.kind === 'feather' ? 0.5 : 1} onChange={(e) => setV(Number(e.target.value))}
          onKeyDown={(e) => { if (e.key === 'Enter' && ok) run(m.title, () => ed.modifySelection(m.kind, v), onClose); }} /> px</div>
      </div>
      {!ok && <p className="muted small">Enter a value between {m.min} and {m.max}.</p>}
    </Modal>
  );
}

export function ImageDialogs({ open, onClose }: { open: DialogId; onClose: () => void }) {
  if (!open || !activeDocument()) return null;
  switch (open) {
    case 'image-size': return <ImageSizeDialog onClose={onClose} />;
    case 'canvas-size': return <CanvasSizeDialog onClose={onClose} />;
    case 'trim': return <TrimDialog onClose={onClose} />;
    case 'fill': return <FillDialog onClose={onClose} />;
    case 'stroke': return <StrokeDialog onClose={onClose} />;
    case 'modify-expand': case 'modify-contract': case 'modify-feather': case 'modify-border':
      return <ModifyDialog id={open} onClose={onClose} />;
    default: return null;
  }
}
