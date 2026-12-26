/* Ultraviolet config. Shared by the page (proxy.html) and the service worker (/uv-sw.js).
   The prefix mirrors Scramjet's /~/sj/ so the two engines never overlap. */
self.__uv$config = {
  prefix: '/~/uv/',
  encodeUrl: Ultraviolet.codec.xor.encode,
  decodeUrl: Ultraviolet.codec.xor.decode,
  handler: '/uv/uv.handler.js',
  client: '/uv/uv.client.js',
  bundle: '/uv/uv.bundle.js',
  config: '/uv/uv.config.js',
  sw: '/uv/uv.sw.js',
};
