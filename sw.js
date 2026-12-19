// ============================================================
// SERVICE WORKER — o app abre SEM INTERNET
// ============================================================
// Sem este arquivo, o icone na tela do celular e so um atalho: sem sinal, o
// navegador tenta buscar a pagina no servidor, falha, e o dono fica sem o app.
// Aqui a propria pagina fica guardada no aparelho.
//
// Estrategia (18/12/2026):
//   - A PAGINA DO APP (index.html): REDE PRIMEIRO. Com internet, abre sempre a
//     versao publicada mais nova. Sem internet (ou rede travada por mais de
//     4 segundos), abre a copia guardada. Antes era cache primeiro, e o
//     aparelho ficava DIAS rodando a versao velha — com regras velhas.
//   - O resto (manifesto, biblioteca da nuvem, fontes): cache primeiro,
//     atualizando em segundo plano.
//   - Versao nova assume na hora (skipWaiting) e o app recarrega sozinho.
//
// REGRA INEGOCIAVEL: NADA do Supabase passa por aqui. Nem a API (dados), nem o
// storage (fotos). Se uma resposta de dados caisse no cache, o app poderia
// mostrar saldo velho como se fosse o de agora — isso e pior do que nao ter
// cache nenhum. Essas chamadas sao deixadas passar direto para a rede.
// ============================================================
'use strict';

// Troque a data ao publicar uma versao nova: e isso que apaga o cache velho.
var VERSAO = '2026-12-18.1';
var CACHE = 'emprestimos-' + VERSAO;

// O minimo para o app abrir sozinho: a propria pagina, o manifesto e a
// biblioteca da nuvem (o app checa a sessao com ela assim que abre).
// Caminhos RELATIVOS porque o app mora numa subpasta do GitHub Pages.
var ESSENCIAIS = [
  './',
  './index.html',
  './manifest.json',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'
];

// Um endereco do Supabase (dados ou fotos) nunca pode ser guardado nem servido
// do cache. Checagem por dominio, que e o que o app de fato usa.
function ehSupabase(url) {
  try {
    var h = new URL(url).hostname;
    return h === 'supabase.co' || h.indexOf('.supabase.co') >= 0 ||
           h === 'supabase.in' || h.indexOf('.supabase.in') >= 0;
  } catch (e) {
    // Na duvida sobre o endereco, trata como Supabase: deixa passar direto.
    return true;
  }
}

// INSTALL — baixa o essencial. addAll falha inteiro se UM arquivo falhar, e o
// CDN pode estar fora do ar na hora: por isso cada item vai em separado e a
// falha de um nao impede o resto (a pagina em si e o que mais importa).
self.addEventListener('install', function (ev) {
  ev.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(ESSENCIAIS.map(function (u) {
        return c.add(new Request(u, { cache: 'reload' })).catch(function () { return null; });
      }));
    })
  );
  // 18/12 — skipWaiting: a versao nova assume ja. O app recarrega sozinho
  // (evento controllerchange no index.html), menos no meio de um lancamento.
  self.skipWaiting();
});

// ACTIVATE — apaga os caches das versoes anteriores e assume as abas abertas.
self.addEventListener('activate', function (ev) {
  ev.waitUntil(
    caches.keys().then(function (nomes) {
      return Promise.all(nomes.map(function (n) {
        if (n !== CACHE && n.indexOf('emprestimos-') === 0) return caches.delete(n);
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

// FETCH — cache primeiro, rede em segundo plano.
self.addEventListener('fetch', function (ev) {
  var req = ev.request;

  // So GET: envio de dado (POST/PATCH/DELETE) nunca entra em cache.
  if (req.method !== 'GET') return;

  // Supabase passa direto, sem tocar no cache. NAO chamamos respondWith:
  // o navegador cuida da chamada como se o service worker nem existisse.
  if (ehSupabase(req.url)) return;

  // Endereco que nao e http(s) (extensao, blob, data) tambem passa direto.
  if (req.url.indexOf('http') !== 0) return;

  // O proprio sw.js nunca entra no cache: e ele que carrega as versoes novas,
  // e uma copia velha dele poderia congelar o app numa versao antiga.
  if (req.url.indexOf('/sw.js') >= 0) return;

  // 18/12 — a pagina do app vem da REDE primeiro.
  var ehPagina = req.mode === 'navigate' ||
    /\/(index\.html)?(\?.*)?$/.test(new URL(req.url).pathname + new URL(req.url).search);
  if (ehPagina && new URL(req.url).origin === self.location.origin) {
    ev.respondWith(paginaRedePrimeiro(req));
    return;
  }

  ev.respondWith(
    caches.match(req).then(function (guardado) {
      var daRede = fetch(req).then(function (res) {
        // Guarda a copia nova para a proxima abertura. 'opaque' e resposta de
        // outro dominio sem CORS (fonte do Google, por exemplo): serve para
        // desenhar, entao vale guardar.
        if (res && (res.status === 200 || res.type === 'opaque')) {
          var copia = res.clone();
          caches.open(CACHE).then(function (c) {
            c.put(req, copia).catch(function () {});
          }).catch(function () {});
        }
        return res;
      }).catch(function () {
        // Sem internet: se havia copia, ela ja foi devolvida abaixo.
        return guardado || Response.error();
      });

      // Tem copia? responde na hora com ela (a rede segue em segundo plano).
      return guardado || daRede;
    })
  );
});

// 18/12/2026 — rede primeiro para a pagina, com limite de 4 s e copia guardada
// como reserva. A copia e regravada a cada abertura com internet.
function paginaRedePrimeiro(req) {
  var daRede = fetch(req, { cache: 'no-store' }).then(function (res) {
    if (res && res.status === 200) {
      var copia = res.clone();
      caches.open(CACHE).then(function (c) {
        c.put('./index.html', copia.clone()).catch(function () {});
        c.put(req, copia).catch(function () {});
      }).catch(function () {});
    }
    return res;
  });
  var limite = new Promise(function (ok) { setTimeout(ok, 4000, null); });
  return Promise.race([daRede.catch(function () { return null; }), limite]).then(function (res) {
    if (res) return res;
    return caches.match(req).then(function (g) {
      return g || caches.match('./index.html').then(function (g2) {
        return g2 || daRede;   // sem copia nenhuma: espera a rede de qualquer jeito
      });
    });
  });
}
