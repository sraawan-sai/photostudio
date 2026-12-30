/** Global shortcut dispatcher: maps key events to commands via the (customisable) keymap. */
import { eventToAccelerator, TOOLS, docCommands, imageOps, selections, layerGroups } from '@engine/index';
import { bgColor } from './editCommands';
import { useTransform } from '../store/transformStore';
import { useCrop, canvasKeyHandlers } from '../store/canvasToolStore';
import { activeDocument } from '../store/documentStore';
import { COMMANDS, effectiveKey, runCommand } from './commands';
import { useTools } from '../store/toolStore';
import { useDialogs } from '../store/dialogStore';
import { isMac } from './platform';

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

export function installKeyboard(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (useDialogs.getState().open || useDialogs.getState().alert) return; // dialogs own the keyboard
    const acc = eventToAccelerator(e, isMac);
    if (!acc) return;
    const hasMod = acc.includes('Mod+');
    if (isTyping(e.target) && !hasMod) return;
    if (isTyping(e.target) && /^Mod\+[ACVXZ]$|^Mod\+Shift\+Z$|Backspace$|Delete$/.test(acc)) return; // let inputs handle clipboard, undo and deleting text

    // a canvas tool in the middle of something (Polygonal Lasso) takes Enter / Esc / Backspace first
    if (!isTyping(e.target)) for (const h of canvasKeyHandlers) if (h(acc)) { e.preventDefault(); return; }
    // Crop tool: Enter applies the crop, Esc resets the box
    const crop = useCrop.getState();
    if (crop.session && useTools.getState().active === 'crop' && !isTyping(e.target)) {
      if (acc === 'Enter') { e.preventDefault(); if (!crop.session.fresh) crop.commit(); return; }
      if (acc === 'Escape') { e.preventDefault(); crop.cancel(); return; }
    }
    // Free Transform in progress: Enter applies, Esc/Ctrl+Z cancel, arrows nudge (Shift: 10 px)
    const xf = useTransform.getState();
    const arrow = /^(Shift\+)?(Up|Down|Left|Right)$/.exec(acc);
    if (xf.session && !isTyping(e.target)) {
      if (acc === 'Enter') { e.preventDefault(); xf.commit(); return; }
      if (acc === 'Escape' || acc === 'Mod+Z') { e.preventDefault(); xf.cancel(); return; }
      if (arrow) {
        e.preventDefault();
        const [dx, dy] = nudge(arrow[2]!, arrow[1] ? 10 : 1);
        xf.update({ ...xf.session.state, cx: xf.session.state.cx + dx, cy: xf.session.state.cy + dy });
        return;
      }
    }
    // Move tool: arrows nudge the active layer
    const toolNow = useTools.getState().active;
    // painting tools: [ ] brush size, Shift+[ ] hardness, 1–9/0 opacity (as in Photoshop)
    if (!isTyping(e.target) && PAINTING.has(toolNow)) {
      const t = useTools.getState(), b = t.brush;
      const sizeStep = (v: number) => (v < 10 ? 1 : v < 50 ? 5 : v < 100 ? 10 : v < 300 ? 25 : 50);
      if (acc === '[' || acc === ']') {
        e.preventDefault();
        const up = acc === ']';
        t.patch('brush', { size: Math.max(1, Math.min(5000, b.size + (up ? sizeStep(b.size) : -sizeStep(b.size - 1)))) });
        return;
      }
      if (acc === 'Shift+[' || acc === 'Shift+]' || acc === 'Shift+{' || acc === 'Shift+}') {
        e.preventDefault();
        const up = acc.endsWith(']') || acc.endsWith('}');
        t.patch('brush', { hardness: Math.max(0, Math.min(100, b.hardness + (up ? 25 : -25))) });
        return;
      }
      if (/^\d$/.test(acc)) {
        e.preventDefault();
        const n = Number(acc);
        if (toolNow === 'paint-bucket') t.patch('fillOpts', { opacity: n === 0 ? 100 : n * 10 });
        else t.patch('brush', { opacity: n === 0 ? 100 : n * 10 });
        return;
      }
    }
    if (arrow && !isTyping(e.target) && (toolNow.startsWith('marquee') || toolNow.startsWith('lasso') || toolNow === 'magic-wand')) {
      const doc = activeDocument();
      if (doc?.selection) {
        e.preventDefault();
        const [dx, dy] = nudge(arrow[2]!, arrow[1] ? 10 : 1);
        imageOps.setSelection(doc, selections.translate(doc.selection, dx, dy), 'Nudge Selection');
        return;
      }
    }
    if (arrow && !isTyping(e.target) && toolNow === 'move') {
      const doc = activeDocument(), layer = doc?.layers.find((l) => l.id === doc.activeLayerId);
      if (doc?.selection && layer && doc.isLayerShown(layer) && (!doc.isLayerLocked(layer) || imageOps.isBackground(doc, layer))) {
        e.preventDefault();
        const piece = imageOps.copyPixels(doc, layer);
        const [dx, dy] = nudge(arrow[2]!, arrow[1] ? 10 : 1);
        if (piece) imageOps.moveSelectedPixels(doc, layer, piece, dx, dy, bgColor(), false);
        return;
      }
      const moving = doc ? layerGroups.movingLayers(doc) : [];
      if (doc && layer && moving.length && moving.every((l) => !doc.isLayerLocked(l) && doc.isLayerShown(l))) {
        e.preventDefault();
        const [dx, dy] = nudge(arrow[2]!, arrow[1] ? 10 : 1);
        if (moving.length === 1) docCommands.translateLayer(doc, moving[0]!.id, dx, dy, 'Nudge');
        else layerGroups.translateLayers(doc, moving.map((l) => l.id), dx, dy, 'Nudge');
        return;
      }
    }

    const match = COMMANDS.find((c) => effectiveKey(c) === acc);
    if (match) {
      e.preventDefault();
      runCommand(match.id);
      return;
    }
    // Shift + a tool key cycles tools that share that key
    if (acc.startsWith('Shift+') && acc.split('+').length === 2) {
      const base = acc.slice(6);
      const toolCmd = COMMANDS.find((c) => c.id.startsWith('tool.') && effectiveKey(c) === base);
      if (toolCmd) {
        e.preventDefault();
        useTools.getState().cycleByKey(toolCmd.id.slice(5), true);
      }
    }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

export const TOOL_KEYS = [...new Set(TOOLS.map((t) => t.key).filter(Boolean))];


function nudge(dir: string, step: number): [number, number] {
  return dir === 'Left' ? [-step, 0] : dir === 'Right' ? [step, 0] : dir === 'Up' ? [0, -step] : [0, step];
}

const PAINTING = new Set(['brush', 'pencil', 'eraser', 'clone-stamp', 'gradient', 'paint-bucket']);
