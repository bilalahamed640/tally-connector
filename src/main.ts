import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  shell,
  Tray,
} from 'electron';
import { Connector } from './connector.js';
import { saveLists } from './files.js';
import { readConnection } from './send.js';
import { Writer, type Change } from './write.js';
import { loadSettings, saveSettings, type Lock } from './settings.js';

/** Windows starts it with this word, and then it stays in the corner next to the clock. */
const QUIET = '--quiet';
const icon = nativeImage.createFromPath(join(__dirname, 'icon.png'));

/** Only the installed program can start with Windows. */
const canStartItself = !TRIAL && app.isPackaged && process.platform === 'win32';
const startItself = (on: boolean) => app.setLoginItemSettings({ openAtLogin: on, args: [QUIET] });

let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let leaving = false;

const lock: Lock = {
  close: (text) => safeStorage.encryptString(text).toString('base64'),
  open: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
};

// The tests use a folder of their own.
if (process.env.CONNECTOR_FOLDER) app.setPath('userData', process.env.CONNECTOR_FOLDER);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', openWindow);
  app.on('before-quit', () => (leaving = true));
  // Closing the window only hides it, so that it goes on reading.
  app.on('window-all-closed', () => {});
  void app.whenReady().then(start);
}

function start(): void {
  Menu.setApplicationMenu(null);
  // Only for working on it: Linux may have no place for secrets. Windows always has one.
  if (process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);
  const place = join(app.getPath('userData'), 'settings.json');
  const connector = new Connector(
    loadSettings(place, lock),
    (settings) => saveSettings(place, settings, lock),
    (state) => {
      window?.webContents.send('show', state);
      const fine = state.tally.ok && state.app?.ok !== false;
      tray?.setToolTip(`Connector for Tally: ${fine ? 'working' : 'look at the window'}`);
    },
  );
  answer(connector);
  if (TRIAL) answerTrial(connector);
  // From the first start on it starts with Windows, until the person takes the tick away.
  const started = join(app.getPath('userData'), 'started');
  if (canStartItself && !existsSync(started)) {
    startItself(true);
    writeFileSync(started, '');
  }

  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('Connector for Tally');
  tray.on('click', openWindow);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open', click: openWindow },
      { label: 'Read Tally now', click: () => void connector.now() },
      { type: 'separator' },
      { label: 'Stop the connector', click: () => app.quit() },
    ]),
  );
  if (!process.argv.includes(QUIET)) openWindow();
  void connector.now();
}

function openWindow(): void {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  window = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 720,
    minHeight: 520,
    icon,
    backgroundColor: '#f4f5f7',
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true },
  });
  // Names from Tally are shown here, so the window can go nowhere else.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('close', (event) => {
    if (leaving) return;
    event.preventDefault();
    window?.hide();
  });
  void window.loadFile(join(__dirname, 'window.html'));
}

/** Only in the trial program. The build takes it out of the connector. */
function answerTrial(connector: Connector): void {
  const place = join(app.getPath('userData'), 'changes.json');
  const changes = existsSync(place) ? (JSON.parse(readFileSync(place, 'utf8')) as Change[]) : [];
  const writer = () =>
    new Writer(connector.state.tally.address, changes, (all) => {
      writeFileSync(`${place}.new`, JSON.stringify(all));
      renameSync(`${place}.new`, place);
    });
  // One after the other, so that a double press can't send twice.
  let last: Promise<unknown> = Promise.resolve();
  const next = (work: () => Promise<unknown>) => {
    const mine = last.then(() => attempt(work));
    last = mine;
    return mine;
  };
  ipcMain.handle('changes', () => changes);
  ipcMain.handle('prepareChange', (_, wish: Parameters<Writer['prepare']>[1]) =>
    next(() => writer().prepare(randomUUID(), wish)),
  );
  ipcMain.handle('writeChange', (_, id: unknown) =>
    next(async () => {
      await writer().write(String(id));
      await connector.now();
    }),
  );
}

/** What went wrong in words, or nothing. */
async function attempt(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function answer(connector: Connector): void {
  ipcMain.handle('state', () => connector.state);
  ipcMain.handle('lists', () => connector.lists);
  ipcMain.handle('read', () => connector.now());
  ipcMain.handle('setTally', (_, typed: unknown) =>
    attempt(async () => {
      const text = String(typed).trim();
      const address = /^https?:\/\//i.test(text) ? text : `http://${text}`;
      if (!URL.canParse(address)) throw new Error('This is not an address, such as localhost:9000');
      await connector.change({ tally: new URL(address).origin, company: '' });
    }),
  );
  ipcMain.handle('setCompany', (_, company: unknown) =>
    attempt(() => connector.change({ company: String(company) })),
  );
  ipcMain.handle('openConnection', () =>
    attempt(async () => {
      const { filePaths } = await dialog.showOpenDialog({
        title: 'Choose the connection file from the app',
        filters: [{ name: 'Connection file', extensions: ['json'] }],
        properties: ['openFile'],
      });
      if (filePaths[0]) {
        await connector.connect(readConnection(await readFile(filePaths[0], 'utf8')));
      }
    }),
  );
  ipcMain.handle('disconnect', () => attempt(() => connector.connect(null)));
  ipcMain.handle('save', () =>
    attempt(async () => {
      const { filePaths } = await dialog.showOpenDialog({
        title: 'Where should the lists go?',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (filePaths[0]) await shell.openPath(await saveLists(filePaths[0], connector));
    }),
  );
  ipcMain.handle('startsItself', () =>
    canStartItself ? app.getLoginItemSettings({ args: [QUIET] }).openAtLogin : null,
  );
  ipcMain.handle('setStartsItself', (_, on: unknown) => {
    if (canStartItself) startItself(on === true);
  });
}
