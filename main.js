// Reproductor de video y audio: proceso principal.
// Dos ventanas: "video" (solo imagen) y "controles" (barra flotante).
// Toda la comunicación pasa por aquí (ipcMain); las ventanas nunca hablan entre sí.
const { app, BrowserWindow, Menu, ipcMain, dialog, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

// ---- Decodificación por hardware, HEVC y autoplay (antes de "ready") ----
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,D3D11VideoDecoder');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const VIDEO_EXT = ['.mp4', '.webm', '.mkv', '.mov', '.avi'];
const AUDIO_EXT = ['.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a'];
const ALL_EXT = [...VIDEO_EXT, ...AUDIO_EXT];
const BAR_W = 720;
const BAR_H = 72;

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const isSupported = (p) => ALL_EXT.includes(path.extname(p).toLowerCase());

// ---- Configuración persistente (posición, tamaño y volumen) ----
const CONFIG_FILE = path.join(app.getPath('userData'), 'config.json');

function loadConfig() {
  const base = { volume: 0.8, video: null, controls: null, openSecondScreen: false, openFullscreen: false };
  try {
    const c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    if (typeof c.volume === 'number') base.volume = clamp(c.volume, 0, 1);
    if (c.video && Number.isFinite(c.video.width) && Number.isFinite(c.video.height)) base.video = c.video;
    if (c.controls && Number.isFinite(c.controls.x) && Number.isFinite(c.controls.y)) base.controls = c.controls;
    base.openSecondScreen = c.openSecondScreen === true;
    base.openFullscreen = c.openFullscreen === true;
  } catch (e) { /* primera ejecución o archivo dañado: se usan valores por defecto */ }
  return base;
}

const cfg = loadConfig();
let saveTimer = null;

function saveNow() {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg));
  } catch (e) { /* si no se puede guardar, no pasa nada */ }
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
function captureBounds() {
  if (videoWin && !videoWin.isDestroyed()) cfg.video = videoWin.getNormalBounds();
  if (controlsWin && !controlsWin.isDestroyed()) cfg.controls = controlsWin.getBounds();
}

// Comprueba que una ventana guardada todavía cae dentro de alguna pantalla
function isVisible(r) {
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return r.x < a.x + a.width && r.x + r.width > a.x && r.y < a.y + a.height && r.y + r.height > a.y;
  });
}

// ---- Estado del reproductor (vive en el proceso principal) ----
let videoWin = null;
let controlsWin = null;
let videoLoaded = false;
let controlsLoaded = false;
let pendingLoad = null;
let settingsWin = null;
let queue = [];
let index = -1;
let loadId = 0;
const ps = { time: 0, duration: 0, paused: true, volume: cfg.volume, muted: false, rate: 1 };

// ---- Creación de ventanas ----
const preload = path.join(__dirname, 'preload.js');

function lockWindow(win) {
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function createVideoWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  const def = {
    width: 960,
    height: 540,
    x: Math.round(wa.x + (wa.width - 960) / 2),
    y: Math.round(wa.y + (wa.height - 540) / 2) - 40,
  };
  const b = cfg.video && isVisible(cfg.video) ? cfg.video : def;

  videoWin = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    minWidth: 320, minHeight: 180,
    backgroundColor: '#000000',
    title: 'Reproductor',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  videoWin.removeMenu();
  lockWindow(videoWin);
  videoWin.loadFile(path.join(__dirname, 'video', 'video.html'));

  videoWin.once('ready-to-show', () => videoWin.show());
  videoWin.webContents.on('did-finish-load', () => {
    videoLoaded = true;
    videoWin.webContents.send('video:init', { volume: cfg.volume });
    if (pendingLoad) { videoWin.webContents.send('video:load', pendingLoad); pendingLoad = null; }
  });
  videoWin.webContents.on('before-input-event', onKey);
  videoWin.on('move', () => { captureBounds(); saveSoon(); });
  videoWin.on('resize', () => { captureBounds(); saveSoon(); });
  videoWin.on('enter-full-screen', onFullscreenChange);
  videoWin.on('leave-full-screen', onFullscreenChange);
  videoWin.on('close', () => { captureBounds(); saveNow(); });
  videoWin.on('closed', () => app.quit());
}

