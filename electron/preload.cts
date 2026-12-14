/**
 * Secure preload. Exposes a minimal, typed API on window.photostudio.
 * Sandboxed preloads must be CommonJS, hence the .cts extension.
 */
import { contextBridge, ipcRenderer } from 'electron';

const api = {
  isDesktop: true as const,
  openImages: (): Promise<{ name: string; path: string; data: Uint8Array }[]> => ipcRenderer.invoke('fs:openImages'),
  saveAs: (suggestedName: string, data: Uint8Array): Promise<string | null> =>
    ipcRenderer.invoke('fs:saveAs', suggestedName, data),
  write: (filePath: string, data: Uint8Array): Promise<boolean> => ipcRenderer.invoke('fs:write', filePath, data),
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
