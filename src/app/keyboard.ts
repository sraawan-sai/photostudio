/** Global shortcut dispatcher: maps key events to commands via the (customisable) keymap. */
import { eventToAccelerator, TOOLS } from '@engine/index';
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
    if (isTyping(e.target) && /^Mod\+[ACVXZ]$|^Mod\+Shift\+Z$/.test(acc)) return; // let inputs handle clipboard/undo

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
