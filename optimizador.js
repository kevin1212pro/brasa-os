// Optimizacion rapida antes de jugar. Solo usa Node y herramientas de Windows (tasklist, taskkill, powercfg).
// Reglas de seguridad:
//  - Solo cierra programas de listas explicitas (navegadores, apps de fondo, Discord si el usuario lo pide).
//  - Cierra "de forma normal" (como pulsar la X). Solo fuerza el cierre de procesos SIN ventana.
//  - Si un programa sigue con ventana (p. ej. pregunta por algo sin guardar), no se toca.
//  - Solo borra archivos de la carpeta Temp del usuario con mas de 24 horas. Nunca la Papelera ni Documentos.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const DEFAULTS = {
  activa: true, navegadores: true, fondo: true, discord: false, temporales: true,
  prioridad: true, energia: false, cerrarAlJugar: false, confirmado: false,
  extraCerrar: [], nuncaCerrar: []
};

const LISTAS = {
  navegadores: ['chrome.exe', 'msedge.exe', 'brave.exe', 'firefox.exe', 'opera.exe', 'vivaldi.exe'],
  fondo: ['teams.exe', 'ms-teams.exe', 'zoom.exe', 'slack.exe', 'skype.exe', 'onedrive.exe', 'dropbox.exe',
    'googledrivefs.exe', 'spotify.exe', 'telegram.exe', 'whatsapp.exe', 'whatsapp.root.exe', 'itunes.exe',
    'ituneshelper.exe', 'widgets.exe', 'phoneexperiencehost.exe', 'yourphone.exe'],
  discord: ['discord.exe']
};

// Nunca se cierran, aunque el usuario los agregue por error a "extraCerrar".
const NUNCA = [
  /^(system|system idle process|registry|smss|csrss|wininit|winlogon|services|lsass|svchost|dwm|explorer|fontdrvhost|sihost|ctfmon|taskhostw|runtimebroker|searchhost|startmenuexperiencehost|shellexperiencehost|textinputhost|securityhealthsystray|msmpeng)\.exe$/i,
  /^(brasa os|electron|node)\.exe$/i,
  /^(powershell|pwsh|cmd|conhost|windowsterminal|tasklist|taskkill|powercfg)\.exe$/i,
  /^(steam|steamwebhelper|steamservice|epicgameslauncher|epicwebhelper|eossdk.*|riotclientservices|riotclientux|riotclientuxrender|valorant.*|vgc|vgtray|league of legends|leagueclient.*|battle\.net|agent|eadesktop|eabackgroundservice|origin|upc|ubisoftconnect|galaxyclient|rockstarservice|launcher)\.exe$/i,
  /(easyanticheat|beservice|battleye|vanguard|faceit)/i,
  /^(nv.*|amd.*|radeon.*|igfx.*|realtek.*|rtkaud.*)\.exe$/i
];

// Procesos nuevos que NO son el juego (para no subirles la prioridad por error).
const NO_JUEGO = [
  /launcher|webhelper|crashreport|crashhandler|updater|setup|install|redist|unins|helper|anticheat|easyanticheat|beservice|vgc|vgtray/i,
  /^(steam|epicgameslauncher|riotclientservices|riotclientux|powershell|pwsh|cmd|conhost|tasklist|taskkill|powercfg|wmiprvse|svchost|runtimebroker|backgroundtaskhost|searchhost|msedgewebview2|dllhost|audiodg|werfault|smartscreen)\.exe$/i
];

const ENERGIA_ALTA = '8c5e7fda-e8bf-4a96-9a85-a6e27cd0ce8c';
const GUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// Titulos de ventana que en realidad son ventanas ocultas de procesos en segundo plano.
const SIN_VENTANA = /^(n\/a|n\/d|default ime|msctfime ui|oleMainThreadWndName|gdi\+ window.*|dde server window|.*hidden window.*)$/i;

const esperar = (ms) => new Promise(r => setTimeout(r, ms));
const protegido = (nombre) => NUNCA.some(re => re.test(nombre));

function mezclarOpciones(guardadas) {
  const o = Object.assign({}, DEFAULTS, guardadas || {});
  ['extraCerrar', 'nuncaCerrar'].forEach(k => { if (!Array.isArray(o[k])) o[k] = []; });
  return o;
}

