/**
 * Workspace layout: themes, panel docking and saved workspaces.
 * The layout is plain serialisable data so workspaces can be saved/exported.
 */
import { create } from 'zustand';
import { load, save } from './persist';

export type PanelId =
  | 'layers' | 'properties' | 'history' | 'channels' | 'paths'
  | 'color' | 'swatches' | 'gradients' | 'brushes' | 'brushSettings'
  | 'character' | 'paragraph' | 'navigator' | 'info' | 'actions' | 'libraries';

export const PANEL_TITLES: Record<PanelId, string> = {
  layers: 'Layers', properties: 'Properties', history: 'History', channels: 'Channels', paths: 'Paths',
  color: 'Color', swatches: 'Swatches', gradients: 'Gradients', brushes: 'Brushes', brushSettings: 'Brush Settings',
  character: 'Character', paragraph: 'Paragraph', navigator: 'Navigator', info: 'Info', actions: 'Actions', libraries: 'Libraries',
};
export const ALL_PANELS = Object.keys(PANEL_TITLES) as PanelId[];

export type DockSide = 'left' | 'right';
export interface PanelGroup { id: string; panels: PanelId[]; active: PanelId; collapsed: boolean }
export interface Layout {
  left: PanelGroup[];
  right: PanelGroup[];
  iconic: Record<DockSide, boolean>;
  width: Record<DockSide, number>;
}
export type Theme = 'darkest' | 'dark' | 'medium' | 'light';

let gid = 0;
const g = (panels: PanelId[], collapsed = false): PanelGroup => ({ id: `g${++gid}_${Date.now().toString(36)}`, panels, active: panels[0]!, collapsed });

export const BUILTIN_WORKSPACES: Record<string, () => Layout> = {
  Essentials: () => ({
    left: [g(['history', 'actions']), g(['brushes', 'brushSettings']), g(['character', 'paragraph'])],
    right: [g(['color', 'swatches', 'gradients']), g(['properties', 'libraries']), g(['layers', 'channels', 'paths'])],
    iconic: { left: true, right: false }, width: { left: 260, right: 300 },
  }),
  Photography: () => ({
    left: [g(['navigator', 'info']), g(['history', 'actions'])],
    right: [g(['properties', 'color']), g(['layers', 'channels', 'paths'])],
    iconic: { left: false, right: false }, width: { left: 250, right: 300 },
  }),
  Painting: () => ({
    left: [g(['brushes']), g(['brushSettings'])],
    right: [g(['color', 'swatches']), g(['navigator', 'history']), g(['layers'])],
    iconic: { left: false, right: false }, width: { left: 260, right: 290 },
  }),
  Typography: () => ({
    left: [g(['history'])],
    right: [g(['character', 'paragraph']), g(['properties', 'libraries']), g(['layers', 'paths'])],
    iconic: { left: true, right: false }, width: { left: 250, right: 300 },
  }),
  'Graphic and Print': () => ({
    left: [g(['info', 'navigator'])],
    right: [g(['properties', 'libraries']), g(['color', 'swatches', 'gradients']), g(['layers', 'channels', 'paths'])],
    iconic: { left: false, right: false }, width: { left: 240, right: 300 },
  }),
};

interface Persisted { theme: Theme; workspace: string; layout: Layout; custom: Record<string, Layout>; uiScale: number }

interface WorkspaceState extends Persisted {
  setTheme(t: Theme): void;
  setUiScale(s: number): void;
  applyWorkspace(name: string): void;
  resetWorkspace(): void;
  saveWorkspace(name: string): void;
  deleteWorkspace(name: string): void;
  setActivePanel(groupId: string, panel: PanelId): void;
  toggleCollapse(groupId: string): void;
  toggleIconic(side: DockSide): void;
  setDockWidth(side: DockSide, w: number): void;
  closePanel(panel: PanelId): void;
  showPanel(panel: PanelId): void;
  isPanelOpen(panel: PanelId): boolean;
  /** Move a panel into an existing group, or into a new group at `index` of `side`. */
  movePanel(panel: PanelId, target: { groupId: string } | { side: DockSide; index: number }): void;
}

const DEFAULTS: Persisted = { theme: 'dark', workspace: 'Essentials', layout: BUILTIN_WORKSPACES.Essentials!(), custom: {}, uiScale: 1 };

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }

