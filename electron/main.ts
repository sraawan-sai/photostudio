/**
 * Electron main process.
 * Owns windows, native dialogs and filesystem access. The renderer never touches
 * Node directly: everything goes through the narrow, validated IPC surface below.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell } from 'electron';
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { setupAutoUpdater } from './updater.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEV_URL = process.env.VITE_DEV_SERVER_URL;

/** Paths the user picked through a native dialog. Only these may be read/written. */
const grantedPaths = new Set<string>();

const IMAGE_EXTENSIONS = ['pss', 'pstudio', 'psd', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'avif', 'ico'];
const IMAGE_FILTERS = [
  { name: 'All Supported', extensions: IMAGE_EXTENSIONS },
  { name: 'PhotoStudio Document', extensions: ['pss', 'pstudio'] },
  { name: 'Photoshop Document', extensions: ['psd'] },
  { name: 'Images', extensions: IMAGE_EXTENSIONS.filter((e) => !['pss', 'pstudio', 'psd'].includes(e)) },
  { name: 'All Files', extensions: ['*'] },
];

/** File types offered by the Save dialog, keyed by the extension of the suggested name. */
const SAVE_TYPES: Record<string, string> = {
  pss: 'PhotoStudio Document', pstudio: 'PhotoStudio Document', psd: 'Photoshop Document', png: 'PNG Image', pdf: 'PDF Document', jpg: 'JPEG Image', jpeg: 'JPEG Image', webp: 'WebP Image',
  tif: 'TIFF Image', bmp: 'Bitmap Image', gif: 'GIF Image', svg: 'SVG Image',
};

/** The path the user chose, with the expected extension added when they typed a name without one. */
function withExtension(filePath: string, ext: string): string {
  if (!ext) return filePath;
  const cur = path.extname(filePath).slice(1).toLowerCase();
  return cur === ext || (ext === 'jpg' && cur === 'jpeg') || (ext === 'jpeg' && cur === 'jpg') ? filePath : `${filePath}.${ext}`;
}

type OpenedFile = { name: string; path: string; data: Uint8Array };

let mainWindow: BrowserWindow | null = null;
/** Files handed to us by the OS before the renderer asked for them. */
let pendingPaths: string[] = [];
let rendererReady = false;

/**
 * Image files among command-line arguments (double-click / "Open with" in the
 * OS file manager passes the file path as an argument).
 */
async function imagePathsFromArgv(argv: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const a of argv.slice(1)) {
    if (!a || a.startsWith('-')) continue;
    const ext = path.extname(a).slice(1).toLowerCase();
    if (!IMAGE_EXTENSIONS.includes(ext)) continue;
    try {
      if ((await stat(a)).isFile()) out.push(path.resolve(a));
    } catch { /* not a file: ignore */ }
  }
  return out;
}

async function readOpened(paths: string[]): Promise<OpenedFile[]> {
  const out: OpenedFile[] = [];
  for (const p of paths) {
    grantedPaths.add(p);
    out.push({ name: path.basename(p), path: p, data: new Uint8Array(await readFile(p)) });
  }
  return out;
}

/** Open files the OS gave us: now if the UI is up, otherwise when it asks. */
async function openFromOS(paths: string[]): Promise<void> {
  if (!paths.length) return;
  if (!rendererReady || !mainWindow) { pendingPaths.push(...paths); return; }
  mainWindow.webContents.send('fs:openFiles', await readOpened(paths));
}

function focusMainWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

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

  mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) { mainWindow = null; rendererReady = false; } });
  // On laptop screens smaller than the default window, start maximised so nothing is cut off.
  win.once('ready-to-show', () => { if (work.width < 1600 || work.height < 1000) win.maximize(); win.show(); });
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
  return readOpened(res.filePaths);
});

/** The renderer calls this once it is ready; returns files the OS passed in at launch. */
ipcMain.handle('fs:takePendingFiles', async (e) => {
  if (mainWindow && e.sender === mainWindow.webContents) rendererReady = true;
  const paths = pendingPaths;
  pendingPaths = [];
  return readOpened(paths);
});

ipcMain.handle('fs:saveAs', async (e, suggestedName: unknown, data: unknown) => {
  if (typeof suggestedName !== 'string' || !(data instanceof Uint8Array)) throw new Error('Invalid arguments');
  const win = BrowserWindow.fromWebContents(e.sender);
  // A file-type filter makes Windows add the extension when the user types a bare
  // name ("1" becomes "1.psd"); withExtension does the same on every platform.
  const ext = path.extname(suggestedName).slice(1).toLowerCase();
  const res = await dialog.showSaveDialog(win!, {
    defaultPath: suggestedName,
    ...(ext ? { filters: [{ name: SAVE_TYPES[ext] ?? `${ext.toUpperCase()} File`, extensions: [ext] }] } : {}),
  });
  if (res.canceled || !res.filePath) return null;
  const filePath = withExtension(res.filePath, ext);
  grantedPaths.add(filePath);
  await writeFile(filePath, data);
  return filePath;
});

