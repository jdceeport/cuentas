/* =====================================================================
 *  💶 Mis Cuentas · Nivel 2 — «el servidor dentro de la página»
 *
 *  Aquí corre en el navegador el MISMO código que la app de Apps Script (Code.gs y BaseDatos.gs),
 *  pero en vez de pedir cada cosa a Google, trabaja con una copia de los datos en memoria y guarda
 *  en Supabase solo lo que cambia. Lo que no puede hacer una página (la carpeta de extractos de Drive)
 *  sigue haciéndolo la app de Google cada mañana.
 * ===================================================================== */
var SERVIDOR = (function () {

var CONF = { url: '', key: '', appUrl: '', carpeta: '' };
var SB = null;                 // cliente de supabase-js (sesión, tiempo real y archivos)
var TRABAJOS_ = [];            // archivos de Storage que hay que borrar tras guardar
var SALIDA_ = [];              // peticiones a Supabase pendientes de enviar (las prepara dbFlush_)
var RAW_ = {};                 // filas recién descargadas de Supabase, aún sin convertir
var VIEJO_ = false;            // hay que volver a descargar todo antes de la próxima operación
var AL_CAMBIAR_ = null;        // la página quiere saber cuándo llega algo de fuera (móvil, Claude…)

/* ---------------- Lo justo de Apps Script para que Code.gs funcione aquí ---------------- */
var FMT_ = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
var Utilities = {
  formatDate: function (d, tz, fmt) {
    var p = {}; FMT_.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return fmt.replace(/'T'/g, 'T').replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
  },
  getUuid: function () { return (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function () { return Math.floor(Math.random() * 16).toString(16); }); },
  sleep: function () {}
};
var LockService = { getScriptLock: function () { return { waitLock: function () {}, tryLock: function () { return true; }, releaseLock: function () {}, hasLock: function () { return true; } }; } };
var CACHE_ = {};
var CacheService = { getScriptCache: function () { return {
  get: function (k) { return CACHE_[k] || null; }, put: function (k, v) { CACHE_[k] = v; }, remove: function (k) { delete CACHE_[k]; }, removeAll: function (ks) { ks.forEach(function (k) { delete CACHE_[k]; }); },
  getAll: function (ks) { var o = {}; ks.forEach(function (k) { if (CACHE_[k]) o[k] = CACHE_[k]; }); return o; }, putAll: function (o) { Object.assign(CACHE_, o); } }; } };
var PROPS_ = {};
var PropertiesService = { getScriptProperties: function () { return {
  getProperty: function (k) { if (k === 'USAR_SUPABASE') return 'si'; return PROPS_[k] === undefined ? null : PROPS_[k]; },
  setProperty: function (k, v) { PROPS_[k] = String(v); }, deleteProperty: function (k) { delete PROPS_[k]; } }; } };
var SpreadsheetApp = { getActive: function () { return { getUrl: function () { return ''; }, getSheetByName: function () { return null; }, getId: function () { return 'mis-cuentas'; } }; }, flush: function () {} };
var ScriptApp = { getService: function () { return { getUrl: function () { return CONF.appUrl; } }; }, getProjectTriggers: function () { return []; } };
var Session = { getScriptTimeZone: function () { return 'Europe/Madrid'; }, getActiveUser: function () { return { getEmail: function () { return ''; } }; }, getEffectiveUser: function () { return { getEmail: function () { return ''; } }; } };
// Borrar el archivo de un adjunto: los de Storage los borra la web; los antiguos de Drive se quedan en tu Drive
var DriveApp = { getFileById: function (id) { return { setTrashed: function () {
  id = String(id);
  if (/^sb:/.test(id)) TRABAJOS_.push(id.slice(3));
} }; } };
var UrlFetchApp = { fetch: function () { throw new Error('Esto lo hace la función de Supabase'); }, fetchAll: function () { throw new Error('Esto lo hace la función de Supabase'); } };
var HtmlService = {};

/* ===================== Code.gs y BaseDatos.gs de Mis Cuentas (tal cual) ===================== */

/**
 * 💶 MIS CUENTAS — App de Juan Diego
 * Gastos e ingresos · Importar extractos (ING, Cajamar…) · Provisiones · Fondo y ahorro · Recibos (suscripciones, suministros, impuestos)
 * Hoja de Google "Mis Cuentas" + Apps Script (script vinculado a la hoja).
 */

const HOJAS = {
  Movimientos:   ['id','fecha','importe','tipo','categoria','concepto','cuenta','quien','notas','origen','ref','provision_id','creado','saldo','renta','pago','banco','pagado_a'],
  Categorias:    ['id','nombre','tipo','icono','presupuesto','orden','renta'],
  Cuentas:       ['id','nombre','icono','orden','guarda'],
  Personas:      ['id','nombre','alias','orden'],
  Reglas:        ['id','clave','categoria','quien','tipo','creado'],
  Provisiones:   ['id','concepto','total','cuotas','aportado','pagado','vencimiento','estado','categoria','notas','orden','creado','clave'],
  ProvMovs:      ['id','provision_id','fecha','tipo','importe','movimiento_id','notas'],
  Fondos:        ['id','fondo','fecha','concepto','importe','notas','movimiento_id'],
  Suscripciones: ['id','servicio','categoria','precio','frecuencia','estado','fecha_alta','fecha_baja','proximo_vto','cuenta','quien','notas','clave','tipo','paga','accion','precio_nuevo','precio_desde'],
  Saldos:        ['id','cuenta','fecha','saldo','origen'],
  Adjuntos:      ['id','hoja','ref_id','tipo','nombre','url','file_id','mime','tamano','texto','fecha','notas'],
  Config:        ['clave','valor']
};
/* Hoja de la app Mi Casa (pestaña GastosDia) para traer los gastos del día */
const CASA_ID = '1BpKfzud6yVImq2zVxJcq5bBeKQBZ7cKA9cDZHUZTLEQ';

/* ---------------- Web app ---------------- */
function doGet() {
  asegurar_(); dbFlush_();
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Mis Cuentas')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include(f) { try { return HtmlService.createHtmlOutputFromFile(f).getContent(); } catch (e) { return ''; } }

/** Ejecútalo UNA vez desde el editor si quieres crear las pestañas a mano (la app lo hace sola al abrirse). */
function setup() { asegurar_(); sembrar_(); dbFlush_(); }

function getTodo() {
  /* comprobar pestañas y datos iniciales: una vez cada 6 h (antes en cada llamada, y era lo que más tardaba) */
  const c = CacheService.getScriptCache(), k = 'ok_' + Object.keys(HOJAS).map(n => n + HOJAS[n].length).join('');
  if (!c.get(k)) { asegurar_(); sembrar_(); try { c.put(k, '1', 21600); } catch (e) { } }
  const ss = ss_(), D = {};
  Object.keys(HOJAS).forEach(n => D[n] = leer_(ss, n));
  D.hoy = hoy_();
  D.carpeta = infoCarpeta_();
  dbFlush_();   // 🗄️ asegurar_() y sembrar_() pueden haber escrito algo
  return D;
}

/* ---------------- Escritura genérica ---------------- */
function guardar(hoja, obj) {
  return conLock_(() => { upsert_(hoja, [obj]); return getTodo(); });
}
function guardarVarios(hoja, objs) {
  return conLock_(() => { upsert_(hoja, objs); return getTodo(); });
}
function borrar(hoja, id) {
  const archivos = [];
  const r = conLock_(() => {
    borrarIds_(hoja, [id]);
    if (hoja === 'Provisiones') borrarDonde_('ProvMovs', 'provision_id', id);
    /* sus adjuntos se van con él (los archivos van a la papelera de Drive, de donde se pueden recuperar 30 días) */
    const adj = leer_(ss_(), 'Adjuntos').filter(a => a.hoja === hoja && String(a.ref_id) === String(id));
    if (adj.length) { adj.forEach(a => { if (a.file_id) archivos.push(a.file_id); }); borrarIds_('Adjuntos', adj.map(a => a.id)); }
    return getTodo();
  });
  archivos.forEach(f => { try { DriveApp.getFileById(f).setTrashed(true); } catch (e) { } });
  return r;
}
function borrarVarios(hoja, ids) {
  return conLock_(() => { borrarIds_(hoja, ids); return getTodo(); });
}

/* ---------------- Importar extracto del banco ----------------
   nuevos: movimientos a crear · conciliar: [{id, cuenta, ref, saldo, pago, banco, pagado_a}] apuntes que ya estaban (a mano o de Mi Casa)
   y ahora se confirman con el banco: se respeta lo que pusiste (concepto, categoría, para quién, notas) y se añade lo del banco */
function importarMovs(nuevos, conciliar, saldos) {
  return conLock_(() => { const r = importar_(nuevos, conciliar, saldos); r.D = getTodo(); return r; });
}
function importar_(nuevos, conciliar, saldos) {
  const ya = {};
  leer_(ss_(), 'Movimientos').forEach(m => { if (m.ref) ya[m.ref] = 1; });
  const n = (nuevos || []).filter(m => !m.ref || !ya[m.ref]);
  n.forEach(m => { m.origen = m.origen || 'banco'; m.creado = m.creado || hoy_(); });
  upsert_('Movimientos', n.concat(conciliar || []));
  upsert_('Saldos', saldos || []);
  return { creados: n.length, conciliados: (conciliar || []).length, sincat: n.filter(m => m.tipo !== 'Traspaso' && !m.categoria).length };
}

/* ---------------- 📂 Carpeta de extractos: lo que dejes ahí se importa solo ---------------- */
const CARPETA_EXT = 'Mis Cuentas - Extractos';
function carpetaExt_() {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty('CARPETA_EXT');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { } }
  const padres = DriveApp.getFileById(ss_().getId()).getParents();
  const base = padres.hasNext() ? padres.next() : DriveApp.getRootFolder();
  const it = base.getFoldersByName(CARPETA_EXT);
  const c = it.hasNext() ? it.next() : base.createFolder(CARPETA_EXT);
  p.setProperty('CARPETA_EXT', c.getId());
  return c;
}
function subcarpeta_(padre, n) { const it = padre.getFoldersByName(n); return it.hasNext() ? it.next() : padre.createFolder(n); }
function infoCarpeta_() {
  try {
    const p = PropertiesService.getScriptProperties();
    /* los activadores se miran una vez cada 6 h (preguntarlo siempre era lento) */
    const c = CacheService.getScriptCache(); let auto = c.get('auto_carpeta');
    if (auto === null) { auto = '0'; try { auto = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'revisarCarpetaNoche') ? '1' : '0'; } catch (e) { } try { c.put('auto_carpeta', auto, 21600); } catch (e) { } }
    auto = auto === '1';
    return { url: p.getProperty('CARPETA_EXT') ? 'https://drive.google.com/drive/folders/' + p.getProperty('CARPETA_EXT') : '', auto: auto };
  } catch (e) { return { url: '', auto: false }; }
}
/** Carga en el servidor las mismas funciones de clasificación que usa la app (están dentro de Index.html, en el bloque «Núcleo común»). */
function nucleo_() {
  if (typeof clasificar === 'function') return;
  const h = HtmlService.createHtmlOutputFromFile('Index').getContent();
  const a = h.indexOf('// ===== Núcleo común'), b = h.indexOf('// ===== Fin del núcleo');
  if (a < 0 || b < 0) throw new Error('No encuentro el núcleo en Index.html');
  (0, eval)(h.slice(a, b));
}
/** Convierte un Excel/CSV del banco en filas (lo pasa por una hoja temporal de Google). */
function filasDeArchivo_(file) {
  const r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + file.getId() + '/copy', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify({ name: 'tmp_' + file.getName(), mimeType: 'application/vnd.google-apps.spreadsheet' })
  });
  if (r.getResponseCode() !== 200) throw new Error('No he podido abrir el archivo (' + r.getResponseCode() + ')');
  const id = JSON.parse(r.getContentText()).id;
  try { const sh = SpreadsheetApp.openById(id).getSheets()[0]; return sh.getDataRange().getValues(); }
  finally { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { } }
}
/** Revisa la carpeta de extractos e importa lo que haya. Lo importado pasa a la subcarpeta «Importados». */
function revisarCarpeta() {
  return conLock_(() => {
    const res = revisarCarpeta_();
    return { res: res, D: getTodo() };
  });
}
function revisarCarpetaNoche() { conLock_(() => revisarCarpeta_()); }
function revisarCarpeta_() {
  nucleo_();
  const car = carpetaExt_(), hechos = subcarpeta_(car, 'Importados'), malos = subcarpeta_(car, 'No reconocidos');
  const files = car.getFiles(), res = [];
  const ahora = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  while (files.hasNext()) {
    const f = files.next(), nombre = f.getName();
    try {
      globalThis.D = {}; ['Movimientos', 'Categorias', 'Personas', 'Reglas', 'Config', 'Cuentas'].forEach(n => D[n] = leer_(ss_(), n));
      aprender();
      const IMP = leerFilas(filasDeArchivo_(f), nombre);
      if (IMP.error) throw new Error(IMP.error);
      if (!IMP.cuenta) throw new Error('No sé de qué cuenta es: pon ING o Cajamar en el nombre del archivo');
      clasificar(IMP);
      const g = paraGuardar(IMP, ahora);
      const r = importar_(g.nuevos, g.conciliar, g.saldos);
      res.push({ fecha: ahora, archivo: nombre, cuenta: IMP.cuenta, creados: r.creados, conciliados: r.conciliados, sincat: r.sincat });
      f.moveTo(hechos);
    } catch (e) {
      res.push({ fecha: ahora, archivo: nombre, error: String(e.message || e) });
      try { f.moveTo(malos); } catch (x) { }
    }
  }
  if (res.length) {
    let log = []; try { log = JSON.parse(cfg_('import_log') || '[]'); } catch (e) { }
    log = res.concat(log).slice(0, 15);
    upsert_('Config', [{ clave: 'import_log', valor: JSON.stringify(log) }]);
  }
  return res;
}
/** Activa o desactiva la importación automática de la carpeta cada noche. */
function autoCarpeta(on) {
  return conLock_(() => {
    carpetaExt_();
    ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'revisarCarpetaNoche') ScriptApp.deleteTrigger(t); });
    if (on) ScriptApp.newTrigger('revisarCarpetaNoche').timeBased().everyDays(1).atHour(6).create();
    try { CacheService.getScriptCache().remove('auto_carpeta'); } catch (e) { }
    return getTodo();
  });
}
function crearCarpeta() { return conLock_(() => { carpetaExt_(); return getTodo(); }); }

