# Construye la web de Mis Cuentas (nivel 2) a partir del código de Apps Script (repo mis-cuentas)
import re, sys, pathlib, hashlib, time
B = pathlib.Path(__file__).parent
SRC = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/home/claude/mis-cuentas')
src = (SRC/'Index.html').read_text(encoding='utf-8')
code = (SRC/'Code.gs').read_text(encoding='utf-8')
bd = (SRC/'BaseDatos.gs').read_text(encoding='utf-8')
ini = (B/'web/servidor_ini.js').read_text(encoding='utf-8')
fin = (B/'web/servidor_fin.js').read_text(encoding='utf-8')
arr = (B/'web/arranque.js').read_text(encoding='utf-8')
servidor = ini + '\n' + code + '\n' + bd + '\n' + fin
BUILD = str(int(time.time()))

def rep(s, a, b, n=1):
    c = s.count(a)
    if c != n: sys.exit('No encuentro (%d veces): %r' % (c, a[:90]))
    return s.replace(a, b)
def autoActualiza(html):
    # GitHub guarda la página en caché unos minutos: si hay una versión más nueva, se recarga sola (una vez)
    js = ('<script>/*build:' + BUILD + '*/(function(){try{var B="' + BUILD + '";'
          'fetch(location.pathname,{cache:"no-cache"}).then(function(r){return r.text()}).then(function(t){'
          'var m=t.match(/\\/\\*build:(\\d+)\\*\\//);if(m&&m[1]!==B&&sessionStorage.getItem("mc_rec")!==m[1]){sessionStorage.setItem("mc_rec",m[1]);location.reload()}'
          '}).catch(function(){})}catch(e){}})();</script>')
    return html.replace('<head>', '<head>\n' + js, 1)

(B/'servidor.js').write_text(servidor, encoding='utf-8')
(B/'arranque.js').write_text(arr, encoding='utf-8')
v = hashlib.md5((servidor + arr).encode()).hexdigest()[:8]
h = src
h = rep(h, '<base target="_top">\n', '')
h = rep(h, '</head>', '''<title>Mis Cuentas</title>
<meta name="theme-color" content="#059669">
<link rel="icon" href="icon.svg"><link rel="apple-touch-icon" href="icon.svg"><link rel="manifest" href="manifest.json">
<style>
.entrada{position:fixed;inset:0;z-index:200;background:#f3f5f4;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.entrada h1{margin:0;font-size:24px;color:#1f2937}.entrada p{margin:0;color:#6b7280;max-width:340px;line-height:1.5}
.entrada .google{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:12px 20px;font-weight:600;font-size:15px;box-shadow:0 2px 8px #0001;cursor:pointer}
.entrada .google svg{width:20px;height:20px}
.entrada .sec{background:none;border:1px solid #e5e7eb;border-radius:10px;padding:8px 14px;cursor:pointer}
</style>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script src="servidor.js?v=''' + v + '''"></script>
<script src="arranque.js?v=''' + v + '''"></script>
</head>''')
h = rep(h, '<body>', '<body>\n<div class="entrada" id="entrada"><div style="font-size:54px">💶</div><h1>Mis Cuentas</h1><p>Cargando…</p></div>')
# google.script.run → el servidor de la página
h = rep(h, "return new Promise((ok, ko) => google.script.run.withSuccessHandler(ok).withFailureHandler(e => { toast('⚠️ ' + (e && e.message ? e.message : e), 4000); ko(e); })[fn](...a));",
          "return SERVIDOR.llamar(fn, a).catch(e => { toast('⚠️ ' + (e && e.message ? e.message : e), 4000); throw e; });")
h = rep(h, "google.script.run.withSuccessHandler(d => { try { aplicar(d); } catch (e) { errorCarga(e); } }).withFailureHandler(errorCarga).getTodo();",
          "arrancarWeb(() => SERVIDOR.llamar('getTodo', []).then(d => { try { aplicar(d); } catch (e) { errorCarga(e); } }, errorCarga));")
# miniaturas de fotos adjuntas (las nuevas están en Supabase)
h = rep(h, "<img src=\"https://drive.google.com/thumbnail?id=' + encodeURIComponent(a.file_id) + '&sz=w300\"", "<img data-sb=\"' + esc(String(a.file_id || '').replace(/^sb:/, '')) + '\" src=\"' + miniAdj(a) + '\"")
# textos que hablaban de Drive / Apps Script
h = rep(h, 'Se guardan en Drive, en la carpeta «Mis Cuentas - Adjuntos».', 'Se guardan en Supabase, privados (solo los abres tú).')
# carpeta de extractos: la sigue revisando la app de Google; aquí solo el enlace
h = rep(h, '<button class="btn sm" onclick="revisarCarpetaYa()">🔄 Revisar ahora</button>', '')
h = rep(h, "${c.url ? `<label style=\"display:flex;gap:6px;align-items:center;margin:0;color:var(--tx);font-size:14px\"><input type=\"checkbox\"", "${c.url && !c.web ? `<label style=\"display:flex;gap:6px;align-items:center;margin:0;color:var(--tx);font-size:14px\"><input type=\"checkbox\"")
(B/'index.html').write_text(autoActualiza(h), encoding='utf-8')
print('OK', len(h))
