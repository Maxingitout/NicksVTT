const { app, BrowserWindow, Menu, dialog, shell, ipcMain } = require('electron');
const { autoUpdater } = require('electron-updater');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const smokeTest = process.argv.includes('--smoke-test');
if (smokeTest) {
  app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'vtt-electron-smoke-')));
  process.env.VTT_SERVER_URL = 'http://127.0.0.1:3188';
}

const DEFAULT_SERVER_URL = 'https://vtt.nicks-vtt.com';
const DEFAULT_UPDATE_URL = 'https://assets.nicks-vtt.com/app-updates/windows';
let localServer;
let mainWindow;
let manualUpdateCheck = false;
let updateStatus = 'Up to date';

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function readConfig() {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
  } catch {}
  const commandLineUrl = process.argv.find(value => value.startsWith('--server-url='))?.slice(13);
  return {
    serverUrl: String(commandLineUrl || process.env.VTT_SERVER_URL || saved.serverUrl || DEFAULT_SERVER_URL).replace(/\/$/, ''),
    updateUrl: String(process.env.VTT_UPDATE_URL || saved.updateUrl || DEFAULT_UPDATE_URL).replace(/\/$/, '')
  };
}

function saveConfig(config) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

function playerDataDirectory(userId) {
  const safeId = String(userId).replace(/[^a-z0-9_-]/gi, '');
  if (!safeId) throw new Error('A valid player ID is required');
  return path.join(app.getPath('userData'), 'player-data', `player-${safeId}`);
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
  fs.renameSync(temporary, filePath);
}

ipcMain.handle('player-data:save', (_event, data) => {
  if (!data || typeof data !== 'object') throw new Error('Player data is invalid');
  const directory = playerDataDirectory(data.user_id);
  const saved = { format:'nicks-vtt-player-backup', version:1, saved_at:new Date().toISOString(), character:data };
  writeJsonAtomic(path.join(directory, 'current.json'), saved);
  const snapshots = path.join(directory, 'snapshots');
  fs.mkdirSync(snapshots, { recursive:true });
  const existing = fs.readdirSync(snapshots).filter(name => name.endsWith('.json')).sort();
  const newest = existing.at(-1);
  const newestTime = newest ? Number(newest.slice(0, 13)) : 0;
  if (Date.now() - newestTime > 5 * 60 * 1000) writeJsonAtomic(path.join(snapshots, `${Date.now()}-${String(data.name || 'character').replace(/[^a-z0-9_-]/gi, '_')}.json`), saved);
  for (const old of fs.readdirSync(snapshots).filter(name => name.endsWith('.json')).sort().slice(0, -20)) fs.unlinkSync(path.join(snapshots, old));
  return { saved:true, path:path.join(directory, 'current.json') };
});

ipcMain.handle('player-data:load', (_event, userId) => {
  try { return JSON.parse(fs.readFileSync(path.join(playerDataDirectory(userId), 'current.json'), 'utf8')).character || null; }
  catch { return null; }
});

ipcMain.handle('player-data:export', async (_event, data) => {
  const filename = `${String(data?.name || 'character').replace(/[^a-z0-9_-]/gi, '_')}-vtt-backup.json`;
  const result = await dialog.showSaveDialog(mainWindow, { title:'Export character backup', defaultPath:path.join(app.getPath('documents'), filename), filters:[{ name:'Nick’s VTT backup', extensions:['json'] }] });
  if (result.canceled || !result.filePath) return { canceled:true };
  writeJsonAtomic(result.filePath, { format:'nicks-vtt-player-backup', version:1, saved_at:new Date().toISOString(), character:data });
  return { canceled:false, path:result.filePath };
});

ipcMain.handle('player-data:restore', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { title:'Restore character backup', properties:['openFile'], filters:[{ name:'Nick’s VTT backup', extensions:['json'] }] });
  if (result.canceled || !result.filePaths[0]) return null;
  const backup = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8'));
  if (backup.format !== 'nicks-vtt-player-backup' || !backup.character) throw new Error('This is not a valid Nick’s VTT character backup');
  return backup.character;
});

function contentType(filePath) {
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2'
  };
  return types[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function proxyRequest(req, res, targetBase) {
  const target = new URL(req.url, `${targetBase}/`);
  const transport = target.protocol === 'http:' ? http : https;
  const headers = { ...req.headers, host: target.host };
  delete headers.origin;
  delete headers.referer;
  const outgoing = transport.request(target, { method: req.method, headers }, incoming => {
    const responseHeaders = { ...incoming.headers };
    delete responseHeaders['content-security-policy'];
    res.writeHead(incoming.statusCode || 502, responseHeaders);
    incoming.pipe(res);
  });
  outgoing.on('error', error => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: `VTT server unavailable: ${error.message}` }));
  });
  req.pipe(outgoing);
}