/** Remove a panel from every group, dropping groups that become empty. */
function without(layout: Layout, panel: PanelId): Layout {
  const strip = (groups: PanelGroup[]) =>
    groups
      .map((gr) => {
        const panels = gr.panels.filter((p) => p !== panel);
        return { ...gr, panels, active: gr.active === panel ? panels[0]! : gr.active };
      })
      .filter((gr) => gr.panels.length > 0);
  return { ...layout, left: strip(layout.left), right: strip(layout.right) };
}

export function validLayout(l: unknown): l is Layout {
  const x = l as Layout;
  return !!x && Array.isArray(x.left) && Array.isArray(x.right) && !!x.iconic && !!x.width;
}

export const useWorkspace = create<WorkspaceState>((set, get) => {
  const initial = load<Persisted>('workspace', DEFAULTS);
  if (!validLayout(initial.layout)) initial.layout = DEFAULTS.layout;
  const commit = (patch: Partial<Persisted>) => {
    set(patch);
    const { theme, workspace, layout, custom, uiScale } = get();
    save('workspace', { theme, workspace, layout, custom, uiScale });
  };
  return {
    ...initial,
    setTheme: (theme) => commit({ theme }),
    setUiScale: (uiScale) => commit({ uiScale: Math.min(1.5, Math.max(0.8, uiScale)) }),
    applyWorkspace(name) {
      const custom = get().custom[name];
      const builtin = BUILTIN_WORKSPACES[name];
      const layout = custom ? clone(custom) : builtin ? builtin() : null;
      if (layout) commit({ workspace: name, layout });
    },
    resetWorkspace() { get().applyWorkspace(get().workspace); },
    saveWorkspace(name) {
      const n = name.trim();
      if (!n) return;
      commit({ custom: { ...get().custom, [n]: clone(get().layout) }, workspace: n });
    },
    deleteWorkspace(name) {
      const custom = { ...get().custom };
      delete custom[name];
      commit({ custom, workspace: get().workspace === name ? 'Essentials' : get().workspace });
    },
    setActivePanel(groupId, panel) {
      const map = (gs: PanelGroup[]) => gs.map((gr) => (gr.id === groupId ? { ...gr, active: panel, collapsed: false } : gr));
      const l = get().layout;
      commit({ layout: { ...l, left: map(l.left), right: map(l.right) } });
    },
    toggleCollapse(groupId) {
      const map = (gs: PanelGroup[]) => gs.map((gr) => (gr.id === groupId ? { ...gr, collapsed: !gr.collapsed } : gr));
      const l = get().layout;
      commit({ layout: { ...l, left: map(l.left), right: map(l.right) } });
    },
    toggleIconic(side) {
      const l = get().layout;
      commit({ layout: { ...l, iconic: { ...l.iconic, [side]: !l.iconic[side] } } });
    },
    setDockWidth(side, w) {
      const l = get().layout;
      commit({ layout: { ...l, width: { ...l.width, [side]: Math.round(Math.min(520, Math.max(200, w))) } } });
    },
    closePanel(panel) { commit({ layout: without(get().layout, panel) }); },
    isPanelOpen(panel) {
      const l = get().layout;
      return [...l.left, ...l.right].some((gr) => gr.panels.includes(panel));
    },
    showPanel(panel) {
      const l = get().layout;
      const owner = [...l.left, ...l.right].find((gr) => gr.panels.includes(panel));
      if (owner) {
        get().setActivePanel(owner.id, panel);
        return;
      }
      commit({ layout: { ...l, right: [g([panel]), ...l.right] } });
    },
    movePanel(panel, target) {
      let l = without(clone(get().layout), panel);
      if ('groupId' in target) {
        const all = [...l.left, ...l.right];
        const dest = all.find((gr) => gr.id === target.groupId);
        if (!dest) {
          // target group vanished (it only contained this panel) → no-op
          return;
        }
        dest.panels.push(panel);
        dest.active = panel;
        dest.collapsed = false;
      } else {
        const list = l[target.side];
        list.splice(Math.max(0, Math.min(list.length, target.index)), 0, g([panel]));
        l = { ...l, [target.side]: list };
      }
      commit({ layout: l });
    },
  };
});
