import { useEffect, useRef, useState } from 'react';
import { ChevronsLeft, ChevronsRight, Minus, X } from 'lucide-react';
import { useWorkspace, PANEL_TITLES, type DockSide, type PanelGroup, type PanelId } from '../../store/workspaceStore';
import { PANELS, PANEL_ICONS } from '../panels';

const DND = 'application/x-photostudio-panel';
/** panels that keep their natural height; others shrink and scroll when the dock is full */
const FIXED = new Set<PanelId>(['color', 'navigator']);

function GroupView({ group, side }: { group: PanelGroup; side: DockSide }) {
  const ws = useWorkspace();
  const [over, setOver] = useState(false);
  const Active = PANELS[group.active];
  return (
    <div
      className={`pgroup${over ? ' drag-over' : ''}`}
      data-group={group.id}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DND)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const p = e.dataTransfer.getData(DND) as PanelId;
        if (p) { e.preventDefault(); e.stopPropagation(); ws.movePanel(p, { groupId: group.id }); }
      }}
      style={{
        // Every panel can shrink (and scroll inside) so all of them stay on screen on short laptop displays;
        // Layers takes the spare height, Color/Navigator give theirs up last.
        flex: group.collapsed ? '0 0 auto' : group.active === 'layers' ? '1 1 240px' : FIXED.has(group.active) ? '0 0.4 auto' : '0 1 auto',
        minHeight: group.collapsed ? undefined : group.active === 'layers' ? 210 : FIXED.has(group.active) ? 120 : 80,
      }}
    >
      <div className="ptabs" onDoubleClick={() => ws.toggleCollapse(group.id)}>
        {group.panels.map((p) => (
          <div
            key={p}
            className={`ptab${p === group.active && !group.collapsed ? ' on' : ''}`}
            draggable
            onDragStart={(e) => { e.dataTransfer.setData(DND, p); e.dataTransfer.effectAllowed = 'move'; }}
            onClick={() => ws.setActivePanel(group.id, p)}
            data-panel-tab={p}
          >
            {PANEL_TITLES[p]}
          </div>
        ))}
        <div className="spacer" />
        <button className="icon-btn" title={group.collapsed ? 'Expand' : 'Collapse'} onClick={() => ws.toggleCollapse(group.id)}><Minus size={12} /></button>
        <button className="icon-btn" title={`Close ${PANEL_TITLES[group.active]}`} onClick={() => ws.closePanel(group.active)}><X size={12} /></button>
      </div>
      {!group.collapsed && Active && <Active />}
      {side && null}
    </div>
  );
}

function DropZone({ side, index }: { side: DockSide; index: number }) {
  const ws = useWorkspace();
  const [over, setOver] = useState(false);
  return (
    <div
      className={`drop-zone${over ? ' over' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DND)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { setOver(false); const p = e.dataTransfer.getData(DND) as PanelId; if (p) { e.preventDefault(); ws.movePanel(p, { side, index }); } }}
    />
  );
}

function IconicDock({ side, groups }: { side: DockSide; groups: PanelGroup[] }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState<{ group: string; panel: PanelId; y: number; x: number } | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!popRef.current?.contains(e.target as Node)) setOpen(null); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  const Active = open ? PANELS[open.panel] : null;
  return (
    <>
      {groups.map((g, gi) => (
        <div key={g.id} style={{ borderBottom: gi < groups.length - 1 ? '1px solid var(--border-soft)' : undefined, paddingBottom: 2 }}>
          {g.panels.map((p) => {
            const I = PANEL_ICONS[p];
            return (
              <div
                key={p}
                className={`iconic-item${open?.panel === p ? ' on' : ''}`}
                title={PANEL_TITLES[p]}
                draggable
                onDragStart={(e) => e.dataTransfer.setData(DND, p)}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  if (open?.panel === p) { setOpen(null); return; }
                  const r = e.currentTarget.getBoundingClientRect();
                  setOpen({ group: g.id, panel: p, y: Math.min(r.top, window.innerHeight - 420), x: side === 'right' ? r.left - 284 : r.right + 4 });
                }}
                data-iconic={p}
              >
                <I size={17} strokeWidth={1.6} />
              </div>
            );
          })}
        </div>
      ))}
      {open && Active && (
        <div className="iconic-pop" ref={popRef} style={{ top: open.y, left: open.x }}>
          <div className="ptabs">
            <div className="ptab on">{PANEL_TITLES[open.panel]}</div>
            <div className="spacer" />
            <button className="icon-btn" title="Close" onClick={() => setOpen(null)}><X size={12} /></button>
          </div>
          <Active />
        </div>
      )}
      {ws && null}
    </>
  );
}

export function Dock({ side }: { side: DockSide }) {
  const layout = useWorkspace((s) => s.layout);
  const ws = useWorkspace();
  const groups = layout[side];
  const iconic = layout.iconic[side];
  const width = layout.width[side];
  const [dragOver, setDragOver] = useState(false);

  if (groups.length === 0 && side === 'left') {
    // keep a thin drop target so panels can be docked on the left again
    return (
      <div
        className={`dock left${dragOver ? ' drop-target' : ''}`}
        style={{ width: 6 }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(DND)) { e.preventDefault(); setDragOver(true); } }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { setDragOver(false); const p = e.dataTransfer.getData(DND) as PanelId; if (p) ws.movePanel(p, { side, index: 0 }); }}
      />
    );
  }

  const startResize = (e: React.PointerEvent) => {
    const startX = e.clientX, startW = width;
    const move = (ev: PointerEvent) => ws.setDockWidth(side, startW + (side === 'right' ? startX - ev.clientX : ev.clientX - startX));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className={`dock ${side}${iconic ? ' iconic' : ''}`} style={{ width }} data-dock={side}>
      <div className="dock-head" onClick={() => ws.toggleIconic(side)} title={iconic ? 'Expand panels' : 'Collapse to icons'}>
        {(side === 'right') === iconic ? <ChevronsLeft size={12} /> : <ChevronsRight size={12} />}
      </div>
      <div className="dock-scroll">
        {iconic ? (
          <IconicDock side={side} groups={groups} />
        ) : (
          <>
            <DropZone side={side} index={0} />
            {groups.map((g, i) => (
              <div key={g.id} style={{ display: 'contents' }}>
                <GroupView group={g} side={side} />
                <DropZone side={side} index={i + 1} />
              </div>
            ))}
          </>
        )}
      </div>
      {!iconic && <div className="resizer" onPointerDown={startResize} />}
    </div>
  );
}
