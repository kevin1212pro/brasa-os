// Tienda Brasa: catalogo firmado, descarga verificada e instalacion de juegos.
// Sin dependencias de Electron para poder probarlo con Node solo.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');
const { fileURLToPath, pathToFileURL } = require('url');

const ID_OK = /^[a-z0-9][a-z0-9-]{0,48}$/;

// ---------- validacion ----------
function rutaRelativaSegura(r) {
  if (typeof r !== 'string' || !r || r.length > 260) return false;
  if (/^([a-zA-Z]:|[\\/])/.test(r) || r.indexOf('\0') >= 0) return false;
  return !r.split(/[\\/]+/).some(p => p === '..');
}
function urlPermitida(u) { return /^(https:|file:)/i.test(u); }
function resolverUrl(base, rel) {
  if (typeof rel !== 'string' || !rel) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(rel)) return rel;
  return new URL(rel, base).href;
}
function limpiarJuego(j) {
  if (!j || typeof j !== 'object') return null;
  if (!ID_OK.test(String(j.id || ''))) return null;
  if (!rutaRelativaSegura(j.exe)) return null;
  if (!/^[a-f0-9]{64}$/i.test(String(j.sha256 || ''))) return null;
  if (typeof j.descarga !== 'string' || !j.descarga) return null;
  const s = (v, n) => String(v == null ? '' : v).slice(0, n);
  return {
    id: j.id, nombre: s(j.nombre || j.id, 80), version: s(j.version || '1.0.0', 24), descripcion: s(j.descripcion, 1200),
    autor: s(j.autor, 80), categoria: s(j.categoria, 40), tamano: Number(j.tamano) > 0 ? Number(j.tamano) : 0,
    portada: s(j.portada, 500), hero: s(j.hero, 500), descarga: s(j.descarga, 800), sha256: j.sha256.toLowerCase(),
    exe: j.exe, args: s(j.args, 300), destacado: !!j.destacado
  };
}
function compararVersiones(a, b) {
  const pa = String(a).split(/[.\-]/).map(x => parseInt(x, 10) || 0), pb = String(b).split(/[.\-]/).map(x => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

// ---------- firma ----------
function verificarFirma(datos, firmaB64, clavePem) {
  try {
    const sig = Buffer.from(String(firmaB64).trim(), 'base64');
    if (sig.length !== 64) return false;
    return crypto.verify(null, datos, crypto.createPublicKey(clavePem), sig);
  } catch (e) { return false; }
}
function firmar(datos, clavePrivadaPem) { return crypto.sign(null, datos, crypto.createPrivateKey(clavePrivadaPem)).toString('base64'); }
function generarClaves() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publica: publicKey.export({ type: 'spki', format: 'pem' }), privada: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

// ---------- red ----------
function leerUrl(url, { maxBytes = 5 * 1024 * 1024, limite = 5 } = {}) {
  return new Promise((res, rej) => {
    if (!urlPermitida(url)) return rej(new Error('Dirección no permitida'));
    if (/^file:/i.test(url)) { try { return res(fs.readFileSync(fileURLToPath(url))); } catch (e) { return rej(e); } }
    const pedir = (u, n) => {
      const rq = https.get(u, { headers: { 'User-Agent': 'BrasaOS' }, timeout: 20000 }, r => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
          r.resume(); if (n >= limite) return rej(new Error('Demasiadas redirecciones'));
          const nu = new URL(r.headers.location, u).href; if (!/^https:/i.test(nu)) return rej(new Error('Redirección no segura'));
          return pedir(nu, n + 1);
        }
        if (r.statusCode !== 200) { r.resume(); return rej(new Error('HTTP ' + r.statusCode)); }
        const parts = []; let n2 = 0;
        r.on('data', d => { n2 += d.length; if (n2 > maxBytes) { rq.destroy(new Error('Respuesta demasiado grande')); } else parts.push(d); });
        r.on('end', () => res(Buffer.concat(parts))); r.on('error', rej);
      });
      rq.on('timeout', () => rq.destroy(new Error('Tiempo agotado'))); rq.on('error', rej);
    };
    pedir(url, 0);
  });
}
// Descarga a un archivo calculando SHA-256 sobre la marcha. alProgreso(bytes, total)
function descargar(url, destino, alProgreso, cancelado) {
  return new Promise((res, rej) => {
    if (!urlPermitida(url)) return rej(new Error('Dirección no permitida'));
    const hash = crypto.createHash('sha256');
    const fin = (stream, total) => {
      let n = 0; const out = fs.createWriteStream(destino);
      stream.on('data', d => {
        if (cancelado && cancelado()) { stream.destroy(new Error('Cancelado')); return; }
        n += d.length; hash.update(d); if (alProgreso) alProgreso(n, total);
      });
      stream.on('error', e => { out.destroy(); rej(e); });
      stream.pipe(out);
      out.on('finish', () => res({ sha256: hash.digest('hex'), bytes: n }));
      out.on('error', rej);
    };
    if (/^file:/i.test(url)) { try { const p = fileURLToPath(url); fin(fs.createReadStream(p), fs.statSync(p).size); } catch (e) { rej(e); } return; }
    const pedir = (u, n) => {
      const rq = https.get(u, { headers: { 'User-Agent': 'BrasaOS' }, timeout: 30000 }, r => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
          r.resume(); if (n >= 5) return rej(new Error('Demasiadas redirecciones'));
          const nu = new URL(r.headers.location, u).href; if (!/^https:/i.test(nu)) return rej(new Error('Redirección no segura'));
          return pedir(nu, n + 1);
        }
        if (r.statusCode !== 200) { r.resume(); return rej(new Error('HTTP ' + r.statusCode)); }
        fin(r, Number(r.headers['content-length']) || 0);
      });
      rq.on('timeout', () => rq.destroy(new Error('Tiempo agotado'))); rq.on('error', rej);
    };
    pedir(url, 0);
  });
}