// ---------- tasklist ----------
function parseCsvLine(linea) {
  const campos = []; let cur = '', q = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (q) { if (c === '"') { if (linea[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { campos.push(cur); cur = ''; }
    else cur += c;
  }
  campos.push(cur);
  return campos;
}
// tasklist /fo csv /nh  -> 5 columnas; con /v -> 9 columnas (la ultima es el titulo de la ventana)
function parseTasklist(texto) {
  const out = [];
  String(texto || '').split(/\r?\n/).forEach(l => {
    if (!l.trim()) return;
    const c = parseCsvLine(l);
    if (c.length < 5) return;
    const pid = parseInt(c[1], 10);
    if (!Number.isFinite(pid)) return;
    out.push({ name: c[0], pid, memKB: parseInt(String(c[4]).replace(/\D/g, ''), 10) || 0, title: c.length >= 9 ? c[8] : null });
  });
  return out;
}
const tieneVentana = (p) => p.title != null && p.title.trim() !== '' && !SIN_VENTANA.test(p.title.trim());

function runDefault(cmd, args, timeout = 20000) {
  return new Promise((res, rej) => {
    execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, out) => err ? rej(err) : res(out));
  });
}

// ---------- 1. cerrar apps ----------
function nombresACerrar(opts) {
  let n = [];
  if (opts.navegadores) n = n.concat(LISTAS.navegadores);
  if (opts.fondo) n = n.concat(LISTAS.fondo);
  if (opts.discord) n = n.concat(LISTAS.discord);
  n = n.concat((opts.extraCerrar || []).map(x => String(x).toLowerCase().trim()).filter(Boolean).map(x => x.endsWith('.exe') ? x : x + '.exe'));
  const nunca = new Set((opts.nuncaCerrar || []).map(x => String(x).toLowerCase().trim()).map(x => x.endsWith('.exe') ? x : x + '.exe'));
  return [...new Set(n)].filter(x => !nunca.has(x) && !protegido(x));
}

async function cerrarApps(opts, { run = runDefault, espera = 6000, dormir = esperar, alAvanzar = () => {} } = {}) {
  const nombres = nombresACerrar(opts);
  const res = { cerradas: [], noCerradas: [] };
  if (!nombres.length) return res;
  const snap = parseTasklist(await run('tasklist', ['/fo', 'csv', '/nh']));
  const vivos = nombres.filter(n => snap.some(p => p.name.toLowerCase() === n));
  if (!vivos.length) return res;
  // Cierre normal (equivale a pulsar la X). Falla sin problema en procesos sin ventana.
  for (const n of vivos) { try { await run('taskkill', ['/im', n]); } catch (e) {} alAvanzar(n); }
  await dormir(espera);
  const snap2 = parseTasklist(await run('tasklist', ['/v', '/fo', 'csv', '/nh']));
  for (const n of vivos) {
    const procs = snap2.filter(p => p.name.toLowerCase() === n);
    if (!procs.length) { res.cerradas.push(n); continue; }
    if (procs.some(tieneVentana)) { res.noCerradas.push(n); continue; }   // sigue con ventana: no se fuerza
    try { await run('taskkill', ['/f', '/im', n]); res.cerradas.push(n); } catch (e) { res.noCerradas.push(n); }
  }
  return res;
}

// ---------- 2. temporales ----------
function raicesSeguras(raices) {
  const ok = [];
  for (const r of raices) {
    try {
      if (!r || !path.isAbsolute(r) || !fs.existsSync(r)) continue;
      const real = fs.realpathSync(r);
      if (path.parse(real).root === real) continue;                    // nunca la raiz de un disco
      if (!/^(temp|tmp|crashdumps)$/i.test(path.basename(real))) continue;
      ok.push(real);
    } catch (e) {}
  }
  return [...new Set(ok)];
}
function limpiarTemp(raices, { maxEdadMs = 24 * 3600 * 1000, maxMs = 20000, ahora = Date.now() } = {}) {
  const limite = ahora - maxEdadMs, tope = Date.now() + maxMs;
  const r = { archivos: 0, bytes: 0 };
  const rec = (dir) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (Date.now() > tope) return;
      const p = path.join(dir, e.name);
      try {
        const st = fs.lstatSync(p);
        if (st.isSymbolicLink()) continue;                              // no se siguen enlaces
        if (st.isDirectory()) { rec(p); if (st.mtimeMs < limite) { try { fs.rmdirSync(p); } catch (x) {} } }
        else if (st.isFile() && st.mtimeMs < limite) { fs.unlinkSync(p); r.archivos++; r.bytes += st.size; }
      } catch (x) { /* archivo en uso o sin permiso: se omite */ }
    }
  };
  raicesSeguras(raices).forEach(rec);
  return r;
}
function carpetasTemp() {
  const l = [os.tmpdir()];
  if (process.env.LOCALAPPDATA) l.push(path.join(process.env.LOCALAPPDATA, 'CrashDumps'));
  return l;
}

