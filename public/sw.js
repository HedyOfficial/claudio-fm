/**
 * sw.js — Service Worker for Claudio FM PWA
 *
 * 缓存策略：
 *  - 静态资源（HTML/JS/CSS）：Cache-First，Stale-While-Revalidate
 *  - API 响应（/api/*）：Network-First，5 分钟有效期缓存
 *  - TTS 音频（/tts/*）：Cache-Only（只读缓存，不重复请求）
 *  - 音乐/音频：Network-Only，失败时使用缓存
 *  - 离线时拦截并返回缓存提示
 */

const CACHE_NAME  = 'claudio-fm-v2';
const API_TTL_MS  = 5 * 60 * 1000; // 5 分钟
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/js/app.js',
  '/js/player.js',
  '/js/ws-client.js',
];

// ─── 安装 ─────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  console.log('[SW] installing...');
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      console.log('[SW] caching static assets');
      return cache.addAll(STATIC_ASSETS).catch(e => {
        console.warn('[SW] some assets failed to cache:', e.message);
      });
    }).then(() => self.skipWaiting())
  );
});

// ─── 激活 ─────────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  console.log('[SW] activating...');
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => {
          console.log('[SW] removing old cache:', key);
          return caches.delete(key);
        })
      );
    }).then(() => self.clients.claim())
  );
});

// ─── 请求拦截 ─────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // 跳过非 GET
  if (request.method !== 'GET') return;

  // TTS 音频：Cache-Only（优先缓存，只在缓存miss时请求）
  if (url.pathname.startsWith('/tts/')) {
    event.respondWith(handleTTS(request));
    return;
  }

  // API 响应：Network-First，5 分钟缓存
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(handleAPI(request));
    return;
  }

  // 音乐/音频文件：Network-Only，失败时用缓存
  if (isAudioRequest(url)) {
    event.respondWith(handleAudio(request));
    return;
  }

  // 静态资源：Stale-While-Revalidate
  event.respondWith(handleStatic(request));
});

// ─── TTS：Cache-Only ─────────────────────────────────────────
async function handleTTS(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const clone = response.clone();
      cache.put(request, clone);
    }
    return response;
  } catch (e) {
    console.warn('[SW] TTS fetch failed (offline):', e.message);
    // 返回一个轻量占位响应
    return new Response('', { status: 503, statusText: 'TTS Unavailable Offline' });
  }
}

// ─── API：Network-First，5 分钟缓存 ──────────────────────────
async function handleAPI(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  // 如果缓存存在且未过期，直接返回
  if (cached) {
    const cachedTime = cached.headers.get('sw-cached-time');
    if (cachedTime && (Date.now() - parseInt(cachedTime, 10)) < API_TTL_MS) {
      return cached;
    }
  }

  try {
    const response = await fetch(request);
    if (response.ok) {
      const clone = response.clone();
      // 添加缓存时间戳 header
      const headers = new Headers(clone.headers);
      headers.set('sw-cached-time', Date.now().toString());
      const body = await clone.blob();
      cache.put(request, new Response(body, {
        status: clone.status,
        statusText: clone.statusText,
        headers,
      }));
    }
    return response;
  } catch (e) {
    // 网络失败 → 返回缓存（即使过期）
    if (cached) {
      console.log('[SW] API network failed, serving stale cache for', request.url);
      return cached;
    }
    // 返回离线 JSON 响应
    return new Response(JSON.stringify({ error: 'offline', message: '离线模式' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

// ─── 音频：Network-Only，失败时用缓存 ───────────────────────
async function handleAudio(request) {
  try {
    return await fetch(request);
  } catch (e) {
    console.warn('[SW] Audio fetch failed:', e.message);
    const cached = await caches.match(request);
    if (cached) return cached;
    return new Response('', { status: 503, statusText: 'Audio Unavailable Offline' });
  }
}

// ─── 静态资源：Stale-While-Revalidate ─────────────────────────
async function handleStatic(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  // 立即返回缓存，同时在后台更新
  const fetchPromise = fetch(request).then(response => {
    if (response.ok) {
      const clone = response.clone();
      cache.put(request, clone);
    }
    return response;
  }).catch(() => {
    // 网络失败 → 如果没有缓存则返回 offline 页面
    return caches.match('/index.html');
  });

  return cached || fetchPromise;
}

// ─── 辅助函数 ─────────────────────────────────────────────────
function isAudioRequest(url) {
  return (
    url.hostname.includes('music') ||
    url.pathname.includes('/audio/') ||
    url.pathname.match(/\.(mp3|flac|wav|m4a|aac|ogg|opus)(\?|$)/i) !== null
  );
}

// ─── 消息处理 ─────────────────────────────────────────────────
self.addEventListener('message', (event) => {
  const { type, url } = event.data;

  if (type === 'PRELOAD_SONG') {
    console.log('[SW] preloading song:', url);
    caches.open(CACHE_NAME).then(cache => {
      fetch(url).then(response => {
        if (response.ok) {
          cache.put(url, response);
          console.log('[SW] preloaded:', url);
        }
      }).catch(e => console.warn('[SW] preload failed:', e.message));
    });
  }

  if (type === 'CLEAR_CACHE') {
    caches.delete(CACHE_NAME).then(() => {
      console.log('[SW] cache cleared');
      event.ports[0]?.postMessage({ success: true });
    });
  }

  // SW 版本 ping
  if (type === 'PING') {
    event.ports[0]?.postMessage({ version: CACHE_NAME });
  }
});
