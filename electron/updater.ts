/**
 * Auto-updater (electron-updater).
 * - Checks the release feed 10 s after start and then every 4 hours (packaged builds only).
 * - Downloads updates in the background and reports progress to the renderer.
 * - Installs on "Restart & Update", or automatically the next time the app quits.
 * Feed location comes from `build.publish` in package.json (GitHub Releases by default).
 */
import { app, ipcMain, type BrowserWindow } from 'electron';
import updaterPkg from 'electron-updater';

const { autoUpdater } = updaterPkg;

export type UpdateState =
  | { state: 'idle'; version: string }
  | { state: 'dev'; version: string }
  | { state: 'checking'; version: string }
  | { state: 'up-to-date'; version: string; checkedAt: number }
  | { state: 'available'; version: string; next: string; notes?: string }
  | { state: 'downloading'; version: string; next: string; percent: number; bytesPerSecond: number }
  | { state: 'ready'; version: string; next: string }
  | { state: 'error'; version: string; message: string; manual: boolean };

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
let status: UpdateState = { state: 'idle', version: app.getVersion() };
let manualCheck = false;
let win: BrowserWindow | null = null;

function emit(s: UpdateState) {
  status = s;
  if (win && !win.isDestroyed()) win.webContents.send('updater:status', s);
}

async function check(manual: boolean) {
  const version = app.getVersion();
  if (!app.isPackaged) {
    emit({ state: 'dev', version });
    return status;
  }
  if (status.state === 'downloading' || status.state === 'ready') return status;
  manualCheck = manual;
  emit({ state: 'checking', version });
  try {
    await autoUpdater.checkForUpdates();
  } catch (e) {
    emit({ state: 'error', version, message: (e as Error).message || String(e), manual });
  }
  return status;
}

export function setupAutoUpdater(window: BrowserWindow): void {
  win = window;
  const version = app.getVersion();
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = version.includes('-');
  autoUpdater.logger = { info: (m: unknown) => console.log('[updater]', m), warn: (m: unknown) => console.warn('[updater]', m), error: (m: unknown) => console.error('[updater]', m), debug: () => {} };

  // Optional self-hosted feed (folder containing latest.yml + installers), e.g. https://updates.example.com/photostudio
  const feed = process.env.PHOTOSTUDIO_UPDATE_URL;
  if (feed) autoUpdater.setFeedURL({ provider: 'generic', url: feed });

  autoUpdater.on('update-available', (info) => {
    const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined;
    emit({ state: 'available', version, next: info.version, notes });
  });
  autoUpdater.on('update-not-available', () => emit({ state: 'up-to-date', version, checkedAt: Date.now() }));
  autoUpdater.on('download-progress', (p) => {
    const next = status.state === 'available' || status.state === 'downloading' ? status.next : '';
    emit({ state: 'downloading', version, next, percent: p.percent, bytesPerSecond: p.bytesPerSecond });
  });
  autoUpdater.on('update-downloaded', (info) => emit({ state: 'ready', version, next: info.version }));
  autoUpdater.on('error', (err) => emit({ state: 'error', version, message: err?.message ?? String(err), manual: manualCheck }));

  setTimeout(() => void check(false), 10_000);
  setInterval(() => void check(false), CHECK_INTERVAL_MS);
}

ipcMain.handle('updater:check', () => check(true));
ipcMain.handle('updater:status', () => status);
ipcMain.handle('updater:install', () => {
  if (status.state !== 'ready') return false;
  // isSilent=false shows the installer progress on Windows; isForceRunAfter=true relaunches the app
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
  return true;
});
