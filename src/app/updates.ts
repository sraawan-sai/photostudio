/** Renderer side of the auto-updater: mirrors main-process status into a store. */
import { create } from 'zustand';
import { desktop } from './platform';
import { allowClose } from './fileCommands';
import { saveSessionForRestart } from './session';
import { useDialogs } from '../store/dialogStore';
import { APP_VERSION } from '../version';

export type UpdateStatus =
  | { state: 'idle' | 'dev' | 'checking' | 'unsupported'; version: string }
  | { state: 'up-to-date'; version: string; checkedAt: number }
  | { state: 'available'; version: string; next: string; notes?: string }
  | { state: 'downloading'; version: string; next: string; percent: number; bytesPerSecond: number }
  | { state: 'ready'; version: string; next: string }
  | { state: 'error'; version: string; message: string; manual: boolean };

interface UpdateStore { status: UpdateStatus; dismissed: boolean; manual: boolean; set(s: UpdateStatus): void; dismiss(): void }

export const useUpdates = create<UpdateStore>((set) => ({
  status: { state: desktop ? 'idle' : 'unsupported', version: APP_VERSION },
  dismissed: false,
  manual: false,
  set: (status) => set({ status, dismissed: false }),
  dismiss: () => set({ dismissed: true, manual: false }),
}));

export function initUpdates(): () => void {
  const u = desktop?.updates;
  if (!u) return () => {};
  void u.status().then((s) => useUpdates.getState().set(s as UpdateStatus));
  return u.onStatus((s) => useUpdates.getState().set(s as UpdateStatus));
}

export async function checkForUpdates(): Promise<void> {
  useUpdates.setState({ manual: true });
  if (!desktop?.updates) { useUpdates.getState().set({ state: 'unsupported', version: APP_VERSION }); return; }
  useUpdates.getState().set((await desktop.updates.check()) as UpdateStatus);
}

/** Keep all open work (documents and the print layout), restart into the update, and reopen it. */
export async function installUpdate(): Promise<void> {
  let kept = false;
  try { kept = await saveSessionForRestart(); } catch (e) { kept = false; console.error(e); }
  if (!kept) {
    useDialogs.getState().showAlert('Update not started', 'Your open work could not be kept for the restart, so the update was not installed. Save your documents (Ctrl+S), then try Restart & Update again.');
    return;
  }
  allowClose();
  void desktop?.updates?.install();
}
