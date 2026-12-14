/**
 * Keyboard shortcut utilities. Accelerators are written like "Mod+Shift+Z" where
 * Mod = Cmd on macOS and Ctrl elsewhere. Stored keymaps are platform-neutral.
 */
export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Shift', 'Alt', 'AltGraph', 'CapsLock', 'OS']);
const KEY_ALIASES: Record<string, string> = {
  ' ': 'Space', Esc: 'Escape', Del: 'Delete', '+': '=', Add: '=', Subtract: '-',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
};
const ORDER = ['Mod', 'Ctrl', 'Alt', 'Shift'];

export function normalizeKeyName(key: string): string {
  const k = KEY_ALIASES[key] ?? key;
  return k.length === 1 ? k.toUpperCase() : k;
}

/** Convert a keyboard event into a canonical accelerator, or null for bare modifiers. */
export function eventToAccelerator(e: KeyLike, isMac: boolean): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const parts: string[] = [];
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod) parts.push('Mod');
  if (isMac && e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(normalizeKeyName(e.key));
  return parts.join('+');
}

/** Canonicalise user-typed accelerators ("shift+ctrl+z" → "Mod+Shift+Z"). */
export function normalizeAccelerator(acc: string): string {
  const raw = acc.split('+').map((p) => p.trim()).filter(Boolean);
  if (raw.length === 0) return '';
  const key = normalizeKeyName(raw[raw.length - 1]!);
  const mods = new Set(
    raw.slice(0, -1).map((m) => {
      const l = m.toLowerCase();
      if (l === 'ctrl' || l === 'cmd' || l === 'command' || l === 'mod' || l === 'control') return 'Mod';
      if (l === 'option' || l === 'alt') return 'Alt';
      if (l === 'shift') return 'Shift';
      return m;
    }),
  );
  return [...ORDER.filter((m) => mods.has(m)), key].join('+');
}

export function displayAccelerator(acc: string, isMac: boolean): string {
  if (!acc) return '';
  if (!isMac) return acc.replace('Mod', 'Ctrl');
  const map: Record<string, string> = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };
  return acc.split('+').map((p) => map[p] ?? p).join('');
}

export type Keymap = Record<string, string>; // commandId → accelerator ('' = unbound)

/** Return groups of command ids that share the same accelerator. */
export function findConflicts(map: Keymap): Record<string, string[]> {
  const byAcc: Record<string, string[]> = {};
  for (const [id, acc] of Object.entries(map)) {
    if (!acc) continue;
    (byAcc[acc] ??= []).push(id);
  }
  return Object.fromEntries(Object.entries(byAcc).filter(([, ids]) => ids.length > 1));
}
