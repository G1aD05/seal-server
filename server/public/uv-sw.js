/* Ultraviolet service worker. Registered with scope /~/uv/ (the UV proxy prefix), so it only ever sees
   UV traffic and never competes with the Scramjet worker (/sw.js, scope /). Requests are sent through the
   bare-mux transport that proxy.html configures (libcurl over Wisp). */
importScripts('/uv/uv.bundle.js');
importScripts('/uv/uv.config.js');
importScripts(__uv$config.sw);

const uv = new UVServiceWorker();

addEventListener('fetch', (event) => {
  event.respondWith((async () => {
    if (uv.route(event)) return uv.fetch(event);
    return fetch(event.request);
  })());
});