// ---------- 3. energia ----------
async function energiaAlta(run = runDefault) {
  try {
    const m = String(await run('powercfg', ['/getactivescheme'])).match(GUID_RE);
    if (!m) return null;
    const previo = m[0].toLowerCase();
    if (previo === ENERGIA_ALTA) return null;
    await run('powercfg', ['/setactive', ENERGIA_ALTA]);
    return previo;
  } catch (e) { return null; }
}
async function energiaRestaurar(guid, run = runDefault) {
  if (guid && GUID_RE.test(guid)) { try { await run('powercfg', ['/setactive', guid]); return true; } catch (e) {} }
  return false;
}

// ---------- 4. prioridad del juego ----------
function elegirJuego(procs, antes) {
  return procs
    .filter(p => !antes.has(p.pid) && !NO_JUEGO.some(re => re.test(p.name)))
    .filter(p => /-shipping\.exe$|-win(64|32)[^.]*\.exe$/i.test(p.name) || p.memKB >= 300000)
    .sort((a, b) => b.memKB - a.memKB)
    .slice(0, 2);
}
async function vigilarJuego({ antes, run = runDefault, subir, dormir = esperar, cada = 3000, maxMs = 90000, cancelado = () => false }) {
  const hechos = new Map(); const t0 = Date.now(); let primero = 0;
  while (Date.now() - t0 < maxMs && !cancelado()) {
    await dormir(cada);
    try {
      for (const p of elegirJuego(parseTasklist(await run('tasklist', ['/fo', 'csv', '/nh'])), antes)) {
        if (!hechos.has(p.pid)) { try { subir(p.pid); hechos.set(p.pid, p.name); if (!primero) primero = Date.now(); } catch (e) {} }
      }
    } catch (e) {}
    if (primero && Date.now() - primero > 15000) break;
  }
  return [...hechos].map(([pid, name]) => ({ pid, name }));
}

// ---------- informe ----------
function resumen(i) {
  if (!i) return 'Aun no se ha optimizado nada';
  const p = [];
  if (i.cerradas && i.cerradas.length) p.push('cerré ' + i.cerradas.length + ' apps');
  if (i.noCerradas && i.noCerradas.length) p.push(i.noCerradas.length + ' siguen abiertas');
  if (i.ramMB > 50) p.push('liberé ' + (i.ramMB >= 1024 ? (i.ramMB / 1024).toFixed(1) + ' GB' : i.ramMB + ' MB') + ' de RAM');
  if (i.tempMB > 0) p.push('limpié ' + i.tempMB + ' MB de temporales');
  if (i.prioridad && i.prioridad.length) p.push('prioridad alta al juego');
  return p.length ? p.join(' · ') : 'Ya estaba todo limpio';
}

async function optimizar(opts, { run = runDefault, dormir = esperar, alFase = () => {}, cancelado = () => false } = {}) {
  const t0 = Date.now(), libreAntes = os.freemem();
  const info = { cerradas: [], noCerradas: [], tempMB: 0, tempArchivos: 0, ramMB: 0, energiaPrevia: null, fecha: new Date().toISOString() };
  if (nombresACerrar(opts).length) { alFase('Cerrando apps en segundo plano…'); const c = await cerrarApps(opts, { run, dormir }); info.cerradas = c.cerradas; info.noCerradas = c.noCerradas; }
  if (cancelado()) return info;
  if (opts.temporales) { alFase('Limpiando archivos temporales…'); const t = limpiarTemp(carpetasTemp()); info.tempMB = Math.round(t.bytes / 1048576); info.tempArchivos = t.archivos; }
  if (cancelado()) return info;
  if (opts.energia && !opts.cerrarAlJugar) { alFase('Activando plan de energía de alto rendimiento…'); info.energiaPrevia = await energiaAlta(run); }
  info.ramMB = Math.max(0, Math.round((os.freemem() - libreAntes) / 1048576));
  info.ms = Date.now() - t0;
  return info;
}

module.exports = {
  DEFAULTS, LISTAS, NUNCA, ENERGIA_ALTA, mezclarOpciones, parseCsvLine, parseTasklist, tieneVentana, protegido,
  nombresACerrar, cerrarApps, raicesSeguras, limpiarTemp, carpetasTemp, energiaAlta, energiaRestaurar,
  elegirJuego, vigilarJuego, resumen, optimizar, runDefault
};
