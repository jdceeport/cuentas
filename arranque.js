// ===================== 🔐 Mis Cuentas (nivel 2): entrar con Google y hablar directamente con Supabase =====================
var SB_URL = 'https://dpfmkwdoyoqyiiuvbubk.supabase.co';
var SB_KEY = 'sb_publishable_PXryF7wUWI9ppgXf6J8GCA_9AecWnkW';   // clave pública: está pensada para ir en la web (los datos los protege Supabase)
var SBC = supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: 'mc-auth' } });
var CARPETA_EXT = 'https://drive.google.com/drive/folders/15CRKwFrEV9OEdI84bvB60wEqxyI4ydrb';
var ICONO_G = '<svg viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
function $e(id) { return document.getElementById(id); }
function escE(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function pantallaEntrar() {
  var e = $e('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">💶</div><h1>Mis Cuentas</h1><p>Entra con tu cuenta de Google.</p>' +
    '<button class="google" id="bG">' + ICONO_G + 'Entrar con Google</button>';
  $e('bG').onclick = function () {
    try { var q = new URLSearchParams(location.search); if (q.get('adj')) localStorage.setItem('mc_adj', q.get('adj')); } catch (x) {}
    SBC.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
  };
}
function pantallaSinAcceso(email) {
  var e = $e('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">🔒</div><h1>Sin acceso</h1><p>La cuenta <b>' + escE(email) + '</b> no puede entrar en Mis Cuentas.</p>' +
    '<button class="sec" id="bS">Entrar con otra cuenta</button>';
  $e('bS').onclick = function () { SBC.auth.signOut().then(function () { location.href = location.origin + location.pathname; }); };
}
/* 📎 ?adj=ruta : abre un adjunto guardado en Supabase Storage (con un enlace temporal) */
function abrirAdjuntoWeb(ruta) {
  var e = $e('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">📎</div><h1>Abriendo el archivo…</h1>';
  SBC.storage.from('adjuntos').createSignedUrl(ruta, 600).then(function (r) {
    if (r.error || !r.data) { e.innerHTML = '<div style="font-size:54px">⚠️</div><h1>No se ha podido abrir</h1><p>' + escE(r.error ? r.error.message : '') + '</p>'; return; }
    location.replace(r.data.signedUrl);
  });
}
/* Miniaturas de las fotos adjuntas: las de Drive como siempre; las de Supabase con un enlace temporal */
var MINI_ = {}, MINI_PEND_ = {};
function miniAdj(a) {
  var fid = String(a.file_id || '');
  if (!/^sb:/.test(fid)) return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(fid) + '&sz=w300';
  var ruta = fid.slice(3);
  if (MINI_[ruta]) return MINI_[ruta];
  if (!MINI_PEND_[ruta]) {
    MINI_PEND_[ruta] = 1;
    SBC.storage.from('adjuntos').createSignedUrl(ruta, 3600).then(function (r) {
      if (r.data && r.data.signedUrl) {
        MINI_[ruta] = r.data.signedUrl;
        document.querySelectorAll('img[data-sb="' + ruta.replace(/"/g, '') + '"]').forEach(function (im) { im.src = MINI_[ruta]; });
      }
    });
  }
  return 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
}
/* Algo ha cambiado fuera (Claude, la importación de cada mañana, el móvil…): se vuelve a pintar, sin molestar si estás editando */
var REF_T = null;
function refrescoDeFuera() {
  clearTimeout(REF_T);
  var m = $e('modal');
  if ((m && m.innerHTML.trim()) || (typeof PEND !== 'undefined' && PEND > 0)) { REF_T = setTimeout(refrescoDeFuera, 2000); return; }
  SERVIDOR.llamar('getTodo', []).then(function (d) { if (typeof aplicar === 'function') aplicar(d); }, function () {});
}
function arrancarWeb(arranque) {
  SERVIDOR.iniciar({ url: SB_URL, key: SB_KEY, appUrl: location.origin + location.pathname, carpeta: CARPETA_EXT }, SBC, refrescoDeFuera);
  SBC.auth.getSession().then(function (r) {
    var s = r.data && r.data.session;
    if (!s) { pantallaEntrar(); return; }
    SBC.rpc('mt_soy_yo').then(function (x) {
      if (x.error || x.data !== true) { pantallaSinAcceso(s.user && s.user.email); return; }
      var adj = new URLSearchParams(location.search).get('adj');
      try { if (!adj) { adj = localStorage.getItem('mc_adj'); localStorage.removeItem('mc_adj'); } } catch (e) {}
      if (adj) { abrirAdjuntoWeb(adj); return; }
      $e('entrada').style.display = 'none';
      if (location.search) history.replaceState(null, '', location.pathname);
      arranque();
    });
  });
  SBC.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') pantallaEntrar(); });
  var oculta = 0;   // si la página ha estado un buen rato en segundo plano, se lee todo fresco al volver
  document.addEventListener('visibilitychange', function () { if (document.hidden) oculta = Date.now(); else if (oculta && Date.now() - oculta > 5 * 60000) { SERVIDOR.viejo(); refrescoDeFuera(); } });
}
