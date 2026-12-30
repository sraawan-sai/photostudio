/**
 * Secure preload. Exposes a minimal, typed API on window.photostudio.
 * Sandboxed preloads must be CommonJS, hence the .cts extension.
 */
import { contextBridge, ipcRenderer } from 'electron';

const api = {
  isDesktop: true as const,
  openImages: (): Promise<{ name: string; path: string; data: Uint8Array }[]> => ipcRenderer.invoke('fs:openImages'),
  /** Files the OS passed in at launch (double-click / Open with). Call once when the UI is ready. */
  takePendingFiles: (): Promise<{ name: string; path: string; data: Uint8Array }[]> => ipcRenderer.invoke('fs:takePendingFiles'),
  /** Files opened from the OS while the app is running. Returns an unsubscribe function. */
  onOpenFiles: (cb: (files: { name: string; path: string; data: Uint8Array }[]) => void): (() => void) => {
    const h = (_e: unknown, files: { name: string; path: string; data: Uint8Array }[]) => cb(files);
    ipcRenderer.on('fs:openFiles', h);
    return () => ipcRenderer.removeListener('fs:openFiles', h);
  },
  saveAs: (suggestedName: string, data: Uint8Array): Promise<string | null> =>
    ipcRenderer.invoke('fs:saveAs', suggestedName, data),
  /** Save dialog with a list of file types; resolves to the chosen path (or null), which write() may then use. */
  pickSavePath: (suggestedName: string, types: { name: string; extensions: string[] }[]): Promise<string | null> =>
    ipcRenderer.invoke('fs:pickSavePath', suggestedName, types),
  write: (filePath: string, data: Uint8Array): Promise<boolean> => ipcRenderer.invoke('fs:write', filePath, data),
  /** Open a PDF in the system viewer for printing; resolves to '' or an error message. */
  openPdfForPrint: (name: string, data: Uint8Array): Promise<string> => ipcRenderer.invoke('print:openPdf', name, data),
  /** Installed printers; isDefault is the Windows default, isVirtual = makes files (PDF/XPS/OneNote/fax). */
  listPrinters: (): Promise<{ name: string; displayName: string; isDefault: boolean; isVirtual: boolean }[]> => ipcRenderer.invoke('print:printers'),
  /** Print a PNG page straight to a printer at its exact size; resolves to '' or an error message. */
  printImage: (args: { png: Uint8Array; widthMm: number; heightMm: number; deviceName: string; copies: number }): Promise<string> => ipcRenderer.invoke('print:image', args),
  /** Work kept across restarts (app-data folder chosen by the main process). */
  session: {
    save: (files: { name: string; data: Uint8Array }[]): Promise<boolean> => ipcRenderer.invoke('session:save', files),
    take: (): Promise<{ name: string; data: Uint8Array }[]> => ipcRenderer.invoke('session:take'),
    saveLayout: (data: Uint8Array): Promise<boolean> => ipcRenderer.invoke('session:saveLayout', data),
    loadLayout: (): Promise<Uint8Array | null> => ipcRenderer.invoke('session:loadLayout'),
  },
  appInfo: (): Promise<{ platform: string; version: string }> => ipcRenderer.invoke('app:info'),
  setTitle: (title: string): void => ipcRenderer.send('win:setTitle', title),
  updates: {
    check: (): Promise<unknown> => ipcRenderer.invoke('updater:check'),
    status: (): Promise<unknown> => ipcRenderer.invoke('updater:status'),
    install: (): Promise<boolean> => ipcRenderer.invoke('updater:install'),
    onStatus: (cb: (s: unknown) => void): (() => void) => {
      const h = (_e: unknown, s: unknown) => cb(s);
      ipcRenderer.on('updater:status', h);
      return () => ipcRenderer.removeListener('updater:status', h);
    },
  },
};

contextBridge.exposeInMainWorld('photostudio', api);