function createControlsWindow() {
  // Posición: la guardada, o centrada justo debajo (o sobre el borde inferior) del video
  let pos;
  if (cfg.controls && isVisible({ x: cfg.controls.x, y: cfg.controls.y, width: BAR_W, height: BAR_H })) {
    pos = { x: cfg.controls.x, y: cfg.controls.y };
  } else {
    const vb = videoWin.getBounds();
    const d = screen.getDisplayMatching(vb).workArea;
    let y = vb.y + vb.height + 12;
    if (y + BAR_H > d.y + d.height) y = vb.y + vb.height - BAR_H - 40;
    pos = { x: clamp(Math.round(vb.x + (vb.width - BAR_W) / 2), d.x, d.x + d.width - BAR_W), y };
  }

  controlsWin = new BrowserWindow({
    x: pos.x, y: pos.y, width: BAR_W, height: BAR_H,
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  // Nivel "screen-saver": la barra se mantiene visible sobre el video en pantalla completa
  controlsWin.setAlwaysOnTop(true, 'screen-saver');
  controlsWin.removeMenu();
  lockWindow(controlsWin);
  controlsWin.loadFile(path.join(__dirname, 'controls', 'controls.html'));

  controlsWin.once('ready-to-show', () => controlsWin.show());
  controlsWin.webContents.on('did-finish-load', () => { controlsLoaded = true; sendControls(); });
  controlsWin.webContents.on('before-input-event', onKey);
  controlsWin.on('move', () => { captureBounds(); saveSoon(); });
  controlsWin.on('close', () => { captureBounds(); saveNow(); });
  controlsWin.on('closed', () => app.quit()); // cerrar la barra cierra todo
}

function onFullscreenChange() {
  if (controlsWin && !controlsWin.isDestroyed()) {
    controlsWin.setAlwaysOnTop(true, 'screen-saver');
    controlsWin.moveTop();
  }
  sendControls();
}

// ---- Sincronización: main -> ventanas ----
function sendControls() {
  if (!controlsLoaded || !controlsWin || controlsWin.isDestroyed()) return;
  const file = queue[index];
  controlsWin.webContents.send('controls:state', {
    ...ps,
    name: file ? path.basename(file) : '',
    index,
    total: queue.length,
    fullscreen: !!videoWin && !videoWin.isDestroyed() && videoWin.isFullScreen(),
  });
}

function sendError(msg) {
  if (controlsLoaded && controlsWin && !controlsWin.isDestroyed()) {
    controlsWin.webContents.send('controls:error', msg);
  }
}

function toVideo(msg) {
  if (videoLoaded && videoWin && !videoWin.isDestroyed()) {
    videoWin.webContents.send('video:command', msg);
  }
}

// ---- Cola de reproducción ----
function playCurrent() {
  const file = queue[index];
  if (!file) return;
  loadId++;
  const msg = {
    id: loadId,
    url: pathToFileURL(file).href,
    audio: AUDIO_EXT.includes(path.extname(file).toLowerCase()),
  };
  ps.time = 0;
  ps.duration = 0;
  ps.paused = false;
  if (videoLoaded) videoWin.webContents.send('video:load', msg);
  else pendingLoad = msg; // la ventana de video aún está cargando
  sendControls();
}

function go(i) {
  if (i < 0 || i >= queue.length) return;
  index = i;
  playCurrent();
}

function openFiles(paths) {
  const list = paths.filter((p) => isSupported(p) && fs.existsSync(p));
  if (!list.length) { sendError('Formato no compatible'); return; }
  queue = list;
  index = 0;
  applyOpenSettings();
  playCurrent();
}

// Agrupa archivos que llegan casi a la vez (por ejemplo "Abrir con" con varios archivos)
let pendingOpen = [];
let openTimer = null;
function queueOpen(paths) {
  if (!paths.length) return;
  pendingOpen.push(...paths);
  clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    const list = pendingOpen;
    pendingOpen = [];
    openFiles(list);
  }, 350);
}

function argvFiles(argv, cwd) {
  return argv
    .slice(1)
    .filter((a) => a && !a.startsWith('-'))
    .map((a) => path.resolve(cwd, a))
    .filter((a) => isSupported(a) && fs.existsSync(a));
}

let dialogOpen = false;
async function openDialog() {
  if (dialogOpen) return;
  dialogOpen = true;
  try {
    const res = await dialog.showOpenDialog(controlsWin, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Video y audio', extensions: ALL_EXT.map((e) => e.slice(1)) },
        { name: 'Video', extensions: VIDEO_EXT.map((e) => e.slice(1)) },
        { name: 'Audio', extensions: AUDIO_EXT.map((e) => e.slice(1)) },
      ],
    });
    if (!res.canceled && res.filePaths.length) openFiles(res.filePaths);
  } finally {
    dialogOpen = false;
  }
}

