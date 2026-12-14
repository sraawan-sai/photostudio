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

export function App() {
  const theme = useWorkspace((s) => s.theme);
  const uiScale = useWorkspace((s) => s.uiScale);
  const mode = usePrint((s) => s.mode);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { document.documentElement.style.zoom = String(uiScale); }, [uiScale]);
  useEffect(() => installKeyboard(), []);
  useEffect(() => initUpdates(), []);
  useEffect(() => {
    const stop = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    window.addEventListener('dragover', stop); window.addEventListener('drop', stop);
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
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
