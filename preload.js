const { contextBridge, ipcRenderer } = require('electron');
const arg = process.argv.find(a => a.startsWith('--datos='));
contextBridge.exposeInMainWorld('brasa', {
  datos: arg ? arg.slice(8) : '',
  abrir: (v, o) => ipcRenderer.invoke('abrir', v, o),
  opt: { get: () => ipcRenderer.invoke('opt:get'), set: (p) => ipcRenderer.invoke('opt:set', p), probar: () => ipcRenderer.invoke('opt:probar') },
  instalados: (() => { try { return ipcRenderer.sendSync('tienda:instalados-sync') || []; } catch (e) { return []; } })(),
  tienda: {
    catalogo: () => ipcRenderer.invoke('tienda:catalogo'), instalar: (id) => ipcRenderer.invoke('tienda:instalar', id),
    desinstalar: (id) => ipcRenderer.invoke('tienda:desinstalar', id), cancelar: () => ipcRenderer.send('tienda:cancelar'),
    onProgreso: (cb) => ipcRenderer.on('tienda:progreso', (_e, d) => cb(d))
  },
  sistema: (a) => ipcRenderer.invoke('sistema:accion', a),
  cancelar: () => ipcRenderer.send('cancelar'),
  salir: () => ipcRenderer.send('salir'),
  onEstado: (cb) => ipcRenderer.on('estado', (_e, d) => cb(d))
});