// ---- Configuración opcional: segunda pantalla y pantalla completa ----
function secondDisplay() {
  const primary = screen.getPrimaryDisplay();
  return screen.getAllDisplays().find((d) => d.id !== primary.id) || null;
}

// Se aplica solo al abrir archivos nuevos (no al avanzar en la cola)
function applyOpenSettings() {
  if (!videoWin || videoWin.isDestroyed()) return;
  const target = cfg.openSecondScreen ? secondDisplay() : null;
  const needsMove = !!target && screen.getDisplayMatching(videoWin.getBounds()).id !== target.id;
  const isFull = videoWin.isFullScreen();

  if (!needsMove) {
    if (cfg.openFullscreen && !isFull) videoWin.setFullScreen(true);
    return;
  }

  // Para mover la ventana primero se sale de pantalla completa
  const nb = videoWin.getNormalBounds();
  if (isFull) videoWin.setFullScreen(false);
  setTimeout(() => {
    if (!videoWin || videoWin.isDestroyed()) return;
    const wa = target.workArea;
    const w = Math.min(nb.width, wa.width);
    const h = Math.min(nb.height, wa.height);
    videoWin.setBounds({
      x: Math.round(wa.x + (wa.width - w) / 2),
      y: Math.round(wa.y + (wa.height - h) / 2),
      width: w,
      height: h,
    });
    if (cfg.openFullscreen) {
      setTimeout(() => {
        if (videoWin && !videoWin.isDestroyed()) videoWin.setFullScreen(true);
      }, 100);
    }
  }, isFull ? 200 : 0);
}

function sendSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('settings:state', {
      openSecondScreen: cfg.openSecondScreen,
      openFullscreen: cfg.openFullscreen,
      hasSecond: !!secondDisplay(),
    });
  }
}

// Ventana pequeña de configuración, junto a la barra (el engranaje la abre y la cierra)
function toggleSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.close(); return; }
  const W = 300;
  const H = 152;
  const cb = controlsWin.getBounds();
  const d = screen.getDisplayMatching(cb).workArea;
  let y = cb.y - H - 8;
  if (y < d.y) y = cb.y + cb.height + 8;
  const x = clamp(cb.x + cb.width - W, d.x, d.x + d.width - W);

  settingsWin = new BrowserWindow({
    x, y, width: W, height: H,
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  settingsWin.setAlwaysOnTop(true, 'screen-saver');
  settingsWin.removeMenu();
  lockWindow(settingsWin);
  settingsWin.loadFile(path.join(__dirname, 'settings', 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.webContents.on('did-finish-load', sendSettings);
  settingsWin.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); settingsWin.close(); }
  });
  settingsWin.on('closed', () => { settingsWin = null; });
}

// ---- Órdenes (vienen de la barra o de los atajos de teclado) ----
function setVolume(v) {
  v = Math.round(clamp(Number(v) || 0, 0, 1) * 100) / 100;
  ps.volume = v;
  if (v > 0) ps.muted = false;
  cfg.volume = v;
  saveSoon();
  toVideo({ type: 'volume', value: v });
  sendControls();
}

function runCommand(c) {
  switch (c.type) {
    case 'toggle': toVideo({ type: 'toggle' }); break;
    case 'mute': toVideo({ type: 'mute' }); break;
    case 'seekBy': toVideo({ type: 'seekBy', value: clamp(Number(c.value) || 0, -600, 600) }); break;
    case 'seekTo': toVideo({ type: 'seekTo', value: Math.max(0, Number(c.value) || 0) }); break;
    case 'rate': {
      const r = clamp(Number(c.value) || 1, 0.5, 2);
      ps.rate = r;
      toVideo({ type: 'rate', value: r });
      sendControls();
      break;
    }
    case 'volume': setVolume(c.value); break;
    case 'volumeBy': setVolume(ps.volume + (Number(c.value) || 0)); break;
    case 'next': go(index + 1); break;
    case 'prev': if (index > 0) go(index - 1); else toVideo({ type: 'seekTo', value: 0 }); break;
    case 'open': openDialog(); break;
    case 'settings': toggleSettings(); break;
    case 'fullscreen': videoWin.setFullScreen(!videoWin.isFullScreen()); break;
    case 'exitFullscreen': if (videoWin.isFullScreen()) videoWin.setFullScreen(false); break;
    case 'close': app.quit(); break;
    default: break;
  }
}

