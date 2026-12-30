import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { TOOL_GROUP_ORDER, toolsInGroup, rgbToHex, hexToRgb, type ToolDef } from '@engine/index';
import { useTools } from '../../store/toolStore';
import { ToolIcon } from '../icons';

function tooltip(t: ToolDef): string {
  return `${t.name}${t.key ? ` (${t.key})` : ''}${t.available ? '' : ` — engine arrives in Phase ${t.phase}`}`;
}

export function Toolbar() {
  const active = useTools((s) => s.active);
  const groupSel = useTools((s) => s.groupSelection);
  const fg = useTools((s) => s.foreground);
  const bg = useTools((s) => s.background);
  const [flyout, setFlyout] = useState<{ group: string; x: number; y: number } | null>(null);
  const holdTimer = useRef<number | null>(null);
  const fgInput = useRef<HTMLInputElement>(null);
  const bgInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!flyout) return;
    const close = () => setFlyout(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [flyout]);

  // Two columns when one column of tools does not fit the screen height (small laptops).
  const barRef = useRef<HTMLDivElement>(null);
  const [two, setTwo] = useState(false);
  const oneColHeight = useRef(0);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const check = () => {
      if (!el.classList.contains('two')) {
        oneColHeight.current = el.scrollHeight;
        if (el.scrollHeight > el.clientHeight + 1) setTwo(true);
      } else if (el.clientHeight >= oneColHeight.current) setTwo(false);
    };
    const ro = new ResizeObserver(check);
    ro.observe(el);
    check();
    return () => ro.disconnect();
  }, []);

  const openFlyout = (group: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setFlyout({ group, x: r.right + 2, y: Math.max(4, Math.min(r.top, window.innerHeight - 8 - 26 * toolsInGroup(group).length)) });
  };

  return (
    <div className={`toolbar${two ? ' two' : ''}`} aria-label="Tools" ref={barRef} data-testid="toolbar">
      {TOOL_GROUP_ORDER.map((group, i) => {
        if (group === '|') return <div className="tsep" key={`sep${i}`} />;
        const tools = toolsInGroup(group);
        if (tools.length === 0) return null;
        const shownId = tools.some((t) => t.id === active) ? active : groupSel[group] ?? (tools.find((t) => t.available) ?? tools[0]!).id; // a slot shows a working tool first
        const shown = tools.find((t) => t.id === shownId) ?? tools[0]!;
        return (
          <div className="slot" key={group}>
            <button
              className={`icon-btn${tools.some((t) => t.id === active) ? ' on' : ''}`}
              title={tooltip(shown)}
              data-tool={shown.id}
              onMouseDown={(e) => {
                if (e.button !== 0 || tools.length < 2) return;
                const el = e.currentTarget;
                holdTimer.current = window.setTimeout(() => openFlyout(group, el), 380);
              }}
              onMouseUp={() => { if (holdTimer.current) clearTimeout(holdTimer.current); }}
              onMouseLeave={() => { if (holdTimer.current) clearTimeout(holdTimer.current); }}
              onClick={() => useTools.getState().setTool(shown.id)}
              onContextMenu={(e) => { e.preventDefault(); if (tools.length > 1) openFlyout(group, e.currentTarget); }}
            >
              <ToolIcon name={shown.icon} size={17} />
            </button>
            {tools.length > 1 && <span className="corner" />}
            {!shown.available && <span className="unavail" />}
          </div>
        );
      })}

      <div className="swatch-pair" title="Foreground / Background colour (click to pick)">
        <div className="sw fg" style={{ background: rgbToHex(fg) }} onClick={() => fgInput.current?.click()} data-testid="fg-swatch" />
        <div className="sw bg" style={{ background: rgbToHex(bg) }} onClick={() => bgInput.current?.click()} />
        <input ref={fgInput} type="color" value={rgbToHex(fg)} style={{ display: 'none' }} onChange={(e) => { const c = hexToRgb(e.target.value); if (c) useTools.getState().setForeground(c); }} />
        <input ref={bgInput} type="color" value={rgbToHex(bg)} style={{ display: 'none' }} onChange={(e) => { const c = hexToRgb(e.target.value); if (c) useTools.getState().setBackground(c); }} />
      </div>
      <div className="swatch-mini">
        <button title="Default colours (D)" onClick={() => useTools.getState().resetColors()}>■</button>
        <button title="Swap colours (X)" onClick={() => useTools.getState().swapColors()}><ArrowLeftRight size={10} /></button>
      </div>

      {flyout && (
        <div className="flyout" style={{ left: flyout.x, top: flyout.y }} onMouseDown={(e) => e.stopPropagation()}>
          {toolsInGroup(flyout.group).map((t) => (
            <div key={t.id} className="fitem" onClick={() => { useTools.getState().setTool(t.id); setFlyout(null); }} title={t.description}>
              <ToolIcon name={t.icon} />
              {t.name}
              {!t.available && <span className="ph">Phase {t.phase}</span>}
              <span className="k">{t.key ?? ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
