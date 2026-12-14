import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { displayAccelerator } from '@engine/index';
import { COMMANDS, effectiveKey, isEnabled, type Command, type MenuName } from '../../app/commands';
import { isMac } from '../../app/platform';
import { useWorkspace, ALL_PANELS, PANEL_TITLES, BUILTIN_WORKSPACES } from '../../store/workspaceStore';
import { useShortcuts } from '../../store/shortcutStore';
import { useDocuments } from '../../store/documentStore';
import { useView } from '../../store/viewStore';
import { usePrint } from '../../store/printStore';
import { APP_VERSION } from '../../version';
import logoUrl from '../assets/logo.png';

const MENUS: MenuName[] = ['File', 'Edit', 'Image', 'Layer', 'Type', 'Select', 'Filter', 'View', 'Window', 'Help'];

type Entry =
  | { kind: 'cmd'; cmd: Command; sep?: boolean }
  | { kind: 'sub'; label: string; items: Entry[]; sep?: boolean }
  | { kind: 'custom'; label: string; checked?: boolean; run: () => void; sep?: boolean; disabled?: boolean };

function buildEntries(menu: MenuName): Entry[] {
  const out: Entry[] = [];
  const subs = new Map<string, Entry & { kind: 'sub' }>();
  for (const cmd of COMMANDS.filter((c) => c.menu === menu)) {
    if (cmd.submenu) {
      let s = subs.get(cmd.submenu);
      if (!s) {
        s = { kind: 'sub', label: cmd.submenu, items: [], sep: cmd.sep };
        subs.set(cmd.submenu, s);
        out.push(s);
      }
      s.items.push({ kind: 'cmd', cmd, sep: s.items.length > 0 ? cmd.sep : false });
    } else out.push({ kind: 'cmd', cmd, sep: cmd.sep });
  }
  if (menu === 'Window') {
    const ws = useWorkspace.getState();
    const wsSub = subs.get('Workspace');
    if (wsSub) {
      const names = [...Object.keys(BUILTIN_WORKSPACES), ...Object.keys(ws.custom)];
      wsSub.items.unshift(
        ...names.map((n): Entry => ({ kind: 'custom', label: n, checked: ws.workspace === n && usePrint.getState().mode === 'edit', run: () => { ws.applyWorkspace(n); usePrint.getState().setMode('edit'); } })),
      );
      wsSub.items[names.length]!.sep = true;
      const customNames = Object.keys(ws.custom);
      if (customNames.length) {
        wsSub.items.push({
          kind: 'sub', label: 'Delete Workspace', sep: true,
          items: customNames.map((n) => ({ kind: 'custom', label: n, run: () => ws.deleteWorkspace(n) })),
        });
      }
    }
    out.push(
      ...[...ALL_PANELS]
        .sort((a, b) => PANEL_TITLES[a].localeCompare(PANEL_TITLES[b]))
        .map((p, i): Entry => ({
          kind: 'custom', label: PANEL_TITLES[p], sep: i === 0, checked: ws.isPanelOpen(p),
          run: () => (ws.isPanelOpen(p) ? ws.closePanel(p) : ws.showPanel(p)),
        })),
    );
    const docs = useDocuments.getState();
    if (docs.docs.length) {
      out.push(...docs.docs.map((d, i): Entry => ({ kind: 'custom', label: d.name, sep: i === 0, checked: d.id === docs.activeId, run: () => docs.setActive(d.id) })));
    }
  }
  return out;
}

function MenuList({ entries, x, y, onDone }: { entries: Entry[]; x: number; y: number; onDone: () => void }) {
  const [openSub, setOpenSub] = useState<{ label: string; x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ x: Math.min(x, window.innerWidth - r.width - 4), y: Math.min(y, window.innerHeight - r.height - 4) });
  }, [x, y]);
  return (
    <div className="menu" ref={ref} style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()}>
      {entries.map((e, i) => {
        const sep = e.sep && i > 0 ? <div className="menu-sep" /> : null;
        if (e.kind === 'sub') {
          return (
            <div key={`s${i}`}>
              {sep}
              <div
                className="menu-item"
                onMouseEnter={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); setOpenSub({ label: e.label, x: r.right - 2, y: r.top - 4 }); }}
              >
                {e.label}<span className="acc"><ChevronRight size={12} /></span>
              </div>
              {openSub?.label === e.label && <MenuList entries={e.items} x={openSub.x} y={openSub.y} onDone={onDone} />}
            </div>
          );
        }
        if (e.kind === 'custom') {
          return (
            <div key={`c${i}`}>
              {sep}
              <div className={`menu-item${e.disabled ? ' disabled' : ''}`} onMouseEnter={() => setOpenSub(null)} onClick={() => { if (!e.disabled) { e.run(); onDone(); } }}>
                {e.checked && <Check className="check" size={12} />}{e.label}
              </div>
            </div>
          );
        }
        const c = e.cmd;
        const enabled = isEnabled(c);
        const acc = effectiveKey(c);
        return (
          <div key={c.id}>
            {sep}
            <div
              className={`menu-item${enabled ? '' : ' disabled'}`}
              title={c.phase ? `Arrives in Phase ${c.phase} of the roadmap` : undefined}
              onMouseEnter={() => setOpenSub(null)}
              onClick={() => { if (enabled && c.run) { onDone(); void c.run(); } }}
              data-command={c.id}
            >
              {c.checked?.() && <Check className="check" size={12} />}
              {c.label}
              {c.phase ? <span className="phase">Phase {c.phase}</span> : acc ? <span className="acc">{displayAccelerator(acc, isMac)}</span> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function MenuBar() {
  const [open, setOpen] = useState<{ menu: MenuName; x: number; y: number } | null>(null);
  // re-render menus when state they reflect changes
  useWorkspace((s) => s.layout); useShortcuts((s) => s.overrides); useDocuments((s) => s.rev); useView((s) => s.tick); usePrint((s) => s.mode);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', onKey); window.removeEventListener('blur', close); };
  }, [open]);

  const openAt = (menu: MenuName, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setOpen({ menu, x: r.left, y: r.bottom });
  };

  return (
    <div className="menubar" role="menubar">
      <div className="logo" title={`PhotoStudio ${APP_VERSION}`}><img src={logoUrl} alt="PhotoStudio" width={18} height={18} draggable={false} /></div>
      {MENUS.map((m) => (
        <div
          key={m}
          className={`top${open?.menu === m ? ' open' : ''}`}
          role="menuitem"
          onMouseDown={(e) => { e.stopPropagation(); if (open?.menu === m) setOpen(null); else openAt(m, e.currentTarget); }}
          onMouseEnter={(e) => { if (open && open.menu !== m) openAt(m, e.currentTarget); }}
        >
          {m}
        </div>
      ))}
      {open && <MenuList key={open.menu} entries={buildEntries(open.menu)} x={open.x} y={open.y} onDone={() => setOpen(null)} />}
    </div>
  );
}
