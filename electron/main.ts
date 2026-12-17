import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

let mainWindow: BrowserWindow | null = null;

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function resolveIconPath(): string {
  const raw = path.join(__dirname, '../Vinyl-Pro.ico');
  const unpacked = raw.replace('app.asar', 'app.asar.unpacked');
  return fsSync.existsSync(unpacked) ? unpacked : raw;
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 740,
    backgroundColor: '#0a0b0e',
    title: 'Vinyl-Pro v1.2.0 — Physical Vinyl Emulator',
    icon: resolveIconPath(),
    autoHideMenuBar: true,
    show: process.env.RP8000_SMOKE_TEST !== '1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (process.env.RP8000_SMOKE_TEST === '1') {
    const errors: string[] = [];
    mainWindow.webContents.on('console-message', (_ev, level, message) => {
      if (level >= 2) errors.push(`[console:${level}] ${message}`);
    });
    mainWindow.webContents.on('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const check = await mainWindow!.webContents.executeJavaScript(`(() => {
            const c = document.querySelector('canvas.deck-canvas');
            const gl = c ? c.getContext('webgl2') : null;
            const pill = document.querySelector('.track-pill')?.textContent || '';
            const badge = document.querySelector('.brand-badge')?.textContent || '';
            const sideVu = document.querySelector('.side-vu-canvas');
            const lcd = document.querySelector('#lcd-pitch')?.textContent || '';
            return {
              hasCanvas: !!c,
              hasWebGL2: !!gl,
              hasSideVU: !!sideVu,
              versionBadge: badge,
              canvasW: c ? c.width : 0,
              canvasH: c ? c.height : 0,
              trackPill: pill,
              lcdPitch: lcd,
            };
          })()`);
          console.log('[SMOKE]', JSON.stringify({ ...check, errors }));
          const ok =
            check.hasCanvas &&
            check.hasWebGL2 &&
            check.hasSideVU &&
            check.versionBadge === 'v1.2.0' &&
            check.canvasW > 0 &&
            check.trackPill.includes('Vinyl-Pro Test Pressing') &&
            errors.length === 0;
          app.exit(ok ? 0 : 1);
        } catch (err) {
          console.error('[SMOKE ERROR]', err);
          app.exit(1);
        }
      }, 2500);
    });
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

app.whenReady().then(() => {
  ipcMain.handle('dialog:openAudio', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Load Audio Track for Lathe Cutting',
      properties: ['openFile'],
      filters: [
        { name: 'Audio Files', extensions: ['wav', 'flac', 'mp3', 'ogg'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    const buf = await fs.readFile(filePath);
    return {
      name: path.basename(filePath),
      data: new Uint8Array(buf),
    };
  });

  ipcMain.handle('dialog:openAudioFolder', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Folder to Cut Full Vinyl Side',
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const folderPath = res.filePaths[0];
    const entries = await fs.readdir(folderPath, { withFileTypes: true });
    const supported = new Set(['.wav', '.flac', '.mp3', '.ogg']);
    const files = entries
      .filter((e) => e.isFile() && supported.has(path.extname(e.name).toLowerCase()))
      .map((e) => ({ name: e.name, filePath: path.join(folderPath, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    if (files.length === 0) return null;
    return {
      folderName: path.basename(folderPath),
      files,
    };
  });

  ipcMain.handle('fs:readAudioFile', async (_ev, filePath: string) => {
    const buf = await fs.readFile(filePath);
    return {
      name: path.basename(filePath),
      data: new Uint8Array(buf),
    };
  });

  ipcMain.handle('dialog:saveWav', async (_ev, payload: { defaultName: string; data: Uint8Array }) => {
    if (!mainWindow) return { canceled: true };
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Recorded Vinyl Sample (WAV)',
      defaultPath: payload.defaultName,
      filters: [{ name: 'WAV Audio', extensions: ['wav'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    await fs.writeFile(res.filePath, Buffer.from(payload.data));
    return { canceled: false, filePath: res.filePath };
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Quick-Save Samples Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('fs:saveWavToFolder', async (_ev, payload: { folder: string; fileName: string; data: Uint8Array }) => {
    const safeName = payload.fileName.replace(/[<>:"/\\|?*]/g, '_');
    const target = path.join(payload.folder, safeName);
    await fs.writeFile(target, Buffer.from(payload.data));
    return { filePath: target };
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
