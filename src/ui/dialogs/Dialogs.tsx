import { useEffect, useMemo, useState } from 'react';
import {
  displayAccelerator, eventToAccelerator, findConflicts, unitToPx, pxToUnit, TOOLS, docCommands,
  type BackgroundContents, type ColorMode, type BitDepth, type Unit,
} from '@engine/index';
import { useDialogs } from '../../store/dialogStore';
import { useDocuments, activeDocument } from '../../store/documentStore';
import { useShortcuts } from '../../store/shortcutStore';
import { useView } from '../../store/viewStore';
import { useWorkspace, type Theme } from '../../store/workspaceStore';
import { useTools } from '../../store/toolStore';
import { COMMANDS, effectiveKey } from '../../app/commands';
import { isMac } from '../../app/platform';
import { DOC_PRESETS } from '../presets';
import { ROADMAP } from '../../app/roadmap';
import { APP_VERSION } from '../../version';
import { checkForUpdates } from '../../app/updates';
import { ImageDialogs } from './ImageDialogs';
import { DocPrintPreview } from '../print/PrintPreview';
import { ExportAsDialog, UnsavedDialog } from './FileDialogs';

export function Modal({ title, children, footer, width, onClose, testId }: { title: string; children: React.ReactNode; footer?: React.ReactNode; width?: number; onClose: () => void; testId?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal" style={{ width }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={title} data-testid={testId}>
        <header>{title}</header>
        <div className="mbody">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

// ---------- New Document ----------
function NewDocumentDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState(`Untitled-${useDocuments.getState().docs.length + 1}`);
  const [unit, setUnit] = useState<Unit>('px');
  const [ppi, setPpi] = useState(72);
  const [wPx, setWPx] = useState(1920);
  const [hPx, setHPx] = useState(1080);
  const [mode, setMode] = useState<ColorMode>('RGB');
  const [depth, setDepth] = useState<BitDepth>(8);
  const [bg, setBg] = useState<BackgroundContents>('white');
  const [preset, setPreset] = useState('Default Photoshop Size');
  const toUnit = (px: number) => Math.round(pxToUnit(px, unit, ppi) * 100) / 100;
  const fromUnit = (v: number) => Math.max(1, Math.round(unitToPx(v, unit, ppi)));
  const valid = wPx >= 1 && hPx >= 1 && wPx <= 30000 && hPx <= 30000;
  const mb = (wPx * hPx * 4) / 1048576;

  const create = () => {
    if (!valid) return;
    useDocuments.getState().createDocument({
      name: name.trim() || 'Untitled', width: wPx, height: hPx, resolution: ppi, colorMode: mode, bitDepth: depth, background: bg,
      backgroundColor: useTools.getState().background,
    });
    onClose();
  };

  return (
    <Modal title="New Document" onClose={onClose} width={560} testId="new-doc-dialog"
      footer={<><span className="muted small" style={{ marginRight: 'auto' }}>{mb.toFixed(1)} MB</span><button className="btn" onClick={onClose}>Close</button><button className="btn primary" disabled={!valid} onClick={create} data-testid="create-doc">Create</button></>}>
      <div className="form-grid">
        <label>Preset</label>
        <select value={preset} onChange={(e) => {
          setPreset(e.target.value);
          const p = DOC_PRESETS.find((x) => x.name === e.target.value);
          if (p) { setWPx(p.spec.width); setHPx(p.spec.height); setPpi(p.spec.resolution); setUnit(p.category === 'Print' ? (p.name === 'US Letter' ? 'in' : 'mm') : 'px'); }
        }}>
          {DOC_PRESETS.map((p) => <option key={p.name} value={p.name}>{p.category} — {p.name} ({p.unitsLabel})</option>)}
          <option value="Custom">Custom</option>
        </select>
        <label>Name</label><input type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <label>Width</label>
        <div className="prow" style={{ margin: 0 }}>
          <input type="number" value={toUnit(wPx)} min={0} step={unit === 'px' ? 1 : 0.01} onChange={(e) => { setWPx(fromUnit(Number(e.target.value))); setPreset('Custom'); }} style={{ width: 110 }} data-testid="new-width" />
          <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
            <option value="px">Pixels</option><option value="in">Inches</option><option value="cm">Centimeters</option><option value="mm">Millimeters</option><option value="pt">Points</option>
          </select>
        </div>
        <label>Height</label>
        <input type="number" value={toUnit(hPx)} min={0} step={unit === 'px' ? 1 : 0.01} onChange={(e) => { setHPx(fromUnit(Number(e.target.value))); setPreset('Custom'); }} style={{ width: 110 }} data-testid="new-height" />
        <label>Resolution</label>
        <div className="prow" style={{ margin: 0 }}>
          <select value={[72, 150, 300, 600].includes(ppi) ? ppi : 'custom'} onChange={(e) => {
            if (e.target.value === 'custom') return;
            const np = Number(e.target.value);
            if (unit !== 'px') { setWPx(Math.round((wPx / ppi) * np)); setHPx(Math.round((hPx / ppi) * np)); }
            setPpi(np);
          }}>
            {[72, 150, 300, 600].map((v) => <option key={v} value={v}>{v}</option>)}
            {![72, 150, 300, 600].includes(ppi) && <option value="custom">{ppi}</option>}
          </select>
          <span className="muted">pixels/inch</span>
        </div>
        <label>Color Mode</label>
        <div className="prow" style={{ margin: 0 }}>
          <select value={mode} onChange={(e) => setMode(e.target.value as ColorMode)}>
            <option value="RGB">RGB Color</option>
            <option value="Grayscale" disabled>Grayscale (Phase 10)</option>
            <option value="CMYK" disabled>CMYK Color (Phase 10)</option>
          </select>
          <select value={depth} onChange={(e) => setDepth(Number(e.target.value) as BitDepth)}>
            <option value={8}>8 bit</option><option value={16} disabled>16 bit (Phase 10)</option><option value={32} disabled>32 bit (Phase 10)</option>
          </select>
        </div>
        <label>Background</label>
        <select value={bg} onChange={(e) => setBg(e.target.value as BackgroundContents)} data-testid="new-bg">
          <option value="white">White</option><option value="black">Black</option><option value="background-color">Background Color</option><option value="transparent">Transparent</option>
        </select>
        <label>Pixels</label><span className="muted">{wPx} × {hPx} px{!valid && <span style={{ color: 'var(--danger)' }}> — max 30000 × 30000</span>}</span>
      </div>
    </Modal>
  );
}

// ---------- Keyboard Shortcuts ----------
function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const sc = useShortcuts();
  const [filter, setFilter] = useState('');
  const [capturing, setCapturing] = useState<string | null>(null);
  const keymap = useMemo(() => Object.fromEntries(COMMANDS.map((c) => [c.id, effectiveKey(c)])), [sc.overrides]); // eslint-disable-line react-hooks/exhaustive-deps
  const conflicts = findConflicts(keymap);
  const conflictIds = new Set(Object.values(conflicts).flat());

  useEffect(() => {
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { setCapturing(null); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { sc.bind(capturing, ''); setCapturing(null); return; }
      const acc = eventToAccelerator(e, isMac);
      if (!acc) return;
      sc.bind(capturing, acc);
      setCapturing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, sc]);

  const groups = ['File', 'Edit', 'Image', 'Layer', 'Type', 'Select', 'Filter', 'View', 'Window', 'Help', 'Tools'] as const;
  return (
    <Modal title="Keyboard Shortcuts" onClose={() => { if (!capturing) onClose(); }} width={720} testId="shortcuts-dialog"
      footer={<>
        <span className="small" style={{ marginRight: 'auto', color: conflictIds.size ? 'var(--danger)' : 'var(--fg-dim)' }}>
          {conflictIds.size ? `${Object.keys(conflicts).length} conflicting shortcut(s) — the first command in the list wins` : 'Click a shortcut, then press the new keys. Backspace clears, Esc cancels.'}
        </span>
        <button className="btn" onClick={() => sc.resetAll()}>Reset All</button>
        <button className="btn primary" onClick={onClose}>Done</button>
      </>}>
      <input type="text" placeholder="Search commands" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
      <div style={{ maxHeight: '55vh', overflow: 'auto' }}>
        <table className="tbl">
          <thead><tr><th>Command</th><th>Shortcut</th><th /></tr></thead>
          <tbody>
            {groups.flatMap((g) => {
              const cmds = COMMANDS.filter((c) => c.menu === g && `${c.label} ${c.submenu ?? ''} ${g}`.toLowerCase().includes(filter.toLowerCase()));
              if (!cmds.length) return [];
              return [
                <tr key={g}><td colSpan={3} style={{ fontWeight: 600, color: 'var(--fg-strong)', background: 'var(--bg-panel-2)' }}>{g}</td></tr>,
                ...cmds.map((c) => {
                  const acc = keymap[c.id]!;
                  return (
                    <tr key={c.id}>
                      <td>{c.submenu ? `${c.submenu} › ` : ''}{c.label}{c.phase ? <span className="pill todo" style={{ marginLeft: 6 }}>Phase {c.phase}</span> : null}</td>
                      <td>
                        <span className={`kbd${capturing === c.id ? ' capturing' : ''}${conflictIds.has(c.id) ? ' conflict' : ''}`} onClick={() => setCapturing(c.id)} data-shortcut={c.id}>
                          {capturing === c.id ? 'Press keys…' : displayAccelerator(acc, isMac) || '—'}
                        </span>
                      </td>
                      <td>{c.id in sc.overrides && <button className="btn" style={{ height: 20, padding: '0 6px' }} onClick={() => sc.resetOne(c.id)}>Reset</button>}</td>
                    </tr>
                  );
                }),
              ];
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

// ---------- Preferences ----------
function PreferencesDialog({ onClose }: { onClose: () => void }) {
  const v = useView();
  const ws = useWorkspace();
  const doc = activeDocument();
  const [historyStates, setHistoryStates] = useState(doc?.history.maxStates ?? 50);
  return (
    <Modal title="Preferences" onClose={onClose} width={520}
      footer={<button className="btn primary" onClick={() => { if (doc) doc.history.maxStates = historyStates; onClose(); }}>OK</button>}>
      <div className="form-grid">
        <label>Theme</label>
        <select value={ws.theme} onChange={(e) => ws.setTheme(e.target.value as Theme)}>
          <option value="darkest">Darkest</option><option value="dark">Dark</option><option value="medium">Medium Gray</option><option value="light">Light</option>
        </select>
        <label>UI scale</label>
        <select value={ws.uiScale} onChange={(e) => ws.setUiScale(Number(e.target.value))}>
          {[0.9, 1, 1.1, 1.25].map((s) => <option key={s} value={s}>{Math.round(s * 100)}%</option>)}
        </select>
        <label>Ruler units</label>
        <select value={v.units} onChange={(e) => v.setPref('units', e.target.value as Unit)}>
          <option value="px">Pixels</option><option value="in">Inches</option><option value="cm">Centimeters</option><option value="mm">Millimeters</option><option value="pt">Points</option>
        </select>
        <label>Gridline every</label>
        <div className="prow" style={{ margin: 0 }}><input type="number" min={1} value={v.gridSize} onChange={(e) => v.setPref('gridSize', Math.max(1, Number(e.target.value)))} /> px</div>
        <label>Subdivisions</label>
        <input type="number" min={1} max={20} value={v.gridSubdivisions} onChange={(e) => v.setPref('gridSubdivisions', Math.min(20, Math.max(1, Number(e.target.value))))} />
        <label>Grid colour</label><input type="color" value={v.gridColor} onChange={(e) => v.setPref('gridColor', e.target.value)} />
        <label>Guide colour</label><input type="color" value={v.guideColor} onChange={(e) => v.setPref('guideColor', e.target.value)} />
        <label>History states</label>
        <input type="number" min={1} max={1000} value={historyStates} onChange={(e) => setHistoryStates(Math.min(1000, Math.max(1, Number(e.target.value))))} disabled={!doc} title={doc ? 'Applies to the active document' : 'Open a document first'} />
      </div>
    </Modal>
  );
}

// ---------- Feature status ----------
function StatusDialog({ onClose }: { onClose: () => void }) {
  const toolsReady = TOOLS.filter((t) => t.available).length;
  const cmdReady = COMMANDS.filter((c) => !c.phase).length;
  return (
    <Modal title="Feature Status & Roadmap" onClose={onClose} width={760} testId="status-dialog" footer={<button className="btn primary" onClick={onClose}>Close</button>}>
      <p className="muted" style={{ marginTop: 0 }}>
        Tools working now: {toolsReady}/{TOOLS.length}. Menu commands working now: {cmdReady}/{COMMANDS.length}. Everything else is visible in the UI and labelled with the phase that delivers it.
      </p>
      <table className="tbl">
        <thead><tr><th>Phase</th><th>Scope</th><th>Status</th></tr></thead>
        <tbody>
          {ROADMAP.map((p) => (
            <tr key={p.phase}><td>{p.phase}</td><td>{p.title}</td><td><span className={`pill ${p.status === 'done' ? 'ok' : 'todo'}`}>{p.status === 'done' ? 'Done' : p.status === 'in-progress' ? 'In progress' : 'Planned'}</span></td></tr>
          ))}
        </tbody>
      </table>
      <h4>Tools</h4>
      <table className="tbl">
        <tbody>
          {TOOLS.map((t) => (
            <tr key={t.id}><td>{t.name}</td><td>{t.key ?? ''}</td><td><span className={`pill ${t.available ? 'ok' : 'todo'}`}>{t.available ? 'Working' : `Phase ${t.phase}`}</span></td></tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="About PhotoStudio" onClose={onClose} width={420} footer={<button className="btn primary" onClick={onClose}>OK</button>}>
      <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--accent)' }}>PhotoStudio {APP_VERSION}</div>
      <p>Professional image editor — Phase 1: desktop foundation and workspace.</p>
      <p className="muted small">Electron · React · TypeScript · Zustand · custom Canvas renderer (GPU renderer in Phase 2).</p>
      <p className="small">Updates: checked automatically at start-up and every 4 hours, downloaded in the background, installed on restart.</p>
      <button className="btn" onClick={() => { onClose(); void checkForUpdates(); }}>Check for Updates…</button>
    </Modal>
  );
}

function SaveWorkspaceDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('My Workspace');
  return (
    <Modal title="New Workspace" onClose={onClose} width={380}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!name.trim()} onClick={() => { useWorkspace.getState().saveWorkspace(name); onClose(); }}>Save</button></>}>
      <div className="form-grid"><label>Name</label><input type="text" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></div>
      <p className="muted small">Saves the current panel arrangement. Switch workspaces from Window › Workspace.</p>
    </Modal>
  );
}

function NewGuideDialog({ onClose }: { onClose: () => void }) {
  const doc = activeDocument();
  const units = useView((s) => s.units);
  const [orientation, setOrientation] = useState<'h' | 'v'>('v');
  const [pos, setPos] = useState(0);
  if (!doc) { onClose(); return null; }
  return (
    <Modal title="New Guide" onClose={onClose} width={340}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => { docCommands.addGuide(doc, orientation, unitToPx(pos, units, doc.resolution)); onClose(); }}>OK</button></>}>
      <div className="form-grid">
        <label>Orientation</label>
        <select value={orientation} onChange={(e) => setOrientation(e.target.value as 'h' | 'v')}><option value="h">Horizontal</option><option value="v">Vertical</option></select>
        <label>Position</label>
        <div className="prow" style={{ margin: 0 }}><input type="number" autoFocus value={pos} step={units === 'px' ? 1 : 0.1} onChange={(e) => setPos(Number(e.target.value))} /> {units}</div>
      </div>
    </Modal>
  );
}

export function Dialogs() {
  const { open, close, alert, closeAlert } = useDialogs();
  return (
    <>
      {open === 'new' && <NewDocumentDialog onClose={close} />}
      {open === 'shortcuts' && <ShortcutsDialog onClose={close} />}
      {open === 'preferences' && <PreferencesDialog onClose={close} />}
      {open === 'status' && <StatusDialog onClose={close} />}
      {open === 'about' && <AboutDialog onClose={close} />}
      {open === 'save-workspace' && <SaveWorkspaceDialog onClose={close} />}
      {open === 'new-guide' && <NewGuideDialog onClose={close} />}
      <ImageDialogs open={open} onClose={close} />
      {open === 'doc-print' && activeDocument() && <DocPrintPreview doc={activeDocument()!} onClose={close} />}
      {open === 'export-as' && activeDocument() && <ExportAsDialog onClose={close} />}
      <UnsavedDialog />
      {alert && (
        <Modal title={alert.title} onClose={closeAlert} width={460} footer={<button className="btn primary" onClick={closeAlert}>OK</button>}>
          <p style={{ margin: 0, whiteSpace: 'pre-line', maxHeight: 320, overflowY: 'auto' }}>{alert.body}</p>
        </Modal>
      )}
    </>
  );
}
