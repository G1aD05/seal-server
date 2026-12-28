// Cards under chat messages for server invites, YouTube videos and other links.
(() => {
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const link = (href, text) => el('a', { href, textContent: text, target: '_blank', rel: 'noopener noreferrer' });

  function youtubeId(u) {
    const host = u.hostname.replace(/^(www|m)\./, '');
    const id = host === 'youtu.be' ? u.pathname.slice(1)
      : host === 'youtube.com' ? u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/) || [])[1]
      : null;
    return /^[\w-]{11}$/.test(id || '') ? id : null;
  }

  function video(id) {
    const card = el('div', { className: 'dc-embed dc-embed-video' });
    const play = el('button', { type: 'button', textContent: '▶', ariaLabel: 'Play video' });
    // YouTube's player only loads once someone presses play.
    play.onclick = () => card.replaceChildren(el('iframe', { src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`, allow: 'autoplay; encrypted-media; fullscreen', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin', title: 'YouTube video' }));
    card.append(el('img', { src: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, alt: 'YouTube video', loading: 'lazy' }), play);
    return card;
  }

  function invite(code) {
    const card = el('div', { className: 'dc-embed', textContent: 'Loading invite…' });
    const api = (path, opts) => fetch(`/api/invites/${encodeURIComponent(code)}${path}`, opts).then(async r => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'That invite isn’t working.');
      return d;
    });
    api('').then(d => {
      const join = el('button', { type: 'button', className: 'dc-btn primary', textContent: d.alreadyIn ? 'Joined' : d.banned ? 'You’re banned' : 'Join server', disabled: d.alreadyIn || d.banned });
      join.onclick = async () => {
        join.disabled = true;
        try { await api('/accept', { method: 'POST' }); location.href = 'chat.html'; }
        catch (err) { join.textContent = err.message; }
      };
      card.replaceChildren(el('small', { textContent: 'You’ve been invited to a server' }), el('strong', { textContent: d.server.name }),
        el('small', { textContent: `${d.server.memberCount} member${d.server.memberCount === 1 ? '' : 's'}` }), join);
    }).catch(err => { card.textContent = err.message; });
    return card;
  }

  function cardFor(raw) {
    let u;
    try { u = new URL(raw); } catch { return null; }
    const code = u.searchParams.get('invite');
    if (code && u.host === location.host) return invite(code);
    const id = youtubeId(u);
    if (id) return video(id);
    if (/\.gif$|giphy\.com|tenor\.com/i.test(u.hostname + u.pathname)) return null; // chat already shows these
    // Other sites aren't contacted until the link is clicked.
    return el('div', { className: 'dc-embed' }, el('small', { textContent: u.hostname }), link(u.href, u.href.length > 90 ? u.href.slice(0, 90) + '…' : u.href));
  }

  function embed(body) {
    const copy = body.cloneNode(true);
    copy.querySelectorAll('.dc-embeds, [class*="reply"]').forEach(n => n.remove());
    const urls = [...new Set(copy.textContent.match(/https?:\/\/[^\s<>"]+[^\s<>".,!?)\]]/g) || [])].slice(0, 3);
    const key = urls.join(' ');
    if ((body.dataset.embeds || '') === key) return;
    body.dataset.embeds = key;
    body.querySelector(':scope > .dc-embeds')?.remove();
    const cards = urls.map(cardFor).filter(Boolean);
    if (cards.length) body.append(el('div', { className: 'dc-embeds' }, ...cards));
  }

  const scan = () => document.querySelectorAll('.dc-msg-body').forEach(embed);
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; scan(); });
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  scan();
})();
