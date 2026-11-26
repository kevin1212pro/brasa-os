const { app, BrowserWindow, ipcMain, shell, Menu, dialog } = require('electron');
const opt = require('./optimizador');
const TI = require('./tienda');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const { execFile, spawn } = require('child_process');

// En desarrollo los scripts estan junto a main.js; en el instalador, en resources.
const SCR = app.isPackaged ? process.resourcesPath : __dirname;
const PS = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'];
const PERMITIDO = /^(steam|com\.epicgames\.launcher|ms-settings):/i;
let win, datos, lista = [], cargando = false, watcher = null, cancelado = false, bajo = false, estabaFull = true;
let opciones = opt.mezclarOpciones(), informe = null, energiaPrevia = null;
let tienda = null, sesion = null, cancelInstalar = false;

const esperar = (ms) => new Promise(r => setTimeout(r, ms));
const enviar = (c, d) => { if (win && !win.isDestroyed()) win.webContents.send(c, d); };

function escanear() {
  return new Promise(res => {
    const t0 = Date.now();
    execFile('powershell.exe', [...PS, path.join(SCR, 'escanear.ps1'), datos], { windowsHide: true, timeout: 240000 }, (err, out, errout) => {
      try { fs.writeFileSync(path.join(datos, 'escaneo.log'), [new Date().toISOString(), 'duracion: ' + Math.round((Date.now() - t0) / 1000) + ' s', err ? String(err) : 'sin errores', errout || '', out || ''].join('\n')); } catch (e) {}
      res();
    });
  });
}
const archivo = (n) => path.join(datos, n);
function reg(m) { try { fs.appendFileSync(archivo('lanzamiento.log'), new Date().toISOString() + ' ' + m + '\n'); } catch (e) {} }
function leerJson(n, def) { try { return JSON.parse(fs.readFileSync(archivo(n), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return def; } }
function guardarJson(n, v) { try { fs.writeFileSync(archivo(n), JSON.stringify(v, null, 2)); } catch (e) {} }
function cargarOpciones() { opciones = opt.mezclarOpciones(leerJson('optimizacion.json', {})); informe = leerJson('ultimo-informe.json', null); }
function guardarOpciones() { guardarJson('optimizacion.json', opciones); }
async function restaurarEnergia() {
  const previa = energiaPrevia || (leerJson('energia-previa.json', {}) || {}).guid || null;
  energiaPrevia = null;
  if (previa) { await opt.energiaRestaurar(previa); try { fs.unlinkSync(archivo('energia-previa.json')); } catch (e) {} }
}
function cargarInicio() { win.loadFile(path.join(__dirname, 'index.html'), { query: { sinboot: '1' } }); }
function leerLista() {
  try { lista = JSON.parse(fs.readFileSync(path.join(datos, 'lista.json'), 'utf8').replace(/^\uFEFF/, '')); if (!Array.isArray(lista)) lista = [lista]; }
  catch (e) { lista = []; }
}
function prioridad(p) {
  try { app.getAppMetrics().forEach(m => { try { os.setPriority(m.pid, p); } catch (e) {} }); } catch (e) {}
}
function minimizar() {
  if (!win || win.isDestroyed()) return;
  estabaFull = win.isFullScreen();
  bajo = true;
  if (estabaFull) win.setFullScreen(false);
  setTimeout(() => { win.minimize(); prioridad(os.constants.priority.PRIORITY_BELOW_NORMAL); }, 200);
}

// Espera a que aparezca una ventana nueva (el juego o su launcher) y entonces minimiza Brasa OS (o la cierra).
function lanzarYEsperar(hacer, alAparecer) {
  cancelado = false;
  const w = spawn('powershell.exe', [...PS, path.join(SCR, 'esperar-ventana.ps1')], { windowsHide: true });
  watcher = w;
  w.on('error', e => { reg('watcher error: ' + e.message); });
  let lanzado = false;
  const ir = () => { if (!lanzado) { lanzado = true; reg('lanzando'); try { hacer(); } catch (e) { reg('error al lanzar: ' + e.message); enviar('estado', { fin: true, ok: false }); } } };
  w.stdout.on('data', d => { if (/LISTO/.test(d.toString())) ir(); });
  setTimeout(ir, 4000);
  w.on('exit', code => {
    reg('watcher salio con codigo ' + code);
    watcher = null; cargando = false;
    if (cancelado) return;
    if (code === 0) { if (alAparecer) alAparecer(); else minimizar(); } else enviar('estado', { fin: true, ok: false });
  });
}
function listaProcesos() { return opt.runDefault('tasklist', ['/fo', 'csv', '/nh']).then(opt.parseTasklist); }

async function abrirConOptimizacion(lanzar) {
  cancelado = false;
  // 1) Optimizar (cerrar apps, limpiar temporales, energia)
  // La optimizacion NUNCA debe impedir que el juego abra: si falla o tarda mas de 25 s, se sigue igual.
  let abortar = false;
  try {
    const inf = await Promise.race([
      opt.optimizar(opciones, { alFase: f => enviar('estado', { fase: f }), cancelado: () => cancelado || abortar }),
      esperar(25000).then(() => { abortar = true; reg('optimizacion tardo mas de 25 s: se continua'); return null; })
    ]);
    if (cancelado) { cargando = false; return; }
    if (inf) {
      if (inf.energiaPrevia) { energiaPrevia = inf.energiaPrevia; guardarJson('energia-previa.json', { guid: inf.energiaPrevia }); }
      informe = inf; guardarJson('ultimo-informe.json', inf);
      reg('optimizacion: ' + opt.resumen(inf));
    }
  } catch (e) { reg('optimizacion fallo: ' + (e && e.message) + ' (se abre el juego igual)'); if (cancelado) { cargando = false; return; } }
  // 2) Foto de los procesos de ANTES de abrir el juego, para reconocer despues cual es el nuevo
  let antes = new Set();
  try { antes = new Set((await listaProcesos()).map(p => p.pid)); } catch (e) {}
  enviar('estado', { fase: 'Abriendo el juego…' });
  // 3) Abrir el juego; cuando aparezca su ventana, minimizar/cerrar Brasa OS y vigilar para subirle la prioridad
  lanzarYEsperar(lanzar, () => {
    if (opciones.prioridad) {
      opt.vigilarJuego({ antes, subir: pid => os.setPriority(pid, os.constants.priority.PRIORITY_HIGH), cancelado: () => false })
        .then(l => { if (informe) { informe.prioridad = l; guardarJson('ultimo-informe.json', informe); } }).catch(() => {});
    }
    if (sesion) sesion.t = Date.now();
    if (opciones.cerrarAlJugar) setTimeout(() => app.quit(), 1500); else minimizar();
  });
}

async function confirmarOptimizacion() {
  if (opciones.confirmado) return opciones.activa;
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Activar', 'Ahora no'], defaultId: 0, cancelId: 1, title: 'Optimización al jugar',
    message: '¿Optimizar tu PC antes de abrir un juego?',
    detail: 'Brasa OS puede cerrar navegadores y apps de fondo (Teams, Zoom, OneDrive, Spotify…), borrar archivos temporales de más de un día y dar prioridad al juego.\n\nLas apps se cierran de forma normal: si tienen algo sin guardar, te lo preguntarán y no se cerrarán a la fuerza.\n\nPuedes cambiarlo cuando quieras en Ajustes > Rendimiento.'
  });
  opciones.confirmado = true; opciones.activa = (r.response === 0); guardarOpciones();
  return opciones.activa;
}