// Atajos: se capturan en las dos ventanas con before-input-event
function onKey(event, input) {
  if (input.type !== 'keyDown' && input.type !== 'keyUp') return;
  if (input.control || input.alt || input.meta) return;
  let cmd = null;
  let repeats = false;
  switch (input.key) {
    case ' ': cmd = { type: 'toggle' }; break;
    case 'ArrowLeft': cmd = { type: 'seekBy', value: -10 }; repeats = true; break;
    case 'ArrowRight': cmd = { type: 'seekBy', value: 10 }; repeats = true; break;
    case 'ArrowUp': cmd = { type: 'volumeBy', value: 0.05 }; repeats = true; break;
    case 'ArrowDown': cmd = { type: 'volumeBy', value: -0.05 }; repeats = true; break;
    case 'f': case 'F': cmd = { type: 'fullscreen' }; break;
    case 'm': case 'M': cmd = { type: 'mute' }; break;
    case 'Escape':
      if (!videoWin.isFullScreen()) return;
      cmd = { type: 'exitFullscreen' };
      break;
    default: return;
  }
  event.preventDefault(); // evita que un botón enfocado reaccione con Espacio
  if (input.type === 'keyDown' && (repeats || !input.isAutoRepeat)) runCommand(cmd);
}

// ---- Arranque ----
const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  // "Abrir con" mientras el reproductor ya está abierto
  app.on('second-instance', (_e, argv, cwd) => {
    if (videoWin && !videoWin.isDestroyed()) {
      if (videoWin.isMinimized()) videoWin.restore();
      videoWin.focus();
    }
    queueOpen(argvFiles(argv, cwd));
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { captureBounds(); saveNow(); });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);

    // ---- IPC: ventanas -> main ----
    ipcMain.on('player:command', (_e, c) => {
      if (c && typeof c.type === 'string') runCommand(c);
    });

    // La ventana de video informa su estado y se reenvía a la barra
    ipcMain.on('player:state', (_e, s) => {
      if (!s || typeof s !== 'object') return;
      const num = (v, d) => (Number.isFinite(v) ? v : d);
      ps.time = num(s.time, ps.time);
      ps.duration = num(s.duration, 0);
      ps.paused = !!s.paused;
      ps.muted = !!s.muted;
      ps.rate = num(s.rate, 1);
      if (Number.isFinite(s.volume)) {
        ps.volume = clamp(s.volume, 0, 1);
        if (Math.abs(ps.volume - cfg.volume) > 0.001) { cfg.volume = ps.volume; saveSoon(); }
      }
      sendControls();
    });

    // Fin de archivo: avanzar al siguiente de la cola
    ipcMain.on('player:ended', (_e, m) => {
      if (!m || m.id !== loadId) return;
      if (index < queue.length - 1) go(index + 1);
    });

    // Error de reproducción: avisar en la barra y saltar al siguiente
    ipcMain.on('player:error', (_e, m) => {
      if (!m || m.id !== loadId) return;
      loadId++; // ignora errores duplicados del mismo archivo
      const name = queue[index] ? path.basename(queue[index]) : 'archivo';
      const hasNext = index < queue.length - 1;
      sendError(`No se pudo reproducir: ${name}${hasNext ? ' (se omite)' : ''}`);
      if (hasNext) go(index + 1);
      else { ps.paused = true; sendControls(); }
    });

    // Configuración: guardar una opción y cerrar la ventana de ajustes
    ipcMain.on('settings:set', (_e, m) => {
      if (!m || (m.key !== 'openSecondScreen' && m.key !== 'openFullscreen')) return;
      cfg[m.key] = m.value === true;
      saveSoon();
      sendSettings();
    });
    ipcMain.on('settings:close', () => {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
    });

    // Archivos soltados sobre la ventana de video
    ipcMain.on('files:dropped', (_e, paths) => {
      if (Array.isArray(paths)) openFiles(paths.filter((p) => typeof p === 'string'));
    });

    // Primero la ventana de video, enseguida la barra
    createVideoWindow();
    createControlsWindow();
    queueOpen(argvFiles(process.argv, process.cwd()));
  });
}
