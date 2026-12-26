# Local testing

```
npm install        # once
npm start          # serves this folder and prints the address
```

Options: `node dev-server.mjs [static-dir] [--port 8080] [--host 127.0.0.1] [--open] [--quiet]`

- Pass a folder to serve something else, e.g. `node dev-server.mjs ../public`.
- If the port is taken it moves to the next free one and prints the real address.
- It also runs a Wisp tunnel at `/wisp/`, and `proxy.html` uses it automatically when opened from
  localhost, so the browser page works with no external server. (A tunnel saved in Settings wins.)
- Service workers need https or localhost, so open the proxy at the `Local` address, not the LAN one.
- With the default host it only listens on this machine and the tunnel may reach your own local
  services (handy for testing). With `--host 0.0.0.0` that access is switched off.

## Proxy engines
`proxy.html` has three engines, switched with the toolbar toggle: **Scramjet** (`/sw.js`, prefix `/~/sj/`),
**Ultraviolet** (`/uv-sw.js`, scope/prefix `/~/uv/`, config in `/uv/uv.config.js`) and **GUST** (`gust.html`).
Ultraviolet talks to the Wisp tunnel through bare-mux (`/baremux/`) with the libcurl 1.x transport
(`/libcurl-bare/`); that is separate from `/libcurl/`, which is the newer transport Scramjet uses and is not
compatible with bare-mux.

## Servers
Settings -> Server lists public Wisp servers (Scramjet + Ultraviolet) and Bare servers (Ultraviolet only, via `/baremod/`),
plus "Auto (fastest Wisp)" and a custom Wisp URL. Edit the `WISP_SERVERS` / `BARE_SERVERS` arrays in `proxy.html` to change the list.

## Command bar (js/cmdbar.js)
Open with `/` or Ctrl/⌘+K. `?q` asks the AI, `>name` goes to a page, `:name` runs an action. Also: recent searches and
questions (Shift+Delete forgets one), a calculator (`2*(3+4)`), search shortcuts (`yt`, `w`, `gh`, `so`, `mdn`, `npm`, `r`,
`ddg`, `g`, `br`; edit `BANGS`), switching between open proxy tabs, and actions (theme, copy address, new/close/reload tab,
switch engine, proxy settings).

## Motion (seal-anim.css + seal-motion.js)
Linked on every page except gust.html. Page-to-page fades (cross-document view transitions), cards reveal as they scroll into
view (and when loaded later from the API), hover/tab/dock touches. All of it is off under prefers-reduced-motion.
To animate another kind of card, add its class to `SEL` in seal-motion.js.