/* ---------------- Provisiones ---------------- */
/** Aporta la cuota del mes a todas las provisiones activas y apunta un único gasto «Provisiones» en movimientos. */
function aportarMes(mes, fecha) {
  return conLock_(() => {
    const ss = ss_(), clave = 'aporte:' + mes;
    if (leer_(ss, 'Config').some(c => c.clave === clave)) throw new Error('Las provisiones de este mes ya están aportadas');
    const provs = leer_(ss, 'Provisiones').filter(p => (p.estado || 'activa') === 'activa');
    const movId = nuevoId_(), pm = [], cambios = [];
    let total = 0;
    provs.forEach(p => {
      const c = cuota_(p);
      if (c <= 0) return;
      total += c;
      cambios.push({ id: p.id, aportado: red_(num_(p.aportado) + c), cuotas: Math.max(0, quedan_(p) - 1) });
      pm.push({ id: nuevoId_(), provision_id: p.id, fecha: fecha, tipo: 'aporte', importe: c, movimiento_id: movId, notas: 'Cuota ' + mes });
    });
    if (!total) throw new Error('No hay provisiones con cuota pendiente');
    upsert_('Provisiones', cambios);
    upsert_('ProvMovs', pm);
    upsert_('Movimientos', [{ id: movId, fecha: fecha, importe: -red_(total), tipo: 'Gasto', categoria: 'Provisiones', concepto: 'Provisiones ' + mes, quien: 'Familia', origen: 'provisiones', creado: hoy_() }]);
    hoja_('Config').appendRow([clave, hoy_()]);
    return getTodo();
  });
}
/** Deshace la aportación de un mes (por si se pulsó sin querer). */
function deshacerAporte(mes) {
  return conLock_(() => {
    const ss = ss_();
    const pm = leer_(ss, 'ProvMovs').filter(x => x.tipo === 'aporte' && x.notas === 'Cuota ' + mes);
    const provs = {}; leer_(ss, 'Provisiones').forEach(p => provs[p.id] = p);
    upsert_('Provisiones', pm.filter(x => provs[x.provision_id]).map(x => ({ id: x.provision_id, aportado: red_(num_(provs[x.provision_id].aportado) - num_(x.importe)), cuotas: Math.max(0, Math.round(num_(provs[x.provision_id].cuotas))) + 1 })));
    const movs = [...new Set(pm.map(x => x.movimiento_id).filter(Boolean))];
    borrarIds_('ProvMovs', pm.map(x => x.id));
    borrarIds_('Movimientos', movs);
    borrarDonde_('Config', 'clave', 'aporte:' + mes);
    return getTodo();
  });
}
/** Aportación o pago suelto de una provisión. tipo: 'aporte' | 'pago' | 'ajuste' */
function movProvision(id, tipo, importe, fecha, notas, movimientoId) {
  return conLock_(() => {
    const p = leer_(ss_(), 'Provisiones').find(x => String(x.id) === String(id));
    if (!p) throw new Error('Provisión no encontrada');
    importe = num_(importe);
    const o = { id: p.id };
    if (tipo === 'aporte' || tipo === 'ajuste') o.aportado = red_(num_(p.aportado) + importe);
    if (tipo === 'pago') { o.pagado = red_(num_(p.pagado) + importe); o.aportado = red_(num_(p.aportado) - importe); if (num_(p.cuotas) < 1) o.cuotas = 12; }   // si ya no quedaban cuotas, vuelve a empezar en 12 (se cambia en la ficha)
    upsert_('Provisiones', [o]);
    upsert_('ProvMovs', [{ id: nuevoId_(), provision_id: p.id, fecha: fecha || hoy_(), tipo: tipo, importe: importe, movimiento_id: movimientoId || '', notas: notas || '' }]);
    if (movimientoId) upsert_('Movimientos', [{ id: movimientoId, provision_id: p.id }]);
    return getTodo();
  });
}

