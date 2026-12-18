// Barra de controles: manda órdenes al proceso principal y muestra el estado que recibe.
const $ = (id) => document.getElementById(id);
const bar = $('bar');
const nameEl = $('name');
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

let state = { time: 0, duration: 0, volume: 0.8, muted: false, rate: 1 };
let currentName = '';
let errorText = '';
let errorTimer = null;
let draggingProgress = false;
let draggingVolume = false;

const send = (type, value) => api.send('player:command', { type, value });

// ---- Botones ----
$('prev').onclick = () => send('prev');
$('back').onclick = () => send('seekBy', -10);
$('play').onclick = () => send('toggle');
$('fwd').onclick = () => send('seekBy', 10);
$('next').onclick = () => send('next');
$('mute').onclick = () => send('mute');
$('open').onclick = () => send('open');
$('settings').onclick = () => send('settings');
$('fs').onclick = () => send('fullscreen');
$('close').onclick = () => send('close');
$('rate').onclick = () => {
  const i = RATES.indexOf(state.rate);
  const next = RATES[(i < 0 ? 2 : i) + 1] ?? RATES[0]; // al pasar de 2x vuelve a 0.5x
  send('rate', next);
};

// ---- Deslizadores con clic y arrastre ----
function setSlider(el, fraction) {
  const f = Math.min(1, Math.max(0, fraction || 0)) * 100;
  el.querySelector('.fill').style.width = f + '%';
  el.querySelector('.thumb').style.left = f + '%';
}

function makeSlider(el, onMove, onEnd) {
  let active = false;
  let last = 0;
  const frac = (e) => {
    const r = el.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  el.addEventListener('pointerdown', (e) => {
    active = true;
    el.setPointerCapture(e.pointerId);
    onMove(frac(e), true);
  });
  el.addEventListener('pointermove', (e) => {
    if (!active) return;
    const now = performance.now();
    if (now - last < 50) return; // limita la frecuencia de órdenes mientras se arrastra
    last = now;
    onMove(frac(e), false);
  });
  const end = (e) => {
    if (!active) return;
    active = false;
    onEnd(frac(e));
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

const progressEl = $('progress');
const volumeEl = $('volume');

makeSlider(
  progressEl,
  (f) => {
    draggingProgress = true;
    progressEl.classList.add('dragging');
    setSlider(progressEl, f);
    if (state.duration) send('seekTo', f * state.duration);
  },
  (f) => {
    if (state.duration) send('seekTo', f * state.duration);
    draggingProgress = false;
    progressEl.classList.remove('dragging');
  }
);

makeSlider(
  volumeEl,
  (f) => {
    draggingVolume = true;
    setSlider(volumeEl, f);
    send('volume', f);
  },
  (f) => {
    send('volume', f);
    draggingVolume = false;
  }
);

// ---- Presentación ----
function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function renderName() {
  if (errorText) {
    nameEl.textContent = errorText;
    nameEl.classList.add('error');
  } else {
    nameEl.textContent = currentName || 'Abre un archivo';
    nameEl.classList.remove('error');
  }
}

// Estado que llega desde el proceso principal (originado en la ventana de video)
api.on('controls:state', (s) => {
  state = s;
  $('tCur').textContent = fmt(s.time);
  $('tDur').textContent = fmt(s.duration);
  if (!draggingProgress) setSlider(progressEl, s.duration ? s.time / s.duration : 0);
  if (!draggingVolume) setSlider(volumeEl, s.muted ? 0 : s.volume);
  bar.dataset.paused = String(s.paused);
  bar.dataset.muted = String(s.muted || s.volume === 0);
  bar.dataset.fs = String(s.fullscreen);
  $('rate').textContent = s.rate + 'x';
  currentName = s.name;
  renderName();
});

// Avisos de error: solo en la barra, nunca sobre el video
api.on('controls:error', (msg) => {
  errorText = msg;
  renderName();
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => { errorText = ''; renderName(); }, 4000);
});

// Evita que soltar un archivo sobre la barra navegue la ventana, y el menú contextual
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());

renderName();
