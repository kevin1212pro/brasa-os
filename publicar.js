// Herramienta del DUEÑO para publicar juegos en la Tienda Brasa.
// Solo quien tenga la clave privada (que se crea en TU PC) puede firmar un catálogo válido.
// Uso: "Publicar juegos.bat" (menú) o  node publicar.js <comando>
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const readline = require('readline');
const { execFileSync } = require('child_process');
const T = require('./tienda');

const AQUI = __dirname;
const CONFIG = process.env.BRASA_CONFIG || path.join(AQUI, 'tienda-config.json');
const CLAVES = process.env.BRASA_CLAVE_DIR || path.join(os.homedir(), '.brasa-tienda');
const PRIV = path.join(CLAVES, 'clave-privada.pem');
let SALIDA = process.env.BRASA_SALIDA || path.join(AQUI, 'publicado');

const leerJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch (e) { return d; } };
const sha256 = (f) => new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });

function init({ catalogoUrl } = {}) {
  if (fs.existsSync(PRIV)) throw new Error('Ya existe una clave en ' + PRIV + '. No se sobrescribe (perderías el control de tu tienda).');
  const k = T.generarClaves();
  fs.mkdirSync(CLAVES, { recursive: true });
  fs.writeFileSync(PRIV, k.privada, { mode: 0o600 });
  const c = leerJ(CONFIG, { nombre: 'Tienda Brasa' });
  c.clavePublica = k.publica; if (catalogoUrl) c.catalogoUrl = catalogoUrl;
  fs.writeFileSync(CONFIG, JSON.stringify(c, null, 2));
  return { PRIV, CONFIG };
}
function cargarCatalogo() { return leerJ(path.join(SALIDA, 'catalogo.json'), { version: 1, serie: 0, nombre: 'Tienda Brasa', juegos: [] }); }
function guardarYFirmar(cat) {
  if (!fs.existsSync(PRIV)) throw new Error('Falta la clave privada. Ejecuta primero "Preparar mi tienda".');
  cat.serie = Number(cat.serie || 0) + 1; cat.actualizado = new Date().toISOString();
  fs.mkdirSync(SALIDA, { recursive: true });
  const data = Buffer.from(JSON.stringify(cat, null, 2), 'utf8');
  const sig = T.firmar(data, fs.readFileSync(PRIV, 'utf8'));
  fs.writeFileSync(path.join(SALIDA, 'catalogo.json'), data); fs.writeFileSync(path.join(SALIDA, 'catalogo.sig'), sig);
  const pub = (leerJ(CONFIG, {}) || {}).clavePublica;
  if (pub && !T.verificarFirma(data, sig, pub)) throw new Error('La clave privada no corresponde a la clave pública de tienda-config.json');
  return cat;
}
function zipear(carpeta, destino) {
  fs.rmSync(destino, { force: true });
  if (process.platform === 'win32') execFileSync('tar', ['-a', '-c', '-f', destino, '-C', carpeta, '.'], { stdio: 'pipe' });
  else execFileSync('zip', ['-q', '-r', destino, '.'], { cwd: carpeta, stdio: 'pipe' });
}
async function agregar(o) {
  if (!T.ID_OK.test(o.id || '')) throw new Error('El id solo puede tener minúsculas, números y guiones (ej: mi-juego)');
  if (!o.carpeta || !fs.statSync(o.carpeta).isDirectory()) throw new Error('La carpeta del juego no existe');
  if (!T.rutaRelativaSegura(o.exe)) throw new Error('El .exe debe ser una ruta relativa dentro de la carpeta (ej: Juego.exe)');
  if (!fs.existsSync(path.join(o.carpeta, o.exe))) throw new Error('No encuentro ' + o.exe + ' dentro de la carpeta del juego');
  const ver = o.version || '1.0.0';
  fs.mkdirSync(path.join(SALIDA, 'games'), { recursive: true }); fs.mkdirSync(path.join(SALIDA, 'images'), { recursive: true });
  const zipName = o.id + '-' + ver + '.zip', zipPath = path.join(SALIDA, 'games', zipName);
  zipear(o.carpeta, zipPath);
  const hash = await sha256(zipPath), tam = fs.statSync(zipPath).size;
  const img = (src, tag) => { if (!src) return ''; const e = path.extname(src).toLowerCase(); if (!/^\.(jpe?g|png)$/.test(e)) throw new Error('Las imágenes deben ser .jpg o .png'); const n = o.id + '-' + tag + e; fs.copyFileSync(src, path.join(SALIDA, 'images', n)); return 'images/' + n; };
  const cat = cargarCatalogo();
  const prev = cat.juegos.find(j => j.id === o.id);
  const nuevo = {
    id: o.id, nombre: o.nombre || o.id, version: ver, descripcion: o.descripcion || '', autor: o.autor || '', categoria: o.categoria || '',
    tamano: tam, portada: img(o.portada, 'portada') || (prev && prev.portada) || '', hero: img(o.hero, 'hero') || (prev && prev.hero) || '',
    descarga: o.descargaUrl || ('games/' + zipName), sha256: hash, exe: o.exe, args: o.args || '', destacado: !!o.destacado
  };
  cat.juegos = cat.juegos.filter(j => j.id !== o.id).concat([nuevo]);
  guardarYFirmar(cat);
  return { zipPath, tam, hash, nuevo };
}
function quitar(id) { const c = cargarCatalogo(); const n = c.juegos.length; c.juegos = c.juegos.filter(j => j.id !== id); if (c.juegos.length === n) throw new Error('No existe ese id'); guardarYFirmar(c); }
function lista() { return cargarCatalogo().juegos; }

