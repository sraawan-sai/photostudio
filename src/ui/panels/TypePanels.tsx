import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, CaseUpper, Italic, Strikethrough, Underline } from 'lucide-react';
import { useTools, type TypeOptions } from '../../store/toolStore';
import { FONT_FAMILIES } from '../presets';

function NumField({ label, value, onChange, min = -1000, max = 1000, suffix }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; suffix?: string }) {
  return (
    <div className="prow">
      <label>{label}</label>
      <input type="number" value={value} min={min} max={max} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v))); }} />
      {suffix && <span className="muted small">{suffix}</span>}
    </div>
  );
}

function TypePreview({ t }: { t: TypeOptions }) {
  const style: React.CSSProperties = {
    fontFamily: t.font, fontSize: Math.min(40, t.size), letterSpacing: `${t.tracking / 1000}em`,
    lineHeight: t.leading === 'auto' ? 1.2 : `${t.leading}pt`, color: t.color, textAlign: t.align,
    fontWeight: t.fauxBold || t.style.includes('Bold') ? 700 : 400, fontStyle: t.fauxItalic || t.style.includes('Italic') ? 'italic' : 'normal',
    textTransform: t.allCaps ? 'uppercase' : 'none',
    textDecoration: [t.underline && 'underline', t.strike && 'line-through'].filter(Boolean).join(' ') || 'none',
    paddingLeft: t.indentLeft, paddingRight: t.indentRight, verticalAlign: `${t.baselineShift}px`,
    background: '#fff', borderRadius: 3, padding: '8px', marginTop: 8, overflow: 'hidden', wordBreak: 'break-word',
    fontKerning: t.kerning === '0' ? 'none' : 'normal', hyphens: t.hyphenate ? 'auto' : 'manual',
  };
  return <div style={style} lang="en">The quick brown fox jumps over the lazy dog</div>;
}

export function CharacterPanel() {
  const t = useTools((s) => s.type);
  const p = (v: Partial<TypeOptions>) => useTools.getState().patch('type', v);
  return (
    <div className="pbody">
      <div className="prow">
        <select value={t.font} onChange={(e) => p({ font: e.target.value })} style={{ flex: 1, fontFamily: t.font }}>
          {FONT_FAMILIES.map((f) => <option key={f} style={{ fontFamily: f }}>{f}</option>)}
        </select>
        <select value={t.style} onChange={(e) => p({ style: e.target.value })}>
          {['Regular', 'Italic', 'Bold', 'Bold Italic'].map((x) => <option key={x}>{x}</option>)}
        </select>
      </div>
      <NumField label="Size" value={t.size} min={1} max={1296} suffix="pt" onChange={(v) => p({ size: v })} />
      <div className="prow">
        <label>Leading</label>
        <select value={t.leading === 'auto' ? 'auto' : 'custom'} onChange={(e) => p({ leading: e.target.value === 'auto' ? 'auto' : Math.round(t.size * 1.2) })}>
          <option value="auto">(Auto)</option><option value="custom">Custom</option>
        </select>
        {t.leading !== 'auto' && <input type="number" value={t.leading} min={0} max={5000} onChange={(e) => p({ leading: Number(e.target.value) })} />}
      </div>
      <div className="prow">
        <label>Kerning</label>
        <select value={t.kerning} onChange={(e) => p({ kerning: e.target.value as TypeOptions['kerning'] })}>
          <option value="metrics">Metrics</option><option value="optical">Optical</option><option value="0">0</option>
        </select>
      </div>
      <NumField label="Tracking" value={t.tracking} onChange={(v) => p({ tracking: v })} suffix="/1000 em" />
      <NumField label="Baseline" value={t.baselineShift} onChange={(v) => p({ baselineShift: v })} suffix="pt" />
      <div className="prow"><label>Color</label><input type="color" value={t.color} onChange={(e) => p({ color: e.target.value })} /></div>
      <div className="prow">
        {([['fauxBold', Bold], ['fauxItalic', Italic], ['allCaps', CaseUpper], ['underline', Underline], ['strike', Strikethrough]] as const).map(([k, I]) => (
          <button key={k} className={`icon-btn${t[k] ? ' on' : ''}`} onClick={() => p({ [k]: !t[k] })} title={k}><I size={14} /></button>
        ))}
        <select value={t.antiAlias} onChange={(e) => p({ antiAlias: e.target.value as TypeOptions['antiAlias'] })} style={{ marginLeft: 'auto' }}>
          {['none', 'sharp', 'crisp', 'strong', 'smooth'].map((x) => <option key={x} value={x}>{x[0]!.toUpperCase() + x.slice(1)}</option>)}
        </select>
      </div>
      <TypePreview t={t} />
      <div className="note">Settings apply to new type; editable type layers arrive in Phase 5.</div>
    </div>
  );
}

export function ParagraphPanel() {
  const t = useTools((s) => s.type);
  const p = (v: Partial<TypeOptions>) => useTools.getState().patch('type', v);
  return (
    <div className="pbody">
      <div className="prow">
        {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight], ['justify', AlignJustify]] as const).map(([a, I]) => (
          <button key={a} className={`icon-btn${t.align === a ? ' on' : ''}`} onClick={() => p({ align: a })} title={`Align ${a}`}><I size={15} /></button>
        ))}
      </div>
      <NumField label="Indent left" value={t.indentLeft} min={0} suffix="pt" onChange={(v) => p({ indentLeft: v })} />
      <NumField label="Indent right" value={t.indentRight} min={0} suffix="pt" onChange={(v) => p({ indentRight: v })} />
      <NumField label="Space before" value={t.spaceBefore} min={0} suffix="pt" onChange={(v) => p({ spaceBefore: v })} />
      <NumField label="Space after" value={t.spaceAfter} min={0} suffix="pt" onChange={(v) => p({ spaceAfter: v })} />
      <label style={{ display: 'flex', alignItems: 'center' }}><input type="checkbox" checked={t.hyphenate} onChange={(e) => p({ hyphenate: e.target.checked })} />Hyphenate</label>
      <TypePreview t={t} />
    </div>
  );
}
