// Puente seguro entre las páginas y el proceso principal (contextIsolation activado).
// Solo se exponen canales permitidos; las páginas no tienen acceso a Node.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Canales que la página puede enviar al proceso principal
const SEND = new Set(['player:command', 'player:state', 'player:error', 'player:ended', 'files:dropped', 'settings:set', 'settings:close']);
// Canales que la página puede recibir desde el proceso principal
const RECV = new Set(['video:command', 'video:load', 'video:init', 'controls:state', 'controls:error', 'settings:state']);

contextBridge.exposeInMainWorld('api', {
  send: (channel, data) => {
    if (SEND.has(channel)) ipcRenderer.send(channel, data);
  },
  on: (channel, callback) => {
    if (RECV.has(channel)) ipcRenderer.on(channel, (_event, data) => callback(data));
  },
  // Ruta real de un archivo soltado (File.path ya no existe en Electron moderno)
  pathForFile: (file) => webUtils.getPathForFile(file),
});