function serveApp() {
  const webRoot = path.resolve(__dirname, '..', 'dist');
  const config = readConfig();
  localServer = http.createServer((req, res) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/uploads/')) {
      proxyRequest(req, res, config.serverUrl);
      return;
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let filePath = path.resolve(webRoot, `.${pathname}`);
    if (!filePath.startsWith(`${webRoot}${path.sep}`) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(webRoot, 'index.html');
    }
    fs.readFile(filePath, (error, data) => {
      if (error) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('The VTT interface could not be loaded.');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentType(filePath), 'Cache-Control': 'no-cache', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
      res.end(data);
    });
  });
  return new Promise((resolve, reject) => {
    localServer.once('error', reject);
    localServer.listen(0, '127.0.0.1', () => resolve(localServer.address().port));
  });
}

async function changeServer() {
  const current = readConfig();
  await shell.openPath(configPath()).then(async result => {
    if (!result) return;
    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      message: 'Server configuration created',
      detail: `Edit serverUrl in:\n${configPath()}\n\nThen restart Nick's VTT. Current server: ${current.serverUrl}`,
      buttons: ['OK']
    });
    return choice;
  });
}

function setUpdateStatus(status) {
  updateStatus = status;
  installMenu();
}

async function checkForUpdates(manual = true) {
  manualUpdateCheck = manual;
  if (!app.isPackaged) {
    if (manual) await dialog.showMessageBox(mainWindow, { type: 'info', message: 'Updates are available in installed builds', detail: 'Build and install the NSIS package before testing automatic updates.' });
    return;
  }
  setUpdateStatus('Checking…');
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    setUpdateStatus('Update check failed');
    if (manual) await dialog.showMessageBox(mainWindow, { type: 'error', message: 'Could not check for updates', detail: error.message });
  }
}

function setupUpdates() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.setFeedURL({ provider: 'generic', url: readConfig().updateUrl });
  autoUpdater.on('update-available', async info => {
    setUpdateStatus(`Version ${info.version} available`);
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      message: `Nick's VTT ${info.version} is available`,
      detail: 'Download it now? You can continue using the VTT while it downloads.',
      buttons: ['Download update', 'Later'],
      defaultId: 0,
      cancelId: 1
    });
    if (result.response === 0) {
      setUpdateStatus('Downloading…');
      autoUpdater.downloadUpdate().catch(error => {
        setUpdateStatus('Download failed');
        dialog.showMessageBox(mainWindow, { type: 'error', message: 'Update download failed', detail: error.message });
      });
    }
  });
  autoUpdater.on('update-not-available', async () => {
    setUpdateStatus('Up to date');
    if (manualUpdateCheck) await dialog.showMessageBox(mainWindow, { type: 'info', message: "Nick's VTT is up to date", detail: `Installed version: ${app.getVersion()}` });
    manualUpdateCheck = false;
  });
  autoUpdater.on('download-progress', progress => setUpdateStatus(`Downloading ${Math.round(progress.percent)}%`));
  autoUpdater.on('update-downloaded', async info => {
    setUpdateStatus(`Version ${info.version} ready`);
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      message: 'Update ready to install',
      detail: `Version ${info.version} has downloaded. Restart now to install it?`,
      buttons: ['Restart and install', 'Install when I close the app'],
      defaultId: 0,
      cancelId: 1
    });
    if (result.response === 0) autoUpdater.quitAndInstall(false, true);
  });
  autoUpdater.on('error', error => {
    setUpdateStatus('Update check failed');
    if (manualUpdateCheck) dialog.showMessageBox(mainWindow, { type: 'error', message: 'Updater error', detail: error.message });
    manualUpdateCheck = false;
  });
  setTimeout(() => checkForUpdates(false), 10000);
  setInterval(() => checkForUpdates(false), 6 * 60 * 60 * 1000);
}

function installMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'VTT',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => mainWindow?.reload() },
        { label: 'Server configuration', click: changeServer },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'Updates',
      submenu: [
        { label: `Status: ${updateStatus}`, enabled: false },
        { label: `Installed version: ${app.getVersion()}`, enabled: false },
        { type: 'separator' },
        { label: 'Check for updates…', click: () => checkForUpdates(true) }
      ]
    },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }] }
  ]));
}

async function createWindow() {
  if (!fs.existsSync(configPath())) saveConfig(readConfig());
  const port = await serveApp();
  mainWindow = new BrowserWindow({
    show: !smokeTest,
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#151922',
    title: "Nick's VTT",
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const external = new URL(url);
      if (external.protocol === 'https:' && ['www.dndbeyond.com'].includes(external.hostname)) shell.openExternal(external.toString());
    } catch {}
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow.webContents.getURL()) event.preventDefault();
  });
  installMenu();
  if (!smokeTest) setupUpdates();
  if (smokeTest) {
    mainWindow.webContents.on('render-process-gone', () => app.exit(1));
    mainWindow.webContents.on('preload-error', () => app.exit(1));
    mainWindow.webContents.on('did-fail-load', () => app.exit(1));
  }
  await mainWindow.loadURL(`http://127.0.0.1:${port}`);
  if (smokeTest) {
    console.log(`VTT_SMOKE_READY http://127.0.0.1:${port}`);
    setTimeout(() => { console.log('VTT_SMOKE_PASS'); app.exit(0); }, 15000);
  }
}

app.setAppUserModelId('com.nicksvtt.desktop');
app.whenReady().then(createWindow).catch(error => dialog.showErrorBox('Nick\'s VTT could not start', error.message));
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => localServer?.close());
