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
