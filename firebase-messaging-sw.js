// ══════════════════════════════════════════════════════════════════════════════
//  firebase-messaging-sw.js — Service Worker com escuta direta ao Firebase
//  Grupo M.S — Ponto Eletrônico
//
//  Funciona SEM Cloud Function. O SW escuta o nó push_queue do Firebase
//  Realtime Database diretamente e exibe a notificação quando chega dado novo.
//  O Chrome precisa ter sido aberto pelo menos uma vez após o login do admin.
// ══════════════════════════════════════════════════════════════════════════════

importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-database-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js');

const firebaseConfig = {
  apiKey: "AIzaSyA8Il5dmZIQcZcScaHpo3w0-08mQPhi6bQ",
  authDomain: "pjtecnologiaesistemas-ponto-1.firebaseapp.com",
  databaseURL: "https://pjtecnologiaesistemas-ponto-1-default-rtdb.firebaseio.com",
  projectId: "pjtecnologiaesistemas-ponto-1",
  storageBucket: "pjtecnologiaesistemas-ponto-1.firebasestorage.app",
  messagingSenderId: "831326957279",
  appId: "1:831326957279:web:5d4b026fde16e634f3436a"
};

firebase.initializeApp(firebaseConfig);
const messaging = firebase.messaging();
const db        = firebase.database();

// ── Cache do App Shell (permite abrir o app mesmo 100% offline) ──────────────
// Sobe a versão (v2 → v3...) sempre que quiser forçar os clientes a descartar
// o cache antigo. Online, o app sempre busca a versão mais nova da rede.
const CACHE_VERSAO = 'v2';
const CACHE_NAME   = 'ms-ponto-shell-' + CACHE_VERSAO;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './favicon-32.png',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-192-maskable.png',
  './icon-512-maskable.png',
  './badge-72.png',
  'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js',
  'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
];

// ── Controle de itens já notificados (evita duplicatas na mesma sessão do SW) ─
const _vistos = new Set();

// ── Escuta push_queue em tempo real ──────────────────────────────────────────
// O SW mantém esta conexão aberta mesmo com o Chrome "fechado" no Android.
// Quando um colaborador bate o ponto, o app grava em push_queue/<id> e
// este listener acorda o SW para exibir a notificação.
function iniciarEscutaFirebase() {
  const refFila = db.ref('push_queue');

  refFila.on('child_added', function(snap) {
    const item = snap.val();
    if (!item || !item.ts) return;

    const chave = snap.key;
    if (_vistos.has(chave)) return;
    _vistos.add(chave);

    // Ignora itens com mais de 60 segundos (histórico antigo ao iniciar o SW)
    if (Date.now() - item.ts > 60000) return;

    // Tentativa de bater ponto fora do posto de serviço
    if (item.tipo === 'fora_posto') {
      const detalhe = item.motivo === 'sem_gps'
        ? 'sem localização (GPS desligado/negado)'
        : `a ${item.dist} m do posto (limite ${item.raio} m)`;
      self.registration.showNotification(`🚨 ${item.nome} tentou bater ponto fora do posto`, {
        body:    `📍 ${item.posto}  ·  ${detalhe}  ·  ${item.hora}`,
        icon:    './icon-192.png',
        badge:   './badge-72.png',
        tag:     'fora-posto-' + chave,
        vibrate: [300, 150, 300, 150, 300],
        renotify: true,
        requireInteraction: true,
        data:    { url: self.location.origin }
      });
      return;
    }

    const prefixos = {
      entrada:        '✅ Entrada',
      saida:          '🚪 Saída',
      saida_almoco:   '🍽️ Saída p/ almoço',
      retorno_almoco: '☕ Retorno do almoço'
    };
    const titulo    = `${prefixos[item.tipo] || '🚪 Saída'} — ${item.nome}`;
    const corpo     = item.posto
      ? `📍 ${item.posto}  ·  ${item.hora}`
      : item.hora || '';

    self.registration.showNotification(titulo, {
      body:    corpo,
      icon:    './icon-192.png',
      badge:   './badge-72.png',
      tag:     'ponto-' + chave,
      vibrate: [200, 100, 200],
      renotify: true,
      data:    { url: self.location.origin }
    });
  });
}

