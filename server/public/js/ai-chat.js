/* Seal AI page. The conversation lives only in this tab (nothing is saved); each question sends the
   recent history to /api/ai/chat, which streams the answer back as one JSON object per line. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var history = [], busy = false, controller = null;

  /* Markdown and LaTeX come from js/seal-md.js; code blocks keep their Copy / Download bar. */
  function codeBlock(lang, body) {
        var wrap = document.createElement('div'); wrap.className = 'ai-code';
        var pre = document.createElement('pre'), code = document.createElement('code');
        code.textContent = body; pre.appendChild(code);
        var bar = document.createElement('div'); bar.className = 'ai-code-bar';
        var label = document.createElement('span'); label.textContent = lang || 'code';
        var copy = document.createElement('button'); copy.type = 'button'; copy.className = 'ai-code-btn'; copy.textContent = 'Copy'; copy.setAttribute('data-act', 'copy');
        var dl = document.createElement('button'); dl.type = 'button'; dl.className = 'ai-code-btn'; dl.textContent = 'Download'; dl.setAttribute('data-act', 'download'); dl.setAttribute('data-lang', lang);
        bar.append(label, copy, dl); wrap.append(bar, pre); return wrap;
  }
  function render(target, text) { window.SealMD.render(target, text, codeBlock); }

  function addMessage(role) {
    var row = document.createElement('div'); row.className = 'ai-msg ai-' + role;
    var who = document.createElement('div'); who.className = 'ai-who'; who.textContent = role === 'user' ? 'You' : 'Seal AI';
    var body = document.createElement('div'); body.className = 'ai-body';
    row.append(who, body); $('ai-log').appendChild(row);
    $('ai-empty').classList.add('hidden');
    $('ai-log').scrollTop = $('ai-log').scrollHeight;
    return body;
  }
  var EXT = { javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', python: 'py', py: 'py', html: 'html', css: 'css', json: 'json', sql: 'sql', bash: 'sh', sh: 'sh', shell: 'sh', csharp: 'cs', cs: 'cs', java: 'java', c: 'c', cpp: 'cpp', go: 'go', rust: 'rs', ruby: 'rb', php: 'php', lua: 'lua', markdown: 'md', md: 'md', yaml: 'yml', yml: 'yml', xml: 'xml' };
  $('ai-log').addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.ai-code-btn'); if (!b) return;
    var code = b.closest('.ai-code').querySelector('code').textContent;
    if (b.getAttribute('data-act') === 'copy') {
      var done = function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1200); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, function () {}); 
    } else {
      var ext = EXT[b.getAttribute('data-lang')] || 'txt';
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([code], { type: 'text/plain' })); a.download = 'seal-ai-code.' + ext;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    }
  });
  /* A collapsible card for each sandbox test the AI ran. */
  function toolCard(row, m, card) {
    if (!card) {
      card = document.createElement('details'); card.className = 'ai-tool ai-tool-run';
      var sum = document.createElement('summary'); card.appendChild(sum);
      var inner = document.createElement('pre'); inner.className = 'ai-tool-out'; card.appendChild(inner);
      row.insertBefore(card, row.querySelector('.ai-body'));
    }
    var sm = card.querySelector('summary'), out = card.querySelector('.ai-tool-out');
    if (m.phase === 'start') { sm.textContent = 'Testing in the sandbox…'; }
    else {
      card.classList.remove('ai-tool-run'); card.classList.toggle('ai-tool-bad', !m.ok);
      sm.textContent = (m.ok ? '\u2713 ' : '\u2717 ') + (m.summary || 'Sandbox test') + (m.ok ? '' : ' (found a problem)');
      var src = m.args && (m.args.code || m.args.source);
      out.textContent = (src ? 'Script:\n' + src + '\n\n' : '') + 'Result:\n' + (m.result || '');
    }
    return card;
  }
  function setBusy(on) {
    busy = on; $('ai-send').classList.toggle('hidden', on); $('ai-stop').classList.toggle('hidden', !on); $('ai-input').disabled = false;
  }
  function notice(text) { var n = $('ai-notice'); n.textContent = text || ''; n.classList.toggle('hidden', !text); }
  function autosize() { var t = $('ai-input'); t.style.height = 'auto'; t.style.height = Math.min(160, t.scrollHeight) + 'px'; }

  async function ask(text) {
    notice('');
    history.push({ role: 'user', content: text });
    render(addMessage('user'), text);
    var body = addMessage('assistant'), answer = '', openCard = null;
    body.classList.add('ai-pending'); body.textContent = 'Thinking…';
    setBusy(true); controller = new AbortController();
    try {
      var res = await fetch('/api/ai/chat', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: history }), signal: controller.signal });
      if (!res.ok) { var j = {}; try { j = await res.json(); } catch (e) { /* no body */ } throw new Error(j.error || 'The AI could not answer (' + res.status + ').'); }
      var reader = res.body.getReader(), dec = new TextDecoder(), buf = '';
      for (;;) {
        var r = await reader.read(); if (r.done) break;
        buf += dec.decode(r.value, { stream: true });
        var i;
        while ((i = buf.indexOf('\n')) >= 0) {
          var line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          var m; try { m = JSON.parse(line); } catch (e) { continue; }
          if (m.type === 'content') { answer += m.text; body.classList.remove('ai-pending'); render(body, answer); $('ai-log').scrollTop = $('ai-log').scrollHeight; }
          else if (m.type === 'tool') { body.classList.remove('ai-pending'); if (!answer) body.textContent = ''; openCard = toolCard(body.parentNode, m, m.phase === 'start' ? null : openCard); if (m.phase === 'done') openCard = null; $('ai-log').scrollTop = $('ai-log').scrollHeight; }
          else if (m.type === 'error') throw new Error(m.error);
        }
      }
      if (!answer) throw new Error('The AI sent an empty answer. Try again.');
      history.push({ role: 'assistant', content: answer });
    } catch (err) {
      if (err.name === 'AbortError') {                      // the Stop button: keep what arrived
        if (answer) history.push({ role: 'assistant', content: answer }); else { history.pop(); body.parentNode.remove(); }
      } else {
        history.pop(); if (!answer) body.parentNode.remove();
        notice(err.message || 'Something went wrong.');
      }
    } finally { body.classList.remove('ai-pending'); setBusy(false); controller = null; $('ai-input').focus(); }
  }

  function send() {
    if (busy) return;
    var t = $('ai-input'), text = t.value.trim();
    if (!text) return;
    t.value = ''; autosize(); ask(text);
  }

  /* A conversation started in the command bar (js/cmdbar.js) is handed over through sessionStorage. */
  function restoreHandoff() {
    try {
      var raw = sessionStorage.getItem('seal.cmdbar.ai'); if (!raw) return;
      sessionStorage.removeItem('seal.cmdbar.ai');
      var h = JSON.parse(raw); if (!Array.isArray(h)) return;
      h.forEach(function (m) {
        if (!m || typeof m.content !== 'string' || !m.content) return;
        var role = m.role === 'user' ? 'user' : 'assistant';
        history.push({ role: role, content: m.content });
        render(addMessage(role), m.content);
      });
    } catch (e) { /* ignore a bad handoff */ }
  }

  async function init() {
    var signedIn = typeof CURRENT_USER !== 'undefined' && !!(CURRENT_USER && CURRENT_USER.username);
    $('ai-signed-out').classList.toggle('hidden', signedIn); $('ai-app').classList.toggle('hidden', !signedIn);
    if (!signedIn) return;
    restoreHandoff();
    try {
      var st = await (await fetch('/api/ai/status', { credentials: 'same-origin' })).json();
      $('ai-model').textContent = st.model ? 'Model: ' + st.model : '';
      if (!st.enabled) { notice((st.reason || 'The AI isn’t available right now.') + ' Ask whoever runs the site to check the Ollama setup.'); $('ai-input').disabled = true; $('ai-send').disabled = true; }
    } catch (e) { notice('Couldn’t check whether the AI is available.'); }
  }

  $('ai-form').addEventListener('submit', function (e) { e.preventDefault(); send(); });
  $('ai-input').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  $('ai-input').addEventListener('input', autosize);
  $('ai-stop').addEventListener('click', function () { if (controller) controller.abort(); });
  $('ai-clear').addEventListener('click', function () {
    if (controller) controller.abort();
    history = []; var log = $('ai-log'); Array.prototype.slice.call(log.querySelectorAll('.ai-msg')).forEach(function (n) { n.remove(); }); $('ai-empty').classList.remove('hidden'); notice('');
  });
  $('ai-empty').addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button[data-ask]');
    if (b && !busy && !$('ai-input').disabled) ask(b.getAttribute('data-ask'));
  });
  document.addEventListener('seal:user-ready', init);
  if (typeof initSealPage === 'function') initSealPage();
})();