// ---------- zip ----------
const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (e, out, err) => e ? rej(new Error(String(err || e.message).slice(0, 300))) : res(out)));
const extractorPorDefecto = {
  async listar(zip) {
    const out = process.platform === 'win32' ? await run('tar', ['-tf', zip]) : await run('unzip', ['-Z1', zip]);
    return out.split(/\r?\n/).filter(Boolean);
  },
  async extraer(zip, dest) {
    if (process.platform === 'win32') await run('tar', ['-xf', zip, '-C', dest]);
    else await run('unzip', ['-q', '-o', zip, '-d', dest]);
  }
};
function entradasSeguras(nombres) {
  return nombres.length > 0 && nombres.every(n => { const x = n.replace(/\\/g, '/').replace(/^\.\//, ''); return x === '' || x === '.' || rutaRelativaSegura(x); });
}
function verificarArbol(raiz) {
  // Tras extraer: nada de enlaces simbolicos y todo dentro de la carpeta.
  const base = fs.realpathSync(raiz);
  const rec = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
    const p = path.join(d, e.name), l = fs.lstatSync(p);
    if (l.isSymbolicLink()) throw new Error('El paquete contiene enlaces no permitidos');
    const rp = fs.realpathSync(p); if (rp !== base && !rp.startsWith(base + path.sep)) throw new Error('El paquete intenta salir de su carpeta');
    if (l.isDirectory()) rec(p);
  });
  rec(raiz);
}

// ---------- tienda ----------
function crearTienda({ datos, juegosDir, config, extractor, leer = leerUrl, bajar = descargar }) {
  const ext = extractor || extractorPorDefecto;
  const dirT = path.join(datos, 'tienda');
  const rInst = path.join(datos, 'juegos-instalados.json');
  const rCache = path.join(dirT, 'cache');
  fs.mkdirSync(dirT, { recursive: true }); fs.mkdirSync(juegosDir, { recursive: true });
  const leerJ = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch (e) { return def; } };
  const escribirJ = (f, v) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(v, null, 2)); fs.renameSync(t, f); };
  const configurada = () => !!(config && config.catalogoUrl && config.clavePublica && urlPermitida(config.catalogoUrl));
  let ocupado = false;

  function instalados() { const o = leerJ(rInst, {}); return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {}; }
  function carpetaDe(id) { if (!ID_OK.test(id)) throw new Error('Identificador no válido'); return path.join(juegosDir, id); }
  function exePath(id) {
    const r = instalados()[id]; if (!r) return null;
    const dir = carpetaDe(id), exe = path.resolve(dir, r.exe);
    if (!exe.startsWith(dir + path.sep) || !fs.existsSync(exe)) return null;
    return { exe, cwd: dir, args: r.args || '' };
  }
  function parsear(bufCat, firma) {
    if (!verificarFirma(bufCat, firma, config.clavePublica)) throw new Error('El catálogo no está firmado por Brasa OS. No se usará.');
    const c = JSON.parse(bufCat.toString('utf8').replace(/^﻿/, ''));
    if (!c || !Array.isArray(c.juegos)) throw new Error('Catálogo con formato inválido');
    return c;
  }
  async function catalogo() {
    if (!configurada()) return { ok: false, noConfigurada: true, error: 'La tienda todavía no está conectada.' };
    const base = config.catalogoUrl; let cat, offline = false;
    try {
      const [b, s] = await Promise.all([leer(base), leer(resolverUrl(base, 'catalogo.sig'))]);
      cat = parsear(b, s.toString('utf8'));
      const prev = leerJ(path.join(rCache, 'serie.json'), { serie: 0 });
      if (Number(cat.serie || 0) < Number(prev.serie || 0)) throw new Error('Catálogo más antiguo que el último visto (posible versión falsa)');
      fs.mkdirSync(rCache, { recursive: true });
      fs.writeFileSync(path.join(rCache, 'catalogo.json'), b); fs.writeFileSync(path.join(rCache, 'catalogo.sig'), s);
      escribirJ(path.join(rCache, 'serie.json'), { serie: Number(cat.serie || 0) });
    } catch (e) {
      try { cat = parsear(fs.readFileSync(path.join(rCache, 'catalogo.json')), fs.readFileSync(path.join(rCache, 'catalogo.sig'), 'utf8')); offline = true; }
      catch (e2) { return { ok: false, error: 'No se pudo cargar la tienda: ' + e.message }; }
    }
    const inst = instalados();
    const juegos = cat.juegos.map(limpiarJuego).filter(Boolean).map(j => {
      const i = inst[j.id];
      return Object.assign(j, {
        portadaUrl: j.portada ? resolverUrl(base, j.portada) : '', heroUrl: j.hero ? resolverUrl(base, j.hero) : '',
        instalado: !!i, versionInstalada: i ? i.version : '', actualizable: !!i && compararVersiones(j.version, i.version) > 0
      });
    });
    return { ok: true, nombre: String(cat.nombre || config.nombre || 'Tienda Brasa').slice(0, 60), offline, juegos };
  }
  async function instalar(id, { alProgreso = () => {}, cancelado = () => false } = {}) {
    if (ocupado) return { ok: false, error: 'Ya hay una instalación en curso' };
    ocupado = true;
    let zip = null, tmp = null;
    try {
      if (!ID_OK.test(String(id))) throw new Error('Identificador no válido');
      alProgreso({ fase: 'Buscando el juego…', p: 0 });
      const c = await catalogo(); if (!c.ok) throw new Error(c.error);
      const j = c.juegos.find(x => x.id === id); if (!j) throw new Error('Ese juego ya no está en la tienda');
      const url = resolverUrl(config.catalogoUrl, j.descarga);
      if (!urlPermitida(url)) throw new Error('Dirección de descarga no permitida');
      zip = path.join(dirT, id + '.zip.part');
      alProgreso({ fase: 'Descargando…', p: 0 });
      const r = await bajar(url, zip, (n, t) => alProgreso({ fase: 'Descargando…', p: t ? Math.min(0.85, n / t * 0.85) : 0.4, bytes: n, total: t }), cancelado);
      if (cancelado()) throw new Error('Cancelado');
      alProgreso({ fase: 'Comprobando integridad…', p: 0.88 });
      if (r.sha256 !== j.sha256) throw new Error('El archivo descargado no coincide con el catálogo (se descartó)');
      const nombres = await ext.listar(zip);
      if (!entradasSeguras(nombres)) throw new Error('El paquete contiene rutas no permitidas');
      alProgreso({ fase: 'Instalando…', p: 0.92 });
      const dest = carpetaDe(id); tmp = dest + '.nuevo-' + process.pid;
      fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
      await ext.extraer(zip, tmp);
      verificarArbol(tmp);
      const exe = path.resolve(tmp, j.exe);
      if (!exe.startsWith(path.resolve(tmp) + path.sep) || !fs.existsSync(exe)) throw new Error('El paquete no contiene el programa del juego (' + j.exe + ')');
      // imagenes para la biblioteca (opcional)
      let portada = '', hero = '';
      for (const [k, u] of [['portada', c.juegos.find(x => x.id === id).portadaUrl], ['hero', c.juegos.find(x => x.id === id).heroUrl]]) {
        if (!u) continue;
        try { const b = await leer(u, { maxBytes: 8 * 1024 * 1024 }); const n = k + (/\.png(\?|$)/i.test(u) ? '.png' : '.jpg'); fs.writeFileSync(path.join(dirT, id + '-' + n), b); if (k === 'portada') portada = id + '-' + n; else hero = id + '-' + n; } catch (e) {}
      }
      const viejo = dest + '.viejo-' + process.pid;
      if (fs.existsSync(dest)) fs.renameSync(dest, viejo);
      fs.renameSync(tmp, dest); tmp = null;
      fs.rmSync(viejo, { recursive: true, force: true });
      const inst = instalados();
      inst[id] = { nombre: j.nombre, version: j.version, exe: j.exe, args: j.args, fecha: Date.now(), portada, hero };
      escribirJ(rInst, inst);
      alProgreso({ fase: 'Listo', p: 1 });
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
    finally {
      ocupado = false;
      try { if (zip) fs.rmSync(zip, { force: true }); } catch (e) {}
      try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    }
  }
  function desinstalar(id) {
    try {
      const dir = carpetaDe(id), inst = instalados();
      if (!inst[id]) return { ok: false, error: 'No está instalado' };
      const real = path.resolve(dir); if (path.dirname(real) !== path.resolve(juegosDir)) throw new Error('Ruta no válida');
      if (fs.existsSync(real)) { if (fs.lstatSync(real).isSymbolicLink()) fs.unlinkSync(real); else fs.rmSync(real, { recursive: true, force: true }); }
      ['portada', 'hero'].forEach(k => { if (inst[id][k]) try { fs.rmSync(path.join(dirT, inst[id][k]), { force: true }); } catch (e) {} });
      delete inst[id]; escribirJ(rInst, inst);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  }
  // Para la biblioteca: [nombre, color1, color2, url, icono, hero]
  function paraBiblioteca() {
    const inst = instalados();
    const f = (n) => n ? pathToFileURL(path.join(dirT, n)).href : '';
    return Object.keys(inst).filter(id => ID_OK.test(id) && exePath(id)).map(id => [inst[id].nombre, '#e0793a', '#3a1608', 'brasa://tienda/' + id, f(inst[id].portada), f(inst[id].hero)]);
  }
  return { configurada, catalogo, instalar, desinstalar, instalados, exePath, paraBiblioteca, ocupado: () => ocupado };
}

module.exports = { ID_OK, rutaRelativaSegura, urlPermitida, resolverUrl, limpiarJuego, compararVersiones, verificarFirma, firmar, generarClaves, leerUrl, descargar, extractorPorDefecto, entradasSeguras, verificarArbol, crearTienda };