ipcMain.handle('abrir', async (_e, v, o) => {
  if (cargando || typeof v !== 'string') return { ok: false };
  let url = null, exe = null, cwd = null, args = [];
  if (PERMITIDO.test(v)) url = v;
  else if (/^brasa:\/\/\d+$/.test(v)) {
    const it = lista.find(x => String(x.id) === v.slice(8));
    if (!it) return { ok: false };
    url = it.url || null; exe = it.path || null;
    args = it.args ? (it.args.match(/(?:[^\s"]+|"[^"]*")+/g) || []) : [];
  } else if (/^brasa:\/\/tienda\/[a-z0-9-]+$/.test(v) && tienda) {
    const t = tienda.exePath(v.slice(15));
    if (!t) return { ok: false };
    exe = t.exe; cwd = t.cwd;
    args = t.args ? (t.args.match(/(?:[^\s"]+|"[^"]*")+/g) || []) : [];
  } else return { ok: false };
  const lanzar = () => {
    reg('abriendo ' + (url || exe) + (args.length ? ' args=' + args.join(' ') : ''));
    const falla = e => { reg('NO SE PUDO ABRIR: ' + (e && e.message || e)); cancelado = true; cargando = false; if (watcher) { try { watcher.kill(); } catch (x) {} } enviar('estado', { fin: true, ok: false }); };
    if (url) shell.openExternal(url).catch(falla);
    else if (cwd || args.length) { const p = spawn(exe, args, { cwd: cwd || undefined, detached: true, stdio: 'ignore' }); p.on('error', falla); p.unref(); }
    else if (exe) shell.openPath(exe).then(r => { if (r) falla(r); });
  };
  cargando = true;
  reg('abrir ' + v);
  const esJuego = !!(o && o.juego) && !/^ms-settings:/i.test(url || '');
  sesion = esJuego ? { nombre: String((o && o.nombre) || '').slice(0, 60), t: 0 } : null;
  const alAparecer = () => { if (sesion) sesion.t = Date.now(); if (opciones.cerrarAlJugar && esJuego) setTimeout(() => app.quit(), 1500); else minimizar(); };
  if (esJuego && await confirmarOptimizacion()) abrirConOptimizacion(lanzar).catch(() => { cargando = false; enviar('estado', { fin: true, ok: false }); });
  else lanzarYEsperar(lanzar, alAparecer);
  return { ok: true };
});
ipcMain.handle('opt:get', () => ({ opciones, informe, resumen: opt.resumen(informe) }));
ipcMain.handle('opt:set', (_e, patch) => {
  if (patch && typeof patch === 'object') Object.keys(opt.DEFAULTS).forEach(k => { if (k in patch && typeof patch[k] === typeof opt.DEFAULTS[k] && k !== 'extraCerrar' && k !== 'nuncaCerrar') opciones[k] = patch[k]; });
  guardarOpciones();
  return opciones;
});
ipcMain.handle('opt:probar', async () => {
  if (cargando) return { ok: false, resumen: 'Espera a que termine lo que se está abriendo' };
  cargando = true; cancelado = false;
  try {
    const inf = await opt.optimizar(opciones, { alFase: f => enviar('estado', { fase: f }) });
    if (inf.energiaPrevia) { energiaPrevia = inf.energiaPrevia; guardarJson('energia-previa.json', { guid: inf.energiaPrevia }); setTimeout(restaurarEnergia, 8000); }
    informe = inf; guardarJson('ultimo-informe.json', inf);
    return { ok: true, resumen: opt.resumen(inf) };
  } catch (e) { return { ok: false, resumen: 'No se pudo optimizar' }; }
  finally { cargando = false; enviar('estado', { fase: '' }); }
});
ipcMain.on('tienda:instalados-sync', e => { e.returnValue = tienda ? tienda.paraBiblioteca() : []; });
ipcMain.handle('tienda:catalogo', () => tienda ? tienda.catalogo() : { ok: false, error: 'Tienda no disponible' });
ipcMain.handle('tienda:instalar', async (_e, id) => {
  if (typeof id !== 'string' || !tienda) return { ok: false, error: 'Tienda no disponible' };
  cancelInstalar = false;
  return tienda.instalar(id, { alProgreso: p => enviar('tienda:progreso', Object.assign({ id }, p)), cancelado: () => cancelInstalar });
});
ipcMain.on('tienda:cancelar', () => { cancelInstalar = true; });
ipcMain.handle('tienda:desinstalar', (_e, id) => (typeof id === 'string' && tienda) ? tienda.desinstalar(id) : { ok: false });
const ACCIONES = { apagar: ['shutdown', ['/s', '/t', '0']], reiniciar: ['shutdown', ['/r', '/t', '0']], 'cerrar-sesion': ['shutdown', ['/l']], suspender: ['rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']] };
ipcMain.handle('sistema:accion', async (_e, a) => {
  const x = ACCIONES[a];
  if (!x || process.platform !== 'win32') return { ok: false };
  try { await restaurarEnergia(); } catch (e) {}
  execFile(x[0], x[1], { windowsHide: true }, () => {});
  return { ok: true };
});
ipcMain.on('cancelar', () => { cancelado = true; cargando = false; if (watcher) { try { watcher.kill(); } catch (e) {} } });
ipcMain.on('salir', () => app.quit());

async function iniciar() {
  Menu.setApplicationMenu(null);
  datos = path.join(app.getPath('userData'), 'datos');
  fs.mkdirSync(datos, { recursive: true });
  try { if (fs.statSync(archivo('lanzamiento.log')).size > 200000) fs.unlinkSync(archivo('lanzamiento.log')); } catch (e) {}
  cargarOpciones();
  restaurarEnergia();
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'tienda-config.json'), 'utf8').replace(/^\uFEFF/, ''));
    const base = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Brasa OS') : app.getPath('userData');
    tienda = TI.crearTienda({ datos, juegosDir: path.join(base, 'juegos'), config: cfg });
  } catch (e) { tienda = null; }
  win = new BrowserWindow({
    fullscreen: true, backgroundColor: '#05090d', autoHideMenuBar: true, title: 'Brasa OS',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, additionalArguments: ['--datos=' + pathToFileURL(datos).href + '/'] }
  });
  win.loadFile(path.join(__dirname, 'splash.html'));       // animacion mientras se escanea
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F11') win.setFullScreen(!win.isFullScreen());
    if (i.control && i.key.toLowerCase() === 'q') app.quit();
  });
  win.on('restore', () => {
    if (!bajo) return;
    bajo = false;
    prioridad(os.constants.priority.PRIORITY_NORMAL);
    if (estabaFull) win.setFullScreen(true);
    restaurarEnergia();
    let ses = null;
    if (sesion && sesion.t) { ses = { nombre: sesion.nombre, min: Math.max(0, Math.min(1440, Math.round((Date.now() - sesion.t) / 60000))) }; }
    sesion = null;
    enviar('estado', { fin: true, ok: true, resumen: informe ? opt.resumen(informe) : '', sesion: ses });
  });
  // El inicio ya no espera a que termine el escaneo: usa los datos de la vez anterior
  // y se actualiza solo cuando el escaneo termina. La primera vez espera hasta 25 s.
  const hayCache = fs.existsSync(path.join(datos, 'detectados.js'));
  const escaneo = escanear();
  await esperar(5000);
  if (!hayCache) await Promise.race([escaneo, esperar(25000)]);
  leerLista();
  cargarInicio();
  escaneo.then(() => { leerLista(); if (!cargando && !bajo) cargarInicio(); });
}

app.whenReady().then(iniciar);
app.on('before-quit', () => { if (energiaPrevia && !opciones.cerrarAlJugar) restaurarEnergia(); });
app.on('window-all-closed', () => app.quit());
