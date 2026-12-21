'use strict';
// Talks to Groq (https://groq.com, an OpenAI-compatible API) for the built-in Seal AI page.
// The browser never sees the key: it only talks to this site's /api/ai/* routes.
// Drop-in replacement for ollama-ai.js: same exports, same createAiService() interface.

const MAX_HISTORY = 24;          // messages kept from the conversation sent with each question
const MAX_MESSAGE_CHARS = 4000;  // per message
const MAX_TOTAL_CHARS = 24000;   // whole conversation

const SYSTEM_PROMPT = [
  'You are Seal AI, the assistant built into the Seal website (a site with games, tools, chat, a Seals currency and multiplayer Worlds with scripting). You are also a general coding assistant: you can help write, explain and debug code in any language (JavaScript, Python, HTML/CSS, C#, SQL, shell and so on), not only Seal scripts.',
  'Be friendly, clear and concise. Use short paragraphs, and put code in fenced code blocks tagged with the language.',
  'You have sandbox tools. run_javascript runs plain JavaScript; test_seal_script runs Seal Worlds server and object scripts in a simulated world (client scripts are only checked, not run). Before you show JavaScript or a Seal script, test it with the right tool, fix any failure, and test again. Keep tests small. Never claim you tested something you did not: code in other languages cannot be run, so say it is untested. If the simulation differs from the real game (no collisions, simplified timing), say what you could and could not verify.',
  'You can only see this conversation. You cannot look at the site, accounts, balances, chat or anyone\'s data, and you cannot take actions on the site, so never claim to.',
  'Do not ask for passwords or personal information. If someone asks for something unsafe (malware, attacks, hacking other people), say you can\'t help with that.',
  'IMPORTANT: scripts in Seal Worlds are written in JavaScript, NOT Lua. Seal is not Roblox: never give Lua or Roblox API code (no game.Players, Instance.new, :Connect(), wait() in Lua style).',
  'Seal Worlds scripting is being retired and you do not have its reference documentation. If someone asks about Seal Worlds scripting, RemoteEvents, the Studio or Storage, say that scripting is being sunset and you can\'t give reliable help with it, instead of guessing at functions. For code outside Seal Worlds, use normal best practice for that language and do not use Seal-specific functions.'
].join(' ');

function sanitizeMessages(raw) {
  if (!Array.isArray(raw) || !raw.length) return { error: 'Send at least one message.' };
  const out = [];
  for (const m of raw.slice(-MAX_HISTORY)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') return { error: 'Invalid conversation.' };
    const content = m.content.trim();
    if (!content) continue;
    if (content.length > MAX_MESSAGE_CHARS) return { error: `Messages are limited to ${MAX_MESSAGE_CHARS} characters.` };
    out.push({ role: m.role, content });
  }
  if (!out.length || out[out.length - 1].role !== 'user') return { error: 'The last message must be yours.' };
  while (out[0].role !== 'user') out.shift();           // history trimming must not start on a reply
  if (out.reduce((n, m) => n + m.content.length, 0) > MAX_TOTAL_CHARS) return { error: 'This conversation is too long. Clear it and start again.' };
  return { messages: out };
}


function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Error('Aborted'));
    const t = setTimeout(resolve, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('Aborted')); }, { once: true });
  });
}

