const CACHE_NAME = "miller-lights-catalogue-v2";
const PDF_CACHE_NAME = "miller-lights-catalogue-pdfs-v1";

const PRECACHE_URLS = [
  "/catalogue.html",
  "/catalogue.css",
  "/catalogue/indoor-lights.html",
  "/catalogue/outdoor-lights.html",
  "/catalogue/strip-lights.html",
  "/catalogue/pdf-viewer.js",
  "/catalogue/vendor/pdfjs/pdf.min.mjs",
  "/catalogue/vendor/pdfjs/pdf.worker.min.mjs",
  "/catalogue/vendor/pdfjs/wasm/jbig2.wasm",
  "/catalogue/vendor/pdfjs/wasm/jbig2_nowasm_fallback.js",
  "/catalogue/vendor/pdfjs/wasm/openjpeg.wasm",
  "/catalogue/vendor/pdfjs/wasm/openjpeg_nowasm_fallback.js",
  "/catalogue/vendor/pdfjs/wasm/qcms_bg.wasm",
  "/catalogue/vendor/pdfjs/wasm/quickjs-eval.js",
  "/catalogue/vendor/pdfjs/wasm/quickjs-eval.wasm",
  "/logo/logo 2.png",
  "/logo/miller-lights-logo.webp",
  "/favicon.ico",
];

const CATALOGUE_PDF_PATHS = new Set([
  "/api/catalogue-pdf/indoor-lights",
  "/api/catalogue-pdf/outdoor-lights",
  "/api/catalogue-pdf/strip-lights",
]);
const pendingPdfCacheWrites = new Map();
let cachedPdfBlobUrl = null;
let cachedPdfBlobPromise = null;

function getPdfCacheKey(url) {
  return new Request(new URL(url.pathname, url.origin));
}

function cachePdfResponse(cacheKey, response) {
  const pendingWrite = pendingPdfCacheWrites.get(cacheKey.url);
  if (pendingWrite) return pendingWrite;

  const cacheWrite = caches
    .open(PDF_CACHE_NAME)
    .then((cache) => cache.put(cacheKey, response))
    .catch((error) => {
      console.error("Failed to cache catalogue PDF for offline use:", error);
    })
    .finally(() => {
      if (pendingPdfCacheWrites.get(cacheKey.url) === cacheWrite) {
        pendingPdfCacheWrites.delete(cacheKey.url);
      }
    });

  pendingPdfCacheWrites.set(cacheKey.url, cacheWrite);
  return cacheWrite;
}

async function cachePdfFromMessage(pdfUrl) {
  const url = new URL(pdfUrl, self.location.origin);
  if (
    url.origin !== self.location.origin ||
    !CATALOGUE_PDF_PATHS.has(url.pathname)
  ) {
    return;
  }

  const cacheKey = getPdfCacheKey(url);
  const cache = await caches.open(PDF_CACHE_NAME);
  if (await cache.match(cacheKey)) return;

  const pendingWrite = pendingPdfCacheWrites.get(cacheKey.url);
  if (pendingWrite) {
    await pendingWrite;
    if (await cache.match(cacheKey)) return;
  }

  const response = await fetch(cacheKey);
  if (!response.ok || response.status !== 200) {
    throw new Error(`Catalogue PDF cache request failed (${response.status}).`);
  }

  await cachePdfResponse(cacheKey, response);
}

async function getCachedPdfBlob(cacheKey, response) {
  if (cachedPdfBlobUrl !== cacheKey.url) {
    cachedPdfBlobUrl = cacheKey.url;
    cachedPdfBlobPromise = response.blob();
  }
  return cachedPdfBlobPromise;
}

async function serveCachedPdfRange(request, url) {
  const cacheKey = getPdfCacheKey(url);
  const cache = await caches.open(PDF_CACHE_NAME);
  const cached = await cache.match(cacheKey);
  if (!cached) return fetch(request);

  const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get("range") || "");
  const blob = await getCachedPdfBlob(cacheKey, cached);
  if (!range || (!range[1] && !range[2])) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${blob.size}` },
    });
  }

  let start = range[1] ? Number(range[1]) : Math.max(0, blob.size - Number(range[2]));
  let end = range[2] ? Number(range[2]) : blob.size - 1;
  if (!range[1]) end = blob.size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start > end ||
    start >= blob.size
  ) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${blob.size}` },
    });
  }

  end = Math.min(end, blob.size - 1);
  const body = blob.slice(start, end + 1);
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Length": String(body.size),
    "Content-Range": `bytes ${start}-${end}/${blob.size}`,
    "Content-Type": cached.headers.get("content-type") || "application/pdf",
  });
  const cacheControl = cached.headers.get("cache-control");
  if (cacheControl) headers.set("Cache-Control", cacheControl);
  return new Response(body, { status: 206, headers });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME && key !== PDF_CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  const message = event.data;
  if (message?.type !== "CACHE_CATALOGUE_PDF" || typeof message.pdfUrl !== "string") {
    return;
  }

  event.waitUntil(
    cachePdfFromMessage(message.pdfUrl).catch((error) => {
      console.error("Failed to prepare catalogue PDF for offline use:", error);
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (CATALOGUE_PDF_PATHS.has(url.pathname)) {
    if (request.headers.has("range")) {
      event.respondWith(serveCachedPdfRange(request, url));
      return;
    }

    event.respondWith(
      (async () => {
        const cacheKey = getPdfCacheKey(url);
        const cache = await caches.open(PDF_CACHE_NAME);
        return (await cache.match(cacheKey)) || fetch(request);
      })(),
    );
    return;
  }

  if (request.headers.has("range") || url.pathname.startsWith("/api/")) {
    return;
  }

  if (PRECACHE_URLS.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});