/* ---------------- Fondo de emergencia y ahorro ---------------- */
/** Aportación (+) o retirada (−). Si conMov, la apunta también como gasto/ingreso en movimientos. */
function movFondo(o, conMov) {
  return conLock_(() => {
    o.id = o.id || nuevoId_();
    if (conMov && !o.movimiento_id) {
      const mid = nuevoId_(), imp = num_(o.importe);
      upsert_('Movimientos', [{ id: mid, fecha: o.fecha, importe: -imp, tipo: imp >= 0 ? 'Gasto' : 'Ingreso', categoria: o.fondo === 'emergencia' ? 'Fondo emergencia' : 'Ahorro / Inversión', concepto: o.concepto || (o.fondo === 'emergencia' ? 'Fondo de emergencia' : 'Ahorro'), quien: 'Familia', origen: 'fondos', creado: hoy_() }]);
      o.movimiento_id = mid;
    }
    upsert_('Fondos', [o]);
    return getTodo();
  });
}

/* ---------------- Recibos (suscripciones, suministros, impuestos) ---------------- */
/* Pestaña "Suscripciones" de la hoja. Columna tipo: Suscripción · Suministro · Impuesto · Otro. paga: Yo / La empresa / otra persona */
const MESES_FREC = { Mensual: 1, Bimestral: 2, Trimestral: 3, Cuatrimestral: 4, Semestral: 6, Anual: 12 };
function catRecibo_(s) {
  if (s.tipo === 'Impuesto') return 'Impuestos';
  if (s.tipo === 'Suministro') {
    const t = String(s.categoria || '').toLowerCase();
    return /luz|electr|gas/.test(t) ? 'Servicios (luz)' : /agua/.test(t) ? 'Servicios (agua)' : /internet|fibra/.test(t) ? 'Servicios (internet)' : /tel|m[oó]vil/.test(t) ? 'Servicios (teléfono)' : 'Hogar / Mantenimiento';
  }
  return 'Suscripciones (streaming, gym, etc.)';
}
/** Marca un recibo como pagado: pasa el vencimiento al siguiente periodo, aplica el precio nuevo si toca y, si se pide, apunta el gasto. */
function pagarSuscripcion(id, fecha, conMov) {
  return conLock_(() => {
    const s = leer_(ss_(), 'Suscripciones').find(x => String(x.id) === String(id));
    if (!s) throw new Error('Recibo no encontrado');
    const meses = MESES_FREC[s.frecuencia] || 12;
    const base = s.proximo_vto || fecha || hoy_(), sig = sumarMeses_(base, meses);
    let precio = s.precio;
    if (num_(s.precio_nuevo) && s.precio_desde && s.precio_desde <= base) precio = s.precio_nuevo;
    const cambio = { id: s.id, proximo_vto: sig };
    if (precio !== s.precio) { cambio.precio = precio; cambio.precio_nuevo = ''; cambio.precio_desde = ''; }
    upsert_('Suscripciones', [cambio]);
    const mio = !s.paga || s.paga === 'Yo';
    if (conMov && mio && num_(precio)) upsert_('Movimientos', [{ id: nuevoId_(), fecha: fecha || hoy_(), importe: -num_(precio), tipo: 'Gasto', categoria: catRecibo_(s), concepto: s.servicio, cuenta: s.cuenta || '', quien: s.quien || 'Familia', origen: 'suscripcion', creado: hoy_() }]);
    return getTodo();
  });
}

/* ---------------- 📎 Adjuntos (fotos, PDF, correos, capturas, enlaces, texto pegado) ----------------
   Pestaña "Adjuntos": hoja + ref_id dicen a qué ficha pertenecen (de momento, los recibos de "Suscripciones").
   Los archivos se guardan en la carpeta de Drive «Mis Cuentas - Adjuntos», junto a la hoja, y quedan privados (solo tú). */
const CARPETA_ADJ = 'Mis Cuentas - Adjuntos';
function carpetaAdj_() {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty('CARPETA_ADJ');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { } }
  const padres = DriveApp.getFileById(ss_().getId()).getParents();
  const base = padres.hasNext() ? padres.next() : DriveApp.getRootFolder();
  const it = base.getFoldersByName(CARPETA_ADJ);
  const c = it.hasNext() ? it.next() : base.createFolder(CARPETA_ADJ);
  p.setProperty('CARPETA_ADJ', c.getId());
  return c;
}
/** Sube un archivo (foto, PDF, captura…). o: {hoja, ref_id, tipo, nombre, mime} · b64: contenido en base64 */
function subirAdjunto(o, b64) {
  const blob = Utilities.newBlob(Utilities.base64Decode(b64), o.mime || 'application/octet-stream', String(o.nombre || ('Adjunto ' + hoy_())).slice(0, 120));
  const f = carpetaAdj_().createFile(blob);   /* fuera del bloqueo: subir a Drive no frena al resto de la app */
  return conLock_(() => {
    upsert_('Adjuntos', [{ id: nuevoId_(), hoja: o.hoja, ref_id: o.ref_id, tipo: o.tipo || 'archivo', nombre: f.getName(), url: f.getUrl(), file_id: f.getId(),
      mime: blob.getContentType(), tamano: f.getSize(), fecha: hoy_(), notas: o.notas || '' }]);
    return getTodo();
  });
}
/** Guarda un adjunto sin archivo: un enlace (p. ej. el correo en Gmail) o un texto pegado */
function guardarAdjunto(o) {
  return conLock_(() => {
    if (!o.id) { o.id = nuevoId_(); o.fecha = o.fecha || hoy_(); }
    if (o.texto) o.texto = String(o.texto).slice(0, 45000);   /* límite de una celda */
    upsert_('Adjuntos', [o]);
    return getTodo();
  });
}
function borrarAdjunto(id) {
  let fid = '';
  const r = conLock_(() => {
    const a = leer_(ss_(), 'Adjuntos').find(x => String(x.id) === String(id));
    if (a) fid = a.file_id;
    borrarIds_('Adjuntos', [id]);
    return getTodo();
  });
  if (fid) { try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) { } }
  return r;
}

/* ---------------- Gastos del día de la app Mi Casa ---------------- */
function leerCasa() {
  try {
    const sh = SpreadsheetApp.openById(cfg_('casa_id') || CASA_ID).getSheetByName('GastosDia');
    if (!sh || sh.getLastRow() < 2) return [];
    const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues(), h = v.shift();
    const tz = Session.getScriptTimeZone();
    return v.map(r => { const o = {}; h.forEach((k, i) => o[k] = r[i] instanceof Date ? Utilities.formatDate(r[i], tz, k === 'hora' ? 'HH:mm' : 'yyyy-MM-dd') : r[i]); return o; })
      .filter(o => o.id && !String(o.pasado || '').trim());
  } catch (e) { return { error: String(e.message || e) }; }
}
/** Crea los movimientos elegidos y marca esos gastos como pasados en Mi Casa. */
function traerCasa(movs) {
  return conLock_(() => {
    movs.forEach(m => { m.origen = 'casa'; m.creado = hoy_(); });
    upsert_('Movimientos', movs);
    const sh = SpreadsheetApp.openById(cfg_('casa_id') || CASA_ID).getSheetByName('GastosDia');
    const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], ci = h.indexOf('pasado');
    if (ci >= 0) {
      const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
      movs.forEach(m => { const i = ids.indexOf(String(m.casa_id)); if (i >= 0) sh.getRange(i + 2, ci + 1).setValue('Mis Cuentas ' + hoy_()); });
    }
    return getTodo();
  });
}

function guardarConfig(clave, valor) {
  return conLock_(() => {
    const sh = hoja_('Config'), v = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues() : [];
    let i = -1; v.forEach((r, j) => { if (r[0] === clave) i = j; });
    if (i >= 0) sh.getRange(i + 2, 2).setValue(valor); else sh.appendRow([clave, valor]);
    return getTodo();
  });
}

