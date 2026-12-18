// Ventana de configuración: muestra las opciones y avisa al proceso principal de cada cambio.
const $ = (id) => document.getElementById(id);
const second = $('second');
const full = $('full');
const hint = $('hint');

// Estado que llega desde el proceso principal
api.on('settings:state', (s) => {
  second.checked = !!s.openSecondScreen;
  full.checked = !!s.openFullscreen;
  hint.textContent = s.hasSecond ? 'Se aplica al abrir un video' : 'No se detecta una segunda pantalla';
  hint.classList.toggle('warn', !s.hasSecond);
});

second.addEventListener('change', () => {
  api.send('settings:set', { key: 'openSecondScreen', value: second.checked });
});
full.addEventListener('change', () => {
  api.send('settings:set', { key: 'openFullscreen', value: full.checked });
});

$('x').onclick = () => api.send('settings:close');
document.addEventListener('contextmenu', (e) => e.preventDefault());