// ── Inicia escuta quando o SW é ativado ──────────────────────────────────────
self.addEventListener('activate', function(event) {
  event.waitUntil(
    Promise.all([
      // Remove versões antigas do cache do app shell (mantém só a atual)
      caches.keys().then(function(nomes) {
        return Promise.all(
          nomes
            .filter(function(n) { return n.startsWith('ms-ponto-shell-') && n !== CACHE_NAME; })
            .map(function(n) { return caches.delete(n); })
        );
      }),
      self.clients.claim().then(function() {
        iniciarEscutaFirebase();
      })
    ])
  );
});

// ── Reinicia escuta quando o SW é instalado ───────────────────────────────────
self.addEventListener('install', function(event) {
  // Pré-cacheia o app shell — cada arquivo é cacheado individualmente (não usa
  // cache.addAll) para que a falha de um único recurso (ex: CDN fora do ar)
  // não impeça o cache dos demais nem quebre a instalação do SW.
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return Promise.all(
        APP_SHELL.map(function(url) {
          return cache.add(url).catch(function(err) {
            console.warn('[SW] Falha ao pré-cachear', url, err.message);
          });
        })
      );
    })
  );
  self.skipWaiting();
});

// ── Mantém o SW vivo com mensagens periódicas da página ──────────────────────
self.addEventListener('message', function(event) {
  if (event.data && event.data.tipo === 'KEEP_ALIVE') {
    // Página manda ping a cada 20s para manter o SW ativo no Android
    event.ports[0] && event.ports[0].postMessage({ ok: true });
  }
  if (event.data && event.data.tipo === 'INIT_ESCUTA') {
    // Página pede explicitamente para iniciar/reiniciar a escuta
    iniciarEscutaFirebase();
  }
});

// ── Clique na notificação abre o app ─────────────────────────────────────────
self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.location.origin;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list) {
      for (const client of list) {
        if (client.url.startsWith(url) && 'focus' in client) return client.focus();
      }
      return clients.openWindow(url);
    })
  );
});

// ── FETCH: serve pela rede e atualiza o cache; se estiver offline, cai pro
//    cache salvo (permite abrir o app com o celular 100% sem sinal) ──────────
self.addEventListener('fetch', function(event) {
  const req = event.request;

  // Só intercepta GET — POST/PUT/etc seguem normalmente pra rede
  if (req.method !== 'GET') return;

  // Nunca intercepta o Firebase em tempo real nem o login do Google: dados e
  // login precisam da rede (batida offline é resolvida pela fila do próprio app)
  if (req.url.includes('firebaseio.com') ||
      req.url.includes('firebasedatabase.app') ||
      req.url.includes('googleapis.com') ||
      req.url.includes('accounts.google.com') ||
      req.url.includes('firebase-auth.js')) {
    return;
  }

  event.respondWith(
    fetch(req).then(function(resp) {
      if (resp && resp.ok) {
        const copia = resp.clone();
        caches.open(CACHE_NAME).then(function(cache) { cache.put(req, copia); });
      }
      return resp;
    }).catch(function() {
      return caches.match(req, { ignoreSearch: true }).then(function(cached) {
        if (cached) return cached;
        // Abrindo o app sem cache específico da URL: cai pro shell
        if (req.mode === 'navigate') {
          return caches.match('./index.html').then(function(shell) {
            return shell || Response.error();
          });
        }
        return Response.error();
      });
    })
  );
});

// ── FCM background (fallback caso chegue push via FCM também) ─────────────────
messaging.onBackgroundMessage(function(payload) {
  // Este handler só é chamado se vier um push FCM real (Cloud Function no futuro)
  // Por enquanto o push vem pelo listener Firebase acima
  console.log('[SW] FCM background:', payload);
});