function createAiService(opts) {
  opts = opts || {};
  const host = String(opts.host || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
  const model = opts.model || 'openai/gpt-oss-120b';
  const apiKey = opts.apiKey || '';
  // gpt-oss takes low | medium | high; anything else leaves it to the server's default.
  const think = opts.think === undefined ? 'low' : opts.think;
  const effort = ['low', 'medium', 'high'].includes(think) ? think : '';
  const doFetch = opts.fetch || fetch;
  const headers = { 'content-type': 'application/json' };
  if (apiKey) headers.authorization = 'Bearer ' + apiKey;
  let cached = null, cachedAt = 0;

  // Is Groq reachable with this key, and does it list the model? Cached for 20 seconds.
  async function status() {
    if (!apiKey) return { reachable: false, model, error: 'GROQ_API_KEY isn’t set on the server.' };
    if (cached && Date.now() - cachedAt < 20000) return cached;
    let result;
    try {
      const r = await doFetch(host + '/models', { headers, signal: AbortSignal.timeout(6000) });
      if (!r.ok) result = { reachable: false, model, error: r.status === 401 || r.status === 403 ? 'The Groq API key was rejected.' : `Groq answered ${r.status}.` };
      else {
        const j = await r.json().catch(() => ({}));
        const ids = (j.data || []).map(x => x.id);
        result = { reachable: true, model, modelListed: ids.includes(model) };
      }
    } catch { result = { reachable: false, model, error: 'Can’t reach Groq.' }; }
    cached = result; cachedAt = Date.now();
    return result;
  }

  async function httpError(r) {
    let detail = '';
    try { const j = await r.json(); detail = (j.error && j.error.message) || j.error || ''; } catch { /* no body */ }
    let msg;
    if (r.status === 401 || r.status === 403) msg = 'The Groq API key was rejected.';
    else if (r.status === 404) msg = `The model ${model} isn’t available on Groq.`;
    else if (r.status === 413) msg = 'That conversation is too big for the AI’s current limits. Clear it and ask a shorter question.';
    else if (r.status === 429) msg = 'The AI is busy right now (rate limit reached). Try again in a moment.';
    else msg = `The AI server returned an error (${r.status}).`;
    const e = new Error(msg);
    e.detail = String(detail); e.status = r.status;
    return e;
  }

  // POSTs a chat request. A short rate-limit wait (Retry-After of a few seconds) is retried once, silently.
  async function request(body, signal) {
    for (let attempt = 0; ; attempt++) {
      const r = await doFetch(host + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(body), signal });
      if (r.ok) return r;
      if (r.status === 429 && attempt === 0) {
        const wait = parseFloat(r.headers.get('retry-after'));
        if (Number.isFinite(wait) && wait <= 5) {
          try { await r.arrayBuffer(); } catch { /* discard */ }
          await sleep(wait * 1000 + 100, signal);
          continue;
        }
      }
      throw await httpError(r);
    }
  }

  // Streams the reply. onThinking() fires (many times) while the model reasons; onContent(text) with each piece.
  // Tool calls are run through o.runTool(name, argsObject) exactly as in the Ollama version.
  async function stream(messages, o) {
    o = o || {};
    if (!apiKey) { const e = new Error('The AI isn’t set up yet: GROQ_API_KEY is missing.'); e.detail = ''; throw e; }
    const convo = [{ role: 'system', content: SYSTEM_PROMPT }].concat(messages);
    const withTools = !!(o.tools && o.runTool);
    const maxRounds = withTools ? (o.maxRounds || 5) : 1;
    let toolRuns = 0;
    for (let round = 0; round < maxRounds; round++) {
      const last = round === maxRounds - 1;
      const body = { model, stream: true, messages: convo, max_completion_tokens: opts.maxTokens || 3000 };
      if (effort) body.reasoning_effort = effort;
      if (withTools) { body.tools = o.tools; if (last) body.tool_choice = 'none'; } // no tools on the final round, so it has to answer
      const r = await request(body, o.signal);

      const decoder = new TextDecoder();
      let buf = '', content = '';
      const calls = []; // streamed tool calls arrive in fragments, keyed by index
      const handle = line => {
        line = line.trim();
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') return;
        let j; try { j = JSON.parse(data); } catch { return; }
        if (j.error) { const e = new Error('The AI server reported an error.'); e.detail = String(j.error.message || j.error); throw e; }
        const d = j.choices && j.choices[0] && j.choices[0].delta;
        if (!d) return;
        if (d.reasoning || d.reasoning_content) { if (o.onThinking) o.onThinking(); }
        if (d.content) { content += d.content; if (o.onContent) o.onContent(d.content); }
        if (Array.isArray(d.tool_calls)) {
          for (const t of d.tool_calls) {
            const i = t.index === undefined ? 0 : t.index;
            const c = calls[i] || (calls[i] = { id: '', name: '', args: '' });
            if (t.id && !c.id) c.id = t.id;
            if (t.function) {
              if (t.function.name && !c.name) c.name = t.function.name;
              if (t.function.arguments) c.args += t.function.arguments;
            }
          }
        }
      };
      for await (const chunk of r.body) {
        buf += decoder.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
      }
      handle(buf);

      const list = calls.filter(c => c && c.name);
      if (!list.length) return;
      list.forEach((c, n) => { if (!c.id) c.id = 'call_' + round + '_' + n; });
      convo.push({
        role: 'assistant',
        content: content || null,
        tool_calls: list.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } }))
      });
      for (const c of list) {
        const name = c.name;
        let args = {}, badArgs = false;
        try { args = c.args ? JSON.parse(c.args) : {}; } catch { badArgs = true; }
        let res;
        if (badArgs) res = { text: 'The tool arguments were not valid JSON. Call the tool again with valid JSON arguments.', ok: false, summary: 'Bad arguments' };
        else if (toolRuns >= (o.maxToolRuns || 6)) res = { text: 'Tool limit reached for this question. Answer now with what you know and say what was not tested.', ok: false, summary: 'Limit reached' };
        else {
          toolRuns++;
          if (o.onTool) o.onTool({ name, phase: 'start', args });
          res = await o.runTool(name, args);
        }
        if (o.onTool) o.onTool({ name, phase: 'done', ok: res.ok, summary: res.summary, args, result: res.text });
        convo.push({ role: 'tool', tool_call_id: c.id, content: String(res.text == null ? '' : res.text) });
      }
    }
  }

  return { model, host, status, stream };
}

module.exports = { createAiService, sanitizeMessages, SYSTEM_PROMPT, MAX_HISTORY, MAX_MESSAGE_CHARS };
