// Service Worker cho prototype đặt lịch bằng giọng nói:
// cache-first cho bộ nghe TinyASR (WASM + model) và file tĩnh — tải 1 lần, dùng offline.
const CACHE = "salondesk-voice-v10";
const CORE = ["./", "index.html", "app.js", "seed.js", "parser.js", "asr-worker.js", "pcm-worklet.js",
  "tinyasr.wasm", "tinyasr-relaxed.wasm",
  "models/vi.tzf.gz", "models/silero_vad.onnx.gz", "models/tinypar.tpar.gz"];
self.addEventListener("install", (e) => {
  // Không precache model 35MB lúc cài (chỉ tải khi khách bấm micro lần đầu, theo thiết kế).
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE.filter((u) => !u.startsWith("models/")))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  // Dọn cache vỏ cũ (v1) khi lên v2; cache model của app.js (tinyasr-assets-*) giữ nguyên.
  for (const k of await caches.keys()) if (k.startsWith("salondesk-voice-") && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(e.request);
    if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok && (url.pathname.includes("/models/") || url.pathname.endsWith(".wasm"))) {
      cache.put(e.request, r.clone());
    }
    return r;
  })());
});
