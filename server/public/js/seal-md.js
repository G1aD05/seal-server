/* Safe Markdown + LaTeX for the AI (AI page and command bar). Text only ever goes in as text nodes;
   math is drawn by the self-hosted KaTeX in /katex/.  SealMD.render(target, text, codeBlock) */
(function () {
  'use strict';
  var waiting = [], loading = false;
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function styles(into) {
    if (into.querySelector('link[data-katex]')) return;
    var l = el('link'); l.rel = 'stylesheet'; l.href = '/katex/katex.min.css'; l.setAttribute('data-katex', ''); into.appendChild(l);
  }
  function draw(m) { try { window.katex.render(m.tex, m.node, { displayMode: m.block, throwOnError: false, trust: false, maxExpand: 500, maxSize: 20 }); } catch (e) { /* leave the source */ } }
  function math(tex, block) {
    var m = { node: el(block ? 'div' : 'span', block ? 'md-math' : '', tex), tex: tex, block: block };
    if (window.katex) draw(m);
    else {
      waiting.push(m);
      if (!loading) {
        loading = true;
        var s = el('script'); s.src = '/katex/katex.min.js';
        s.onload = function () { waiting.splice(0).forEach(draw); };
        s.onerror = function () { loading = false; s.remove(); };
        document.head.appendChild(s);
      }
    }
    return m.node;
  }
  // code | \(..\) | \[..\] | $$..$$ | $..$ | link | bold | strike | italic | escape
  var INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\$(?![\s$])((?:\\.|[^$\\\n])*?(?:\\.|[^\s$\\]))\$(?!\d)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([\s\S]+?)\*\*|~~([\s\S]+?)~~|\*(?![\s*])([^*\n]*[^\s*])\*|\\([\\`*_{}\[\]()#+\-.!|$~>])/;
  function inline(parent, text) {
    var m, n;
    while ((m = INLINE.exec(text))) {
      if (m.index) parent.appendChild(document.createTextNode(text.slice(0, m.index)));
      if (m[2] != null) n = el('code', '', m[2]);
      else if (m[3] != null) n = math(m[3], false);
      else if (m[4] != null || m[5] != null) n = math(m[4] != null ? m[4] : m[5], true);
      else if (m[6] != null) n = math(m[6], false);
      else if (m[7] != null) { n = el('a'); n.href = m[8]; n.target = '_blank'; n.rel = 'noopener noreferrer'; inline(n, m[7]); }
      else if (m[13] != null) n = document.createTextNode(m[13]);
      else { n = el(m[9] != null ? 'strong' : m[10] != null ? 'del' : 'em'); inline(n, m[9] || m[10] || m[11]); }
      parent.appendChild(n); text = text.slice(m.index + m[0].length);
    }
    if (text) parent.appendChild(document.createTextNode(text));
  }
  var ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/, RULE = /^\s*([-*_])(\s*\1){2,}\s*$/,
      SPECIAL = /^\s*(```|\\\[|\$\$|#{1,6}\s|>)/, SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  function cells(l) { return l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(function (c) { return c.trim(); }); }
  function blocks(target, lines, code) {
    var i = 0, m, n;
    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim()) { i++; continue; }
      if ((m = /^\s*```\s*([\w+#.-]*)/.exec(line))) {           // an unclosed fence still shows while streaming
        var body = [];
        for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) body.push(lines[i]);
        i++; target.appendChild(code(m[1].toLowerCase(), body.join('\n')));
      } else if ((m = /^\s*(\\\[|\$\$)(.*)$/.exec(line))) {
        var end = m[1] === '$$' ? '$$' : '\\]', tex = [], rest = m[2], at;
        while ((at = rest.indexOf(end)) < 0 && i + 1 < lines.length) { tex.push(rest); rest = lines[++i]; }
        i++;
        if (at < 0) { target.appendChild(el('div', '', tex.concat(rest).join('\n'))); continue; }
        tex.push(rest.slice(0, at)); target.appendChild(math(tex.join('\n').trim(), true));
        if (rest.slice(at + 2).trim()) { n = el('p'); inline(n, rest.slice(at + 2).trim()); target.appendChild(n); }
      } else if ((m = /^\s*(#{1,6})\s+(.*)$/.exec(line))) { n = el('h' + m[1].length); inline(n, m[2]); target.appendChild(n); i++; }
      else if (RULE.test(line)) { target.appendChild(el('hr')); i++; }
      else if (/^\s*>/.test(line)) {
        var q = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) q.push(lines[i].replace(/^\s*>\s?/, ''));
        n = el('blockquote'); blocks(n, q, code); target.appendChild(n);
      } else if ((m = ITEM.exec(line))) {
        var ordered = /\d/.test(m[2]), indent = m[1].length, list = el(ordered ? 'ol' : 'ul'), li = null, sub = [];
        if (ordered) list.start = parseInt(m[2], 10);
        var flush = function () { if (li && sub.length) blocks(li, sub, code); sub = []; };
        for (; i < lines.length; i++) {
          var x = ITEM.exec(lines[i]);
          if (x && x[1].length <= indent) {
            if (/\d/.test(x[2]) !== ordered) break;
            flush(); li = el('li'); inline(li, x[3]); list.appendChild(li);
          } else if (/^\s+\S/.test(lines[i])) sub.push(lines[i].slice(indent + 2));
          else if (!lines[i].trim() && /^(\s+\S|\s*([-*+]|\d+[.)])\s)/.test(lines[i + 1] || '')) continue;
          else break;
        }
        flush(); target.appendChild(list);
      } else if (line.indexOf('|') >= 0 && SEP.test(lines[i + 1] || '') && lines[i + 1].indexOf('|') >= 0) {
        var wrap = el('div', 'md-table'), table = el('table'), tag = 'th';
        for (; i < lines.length && lines[i].indexOf('|') >= 0; i++) {
          var tr = el('tr');
          cells(lines[i]).forEach(function (c) { var td = el(tag); inline(td, c); tr.appendChild(td); });
          table.appendChild(tr);
          if (tag === 'th') { tag = 'td'; i++; }
        }
        wrap.appendChild(table); target.appendChild(wrap);
      } else {
        var p = [line];
        for (i++; i < lines.length && lines[i].trim() && !SPECIAL.test(lines[i]) && !ITEM.test(lines[i]) && !RULE.test(lines[i]) && !(lines[i].indexOf('|') >= 0 && SEP.test(lines[i + 1] || '')); i++) p.push(lines[i]);
        n = el('p'); inline(n, p.join('\n')); target.appendChild(n);
      }
    }
  }
  var CSS = '.md p,.md ul,.md ol,.md blockquote,.md .md-table,.md h1,.md h2,.md h3,.md h4{margin:0 0 8px}.md p{white-space:pre-wrap}' +
    '.md>:last-child{margin-bottom:0}.md h1{font-size:1.35em}.md h2{font-size:1.22em}.md h3,.md h4{font-size:1.08em}.md ul,.md ol{padding-left:22px}' +
    '.md ul{list-style:disc}.md ol{list-style:decimal}.md blockquote{border-left:3px solid currentColor;padding-left:10px;opacity:.8}' +
    '.md .md-table,.md .md-math{overflow-x:auto;max-width:100%}.md table{border-collapse:collapse}.md th,.md td{border:1px solid rgba(128,128,128,.4);padding:4px 10px;text-align:left}.md a{color:var(--accent,#ff7ab8)}';
  window.SealMD = {
    render: function (target, text, code) {
      var root = target.getRootNode(), into = root === document ? document.head : root;
      styles(document.head); styles(into);                 // fonts must be declared on the page, rules inside the shadow root
      if (!into.querySelector('style[data-md]')) { var s = el('style', '', CSS); s.setAttribute('data-md', ''); into.appendChild(s); }
      target.textContent = ''; target.classList.add('md');
      blocks(target, String(text).replace(/\r/g, '').split('\n'), code);
    }
  };
})();
