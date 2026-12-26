#!/usr/bin/env node
/* Local test server for Severe.
 *
 *   npm install            (once)
 *   npm start              serve this folder
 *   node dev-server.mjs ../public --port 3000 --host 0.0.0.0
 *
 * It serves the static files, prints the address it is running at, and also hosts a Wisp server at
 * /wisp/ so the browser page (proxy.html) works without any external tunnel. This is for local testing,
 * not production: it has no auth, no rate limits and no caching.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";

const here = path.dirname(fileURLToPath(import.meta.url));

/* ── arguments: [dir] [--port N] [--host H] [--open] [--quiet] ── */
const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : d; };
const flag = (name) => args.includes(name);
if (flag("--help") || flag("-h")) {
  console.log("Usage: node dev-server.mjs [static-dir] [--port 8080] [--host 127.0.0.1] [--open] [--quiet]");
  process.exit(0);
}
const valueArgs = new Set(["--port", "--host"]);
const dirArg = args.find((a, i) => !a.startsWith("-") && !valueArgs.has(args[i - 1]));
const root = path.resolve(dirArg || here);
const host = opt("--host", "0.0.0.0");
const wantedPort = Number(opt("--port", process.env.PORT || 8080));
const quiet = flag("--quiet");

if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
  console.error(`Not a folder: ${root}`);
  process.exit(1);
}

/* ── Wisp (tunnel for proxy.html) ── */
logging.set_level(quiet ? logging.NONE : logging.WARN);
const onlyYou = host === "127.0.0.1" || host === "localhost" || host === "::1";
// Only let the tunnel reach this machine's own services when nobody else can reach the server.
wisp.options.allow_loopback_ips = onlyYou;
wisp.options.allow_private_ips = onlyYou;

/* ── static files ── */
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
  ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".woff2": "font/woff2", ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8", ".zip": "application/zip", ".map": "application/json",
};

function resolveFile(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split("?")[0].split("#")[0]); } catch { return null; }
  if (p.includes("\0")) return null;
  const file = path.normalize(path.join(root, p));
  if (file !== root && !file.startsWith(root + path.sep)) return null;   // stay inside the folder
  let target = file;
  try {
    if (fs.statSync(target).isDirectory()) target = path.join(target, "index.html");
    else return target;
  } catch { /* maybe /about -> about.html */ }
  if (!fs.existsSync(target) && fs.existsSync(file + ".html")) return file + ".html";
  return target;
}

const server = http.createServer((req, res) => {
  const started = Date.now();
  const done = (code) => { if (!quiet) console.log(`${code} ${req.method} ${req.url} ${Date.now() - started}ms`); };
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { Allow: "GET, HEAD" }).end(); return done(405); }
  const file = resolveFile(req.url);
  if (!file) { res.writeHead(400).end("Bad request"); return done(400); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // Serve the styled 404 page to browsers that asked for a page; plain text for everything else.
      const nf = path.join(root, "404.html");
      const wantsHtml = (req.headers.accept || "").includes("text/html") && fs.existsSync(nf);
      if (wantsHtml) {
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        if (req.method === "HEAD") res.end(); else fs.createReadStream(nf).pipe(res);
        return done(404);
      }
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
      return done(404);
    }
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Content-Length": st.size,
      "Cache-Control": "no-store",             // always fresh while you are testing
      "Service-Worker-Allowed": "/",
    });
    if (req.method === "HEAD") { res.end(); return done(200); }
    fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
    done(200);
  });
});

server.on("upgrade", (req, socket, head) => {
  if (req.url.startsWith("/wisp/")) wisp.routeRequest(req, socket, head);
  else socket.destroy();
});

/* ── listen (move to the next port if this one is taken) ── */
function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
}
function listen(port, triesLeft) {
  server.once("error", (e) => {
    if (e.code === "EADDRINUSE" && triesLeft > 0) { console.log(`Port ${port} is busy, trying ${port + 1}…`); listen(port + 1, triesLeft - 1); }
    else { console.error(e.message); process.exit(1); }
  });
  server.listen(port, host, () => {
    const shown = host === "0.0.0.0" || host === "::" ? "localhost" : host;
    const base = `http://${shown}:${port}`;
    console.log(`\n  Severe dev server\n`);
    console.log(`  Serving   ${root}`);
    console.log(`  Local     ${base}/`);
    console.log(`  Browser   ${base}/proxy.html`);
    console.log(`  Wisp      ws://${shown}:${port}/wisp/`);
    if (host === "0.0.0.0" || host === "::") for (const a of lanAddresses()) console.log(`  Network   http://${a}:${port}/   (service workers need https or localhost, so the proxy only works at the Local address)`);
    console.log(`\n  Ctrl+C to stop.\n`);
    if (flag("--open")) {
      const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
      import("node:child_process").then((cp) => cp.exec(`${cmd} ${base}/`));
    }
  });
}
listen(wantedPort, 20);
