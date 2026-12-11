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
