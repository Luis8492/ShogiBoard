// 1. 応答に COOP / COEP ヘッダーを足し、GitHub Pages 上でも SharedArrayBuffer を使えるようにする
// 2. インストール時にアプリの一式をキャッシュし、オフラインでも対局と解析ができるようにする
// キャッシュ名と事前キャッシュの一覧は、ビルド時に vite.config.ts が埋め込む
const CACHE = "shogiboard-__VERSION__";
const ASSETS = __ASSETS__;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith("shogiboard-") && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  event.respondWith(respond(request));
});

async function respond(request) {
  const cache = await caches.open(CACHE);
  const isPage = request.mode === "navigate";
  if (!isPage) {
    const cached = await cache.match(request);
    if (cached) return isolate(cached);
  }
  try {
    return isolate(await fetch(request));
  } catch (e) {
    // ページは更新を拾えるよう通信を優先し、つながらないときだけキャッシュを使う
    const cached = isPage && (await cache.match("./"));
    if (cached) return isolate(cached);
    throw e;
  }
}

function isolate(response) {
  if (response.status === 0 || response.type === "opaqueredirect") return response;
  const headers = new Headers(response.headers);
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Embedder-Policy", "require-corp");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