/* ---------------- Internos ---------------- */
function ss_() { return dbActivo_() ? dbLibro_() : SpreadsheetApp.getActive(); }   // 🗄️ con Supabase, la «hoja» es BaseDatos.gs
function hoja_(n) { return ss_().getSheetByName(n); }
function hoy_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function nuevoId_() { return 'x' + Utilities.getUuid().replace(/-/g, '').slice(0, 10); }
function num_(v) { const n = parseFloat(String(v === undefined || v === null ? '' : v).replace(',', '.')); return isNaN(n) ? 0 : n; }
function red_(n) { return Math.round(n * 100) / 100; }
/** «cuotas» = cuotas (meses) que quedan: la cuota es lo que falta repartido entre ellas. aportarMes la baja en 1. */
function quedan_(p) { return p.cuotas === '' || p.cuotas == null ? 12 : Math.max(1, Math.round(num_(p.cuotas))); }
function cuota_(p) {
  const total = num_(p.total), ap = num_(p.aportado);
  if (total <= 0 || ap >= total) return 0;
  return red_((total - ap) / quedan_(p));
}
function cfg_(k) { const c = leer_(ss_(), 'Config').find(x => x.clave === k); return c ? c.valor : ''; }
function conLock_(fn) { const l = dbLock_(); l.waitLock(25000); try { return fn(); } finally { l.releaseLock(); } }   // 🗄️ con Supabase: datos frescos al cogerlo y se guardan al soltarlo
function sumarMeses_(f, n) {
  const p = String(f).split('-'); const d = new Date(+p[0], +p[1] - 1 + n, +p[2] || 1);
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function leer_(ss, n) {
  const sh = ss.getSheetByName(n);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  const h = v.shift(), tz = Session.getScriptTimeZone();
  return v.filter(r => r.some(x => x !== '')).map(r => {
    const o = {};
    h.forEach((k, i) => { if (!k) return; let x = r[i]; if (x instanceof Date) x = Utilities.formatDate(x, tz, 'yyyy-MM-dd'); o[k] = x; });
    return o;
  });
}

/** Crea o actualiza varias filas de golpe (por id). Solo cambia los campos que vienen en cada objeto. */
function upsert_(n, objs) {
  if (!objs || !objs.length) return;
  const sh = hoja_(n), lc = sh.getLastColumn();
  const h = sh.getRange(1, 1, 1, lc).getValues()[0];
  const key = h[0];
  const lr = sh.getLastRow();
  const datos = lr > 1 ? sh.getRange(2, 1, lr - 1, lc).getValues() : [];
  const pos = {}; datos.forEach((r, i) => pos[String(r[0])] = i);
  const nuevas = [], tocadas = {};
  objs.forEach(o => {
    if (key === 'id' && !o.id) o.id = nuevoId_();
    const i = pos[String(o[key])];
    if (i !== undefined) {
      h.forEach((k, j) => { if (k && o.hasOwnProperty(k)) datos[i][j] = limpio_(o[k]); });
      tocadas[i] = 1;
    } else {
      const fila = h.map(k => o.hasOwnProperty(k) ? limpio_(o[k]) : '');
      pos[String(o[key])] = datos.length + nuevas.length; nuevas.push(fila);
    }
  });
  const ti = Object.keys(tocadas).map(Number);
  if (ti.length > 40) sh.getRange(2, 1, datos.length, lc).setValues(datos);
  else ti.forEach(i => sh.getRange(i + 2, 1, 1, lc).setValues([datos[i]]));
  if (nuevas.length) sh.getRange(lr + 1, 1, nuevas.length, lc).setValues(nuevas);
}
function limpio_(v) { return v === undefined || v === null ? '' : v; }

function borrarIds_(n, ids) {
  const set = {}; ids.forEach(i => set[String(i)] = 1);
  /* pocas filas: se borran solo esas (antes se reescribía la pestaña entera para quitar una) */
  if (ids.length && ids.length <= 10) {
    const sh = hoja_(n), lr = sh.getLastRow(); if (lr < 2) return;
    const col = sh.getRange(2, 1, lr - 1, 1).getValues();
    const filas = []; col.forEach((r, i) => { if (set[String(r[0])]) filas.push(i + 2); });
    filas.sort((a, b) => b - a).forEach(f => sh.deleteRow(f));
    return;
  }
  borrarDonde_(n, null, null, r => set[String(r[0])]);
}
function borrarDonde_(n, campo, valor, fn) {
  const sh = hoja_(n), lr = sh.getLastRow();
  if (lr < 2) return;
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const v = sh.getRange(2, 1, lr - 1, h.length).getValues();
  const c = campo ? h.indexOf(campo) : -1;
  const quedan = v.filter(r => !(fn ? fn(r) : String(r[c]) === String(valor)));
  if (quedan.length === v.length) return;
  sh.getRange(2, 1, lr - 1, h.length).clearContent();
  if (quedan.length) sh.getRange(2, 1, quedan.length, h.length).setValues(quedan);
}

function asegurar_() {
  const ss = ss_();
  migrar_(ss);
  Object.keys(HOJAS).forEach(n => {
    let sh = ss.getSheetByName(n);
    if (!sh) {
      sh = ss.insertSheet(n);
      sh.getRange(1, 1, 1, HOJAS[n].length).setValues([HOJAS[n]]).setFontWeight('bold');
      sh.setFrozenRows(1);
    } else {
      const lc = Math.max(1, sh.getLastColumn());
      const head = sh.getRange(1, 1, 1, lc).getValues()[0];
      HOJAS[n].forEach(c => { if (head.indexOf(c) < 0) sh.getRange(1, sh.getLastColumn() + 1).setValue(c).setFontWeight('bold'); });
    }
  });
  ['Hoja 1', 'Sheet1', 'Hoja1'].forEach(nm => { const h = ss.getSheetByName(nm); if (h && h.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(h); });
}

/* Cambios de versión: se aplican una sola vez */
function migrar_(ss) {
  const conf = ss.getSheetByName('Config'), cat = ss.getSheetByName('Categorias');
  if (!conf || !cat || cat.getLastRow() < 2) return;
  if (leer_(ss, 'Config').some(c => c.clave === 'mig_v2')) return;
  asegurarColumnas_(ss);
  /* Los donativos (Obra Social) cuentan para la Renta */
  const ob = leer_(ss, 'Categorias').filter(c => c.nombre === 'Obra Social').map(c => ({ id: c.id, renta: 'si' }));
  upsert_('Categorias', ob);
  conf.appendRow(['mig_v2', hoy_()]);
}
function asegurarColumnas_(ss) {
  Object.keys(HOJAS).forEach(n => {
    let sh = ss.getSheetByName(n);
    if (!sh) { sh = ss.insertSheet(n); sh.getRange(1, 1, 1, HOJAS[n].length).setValues([HOJAS[n]]).setFontWeight('bold'); sh.setFrozenRows(1); return; }
    const head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
    HOJAS[n].forEach(c => { if (head.indexOf(c) < 0) sh.getRange(1, sh.getLastColumn() + 1).setValue(c).setFontWeight('bold'); });
  });
}

/* ---------------- Datos iniciales (si la hoja está vacía) ---------------- */
function sembrar_() {
  const ss = ss_();
  if (leer_(ss, 'Categorias').length) return;
  const ing = [['Salario / Sueldo', '💼'], ['Freelance / Trabajo extra', '🛠️'], ['Inversiones / Rendimientos', '📈'], ['Alquileres', '🏘️'], ['Bolsa', '📊'], ['Agua María', '💧'], ['Devoluciones Ropa / Cuidado personal', '↩️'], ['Devoluciones Viajes', '↩️'], ['Provisiones', '🐷'], ['Otros ingresos', '➕']];
  const gas = [['Vivienda (alquiler/hipoteca)', '🏠'], ['Servicios (luz)', '💡'], ['Servicios (agua)', '🚰'], ['Servicios (internet)', '🌐'], ['Servicios (teléfono)', '📱'], ['Alimentación / Supermercado', '🛒'], ['Restaurantes / Comida fuera', '🍽️'], ['Transporte / Gasolina', '🚌'], ['Vehiculos (gasolina)', '⛽'], ['Vehiculos (taller)', '🔧'], ['Vehiculos', '🚗'], ['Seguros', '🛡️'], ['Médico / Farmacia', '💊'], ['Salud / Deporte', '🚵'], ['Educación / Formación', '🎓'], ['Entretenimiento / Ocio', '🎬'], ['Viajes', '✈️'], ['Ropa / Cuidado personal', '👕'], ['Suscripciones (streaming, gym, etc.)', '🔁'], ['Hogar / Mantenimiento', '🧰'], ['Gastos Casa Era', '🏡'], ['Mascotas', '🐶'], ['Gallinas', '🐔'], ['Regalos', '🎁'], ['Obra Social', '❤️'], ['Impuestos', '🏛️'], ['Deudas / Préstamos', '💳'], ['Provisiones', '🐷'], ['Fondo emergencia', '🛡️'], ['Ahorro / Inversión', '💰'], ['Otros gastos', '📦']];
  const cats = [];
  ing.forEach((c, i) => cats.push({ id: 'ci' + i, nombre: c[0], tipo: 'Ingreso', icono: c[1], presupuesto: '', orden: i + 1 }));
  gas.forEach((c, i) => cats.push({ id: 'cg' + i, nombre: c[0], tipo: 'Gasto', icono: c[1], presupuesto: '', orden: i + 1 }));
  cats.forEach(c => { if (c.nombre === 'Obra Social') c.renta = 'si'; });
  upsert_('Categorias', cats);
  if (!leer_(ss, 'Cuentas').length) upsert_('Cuentas', [{ id: 'ing', nombre: 'ING', icono: '🟠', orden: 1 }, { id: 'cajamar', nombre: 'Cajamar', icono: '🟢', orden: 2 }, { id: 'efectivo', nombre: 'Efectivo', icono: '💶', orden: 3 }]);
  if (!leer_(ss, 'Personas').length) upsert_('Personas', [{ id: 'p0', nombre: 'Familia', alias: '', orden: 0 }, { id: 'p1', nombre: 'Juan Diego', alias: 'juan diego', orden: 1 }, { id: 'p2', nombre: 'Toñi', alias: 'toñi, tonia, antonia', orden: 2 }, { id: 'p3', nombre: 'Alba', alias: 'alba', orden: 3 }, { id: 'p4', nombre: 'Sofía', alias: 'sofia, sofi', orden: 4 }]);
  if (!cfg_('titulares')) hoja_('Config').appendRow(['titulares', 'JUAN DIEGO SANCHEZ GINER']);
  if (!cfg_('mig_v2')) hoja_('Config').appendRow(['mig_v2', hoy_()]);
}

/**
 * 🗄️ BaseDatos.gs — Mis Cuentas leyendo y escribiendo en Supabase en vez de en la hoja.
 *
 * Cómo funciona: este archivo «se hace pasar por la hoja». El resto del código (Code.gs) sigue igual:
 * pide la pestaña «Movimientos», lee sus filas, cambia celdas, añade o borra filas… Pero cuando está activado,
 * esas pestañas no son las de la hoja de Google sino una copia en memoria que se carga de Supabase (todas a la vez)
 * y, al soltar el bloqueo o al terminar la llamada, se guarda en Supabase (solo las filas que han cambiado).
 *
 * Activar / desactivar: Propiedades del script ›  USAR_SUPABASE = si   (cualquier otro valor o vacío = la hoja de siempre)
 * Necesita también:      SUPABASE_URL  y  SUPABASE_KEY (la clave secreta).
 *
 * La hoja de Mi Casa (gastos del día) y los extractos del banco siguen siendo hojas de Google: esto no los toca.
 */

/* Qué tabla es cada pestaña, cuál es su clave y qué columnas son números (las demás son texto; las fechas, texto aaaa-mm-dd) */
const DB_DEF_ = {
  Movimientos: { tabla: 'cuentas_movimientos', pk: 'id', grupo: 'M', tipos: { importe: 'num', saldo: 'num' },
    cols: ['id','fecha','importe','tipo','categoria','concepto','cuenta','quien','notas','origen','ref','provision_id','creado','saldo','renta','pago','banco','pagado_a'] },
  Categorias: { tabla: 'cuentas_categorias', pk: 'id', grupo: 'M', tipos: { presupuesto: 'num', orden: 'num' },
    cols: ['id','nombre','tipo','icono','presupuesto','orden','renta'] },
  Cuentas: { tabla: 'cuentas_cuentas', pk: 'id', grupo: 'M', tipos: { orden: 'num' },
    cols: ['id','nombre','icono','orden','guarda'] },
  Personas: { tabla: 'cuentas_personas', pk: 'id', grupo: 'M', tipos: { orden: 'num' },
    cols: ['id','nombre','alias','orden'] },
  Reglas: { tabla: 'cuentas_reglas', pk: 'id', grupo: 'M', tipos: {  },
    cols: ['id','clave','categoria','quien','tipo','creado'] },
  Provisiones: { tabla: 'cuentas_provisiones', pk: 'id', grupo: 'M', tipos: { total: 'num', cuotas: 'num', aportado: 'num', pagado: 'num', orden: 'num' },
    cols: ['id','concepto','total','cuotas','aportado','pagado','vencimiento','estado','categoria','notas','orden','creado','clave'] },
  ProvMovs: { tabla: 'cuentas_provmovs', pk: 'id', grupo: 'M', tipos: { importe: 'num' },
    cols: ['id','provision_id','fecha','tipo','importe','movimiento_id','notas'] },
  Fondos: { tabla: 'cuentas_fondos', pk: 'id', grupo: 'M', tipos: { importe: 'num' },
    cols: ['id','fondo','fecha','concepto','importe','notas','movimiento_id'] },
  Suscripciones: { tabla: 'cuentas_suscripciones', pk: 'id', grupo: 'M', tipos: { precio: 'num', precio_nuevo: 'num' },
    cols: ['id','servicio','categoria','precio','frecuencia','estado','fecha_alta','fecha_baja','proximo_vto','cuenta','quien','notas','clave','tipo','paga','accion','precio_nuevo','precio_desde'] },
  Saldos: { tabla: 'cuentas_saldos', pk: 'id', grupo: 'M', tipos: { saldo: 'num' },
    cols: ['id','cuenta','fecha','saldo','origen'] },
  Adjuntos: { tabla: 'cuentas_adjuntos', pk: 'id', grupo: 'M', tipos: { tamano: 'num' },
    cols: ['id','hoja','ref_id','tipo','nombre','url','file_id','mime','tamano','texto','fecha','notas'] },
  Config: { tabla: 'cuentas_config', pk: 'clave', grupo: 'M', tipos: {  },
    cols: ['clave','valor'] }
};
function dbCab_(n) { return (DB_DEF_[n].cols || []).slice(); }
function dbGrupo_(g) { return Object.keys(DB_DEF_).filter(k => DB_DEF_[k].grupo === g); }
function dbNombre_(k) { return k; }
const DB_TZ_ = 'Europe/Madrid';
let DB_ = {};            // pestañas cargadas en esta ejecución: { nombre: { cab, rows, ids, orig } }
let DB_ON_ = null;
const DB_PROP_ = 'USAR_SUPABASE';

/* ¿Está activado Supabase? (se mira una vez por ejecución) */
function dbActivo_() {
  if (DB_ON_ === null) {
    try { DB_ON_ = String(PropertiesService.getScriptProperties().getProperty(DB_PROP_) || '').trim().toLowerCase() === 'si'; }
    catch (e) { DB_ON_ = false; }
  }
  return DB_ON_;
}

/* ---------- conexión ---------- */
function dbConf_() {
  const p = PropertiesService.getScriptProperties();
  const url = String(p.getProperty('SUPABASE_URL') || '').trim().replace(/\/+$/, '');
  const key = String(p.getProperty('SUPABASE_KEY') || '').trim();
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/i.test(url) || !key) throw new Error('Supabase no está configurado: faltan SUPABASE_URL o SUPABASE_KEY en Propiedades del script');
  return { url: url, key: key };
}
function dbPet_(metodo, ruta, cuerpo, extra) {
  const c = dbConf_();
  const h = { apikey: c.key };
  if (/^eyJ/.test(c.key)) h.Authorization = 'Bearer ' + c.key;
  Object.assign(h, extra || {});
  const o = { url: c.url + '/rest/v1/' + ruta, method: metodo, muteHttpExceptions: true, headers: h };
  if (cuerpo !== undefined) { o.contentType = 'application/json'; o.payload = JSON.stringify(cuerpo); }
  return o;
}
function dbComprueba_(r, que) {
  const code = r.getResponseCode();
  if (code >= 300) throw new Error('Base de datos (' + que + '): ' + code + ' ' + r.getContentText().slice(0, 300));
  return r;
}

/* ---------- de la base de datos a «celdas» (como las devolvería la hoja) y al revés ---------- */
function dbACelda_(v, tipo) {
  if (v === null || v === undefined) return tipo === 'activo' ? 'si' : '';
  switch (tipo) {
    case 'etiq': case 'mails': return Array.isArray(v) ? v.join(', ') : String(v);
    case 'ids': return Array.isArray(v) ? v.join(',') : String(v);
    case 'bool': return v ? 'si' : '';
    case 'activo': return v ? 'si' : 'no';
    case 'ts': return String(v).replace(' ', 'T').slice(0, 19);
    case 'ts_': return String(v).replace('T', ' ').slice(0, 19);
    case 'date': return String(v).slice(0, 10);
    case 'int': case 'num': return typeof v === 'number' ? v : Number(v);
    default: return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}
function dbFecha_(s) {
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return s;
}
function dbABase_(v, tipo) {
  const vacio = v === '' || v === null || v === undefined;
  const esFecha = Object.prototype.toString.call(v) === '[object Date]';
  switch (tipo) {
    case 'etiq': return vacio ? [] : String(v).split(',').map(x => x.trim().replace(/^#/, '')).filter(Boolean);
    case 'mails': return vacio ? [] : String(v).split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    case 'ids': return vacio ? [] : String(v).split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
    case 'bool': return vacio ? false : /^(si|sí|1|true|x|yes)$/i.test(String(v).trim());
    case 'activo': return vacio ? true : !/^(no|n|0|false|baja)$/i.test(String(v).trim());
    case 'mail': return vacio ? null : (String(v).toLowerCase().trim() || null);
    case 'int': case 'num': {
      if (vacio) return null;
      const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
      return isNaN(n) ? null : (tipo === 'int' ? Math.round(n) : n);
    }
    case 'date': {
      if (vacio) return null;
      const s = esFecha ? Utilities.formatDate(v, DB_TZ_, 'yyyy-MM-dd') : dbFecha_(v);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
    }
    case 'ts': case 'ts_': {
      if (vacio) return null;
      let s = esFecha ? Utilities.formatDate(v, DB_TZ_, 'yyyy-MM-dd HH:mm:ss') : String(v).trim().replace('T', ' ');
      const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(.*)$/);
      if (m) s = (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) + m[4];
      return /^\d{4}-\d{2}-\d{2}( \d{1,2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(s) ? s : null;
    }
    default:
      if (vacio) return null;
      if (esFecha) return Utilities.formatDate(v, DB_TZ_, 'yyyy-MM-dd');   // como la ve la app al leer la hoja
      if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1) === '' ? null : v.slice(1);   // ' delante = «texto tal cual» en la hoja
      return String(v);
  }
}
/* Una fila de «celdas» → objeto para la base de datos (null si la fila está vacía o le falta la clave) */
function dbFilaABase_(nombre, cab, fila) {
  const def = DB_DEF_[nombre], o = {};
  let algo = false;
  cab.forEach((c, i) => { const v = fila[i]; if (v !== '' && v !== null && v !== undefined) algo = true; o[c] = dbABase_(v, def.tipos[c] || 'text'); });
  if (!algo) return null;
  if (def.pk) {
    if (o[def.pk] === null || String(o[def.pk]).trim() === '') return null;
    if (!def.tipos[def.pk]) o[def.pk] = String(o[def.pk]).trim();
  }
  return o;
}

/* ---------- cargar ---------- */
function dbPeticionesCarga_(nombre, desde) {
  const def = DB_DEF_[nombre];
  return dbPet_('GET', def.tabla + '?select=*&order=pos.asc', undefined, { 'Range-Unit': 'items', Range: desde + '-' + (desde + 999) });
}
function dbMeter_(nombre, filasBase) {
  const def = DB_DEF_[nombre], cab = dbCab_(nombre);
  const st = { cab: cab, rows: [], ids: [], orig: {} };
  (filasBase || []).forEach(r => {
    const fila = cab.map(c => dbACelda_(r[c], def.tipos[c] || 'text'));
    st.rows.push(fila);
    const k = def.pk ? String(r[def.pk]) : String(r.id);
    st.ids.push(def.pk ? null : r.id);
    const o = dbFilaABase_(nombre, cab, fila);
    if (o) st.orig[k] = JSON.stringify(o);
  });
  DB_[nombre] = st;
}
/* Trae de Supabase las pestañas que falten (todas a la vez, en paralelo) */
function dbCarga_(nombres) {
  const faltan = nombres.filter(n => !DB_[n] && DB_DEF_[n]);
  if (!faltan.length) return;
  const locales = faltan.filter(n => !DB_DEF_[n].tabla);
  locales.forEach(n => { DB_[n] = { cab: dbCab_(n), rows: [], ids: [], orig: {}, local: true }; });
  let pend = faltan.filter(n => DB_DEF_[n].tabla).map(n => ({ n: n, desde: 0, filas: [] }));
  while (pend.length) {
    const rs = UrlFetchApp.fetchAll(pend.map(p => dbPeticionesCarga_(p.n, p.desde)));
    const sigue = [];
    rs.forEach((r, i) => {
      const p = pend[i];
      dbComprueba_(r, 'leer ' + p.n);
      const L = JSON.parse(r.getContentText() || '[]');
      p.filas = p.filas.concat(L);
      if (L.length === 1000) { p.desde += 1000; sigue.push(p); } else dbMeter_(p.n, p.filas);
    });
    pend = sigue;
  }
}
function dbStore_(nombre) {
  if (!DB_[nombre] && DB_DEF_[nombre]) dbCarga_(dbGrupo_(DB_DEF_[nombre].grupo));   // se cargan todas a la vez (la app las lee siempre todas)
  if (!DB_[nombre]) throw new Error('No conozco la pestaña «' + nombre + '»');
  return DB_[nombre];
}
/* Olvida lo cargado (la siguiente lectura vuelve a traerlo fresco de Supabase). Antes guarda lo pendiente. */
function dbRecargar_() { if (!dbActivo_()) return; dbFlush_(); DB_ = {}; }

/* ---------- guardar: solo lo que ha cambiado ---------- */
function dbFlush_() {
  if (!dbActivo_()) return;
  Object.keys(DB_).forEach(nombre => {
    const st = DB_[nombre], def = DB_DEF_[nombre];
    if (!st || st.local || !def.tabla) return;
    const ahora = {}, upserts = [], inserts = [], insertIdx = [];
    const vistos = {};
    st.rows.forEach((fila, i) => {
      const o = dbFilaABase_(nombre, st.cab, fila);
      if (!o) return;
      if (def.pk) {
        const k = o[def.pk];
        if (vistos[k]) return;            // clave repetida: vale la primera (como hace la app)
        vistos[k] = 1;
        const ser = JSON.stringify(o);
        ahora[k] = ser;
        if (st.orig[k] !== ser) upserts.push(o);
      } else {
        const id = st.ids[i];
        if (id !== null && id !== undefined && id !== '') {
          const k = String(id);
          if (vistos[k]) { inserts.push(o); insertIdx.push(i); return; }
          vistos[k] = 1;
          const ser = JSON.stringify(o);
          ahora[k] = ser;
          if (st.orig[k] !== ser) upserts.push(Object.assign({ id: id }, o));
        } else { inserts.push(o); insertIdx.push(i); }
      }
    });
    const borrar = Object.keys(st.orig).filter(k => ahora[k] === undefined);
    const pk = def.pk || 'id';
    for (let i = 0; i < upserts.length; i += 500) {
      const p = dbPet_('POST', def.tabla + '?on_conflict=' + pk, upserts.slice(i, i + 500), { Prefer: 'resolution=merge-duplicates,return=minimal' });
      dbComprueba_(UrlFetchApp.fetch(p.url, p), 'guardar ' + nombre);
    }
    if (inserts.length) {
      const p = dbPet_('POST', def.tabla, inserts, { Prefer: 'return=representation' });
      const r = dbComprueba_(UrlFetchApp.fetch(p.url, p), 'añadir ' + nombre);
      const vuelta = JSON.parse(r.getContentText() || '[]');
      vuelta.forEach((row, j) => { const i = insertIdx[j]; st.ids[i] = row.id; const o = dbFilaABase_(nombre, st.cab, st.rows[i]); if (o) ahora[String(row.id)] = JSON.stringify(o); });
    }
    for (let i = 0; i < borrar.length; i += 50) {
      const trozo = borrar.slice(i, i + 50);
      const lista = def.pk ? trozo.map(v => '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(',') : trozo.join(',');
      const p = dbPet_('DELETE', def.tabla + '?' + pk + '=in.' + encodeURIComponent('(' + lista + ')'), undefined, { Prefer: 'return=minimal' });
      dbComprueba_(UrlFetchApp.fetch(p.url, p), 'borrar ' + nombre);
    }
    st.orig = ahora;
  });
}

/* Lo que se escribe en una celda, como lo guardaría la hoja: un ' delante significa «texto tal cual» y no se guarda */
function dbEscrito_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1);
  return v;
}
/* ---------- la «pestaña» y sus «rangos» (lo justo que usa Code.gs) ---------- */
function dbUltima_(st) { let n = st.rows.length; while (n > 0 && st.rows[n - 1].every(v => v === '' || v === null || v === undefined)) n--; return n; }
function dbHoja_(nombre) {
  const S = () => dbStore_(nombre);
  const cambia = () => { if (typeof invalidaHoja_ === 'function') invalidaHoja_(nombre); };
  const asegura = (fila) => { const st = S(); while (st.rows.length < fila - 1) { st.rows.push(st.cab.map(() => '')); st.ids.push(null); } };
  const hoja = {
    __db: true,
    getName: () => dbNombre_(nombre),
    getLastRow: () => dbUltima_(S()) + 1,
    getLastColumn: () => S().cab.length,
    getMaxRows: () => S().rows.length + 1000,
    getMaxColumns: () => S().cab.length,
    getDataRange: () => dbRango_(hoja, nombre, 1, 1, dbUltima_(S()) + 1, S().cab.length, cambia, asegura),
    getRange: (f, c, nf, nc) => {
      if (typeof f === 'string') return dbRango_(hoja, nombre, 1, 1, 1, 1, cambia, asegura);   // notación A1: solo se usa para formatos
      return dbRango_(hoja, nombre, f, c, nf || 1, nc || 1, cambia, asegura);
    },
    appendRow: (vals) => { const st = S(), n = dbUltima_(st); asegura(n + 2); st.rows[n] = st.cab.map((_, i) => dbEscrito_(vals[i])); st.ids[n] = null; cambia(); return hoja; },
    deleteRow: (f) => { const st = S(); if (f >= 2) { st.rows.splice(f - 2, 1); st.ids.splice(f - 2, 1); } cambia(); return hoja; },
    deleteRows: (f, n) => { const st = S(); if (f >= 2) { st.rows.splice(f - 2, n); st.ids.splice(f - 2, n); } cambia(); return hoja; },
    setFrozenRows: () => hoja, insertColumnsAfter: () => hoja, setTabColor: () => hoja
  };
  return hoja;
}
function dbRango_(hoja, nombre, f, c, nf, nc, cambia, asegura) {
  const S = () => dbStore_(nombre);
  const celda = (r, k) => {
    const st = S();
    if (r === 1) return st.cab[k - 1] === undefined ? '' : st.cab[k - 1];
    const fila = st.rows[r - 2];
    return fila && fila[k - 1] !== undefined ? fila[k - 1] : '';
  };
  const pon = (r, k, v) => {
    if (r < 2) return;                       // la cabecera no se toca
    const st = S();
    if (k > st.cab.length) return;           // columnas que la base de datos no tiene
    asegura(r);
    st.rows[r - 2][k - 1] = dbEscrito_(v);
  };
  const rango = {
    getValues: () => { const out = []; for (let i = 0; i < nf; i++) { const fila = []; for (let j = 0; j < nc; j++) fila.push(celda(f + i, c + j)); out.push(fila); } return out; },
    getValue: () => celda(f, c),
    setValues: (vals) => { vals.forEach((fila, i) => fila.forEach((v, j) => pon(f + i, c + j, v))); cambia(); return rango; },
    setValue: (v) => { for (let i = 0; i < nf; i++) for (let j = 0; j < nc; j++) pon(f + i, c + j, v); cambia(); return rango; },
    clearContent: () => { for (let i = 0; i < nf; i++) for (let j = 0; j < nc; j++) if (f + i >= 2 && f + i - 2 < S().rows.length) pon(f + i, c + j, ''); cambia(); return rango; },
    getRow: () => f, getColumn: () => c, getNumRows: () => nf, getNumColumns: () => nc
  };
  // formatos, colores, negritas…: no significan nada en la base de datos
  return new Proxy(rango, { get(t, k) { if (k in t) return t[k]; return function () { return rango; }; } });
}

/* ▶ Ejecutar a mano para comprobar: carga todo de Supabase y dice cuántas filas hay de cada cosa */
function probarBaseDatos() {
  if (!dbActivo_()) { console.log('USAR_SUPABASE no está en «si»: la app usa la hoja'); return; }
  const t0 = Date.now();
  const todas = Object.keys(DB_DEF_).filter(k => DB_DEF_[k].tabla);
  dbCarga_(todas);
  const txt = '🗄️ Supabase cargado en ' + (Date.now() - t0) + ' ms\n' + todas.map(n => '  ' + n + ': ' + dbUltima_(DB_[n]) + ' filas').join('\n');
  console.log(txt);
  return txt;
}


/* ---------- el «libro» (la hoja entera) ---------- */
let DB_LIBRO_ = null;
function dbLibro_() {
  if (DB_LIBRO_) return DB_LIBRO_;
  const keys = Object.keys(DB_DEF_);
  const libro = {
    __db: true,
    getId: () => SpreadsheetApp.getActive().getId(),   // la hoja de verdad: para encontrar sus carpetas de Drive
    getName: () => 'Mis Cuentas',
    getSheetByName: n => keys.indexOf(n) >= 0 ? dbHoja_(n) : null,
    getSheets: () => { dbCarga_(keys); return keys.map(k => dbHoja_(k)); },
    insertSheet: n => { const h = libro.getSheetByName(n); if (h) return h; throw new Error('La pestaña «' + n + '» no existe en Supabase: hay que crear su tabla'); },
    deleteSheet: () => null
  };
  return (DB_LIBRO_ = libro);
}

/* Bloqueo que, con Supabase, trae los datos frescos al cogerlo y guarda los cambios al soltarlo */
function dbLock_() {
  const l = LockService.getScriptLock();
  if (!dbActivo_()) return l;
  return {
    waitLock: ms => { l.waitLock(ms); dbRecargar_(); },
    tryLock: ms => { const ok = l.tryLock(ms); if (ok) dbRecargar_(); return ok; },
    hasLock: () => l.hasLock(),
    releaseLock: () => { try { dbFlush_(); } finally { l.releaseLock(); } }
  };
}

/* ===================== Cambios para la web (sustituyen a las funciones de arriba) ===================== */

/* ---------- Las «pestañas» ya existen en Supabase: no hay que crearlas ---------- */
function asegurar_() {}

/* ---------- Base de datos: copia en memoria que se guarda en Supabase ---------- */
function dbActivo_() { return true; }
function dbRecargar_() {}                     // la copia en memoria se mantiene al día sola (tiempo real)
function dbCarga_(nombres) { nombres.forEach(function (n) { dbStore_(n); }); }
function dbStore_(nombre) {
  if (!DB_[nombre]) {
    var def = DB_DEF_[nombre];
    if (!def) throw new Error('No conozco la pestaña «' + nombre + '»');
    if (RAW_[nombre]) { dbMeter_(nombre, RAW_[nombre]); delete RAW_[nombre]; }
    else throw new Error('FALTA:' + nombre);
  }
  return DB_[nombre];
}
/* Prepara (sin enviar todavía) lo que ha cambiado: filas nuevas o cambiadas y filas borradas */
function dbFlush_() {
  Object.keys(DB_).forEach(function (nombre) {
    var st = DB_[nombre], def = DB_DEF_[nombre];
    if (!st || !def || !def.tabla) return;
    var pk = def.pk, ahora = {}, upserts = [], vistos = {};
    st.rows.forEach(function (fila) {
      var o = dbFilaABase_(nombre, st.cab, fila);
      if (!o) return;
      var k = String(o[pk]);
      if (vistos[k]) return;
      vistos[k] = 1;
      var ser = JSON.stringify(o);
      ahora[k] = ser;
      if (st.orig[k] !== ser) upserts.push(o);
    });
    var borrar = Object.keys(st.orig).filter(function (k) { return ahora[k] === undefined; });
    if (upserts.length) SALIDA_.push({ tabla: def.tabla, tipo: 'upsert', pk: pk, filas: upserts });
    if (borrar.length) SALIDA_.push({ tabla: def.tabla, tipo: 'borrar', pk: pk, claves: borrar, texto: !def.tipos[pk] });
    st.orig = ahora;
  });
}
/* Bloqueo: en la web las operaciones ya van en fila, una detrás de otra */
function dbLock_() { return { waitLock: function () {}, tryLock: function () { return true; }, hasLock: function () { return true; }, releaseLock: function () {} }; }

/* ---------- getTodo: todo de una vez ---------- */
function getTodo() {
  var ss = ss_(), D = {};
  Object.keys(HOJAS).forEach(function (n) { D[n] = leer_(ss, n); });
  D.hoy = hoy_();
  D.carpeta = { url: CONF.carpeta, auto: true, web: true };
  return D;
}

/* ---------- 📂 Carpeta de extractos: la sigue revisando la app de Google cada mañana ---------- */
function revisarCarpeta() { throw new Error('La carpeta de extractos está en Drive y desde esta web no se puede leer: se importa sola cada mañana (a las 6). Si tienes prisa, importa el archivo aquí con «Importar extracto».'); }
function autoCarpeta() { throw new Error('La importación automática de la carpeta se activa o desactiva desde la app de Google (Apps Script).'); }
function crearCarpeta() { return getTodo(); }

/* ---------- Gastos del día de Mi Casa: ya no existen (ahora van directos a Mis Cuentas) ---------- */
function leerCasa() { return []; }
function traerCasa() { throw new Error('Los gastos del día ya no se apuntan en Mi Casa: van directos a Mis Cuentas.'); }

/* ---------- 📎 Adjuntos: van a Supabase Storage (cajón privado «adjuntos», carpeta cuentas/) ----------
   La dirección guardada es la de esta web con ?adj=… : al abrirla, la web pide un enlace temporal y abre el archivo. */
var BUCKET_ADJ_ = 'adjuntos';
function nombreSeguro_(n) {
  n = String(n || 'archivo').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return (n || 'archivo').slice(-80);
}
function bytes_(base64) {
  var bin = atob(String(base64 || '')), n = bin.length, u8 = new Uint8Array(n);
  for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
function subirAdjunto(o, b64) {
  var u8 = bytes_(b64), mime = o.mime || 'application/octet-stream';
  if (u8.length > 25 * 1024 * 1024) throw new Error('El archivo pasa de 25 MB');
  var nombre = String(o.nombre || ('Adjunto ' + hoy_())).slice(0, 120);
  var ruta = 'cuentas/' + String(o.ref_id || 'suelto').replace(/[^A-Za-z0-9_-]/g, '_') + '/' + Date.now().toString(36) + '-' + nombreSeguro_(nombre);
  return SB.storage.from(BUCKET_ADJ_).upload(ruta, new Blob([u8], { type: mime }), { contentType: mime, upsert: false }).then(function (r) {
    if (r && r.error) throw new Error('No se ha podido subir: ' + r.error.message);
    upsert_('Adjuntos', [{ id: nuevoId_(), hoja: o.hoja, ref_id: o.ref_id, tipo: o.tipo || 'archivo', nombre: nombre, url: CONF.appUrl + '?adj=' + encodeURIComponent(ruta),
      file_id: 'sb:' + ruta, mime: mime, tamano: u8.length, fecha: hoy_(), notas: o.notas || '' }]);
    return getTodo();
  });
}

/* ---------- Cargar de Supabase ---------- */
function token_() {
  return SB.auth.getSession().then(function (r) {
    var s = r && r.data && r.data.session;
    if (!s) throw new Error('Se ha cerrado la sesión: vuelve a entrar');
    return s.access_token;
  });
}
function rest_(metodo, ruta, cuerpo, extra) {
  return token_().then(function (tk) {
    var h = Object.assign({ apikey: CONF.key, Authorization: 'Bearer ' + tk }, extra || {});
    var o = { method: metodo, headers: h };
    if (cuerpo !== undefined) { h['Content-Type'] = 'application/json'; o.body = JSON.stringify(cuerpo); }
    return fetch(CONF.url + '/rest/v1/' + ruta, o);
  }).then(function (r) {
    if (r.status >= 300) return r.text().then(function (t) { throw new Error('Base de datos ' + r.status + ': ' + t.slice(0, 300)); });
    return r.status === 204 ? '' : r.text();
  });
}
function bajarTabla_(nombre) {
  var def = DB_DEF_[nombre], kc = 'mc_filas_' + def.tabla, prev = 0;
  try { prev = Number(localStorage.getItem(kc)) || 0; } catch (e) {}
  function trozo(desde) {
    return rest_('GET', def.tabla + '?select=*&order=pos.asc', undefined, { 'Range-Unit': 'items', Range: desde + '-' + (desde + 999) }).then(function (t) { return JSON.parse(t || '[]'); });
  }
  function resto(desde, acum) { return trozo(desde).then(function (L) { acum = acum.concat(L); return L.length === 1000 ? resto(desde + 1000, acum) : acum; }); }
  var n = Math.max(1, Math.ceil((prev + 1) / 1000)), ps = [];
  for (var i = 0; i < n; i++) ps.push(trozo(i * 1000));
  return Promise.all(ps).then(function (partes) {
    var filas = [].concat.apply([], partes), ult = partes[partes.length - 1];
    return ult.length === 1000 ? resto(n * 1000, filas) : filas;
  }).then(function (L) {
    try { localStorage.setItem(kc, String(L.length)); } catch (e) {}
    RAW_[nombre] = L; delete DB_[nombre];
  });
}
var TODAS_ = Object.keys(DB_DEF_).filter(function (n) { return DB_DEF_[n].tabla; });
function cargar_(fresco) {
  var faltan = TODAS_.filter(function (n) { return fresco || (!DB_[n] && !RAW_[n]); });
  return Promise.all(faltan.map(bajarTabla_));
}
function recargarTodo_() { DB_ = {}; RAW_ = {}; SALIDA_ = []; TRABAJOS_ = []; VIEJO_ = false; DB_LIBRO_ = null; return cargar_(true); }

/* ---------- Guardar en Supabase lo preparado por dbFlush_ ---------- */
function enviar_() {
  var lista = SALIDA_; SALIDA_ = [];
  var p = Promise.resolve();
  lista.forEach(function (x) {
    if (x.tipo === 'upsert') {
      for (var i = 0; i < x.filas.length; i += 500) (function (trozo) {
        p = p.then(function () { return rest_('POST', x.tabla + '?on_conflict=' + x.pk, trozo, { Prefer: 'resolution=merge-duplicates,return=minimal' }); });
      })(x.filas.slice(i, i + 500));
    } else {
      for (var j = 0; j < x.claves.length; j += 50) (function (trozo) {
        var l = x.texto ? trozo.map(function (v) { return '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }).join(',') : trozo.join(',');
        p = p.then(function () { return rest_('DELETE', x.tabla + '?' + x.pk + '=in.' + encodeURIComponent('(' + l + ')'), undefined, { Prefer: 'return=minimal' }); });
      })(x.claves.slice(j, j + 50));
    }
  });
  return p;
}

/* ---------- Las funciones que llama la página ---------- */
var API_ = {};
['getTodo', 'guardar', 'guardarVarios', 'borrar', 'borrarVarios', 'importarMovs', 'revisarCarpeta', 'autoCarpeta', 'crearCarpeta',
 'aportarMes', 'deshacerAporte', 'movProvision', 'movFondo', 'pagarSuscripcion', 'subirAdjunto', 'guardarAdjunto', 'borrarAdjunto',
 'leerCasa', 'traerCasa', 'guardarConfig'].forEach(function (fn) { API_[fn] = eval(fn); });

var COLA_ = Promise.resolve();
function enFila_(f) { var p = COLA_.then(f); COLA_ = p.catch(function () {}); return p; }

function ejecutar_(fn, args, reintento) {
  var f = API_[fn];
  if (!f) return Promise.reject(new Error('La web no sabe hacer «' + fn + '»'));
  var antes = VIEJO_ ? recargarTodo_() : Promise.resolve();
  return antes.then(function () { return cargar_(false); }).then(function () {
    var r, error = null;
    TRABAJOS_ = [];
    try { r = f.apply(null, args); } catch (e) { error = e; }
    if (error && /^FALTA:/.test(error.message) && !reintento) { SALIDA_ = []; TRABAJOS_ = []; VIEJO_ = true; return ejecutar_(fn, args, true); }
    var asincrono = r && typeof r.then === 'function';
    return (asincrono ? r : Promise.resolve(r)).then(function (x) { r = x; }, function (e) { error = error || e; }).then(function () {
      try { dbFlush_(); } catch (e) {}
      var borrarArch = TRABAJOS_; TRABAJOS_ = [];
      return enviar_().then(function () {
        if (borrarArch.length) SB.storage.from(BUCKET_ADJ_).remove(borrarArch).then(function () {}, function () {});
        if (error) throw error;
        return r;
      }, function (e) {
        VIEJO_ = true;
        throw new Error('No se ha podido guardar: ' + (e && e.message ? e.message : e));
      });
    });
  });
}

/* ---------- Tiempo real: lo que cambia fuera (Claude, la importación de cada mañana, el móvil) entra solo ---------- */
var TABLA_A_HOJA_ = {};
TODAS_.forEach(function (n) { TABLA_A_HOJA_[DB_DEF_[n].tabla] = n; });
function aplicarCambio_(tabla, ev) {
  var nombre = TABLA_A_HOJA_[tabla]; if (!nombre) return false;
  var st = DB_[nombre];
  if (!st) { if (RAW_[nombre]) { dbStore_(nombre); st = DB_[nombre]; } else return false; }
  var def = DB_DEF_[nombre], pk = def.pk, c = st.cab.indexOf(pk);
  var busca = function (k) { for (var i = 0; i < st.rows.length; i++) if (String(st.rows[i][c]).trim() === k) return i; return -1; };
  if (ev.eventType === 'DELETE') {
    var kd = String((ev.old || {})[pk]); var id = busca(kd);
    if (id < 0) return false;
    st.rows.splice(id, 1); st.ids.splice(id, 1); delete st.orig[kd]; return true;
  }
  var row = ev.new || {};
  var fila = st.cab.map(function (col) { return dbACelda_(row[col], def.tipos[col] || 'text'); });
  var o = dbFilaABase_(nombre, st.cab, fila); if (!o) return false;
  var k = String(o[pk]), ser = JSON.stringify(o);
  if (st.orig[k] === ser) return false;
  var i = busca(k);
  if (i >= 0) st.rows[i] = fila; else { st.rows.push(fila); st.ids.push(null); }
  st.orig[k] = ser;
  return true;
}
var CAMBIO_T_ = null;
function escuchar_() {
  var canal = SB.channel('mis-cuentas');
  Object.keys(TABLA_A_HOJA_).forEach(function (t) {
    canal.on('postgres_changes', { event: '*', schema: 'public', table: t }, function (ev) {
      enFila_(function () {
        if (aplicarCambio_(t, ev) && AL_CAMBIAR_) { clearTimeout(CAMBIO_T_); CAMBIO_T_ = setTimeout(AL_CAMBIAR_, 400); }
      });
    });
  });
  canal.subscribe(function (estado) { if (estado === 'CHANNEL_ERROR' || estado === 'TIMED_OUT') VIEJO_ = true; });
}

return {
  iniciar: function (conf, sb, alCambiar) { Object.assign(CONF, conf); SB = sb; AL_CAMBIAR_ = alCambiar; VIEJO_ = true; escuchar_(); },
  llamar: function (fn, args) { return enFila_(function () { return ejecutar_(fn, args || [], false); }); },
  viejo: function () { VIEJO_ = true; },
  pendiente: function () { return SALIDA_.length; }
};
})();
