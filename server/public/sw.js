/* Scramjet service worker. Must live at the site root so its scope covers /~/sj/ (the proxy prefix).
   It only intercepts requests under that prefix; everything else on the site is left alone. */

// Scramjet's bundle captures URL.createObjectURL / revokeObjectURL at load time, but service workers
// don't expose them, so the load would throw. Blob URLs are only ever made in pages, never here.
if (typeof URL.createObjectURL !== "function") URL.createObjectURL = () => { throw new Error("createObjectURL is unavailable in a service worker"); };
if (typeof URL.revokeObjectURL !== "function") URL.revokeObjectURL = () => {};

importScripts("/scramjet/scramjet.js", "/controller/controller.sw.js");

/* Offline mode. storage.html fills these caches; nothing here does anything until it has. */
const CORE = "seal-off-core", ITEMS = "seal-off-items", APIS = "seal-off-api";
const API_OK = ["/api/session", "/api/games", "/api/tools", "/api/favorites"];
const key = (p) => p.split("/").map((s) => { try { return encodeURIComponent(decodeURIComponent(s)); } catch { return s; } }).join("/");

async function find(cacheName, path) {
  if (!(await caches.has(cacheName))) return;
  const cache = await caches.open(cacheName), k = key(path);
  for (const c of k.endsWith("/") ? [k + "index.html"] : [k, k + ".html", k + "/index.html"]) {
    const hit = await cache.match(c);
    if (hit) return hit;
  }
}
// audio and video ask for byte ranges
async function ranged(req, res) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
  if (!m || (!m[1] && !m[2])) return res;
  const blob = await res.blob();
  const start = m[1] ? +m[1] : Math.max(0, blob.size - +m[2]);
  const end = m[1] && m[2] ? Math.min(+m[2], blob.size - 1) : blob.size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${blob.size}` } });
  const headers = new Headers(res.headers);
  headers.set("Content-Range", `bytes ${start}-${end}/${blob.size}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(blob.slice(start, end + 1), { status: 206, headers });
}
// The CDN mirrors games load from all name the same GitHub file; map each to the one saved copy.
const CDN = /^((cdn|fastly|testingcf|gcore)\.jsdelivr\.net|raw\.githubusercontent\.com|raw(cdn)?\.githack\.com|cdn\.statically\.io)$/;
function cdnPath(url) {
  if (!CDN.test(url.hostname)) return null;
  const seg = url.pathname.split("/").filter(Boolean);
  let owner, repo;
  if (/jsdelivr|statically/.test(url.hostname)) {
    if (seg.shift() !== "gh") return null;
    owner = seg.shift(); repo = (seg.shift() || "").split("@")[0];
  } else {
    owner = seg.shift(); repo = (seg.shift() || "").split("@")[0];
    seg.splice(0, seg[0] === "refs" ? 3 : 1); // the branch or commit
  }
  return owner && repo && seg.length ? `/__cdn/gh/${owner.toLowerCase()}/${repo.toLowerCase()}/${seg.join("/")}` : null;
}
async function fromCdn(req, path) {
  const saved = await find(ITEMS, path);
  return saved ? ranged(req, saved) : fetch(req);
}
// downloaded games and tools come from the device; everything else prefers the network
async function offline(req, path) {
  const saved = await find(ITEMS, path);
  if (saved) {
    // a folder link without "/" needs the redirect, or relative files resolve one folder up
    if (req.mode === "navigate" && !path.endsWith("/")
        && !(await (await caches.open(ITEMS)).match(key(path)))
        && (await find(ITEMS, path + "/"))) {
      return Response.redirect(path + "/" + new URL(req.url).search, 302);
    }
    return ranged(req, saved);
  }
  const isApi = path.startsWith("/api/");
  const store = isApi ? APIS : CORE;
  try {
    const res = await fetch(req);
    if (res.status === 200 && (await caches.has(store))) {
      const cache = await caches.open(store);
      // only refresh what was downloaded (API answers are all on a short list)
      if (isApi || (await cache.match(key(path)))) cache.put(key(path), new Response(res.clone().body, { headers: res.headers })).catch(() => {});
    }
    return res;
  } catch (e) {
    const hit = await find(store, path);
    if (hit) return ranged(req, hit);
    throw e;
  }
}

addEventListener("fetch", (event) => {
  if ($scramjetController.shouldRoute(event)) {
    event.respondWith($scramjetController.route(event));
    return;
  }
  const req = event.request, url = new URL(req.url), path = url.pathname;
  if (url.origin !== location.origin) {
    const saved = req.method === "GET" && cdnPath(url);
    if (saved) event.respondWith(fromCdn(req, saved));
    return;
  }
  // a different account must never see the previous one's saved answers
  if (req.method !== "GET") {
    if (/^\/api\/(login|logout|register)$/.test(path)) event.waitUntil(caches.delete(APIS));
    return;
  }
  if (path.startsWith("/~/") || path.startsWith("/socket.io") || (path.startsWith("/api/") && !API_OK.includes(path))) return;
  event.respondWith(offline(req, path));
});
