import { useEffect } from 'react';
import { MenuBar } from './chrome/MenuBar';
import { OptionsBar } from './chrome/OptionsBar';
import { Toolbar } from './chrome/Toolbar';
import { Dock } from './chrome/Dock';
import { DocumentArea } from './canvas/DocumentArea';
import { Dialogs } from './dialogs/Dialogs';
import { useWorkspace } from '../store/workspaceStore';
import { installKeyboard } from '../app/keyboard';
import { usePrint } from '../store/printStore';
import { PrintWorkspace } from './print/PrintWorkspace';
import { UpdateToast } from './chrome/UpdateToast';
import { initUpdates } from '../app/updates';
import { openFiles } from '../app/commands';
import { guardWindowClose } from '../app/fileCommands';
import { keepPrintLayout, restoreSession } from '../app/session';
import { desktop, toPicked } from '../app/platform';

export function App() {
  const theme = useWorkspace((s) => s.theme);
  const uiScale = useWorkspace((s) => s.uiScale);
  const mode = usePrint((s) => s.mode);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { document.documentElement.style.zoom = String(uiScale); }, [uiScale]);
  useEffect(() => installKeyboard(), []);
  useEffect(() => initUpdates(), []);
  useEffect(() => guardWindowClose(), []);
  useEffect(() => { void restoreSession().finally(() => void keepPrintLayout()); }, []);
  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    // Files dropped anywhere in the editor open as documents. The print workspace
    // handles drops onto its frames itself, so it is left alone here.
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      if (usePrint.getState().mode === 'print') return;
      const files = [...e.dataTransfer.files].map((f) => ({ name: f.name, blob: f as Blob }));
      if (files.length) void openFiles(files);
    };
    window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);
  useEffect(() => {
    // Files opened from the OS: at launch (double-click / Open with) and while running.
    if (!desktop) return;
    void desktop.takePendingFiles?.().then((f) => { if (f.length) void openFiles(toPicked(f)); });
    return desktop.onOpenFiles?.((f) => void openFiles(toPicked(f)));
  }, []);
  return (
    <div className="app">
      <MenuBar />
      {mode === 'print' ? (
        <PrintWorkspace />
      ) : (
        <>
          <OptionsBar />
          <div className="main">
            <Toolbar />
            <Dock side="left" />
            <DocumentArea />
            <Dock side="right" />
          </div>
        </>
      )}
      <Dialogs />
      <UpdateToast />
    </div>
  );
}
