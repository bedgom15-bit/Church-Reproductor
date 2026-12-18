// Ventana de video: solo reproduce y informa su estado al proceso principal.
const v = document.getElementById('v');
let loadId = 0;
let rate = 1;

// ---- Estado hacia el proceso principal (que lo reenvía a la barra) ----
function pushState() {
  api.send('player:state', {
    time: v.currentTime || 0,
    duration: Number.isFinite(v.duration) ? v.duration : 0,
    paused: v.paused,
    volume: v.volume,
    muted: v.muted,
    rate: v.playbackRate,
  });
}
['play', 'pause', 'timeupdate', 'durationchange', 'loadedmetadata', 'volumechange', 'ratechange', 'seeked']
  .forEach((ev) => v.addEventListener(ev, pushState));

// ---- Fin de archivo y errores ----
v.addEventListener('ended', () => api.send('player:ended', { id: loadId }));
v.addEventListener('error', () => {
  if (v.getAttribute('src')) api.send('player:error', { id: loadId });
});

// ---- Órdenes desde el proceso principal ----
api.on('video:init', (m) => {
  v.volume = Math.min(1, Math.max(0, m.volume));
});

api.on('video:load', (m) => {
  loadId = m.id;
  document.body.classList.toggle('audio', !!m.audio);
  v.src = m.url;
  v.defaultPlaybackRate = rate; // al cambiar de archivo se conserva la velocidad
  v.playbackRate = rate;
  v.play().catch((err) => {
    if (err && err.name === 'NotSupportedError') api.send('player:error', { id: loadId });
  });
});

api.on('video:command', (c) => {
  const hasSrc = !!v.getAttribute('src');
  switch (c.type) {
    case 'toggle':
      if (!hasSrc) return;
      if (v.paused) v.play().catch(() => {});
      else v.pause();
      break;
    case 'seekBy':
      if (hasSrc && Number.isFinite(v.duration)) {
        v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + c.value));
      }
      break;
    case 'seekTo':
      if (hasSrc && Number.isFinite(v.duration)) v.currentTime = Math.min(v.duration, c.value);
      break;
    case 'volume':
      v.volume = Math.min(1, Math.max(0, c.value));
      if (c.value > 0) v.muted = false;
      break;
    case 'mute':
      v.muted = !v.muted;
      break;
    case 'rate':
      rate = c.value;
      v.defaultPlaybackRate = rate;
      v.playbackRate = rate;
      break;
    default:
      break;
  }
});

// ---- Pantalla completa con doble clic ----
document.addEventListener('dblclick', () => api.send('player:command', { type: 'fullscreen' }));

// ---- Arrastrar y soltar archivos sobre la ventana ----
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
  if (paths.length) api.send('files:dropped', paths);
});

// ---- Cursor oculto tras 2 s sin movimiento ----
let idleTimer = null;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add('idle'), 2000);
}
document.addEventListener('mousemove', wake);
wake();