/**
 * Work kept across restarts, in PhotoStudio's own app-data folder (never a path from the renderer):
 * - recovery/: open documents saved just before "Restart & Update", reopened on the next start;
 * - print-layout.pss: the A4 Print Layout with its pictures, kept up to date while working.
 */
const recoveryDir = () => path.join(app.getPath('userData'), 'recovery');
const layoutFile = () => path.join(app.getPath('userData'), 'print-layout.pss');
const isBytesList = (v: unknown): v is { name: string; data: Uint8Array }[] =>
  Array.isArray(v) && v.every((f) => f && typeof f.name === 'string' && f.data instanceof Uint8Array);

ipcMain.handle('session:save', async (_e, files: unknown) => {
  if (!isBytesList(files)) throw new Error('Invalid arguments');
  const dir = recoveryDir();
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const f of files) await writeFile(path.join(dir, path.basename(f.name)), f.data);
  return true;
});
ipcMain.handle('session:take', async () => {
  const dir = recoveryDir();
  const names = await readdir(dir).catch(() => [] as string[]);
  const out: { name: string; data: Uint8Array }[] = [];
  for (const n of names) out.push({ name: n, data: new Uint8Array(await readFile(path.join(dir, n))) });
  await rm(dir, { recursive: true, force: true });
  return out;
});
ipcMain.handle('session:saveLayout', async (_e, data: unknown) => {
  if (!(data instanceof Uint8Array)) throw new Error('Invalid arguments');
  if (!data.length) await rm(layoutFile(), { force: true });
  else { const tmp = `${layoutFile()}.tmp`; await writeFile(tmp, data); await rename(tmp, layoutFile()); }
  return true;
});
ipcMain.handle('session:loadLayout', async () => {
  try { return new Uint8Array(await readFile(layoutFile())); } catch { return null; }
});

/**
 * Save As with a choice of file types: shows the Save dialog with one filter per type and returns
 * the chosen path (granted for fs:write), with the extension added when the user typed none.
 */
ipcMain.handle('fs:pickSavePath', async (e, suggestedName: unknown, types: unknown) => {
  if (typeof suggestedName !== 'string' || !Array.isArray(types)
    || !types.every((t) => t && typeof t.name === 'string' && Array.isArray(t.extensions) && t.extensions.every((x: unknown) => typeof x === 'string' && /^[a-z0-9]{1,8}$/i.test(x)))) {
    throw new Error('Invalid arguments');
  }
  const filters = types as { name: string; extensions: string[] }[];
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showSaveDialog(win!, { defaultPath: suggestedName, filters });
  if (res.canceled || !res.filePath) return null;
  const known = filters.flatMap((f) => f.extensions.map((x) => x.toLowerCase()));
  const cur = path.extname(res.filePath).slice(1).toLowerCase();
  const fallback = path.extname(suggestedName).slice(1).toLowerCase() || known[0] || '';
  const filePath = known.includes(cur) ? res.filePath : withExtension(res.filePath, fallback);
  grantedPaths.add(filePath);
  return filePath;
});

ipcMain.handle('fs:write', async (_e, filePath: unknown, data: unknown) => {
  if (typeof filePath !== 'string' || !(data instanceof Uint8Array)) throw new Error('Invalid arguments');
  if (!grantedPaths.has(filePath)) throw new Error('Path was not granted by a file dialog');
  await writeFile(filePath, data);
  return true;
});

/**
 * Print: save the page as a PDF in a temp folder and open it in the system PDF viewer,
 * which has a real print preview (printer, copies, scaling). PDFs older than a day are removed.
 * Returns '' on success, or an error message.
 */
ipcMain.handle('print:openPdf', async (_e, name: unknown, data: unknown) => {
  if (typeof name !== 'string' || !(data instanceof Uint8Array)) throw new Error('Invalid arguments');
  const dir = path.join(app.getPath('temp'), 'PhotoStudio Print');
  await mkdir(dir, { recursive: true });
  const now = Date.now();
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    const p = path.join(dir, f);
    try { if (f.toLowerCase().endsWith('.pdf') && now - (await stat(p)).mtimeMs > 86_400_000) await unlink(p); } catch { /* in use */ }
  }
  const base = path.basename(name).replace(/\.[^.]*$/, '').replace(/[^\w\- .()]+/g, '_').slice(0, 80) || 'print';
  const file = path.join(dir, `${base} ${new Date(now).toISOString().slice(11, 19).replace(/:/g, '')}.pdf`);
  await writeFile(file, data);
  return shell.openPath(file);
});