// ---------- menú interactivo ----------
async function menu() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const p = (q, d) => new Promise(r => rl.question(q + (d ? ' [' + d + ']' : '') + ': ', a => r(a.trim() || d || '')));
  const lim = (s) => s.replace(/^"|"$/g, '');
  console.log('\n=== Publicar en la Tienda Brasa (solo el dueño) ===\n');
  for (;;) {
    console.log('\n1) Preparar mi tienda (se hace una sola vez)\n2) Publicar o actualizar un juego\n3) Quitar un juego\n4) Ver lo publicado\n5) Salir');
    const op = await p('\nElige');
    try {
      if (op === '1') {
        const url = await p('Dirección https donde alojarás la carpeta "publicado" (termina en /catalogo.json), o Enter para ponerla después');
        const r = init({ catalogoUrl: url }); console.log('\nListo.\n- Tu clave PRIVADA está en: ' + r.PRIV + '\n  GUÁRDALA en un respaldo y NO la compartas jamás: quien la tenga puede publicar en tu tienda.\n- La clave pública se escribió en tienda-config.json.\n- IMPORTANTE: vuelve a crear el instalador (Crear instalador.bat) para que la app incluya tu clave.');
      } else if (op === '2') {
        const o = {};
        o.carpeta = lim(await p('Carpeta del juego (arrastra la carpeta aquí)'));
        o.exe = lim(await p('Programa que abre el juego, relativo a la carpeta (ej: Juego.exe)'));
        o.id = await p('Id corto sin espacios (ej: mi-juego)');
        o.nombre = await p('Nombre visible', o.id);
        o.version = await p('Versión', '1.0.0');
        o.autor = await p('Autor', '');
        o.categoria = await p('Categoría', '');
        o.descripcion = await p('Descripción corta', '');
        o.portada = lim(await p('Imagen vertical de portada .jpg/.png (opcional)', ''));
        o.hero = lim(await p('Imagen ancha de fondo .jpg/.png (opcional)', ''));
        o.descargaUrl = await p('Si el .zip va a estar en otra dirección https (ej: GitHub Releases), pégala; si no, Enter', '');
        console.log('\nCreando paquete…');
        const r = await agregar(o);
        console.log('\nPublicado en ' + SALIDA + '\nZip: ' + r.zipPath + ' (' + (r.tam / 1048576).toFixed(1) + ' MB)\nAhora sube el contenido de la carpeta "publicado" a tu hosting.' + (o.descargaUrl ? '\nRecuerda subir el .zip a la dirección que indicaste.' : ''));
      } else if (op === '3') { quitar(await p('Id del juego a quitar')); console.log('Quitado del catálogo. Sube catalogo.json y catalogo.sig de nuevo.'); }
      else if (op === '4') { const l = lista(); console.log(l.length ? l.map(j => '- ' + j.id + '  ' + j.nombre + '  v' + j.version).join('\n') : '(vacío)'); }
      else if (op === '5') break;
    } catch (e) { console.log('\nERROR: ' + e.message); }
  }
  rl.close();
}

module.exports = { init, agregar, quitar, lista, cargarCatalogo, setSalida: s => { SALIDA = s; }, PRIV };

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  const arg = (n) => { const i = rest.indexOf('--' + n); return i >= 0 ? rest[i + 1] : undefined; };
  (async () => {
    if (!cmd) return menu();
    if (cmd === 'init') { const r = init({ catalogoUrl: arg('url') }); console.log('Clave privada:', r.PRIV); }
    else if (cmd === 'agregar') { const r = await agregar({ id: arg('id'), nombre: arg('nombre'), version: arg('version'), carpeta: arg('carpeta'), exe: arg('exe'), autor: arg('autor'), categoria: arg('categoria'), descripcion: arg('descripcion'), portada: arg('portada'), hero: arg('hero'), descargaUrl: arg('descarga-url') }); console.log('OK', r.zipPath); }
    else if (cmd === 'quitar') { quitar(rest[0]); console.log('OK'); }
    else if (cmd === 'lista') console.log(lista().map(j => j.id + ' v' + j.version).join('\n') || '(vacío)');
    else console.log('Comandos: init, agregar, quitar, lista (o sin argumentos para el menú)');
  })().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
}
