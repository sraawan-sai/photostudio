import { Layers, SlidersHorizontal, History, Columns3, Spline, Palette, Grid3x3, Blend, Brush, Settings, Type, AlignLeft, Compass, Info, ListVideo, Library, type LucideIcon } from 'lucide-react';
import type { PanelId } from '../../store/workspaceStore';
import { LayersPanel } from './LayersPanel';
import { ColorPanel, SwatchesPanel, GradientsPanel, LibrariesPanel } from './ColorPanels';
import { BrushesPanel, BrushSettingsPanel } from './BrushPanels';
import { CharacterPanel, ParagraphPanel } from './TypePanels';
import { PropertiesPanel, HistoryPanel, ChannelsPanel, PathsPanel, NavigatorPanel, InfoPanel, ActionsPanel } from './DocPanels';

export const PANELS: Record<PanelId, () => JSX.Element> = {
  layers: LayersPanel, properties: PropertiesPanel, history: HistoryPanel, channels: ChannelsPanel, paths: PathsPanel,
  color: ColorPanel, swatches: SwatchesPanel, gradients: GradientsPanel, brushes: BrushesPanel, brushSettings: BrushSettingsPanel,
  character: CharacterPanel, paragraph: ParagraphPanel, navigator: NavigatorPanel, info: InfoPanel, actions: ActionsPanel, libraries: LibrariesPanel,
};

export const PANEL_ICONS: Record<PanelId, LucideIcon> = {
  layers: Layers, properties: SlidersHorizontal, history: History, channels: Columns3, paths: Spline,
  color: Palette, swatches: Grid3x3, gradients: Blend, brushes: Brush, brushSettings: Settings,
  character: Type, paragraph: AlignLeft, navigator: Compass, info: Info, actions: ListVideo, libraries: Library,
};