/** Windows keeps the default printer as "Name,winspool,Port" in HKCU\...\Windows\Device. */
function windowsDefaultPrinter(): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows', '/v', 'Device'], { windowsHide: true, timeout: 3000 }, (err, out) => {
      if (err) { resolve(null); return; }
      const m = /Device\s+REG_SZ\s+([^\r\n]+)/.exec(out);
      resolve(m ? m[1]!.split(',')[0]!.trim() || null : null);
    });
  });
}

/** Printers that only make files (PDF, XPS, OneNote, fax), not paper. */
const VIRTUAL_PRINTER = /pdf|xps|onenote|fax|document writer|send to/i;

ipcMain.handle('print:printers', async (e) => {
  const [list, def] = await Promise.all([e.sender.getPrintersAsync(), windowsDefaultPrinter()]);
  return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: p.name === def, isVirtual: VIRTUAL_PRINTER.test(p.name) }));
});

/**
 * Print a page image straight to a printer: a hidden window shows the image at the paper's exact
 * size with zero margins, and prints it silently to `deviceName`. Resolves to '' or an error message.
 */
ipcMain.handle('print:image', async (_e, args: unknown) => {
  const a = args as { png?: unknown; widthMm?: unknown; heightMm?: unknown; deviceName?: unknown; copies?: unknown };
  if (!(a.png instanceof Uint8Array) || typeof a.widthMm !== 'number' || typeof a.heightMm !== 'number' || typeof a.deviceName !== 'string') throw new Error('Invalid arguments');
  const w = a.widthMm, h = a.heightMm, copies = Math.max(1, Math.min(99, Math.round(Number(a.copies) || 1)));
  const dir = path.join(app.getPath('temp'), 'PhotoStudio Print');
  await mkdir(dir, { recursive: true });
  const id = `page-${Date.now()}`;
  const img = path.join(dir, `${id}.png`), html = path.join(dir, `${id}.html`);
  await writeFile(img, a.png);
  await writeFile(html, `<!doctype html><meta charset="utf-8"><style>@page{size:${w}mm ${h}mm;margin:0}html,body{margin:0;padding:0}img{display:block;width:${w}mm;height:${h}mm}</style><img src="${pathToFileURL(img).href}">`);
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: true } });
  try {
    await win.loadFile(html);
    // wait for the image to be decoded before printing
    await win.webContents.executeJavaScript('document.images[0].decode().then(() => true, () => false)');
    const landscape = w > h;
    const near = (x: number, y: number) => Math.abs(x - y) < 1;
    const a4 = (near(w, 210) && near(h, 297)) || (near(w, 297) && near(h, 210));
    const err = await new Promise<string>((resolve) => {
      win.webContents.print({
        silent: true, deviceName: a.deviceName as string, copies, printBackground: true, landscape,
        margins: { marginType: 'none' },
        pageSize: a4 ? 'A4' : { width: Math.round(Math.min(w, h) * 1000), height: Math.round(Math.max(w, h) * 1000) },
      }, (ok, reason) => resolve(ok ? '' : reason || 'printing failed'));
    });
    return err;
  } finally {
    win.destroy();
    for (const f of [img, html]) await unlink(f).catch(() => undefined);
  }
});

ipcMain.handle('app:info', () => ({ platform: process.platform, version: app.getVersion() }));

ipcMain.on('win:setTitle', (e, title: unknown) => {
  if (typeof title === 'string') BrowserWindow.fromWebContents(e.sender)?.setTitle(title.slice(0, 200));
});

// Development runs (`electron .`) get their own settings folder, and with it their
// own single-instance lock, so they can run next to an installed PhotoStudio.
if (!app.isPackaged) app.setPath('userData', `${app.getPath('userData')}-dev`);

// One app instance: opening a file while PhotoStudio runs sends it to the open window.
const gotInstanceLock = app.requestSingleInstanceLock();
if (!gotInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    focusMainWindow();
    void imagePathsFromArgv(argv).then(openFromOS);
  });
}

// macOS delivers files opened from Finder through this event instead of argv.
app.on('open-file', (e, filePath) => {
  e.preventDefault();
  void openFromOS([filePath]);
});

app.whenReady().then(async () => {
  if (!gotInstanceLock) return; // a running instance received our files
  // The app draws its own menu bar; remove Electron's default in-window one on
  // Windows/Linux. On macOS the menu lives in the system bar and provides the
  // Cmd+C/V/Z edit shortcuts for text fields, so it is kept there.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  pendingPaths.push(...(await imagePathsFromArgv(process.argv)));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
