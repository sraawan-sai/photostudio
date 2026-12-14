/**
 * Electron main process.
 * Owns windows, native dialogs and filesystem access. The renderer never touches
 * Node directly: everything goes through the narrow, validated IPC surface below.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupAutoUpdater } from './updater.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEV_URL = process.env.VITE_DEV_SERVER_URL;

/** Paths the user picked through a native dialog. Only these may be read/written. */
const grantedPaths = new Set<string>();

const IMAGE_FILTERS = [
  { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'psd'] },
  { name: 'All Files', extensions: ['*'] },
];

function createWindow(): void {
  // Fit the window to the usable screen area instead of a fixed size.
  const work = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1600, work.width);
  const height = Math.min(1000, work.height);
  const win = new BrowserWindow({
    width,
    height,
    minWidth: Math.min(1024, width),
    minHeight: Math.min(640, height),
    autoHideMenuBar: true,
    backgroundColor: '#1e1e1e',
    title: 'PhotoStudio',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  win.once('ready-to-show', () => win.show());
  setupAutoUpdater(win);

  // Never let the renderer open new windows or navigate away from the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (DEV_URL && url.startsWith(DEV_URL)) return;
    e.preventDefault();
  });

  if (DEV_URL) void win.loadURL(DEV_URL);
  else void win.loadFile(path.join(__dirname, '../dist/index.html'));
}

ipcMain.handle('fs:openImages', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showOpenDialog(win!, {
    properties: ['openFile', 'multiSelections'],
    filters: IMAGE_FILTERS,
  });
  if (res.canceled) return [];
  const out: { name: string; path: string; data: Uint8Array }[] = [];
  for (const p of res.filePaths) {
    grantedPaths.add(p);
    out.push({ name: path.basename(p), path: p, data: new Uint8Array(await readFile(p)) });
  }
  return out;
});

ipcMain.handle('fs:saveAs', async (e, suggestedName: unknown, data: unknown) => {
  if (typeof suggestedName !== 'string' || !(data instanceof Uint8Array)) throw new Error('Invalid arguments');
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showSaveDialog(win!, { defaultPath: suggestedName });
  if (res.canceled || !res.filePath) return null;
  grantedPaths.add(res.filePath);
  await writeFile(res.filePath, data);
  return res.filePath;
});

ipcMain.handle('fs:write', async (_e, filePath: unknown, data: unknown) => {
  if (typeof filePath !== 'string' || !(data instanceof Uint8Array)) throw new Error('Invalid arguments');
  if (!grantedPaths.has(filePath)) throw new Error('Path was not granted by a file dialog');
  await writeFile(filePath, data);
  return true;
});

ipcMain.handle('app:info', () => ({ platform: process.platform, version: app.getVersion() }));

ipcMain.on('win:setTitle', (e, title: unknown) => {
  if (typeof title === 'string') BrowserWindow.fromWebContents(e.sender)?.setTitle(title.slice(0, 200));
});

app.whenReady().then(() => {
  // The app draws its own menu bar; remove Electron's default in-window one on
  // Windows/Linux. On macOS the menu lives in the system bar and provides the
  // Cmd+C/V/Z edit shortcuts for text fields, so it is kept there.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
