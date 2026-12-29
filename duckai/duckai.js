'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const vm = require('node:vm');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const AUTHOR = 'AvarynDev';
const BASE = 'https://duck.ai';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';
const STACK = 'Error\n    at l (https://duck.ai/dist/duckai-dist/entry.duckai.js:2:2129171)\n'
  + '    at async https://duck.ai/dist/duckai-dist/entry.duckai.js:2:1859809';
const MODELS = [
  'gpt-6-luna',
  'gpt-5.6-luna',
  'gpt-5.4-nano',
  'gpt-5.4-mini',
  'claude-haiku-4-5',
  'mistral-small-2603',
  'tinfoil/gpt-oss-120b',
  'tinfoil/gemma4-31b',
];
const TOOLS = [
  'WebSearch', 'SearchResults', 'FindInDocument', 'SportsLookup',
  'ReadDocument', 'ReadDocumentSelection', 'GenerateImage',
];
const DEFAULT_MODEL = 'gpt-6-luna';
const CUSTOMIZE = {
  tones: ['casual', 'professional', 'friendly', 'playful', 'empathic', 'ducky'],
  lengths: ['shortest', 'short', 'normal'],
  roles: [
    'brainstorm_partner', 'career_strategist', 'coding_coach', 'editor',
    'entertainment_guide', 'fitness_guru', 'gardener', 'head_chef',
    'high_school_teacher', 'homework_helper', 'language_tutor', 'life_coach',
    'marketer', 'product_manager', 'public_speaking_coach',
    'social_media_copywriter', 'storyteller', 'summarizer',
    'tech_support_specialist', 'translator', 'travel_guide',
    'trivia_expert', 'writer',
  ],
};
const SESSION_DIR = path.join(__dirname, '.duckai');
const SETTINGS_FILE = path.join(SESSION_DIR, 'settings.json');
const QUEUE_GAP_MS = 5000;
const BLOCK_MS = 30 * 1000;
let blockedUntil = 0;
let queue = Promise.resolve();

function sessionPath(id) {
  if (!/^[A-Za-z0-9_-]+$/.test(String(id || ''))) throw new Error('invalid session id');
  return path.join(SESSION_DIR, `${id}.json`);
}

function loadSettings() {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch {}
  return {
    model: DEFAULT_MODEL, tone: '', length: '', role: '',
    stream: false, tools: false, ...data,
  };
}

function buildTransientPrompt(settings) {
  const parts = [];
  if (settings.role) parts.push(`Role: ${CUSTOMIZE.roles.includes(settings.role) ? settings.role.replaceAll('_', ' ') : settings.role}.`);
  if (settings.tone) parts.push(`Tone: ${settings.tone}.`);
  if (settings.length === 'shortest') parts.push('Keep the answer as short as possible.');
  else if (settings.length === 'short') parts.push('Keep the answer short and concise.');
  return parts.join(' ');
}

function saveSettings(patch) {
  fs.mkdirSync(SESSION_DIR, { recursive: true });
  const data = { ...loadSettings(), ...patch };
  const tmp = `${SETTINGS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, SETTINGS_FILE);
  return data;
}

function makeSession() {
  return {
    id: `c_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    created: Date.now(),
    updated: Date.now(),
    feVersion: '',
    cookies: {},
    nextChallenge: '',
    durable: null,
    messages: [],
  };
}

function ensureDurable(session) {
  if (!session) return undefined;
  if (!session.durable || !session.durable.publicKey || !session.durable.conversationId) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' });
    jwk.alg = 'RSA-OAEP';
    jwk.use = 'enc';
    jwk.ext = true;
    jwk.key_ops = ['encrypt'];
    session.durable = {
      conversationId: crypto.randomBytes(16).toString('hex'),
      publicKey: jwk,
      privateKey: privateKey.export({ format: 'jwk', type: 'pkcs8' }),
    };
  }
  session.durable.messageId = crypto.randomBytes(16).toString('hex');
  return {
    messageId: session.durable.messageId,
    conversationId: session.durable.conversationId,
    publicKey: session.durable.publicKey,
  };
}

function loadSession(id) {
  try {
    return JSON.parse(fs.readFileSync(sessionPath(id), 'utf8'));
  } catch {
    return null;
  }
}

function saveSession(session) {
  fs.mkdirSync(SESSION_DIR, { recursive: true });
  const file = sessionPath(session.id);
  const tmp = `${file}.tmp`;
  session.updated = Date.now();
  fs.writeFileSync(tmp, JSON.stringify(session, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function listSessions() {
  try {
    return fs.readdirSync(SESSION_DIR)
      .filter((f) => /^c_[A-Za-z0-9_-]+\.json$/.test(f))
      .map((f) => {
        const s = JSON.parse(fs.readFileSync(path.join(SESSION_DIR, f), 'utf8'));
        return { id: s.id, created: s.created, updated: s.updated, turns: Math.floor((s.messages || []).length / 2) };
      })
      .sort((a, b) => b.updated - a.updated);
  } catch {
    return [];
  }
}

function deleteSession(id) {
  try {
    fs.unlinkSync(sessionPath(id));
    return true;
  } catch {
    return false;
  }
}

function pdfPart(file) {
  const full = path.resolve(file);
  if (path.extname(full).toLowerCase() !== '.pdf') throw new Error(`unsupported pdf: ${file}`);
  return {
    type: 'file', content: fs.readFileSync(full).toString('base64'),
    encoding: 'base64', mimeType: 'application/pdf', filename: path.basename(full),
  };
}

function decryptDurable(value, session) {
  if (typeof value !== 'string' || !session || !session.durable || !session.durable.privateKey) {
    return value;
  }
  const parts = value.split('.');
  if (parts.length !== 5) return value;
  try {
    const [header, encKey, nonce, ciphertext, tag] = parts.map((p) => Buffer.from(p, 'base64url'));
    const meta = JSON.parse(header.toString('utf8'));
    if (meta.alg !== 'RSA-OAEP-256' || meta.enc !== 'A256GCM') return value;
    const privateKey = crypto.createPrivateKey({ key: session.durable.privateKey, format: 'jwk' });
    const aesKey = crypto.privateDecrypt({
      key: privateKey,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    }, encKey);
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, nonce);
    decipher.setAuthTag(tag);
    decipher.setAAD(Buffer.from(parts[0], 'utf8'));
    let out = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    if (meta.zip === 'GZIP') out = zlib.gunzipSync(out);
    return out.toString('utf8');
  } catch {
    return value;
  }
}

function captureCookies(res, session) {
  if (!session || !res.headers.getSetCookie) return;
  for (const line of res.headers.getSetCookie()) {
    const pair = line.split(';')[0];
    const idx = pair.indexOf('=');
    if (idx > 0) session.cookies[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  }
}

function enqueue(job) {
  const result = queue.then(job, job);
  queue = result.catch(() => {}).then(() => new Promise((r) => setTimeout(r, QUEUE_GAP_MS)));
  return result;
}
class Element {}
class HTMLElement extends Element {}
class HTMLDivElement extends HTMLElement {}
class HTMLIFrameElement extends HTMLElement {}
class Window {}
class Document {}
class Node {}
class NodeList {}

function sha64(value) {
  return crypto.createHash('sha256').update(String(value)).digest('base64');
}

function base64Json(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64');
}

function listModels() {
  return [...MODELS];
}

function toolChoiceOf(opts, settings) {
  const choice = {};
  if (opts.web || settings.web) choice.WebSearch = true;
  if (opts.image || settings.image) choice.GenerateImage = true;
  if (opts.read || settings.read) choice.ReadDocument = true;
  if (opts.tools || settings.tools) for (const t of TOOLS) choice[t] = true;
  return Object.keys(choice).length ? choice : null;
}

async function bootstrap() {
  const res = await fetch(`${BASE}/`, {
    headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000),
  });
  const html = await res.text();
  const tag = html.match(/data-version-tag="([^"]+)"/)?.[1] || 'dev';
  const sha = html.match(/data-version-sha="([^"]+)"/)?.[1] || 'hash';
  return `${tag}-${sha}`;
}

function makeSandbox() {
  let win;
  let doc;
  const styleObj = () => {
    const base = {
      display: 'block', visibility: 'visible', position: 'static', opacity: '1',
      fontSize: '16px', width: '17px', height: '35px',
      color: 'rgb(0, 0, 0)', backgroundColor: 'rgba(0, 0, 0, 0)',
    };
    return new Proxy(base, {
      get(t, k) { return k === 'getPropertyValue' ? (n) => t[n] || '' : (t[k] ?? ''); },
    });
  };
  const elem = (tag) => {
    const proto = tag === 'div' ? HTMLDivElement.prototype
      : tag === 'iframe' ? HTMLIFrameElement.prototype : HTMLElement.prototype;
    const o = Object.create(proto);
    Object.assign(o, { tagName: tag, style: {}, children: [], attributes: {} });
    return new Proxy(o, {
      get(t, k) {
        if (k in t) return t[k];
        if (k === 'getAttribute') return (n) => t.attributes[n] ?? null;
        if (k === 'setAttribute') return (n, v) => { t.attributes[n] = v; };
        if (k === 'querySelector') return () => null;
        if (k === 'querySelectorAll') return () => new NodeList();
        if (k === 'appendChild') return (c) => { t.children.push(c); return c; };
        if (k === 'removeChild') return (c) => c;
        if (k === 'contentWindow') return tag === 'iframe' ? win : undefined;
        if (k === 'contentDocument') return tag === 'iframe' ? doc : undefined;
        if (k === 'getBoundingClientRect') {
          return () => ({ width: 17, height: 35, top: 0, left: 0, right: 17, bottom: 35, x: 0, y: 0 });
        }
        if (['offsetWidth', 'clientWidth', 'scrollWidth'].includes(k)) return 17;
        if (['offsetHeight', 'clientHeight'].includes(k)) return 35;
        if (k === 'scrollHeight') return 19;
        return undefined;
      },
      set(t, k, v) { t[k] = v; return true; },
    });
  };
  const body = elem('body');
  doc = new Proxy(Object.create(Document.prototype), {
    get(t, k) {
      if (k === 'body') return body;
      if (k === 'documentElement' || k === 'head') return body;
      if (k === 'createElement') return elem;
      if (k === 'querySelector') return () => null;
      if (k === 'querySelectorAll' || k === 'getElementsByTagName') return () => new NodeList();
      return t[k];
    },
  });
  const nav = new Proxy({
    userAgent: UA,
    appVersion: UA.replace('Mozilla/', ''),
    webdriver: false,
  }, { get(t, k) { return k in t ? t[k] : undefined; } });
  win = new Proxy({
    document: doc, navigator: nav,
    location: { href: `${BASE}/` },
    getComputedStyle: () => styleObj(),
  }, {
    get(t, k) {
      if (k === Symbol.toStringTag) return 'Window';
      if (k in t) return t[k];
      if (k === 'self' || k === 'top' || k === 'parent' || k === 'window') return win;
      return undefined;
    },
  });
  const sb = new Proxy({
    window: win, document: doc, navigator: nav,
    console, Promise, JSON, Math, Array, String, Number, Object,
    parseInt, parseFloat, setTimeout, clearTimeout, Date, RegExp,
    Error, TypeError, Map, Set, Uint8Array, Uint32Array, Int32Array,
    ArrayBuffer, TextEncoder, TextDecoder, atob, btoa,
    crypto: crypto.webcrypto,
    Element, HTMLElement, HTMLDivElement, HTMLIFrameElement,
    Window, Document, Node, NodeList,
    location: { href: `${BASE}/` },
    screen: { width: 1920, height: 1080 },
    innerWidth: 1920, innerHeight: 1080,
    getComputedStyle: () => styleObj(),
  }, {
    get(t, k) {
      if (k === 'window' || k === 'self' || k === 'globalThis' || k === 'top' || k === 'parent') return sb;
      if (k === Symbol.toStringTag) return 'Window';
      return t[k];
    },
  });
  return sb;
}

async function solveChallenge(challengeB64) {
  const code = Buffer.from(challengeB64, 'base64').toString('utf8');
  const preamble = 'globalThis.window=globalThis;globalThis.self=globalThis;globalThis.top=globalThis;';
  return vm.runInNewContext(preamble + code, makeSandbox(), { timeout: 5000 });
}

async function proofFromChallenge(challenge, minDuration = 250) {
  const start = Date.now();
  const raw = await solveChallenge(challenge);
  await new Promise((r) => setTimeout(r, Math.max(0, minDuration - (Date.now() - start))));
  return base64Json({
    server_hashes: raw.server_hashes || [],
    client_hashes: (raw.client_hashes || []).map(sha64),
    signals: raw.signals || {},
    meta: {
      ...(raw.meta || {}),
      origin: BASE,
      stack: STACK,
      duration: String(Math.max(minDuration, Date.now() - start)),
    },
  });
}

async function freshProof(feVersion, cookie = '', session = null) {
  const res = await fetch(`${BASE}/duckchat/v1/status`, {
    headers: {
      'user-agent': UA,
      'x-vqd-accept': '1',
      'Cache-Control': 'no-store',
      'x-fe-version': feVersion,
      'Origin': BASE,
      'Referer': `${BASE}/`,
      'Accept': '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      ...(cookie ? { cookie } : {}),
    },
    signal: AbortSignal.timeout(30000),
  });
  captureCookies(res, session);
  const challenge = res.headers.get('x-vqd-hash-1');
  if (!challenge) throw new Error(`challenge missing (HTTP ${res.status})`);
  return proofFromChallenge(challenge);
}

function newSseState() {
  return {
    answer: '', id: '', created: null, model: '', title: '', reasoning: '',
    sources: [], images: [], files: [], toolCalls: [],
  };
}

function pushMedia(node, state) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const item of node) pushMedia(item, state); return; }
  for (const key of ['image', 'dataUrl', 'src', 'url', 'content', 'data', 'file']) {
    const value = node[key];
    if (typeof value !== 'string') continue;
    if ((value.startsWith('data:image/') || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(value))
      && !state.images.includes(value)) state.images.push(value);
    else if ((value.startsWith('data:application/pdf')
      || /\.(pdf|docx?|txt|csv|xlsx?)(\?|$)/i.test(value))
      && !state.files.includes(value)) state.files.push(value);
  }
  for (const key of ['data', 'content', 'parts', 'result', 'source']) {
    if (node[key] && typeof node[key] === 'object') pushMedia(node[key], state);
  }
}

async function saveMedia(state) {
  const dir = path.join(SESSION_DIR, 'media');
  const saved = [];
  const items = [
    ...state.images.map((value) => ({ value, kind: 'image' })),
    ...state.files.map((value) => ({ value, kind: 'file' })),
  ];
  for (const { value, kind } of items.slice(0, 8)) {
    try {
      let buf;
      let ext;
      if (value.startsWith('data:')) {
        const m = value.match(/^data:([^;]+);base64,(.+)$/s);
        if (!m) continue;
        buf = Buffer.from(m[2], 'base64');
        ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
          'image/gif': 'gif', 'application/pdf': 'pdf' })[m[1]]
          || (kind === 'image' ? 'png' : 'bin');
      } else {
        const res = await fetch(value, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) continue;
        buf = Buffer.from(await res.arrayBuffer());
        ext = (value.split('?')[0].match(/\.([a-z0-9]{2,5})$/i) || [])[1] || (kind === 'image' ? 'png' : 'bin');
      }
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.${ext}`);
      fs.writeFileSync(file, buf);
      saved.push({ kind, file, bytes: buf.length });
    } catch {}
  }
  return saved;
}

function collectEvent(ev, state, onDelta) {
  if (ev.action === 'error') throw new Error(ev.message || `duck.ai error ${ev.status || ''}`);
  if (typeof ev.message === 'string') {
    state.answer += ev.message;
    if (onDelta) onDelta(ev.message);
  }
  if (typeof ev.reasoning === 'string') state.reasoning += ev.reasoning;
  if (typeof ev.title === 'string') state.title = ev.title;
  if (ev.id && !state.id) state.id = ev.id;
  if (ev.created && state.created === null) state.created = ev.created;
  if (ev.model && !state.model) state.model = ev.model;
  if (ev.toolName || ev.role === 'tool-invocation') {
    state.toolCalls.push({ name: ev.toolName || ev.name || '', args: ev.toolArguments || ev.state || '' });
  }
  if (ev.role === 'source' && ev.source && ev.source.url) {
    state.sources.push({ title: ev.source.title || '', url: ev.source.url, site: ev.source.site || '' });
  }
  pushMedia(ev, state);
  const parts = Array.isArray(ev.content) ? ev.content : [ev];
  for (const p of parts) {
    if (!p || typeof p !== 'object') continue;
    if (p.type === 'source' && p.url) {
      state.sources.push({ title: p.title || '', url: p.url, site: p.site || '' });
    }
    if (p.type === 'generated-image' || p.type === 'image') {
      const img = p.image || p.url || p.data;
      if (typeof img === 'string' && img) state.images.push(img);
    }
  }
}

function parseSse(text) {
  const state = newSseState();
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    const payload = line.slice(6).trim();
    if (payload === '[DONE]') break;
    if (payload.startsWith('[CHAT_TITLE:') && payload.endsWith(']')) {
      state.title = payload.slice(12, -1).trim();
      continue;
    }
    let ev;
    try { ev = JSON.parse(payload); } catch { continue; }
    collectEvent(ev, state);
  }
  return state;
}

async function readSse(res, onDelta) {
  const state = newSseState();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith('data: ')) continue;
      const payload = line.slice(6).trim();
      if (payload === '[DONE]') return state;
      if (payload.startsWith('[CHAT_TITLE:') && payload.endsWith(']')) {
        state.title = payload.slice(12, -1).trim();
        continue;
      }
      let ev;
      try { ev = JSON.parse(payload); } catch { continue; }
      collectEvent(ev, state, onDelta);
    }
  }
  return state;
}

async function chatNow(prompt, modelName = DEFAULT_MODEL, retries = 4, session = null, opts = {}) {
  if (!prompt) throw new Error('prompt is required');
  const model = modelName || loadSettings().model;
  if (!MODELS.includes(model)) throw new Error(`invalid model: ${model}`);
  const blocked = Math.max(blockedUntil, (session && session.blockedUntil) || 0);
  if (Date.now() < blocked) {
    const err = new Error(`HTTP 418: Duck.ai cooldown aktif (~${Math.ceil((blocked - Date.now()) / 1000)} dtk), coba lagi sebentar`);
    err.status = 418;
    throw err;
  }
  let lastError = '';
  for (let attempt = 0; attempt < retries; attempt++) {
    if (attempt) {
      await new Promise((r) => setTimeout(r, 1500 * attempt + Math.floor(Math.random() * 500)));
    }
    const feVersion = (session && session.feVersion) || await bootstrap();
    if (session && !session.feVersion) session.feVersion = feVersion;
    const cookie = session && Object.keys(session.cookies || {}).length
      ? Object.entries(session.cookies).map(([k, v]) => `${k}=${v}`).join('; ')
      : '5=1; dcm=3; dcs=1';
    let proof;
    if (session && session.nextChallenge) {
      const challenge = session.nextChallenge;
      session.nextChallenge = '';
      proof = await proofFromChallenge(challenge);
    } else {
      proof = await freshProof(feVersion, cookie, session);
    }
    const settings = loadSettings();
    const transient = buildTransientPrompt({
      tone: opts.tone || (session && session.tone) || settings.tone,
      length: opts.length || (session && session.length) || settings.length,
      role: opts.role || (session && session.role) || settings.role,
    });
    const rawHistory = session ? (session.messages || []).slice(-20) : [];
    const history = rawHistory.map((m) => (
      m.role === 'assistant'
        ? { role: 'assistant', content: '', parts: [{ type: 'text', text: m.content }] }
        : m
    ));
    const content = transient && !rawHistory.length ? `${transient}\n\n${prompt}` : prompt;
    const parts = [{ type: 'text', text: content }];
    if (opts.sendPdf) parts.push(pdfPart(opts.sendPdf));
    const userMessage = { role: 'user', content: parts };
    const toolChoice = toolChoiceOf(opts, settings);
    const body = {
      model,
      messages: [...history, userMessage],
      canUseTools: !!toolChoice,
      canUseWebSearch: !!(opts.web || settings.web || toolChoice),
      canDelegateImageGeneration: !!(opts.image || settings.image || toolChoice),
      canUploadFiles: !!(opts.sendPdf || toolChoice),
      reasoningEffort: opts.reasoning || 'none',
      canUseApproxLocation: null,
      canShowGreeting: false,
      canShowQuestionCards: false,
      durableStream: ensureDurable(session),
    };
    const signals = base64Json({
      start: Date.now() - 1500,
      events: [{ name: 'action', delta: 1200, trusted: true }],
      end: 1500,
    });
    const res = await fetch(`${BASE}/duckchat/v1/chat`, {
      method: 'POST',
      headers: {
        'user-agent': UA,
        'content-type': 'application/json',
        'Accept': 'text/event-stream',
        'Origin': BASE,
        'Referer': `${BASE}/`,
        'x-fe-version': feVersion,
        'x-fe-signals': signals,
        'X-Vqd-Hash-1': proof,
        'x-duckai-continuation': 'resubmit-context',
        'x-duckai-consent-purposes': 'user-location,image-generation,web-search,url-fetch',
        'x-duckai-tool-approval': 'web-search',
        'x-duckai-response-id': body.durableStream ? body.durableStream.messageId : crypto.randomBytes(16).toString('hex'),
        'x-duckai-client-tools': JSON.stringify({
          version: 1,
          capabilities: TOOLS.map((name) => ({ name, version: 1 })),
        }),
        'sec-ch-ua': '"Chromium";v="145", "Not.A/Brand";v="99", "Google Chrome";v="145"',
        'sec-ch-ua-platform': '"Linux"',
        'accept-language': 'en-US,en;q=0.9',
        'sec-fetch-dest': 'empty',
        'sec-fetch-mode': 'cors',
        'sec-fetch-site': 'same-origin',
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000),
    });
    if (res.status === 200) {
      const parsed = opts.onDelta ? await readSse(res, opts.onDelta) : parseSse(await res.text());
      parsed.answer = decryptDurable(parsed.answer, session);
      if (session) {
        captureCookies(res, session);
        session.nextChallenge = res.headers.get('x-vqd-hash-1') || '';
        session.blockedUntil = 0;
        session.messages = [...history, userMessage, { role: 'assistant', content: parsed.answer }];
        saveSession(session);
      }
      const media = await saveMedia(parsed);
      return {
        author: AUTHOR, status: res.status, model: parsed.model || model,
        prompt, answer: parsed.answer, id: parsed.id, created: parsed.created,
        ...(parsed.title ? { title: parsed.title } : {}),
        ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}),
        ...(parsed.sources.length ? { sources: parsed.sources } : {}),
        ...(parsed.images.length ? { images: parsed.images } : {}),
        ...(parsed.files.length ? { files: parsed.files } : {}),
        ...(media.length ? { media } : {}),
        ...(parsed.toolCalls.length ? { toolCalls: parsed.toolCalls } : {}),
        ...(session ? { sessionId: session.id } : {}),
      };
    }
    const text = await res.text();
    let detail = text.slice(0, 200);
    try {
      const err = JSON.parse(text);
      if (res.status === 418) {
        detail = `ERR_CHALLENGE (${err.overrideCode || '?'}): Duck.ai rate-limited, coba lagi sebentar`;
      } else detail = err.type || detail;
    } catch {}
    lastError = `HTTP ${res.status}: ${detail}`;
    const err = new Error(lastError);
    err.status = res.status;
    lastError = err;
    if (res.status === 418) {
      const ladder = res.headers.get('x-vqd-hash-1');
      if (attempt === 0 && ladder) {
        if (session) session.nextChallenge = ladder;
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      blockedUntil = Date.now() + BLOCK_MS;
      if (session) {
        session.nextChallenge = ladder || '';
        session.blockedUntil = blockedUntil;
        saveSession(session);
      }
      break;
    }
    if (res.status < 500 && res.status !== 429) break;
  }
  throw (lastError instanceof Error ? lastError : new Error('duck.ai chat failed'));
}

function chat(prompt, modelName = DEFAULT_MODEL, retries = 4, session = null, opts = {}) {
  return enqueue(() => chatNow(prompt, modelName, retries, session, opts));
}

function newChat(prompt, modelName = DEFAULT_MODEL, opts = {}) {
  const session = makeSession();
  return chat(prompt, modelName, 4, session, opts);
}

function activeSession() {
  const latest = listSessions()[0];
  return (latest && loadSession(latest.id)) || makeSession();
}

function chatActive(prompt, modelName = DEFAULT_MODEL, opts = {}) {
  return chat(prompt, modelName, 4, activeSession(), opts);
}

function helpRows(rows) {
  const cols = process.stdout.columns || 80;
  const labelWidth = 30;
  const compact = cols >= labelWidth + 30;
  const width = Math.max(40, cols);
  const out = [];
  for (const [label, desc] of rows) {
    if (!desc) { out.push(label); continue; }
    if (!compact) { out.push(label, ' '.repeat(6) + desc); continue; }
    const words = desc.split(' ');
    let line = label.padEnd(labelWidth);
    const indent = ' '.repeat(labelWidth);
    for (const word of words) {
      if (line.length + 1 + word.length > width && line.trim().length > labelWidth) {
        out.push(line);
        line = indent + word;
      } else line += (line === label.padEnd(labelWidth) ? '' : ' ') + word;
    }
    out.push(line);
  }
  return out;
}

const HELP = [
  'Media Scraper — ' + AUTHOR,
  '',
  'Usage:',
  '  node duckai.js [option|command] [args...]',
  '',
  'Options:',
  ...helpRows([
    ['  -h, --help', 'Show this help'],
    ['  -v, --version', 'Version and author'],
    ['  -m, --model <name>', 'Model ID'],
    ['  -o, --out <file>', 'Write JSON to file'],
    ['      --tone [name]', 'Response tone'],
    ['      --length [name]', 'Response length'],
    ['      --role [name]', 'Assistant role'],
    ['      --customize', 'Show or save customization'],
    ['      --web', 'Search the web'],
    ['      --image', 'Generate an image'],
    ['      --read', 'Read documents'],
    ['      --tools', 'Enable all tools'],
    ['      --sendPdf <file>', 'Attach a PDF'],
    ['      --stream', 'Print answer as it arrives'],
  ]),
  '',
  'Commands:',
  ...helpRows([
    ['      --models', 'List available models'],
    ['      --chat <prompt>', 'Send a prompt'],
    ['      --newchat [prompt]', 'Create a new session'],
    ['      --session <id> [text]', 'Continue or open session'],
    ['      --listSession', 'List saved sessions'],
    ['      --delSession <id|all>', 'Delete a session'],
  ]),
  '',
  'Examples:',
  '  node duckai.js --models',
  '  node duckai.js "Say hi in one word"',
  '  node duckai.js --newchat "Hello"',
  '  node duckai.js --listSession',
  '  node duckai.js --session c_xxx "Follow up question"',
  '  node duckai.js --session c_xxx',
].join('\n');

const ALIASES = {
  '-h': 'help', '--help': 'help',
  '-v': 'version', '--version': 'version',
  '-m': 'model', '--model': 'model',
  '-o': 'out', '--out': 'out',
  '--tone': 'tone', '--length': 'length', '--role': 'role', '--customize': 'customize',
  '--stream': 'stream', '--tools': 'tools',
  '--web': 'web', '--image': 'image', '--read': 'read',
  '--sendPdf': 'sendPdf',
  '--models': 'models', '--chat': 'chat',
  '--newchat': 'newchat', '--session': 'session',
  '--listSession': 'listSession', '--delSession': 'delSession',
};

function hasValue(argv, i) {
  return argv[i + 1] !== undefined && !ALIASES[argv[i + 1]];
}

function parseOptions(argv) {
  const opts = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const cmd = ALIASES[a];
    if (cmd === 'help' || cmd === 'version' || cmd === 'models' || cmd === 'listSession') opts.cmd = cmd;
    else if (cmd === 'stream' || cmd === 'tools' || cmd === 'web'
      || cmd === 'image' || cmd === 'read') opts[cmd] = true;
    else if (cmd === 'sendPdf') opts.sendPdf = hasValue(argv, i) ? argv[++i] : '';
    else if (cmd === 'tone' || cmd === 'length' || cmd === 'role') {
      if (hasValue(argv, i)) opts[cmd] = argv[++i];
      else opts.listOption = cmd;
    } else if (cmd === 'customize') opts.cmd = 'customize';
    else if (cmd === 'model') { if (hasValue(argv, i)) opts.model = argv[++i]; }
    else if (cmd === 'out') opts.out = hasValue(argv, i) ? argv[++i] : '';
    else if (cmd === 'delSession') opts.delSession = hasValue(argv, i) ? argv[++i] : '';
    else if (cmd === 'session') {
      opts.cmd = 'session';
      if (hasValue(argv, i)) opts.session = argv[++i];
    } else if (cmd === 'newchat' || cmd === 'chat') {
      opts.cmd = cmd;
      if (hasValue(argv, i)) opts.target = argv[++i];
    } else rest.push(a);
  }
  return { opts, rest };
}

module.exports = {
  AUTHOR, BASE, UA, MODELS, TOOLS, HELP, ALIASES,
  parseOptions, listModels, bootstrap, solveChallenge,
  chat, newChat, activeSession, chatActive,
  listSessions, deleteSession, loadSettings, saveSettings,
  makeSession,
};

if (require.main === module) {
  if (!process.argv.slice(2).length) { console.error(HELP); process.exit(1); }
  const { opts, rest } = parseOptions(process.argv.slice(2));
  if (opts.cmd === 'help') { console.log(HELP); process.exit(0); }
  if (opts.cmd === 'version') { console.log(`duckai.js 1.0.0 — ${AUTHOR}`); process.exit(0); }
  if (opts.cmd === 'models') {
    console.log(JSON.stringify({ author: AUTHOR, models: listModels() }, null, 2));
    process.exit(0);
  }
  if (opts.listOption) {
    const key = `${opts.listOption}s`;
    console.log(JSON.stringify({ author: AUTHOR, status: 200, [key]: CUSTOMIZE[key] }, null, 2));
    process.exit(0);
  }
  if (opts.cmd === 'customize') {
    try {
      if (opts.tone && !CUSTOMIZE.tones.includes(opts.tone)) throw new Error(`invalid tone: ${opts.tone}`);
      if (opts.length && !CUSTOMIZE.lengths.includes(opts.length)) throw new Error(`invalid length: ${opts.length}`);
      if (opts.role && !CUSTOMIZE.roles.includes(opts.role)) throw new Error(`invalid role: ${opts.role}`);
      const patch = {};
      for (const k of ['model', 'tone', 'length', 'role', 'stream', 'tools', 'web', 'image', 'read']) {
        if (opts[k] !== undefined) patch[k] = opts[k];
      }
      const settings = Object.keys(patch).length ? saveSettings(patch) : loadSettings();
      console.log(JSON.stringify({ author: AUTHOR, status: 200, settings, options: CUSTOMIZE }, null, 2));
    } catch (err) {
      console.error(JSON.stringify({ author: AUTHOR, status: 0, error: err.message }, null, 2));
      process.exit(1);
    }
    process.exit(0);
  }
  if (opts.cmd === 'listSession') {
    console.log(JSON.stringify({ author: AUTHOR, settings: loadSettings(), sessions: listSessions() }, null, 2));
    process.exit(0);
  }
  if (!opts.target && !rest.length && opts.model && !opts.cmd) {
    console.log(JSON.stringify({
      author: AUTHOR, status: 200, settings: saveSettings({ model: opts.model }),
    }, null, 2));
    process.exit(0);
  }
  if (opts.delSession !== undefined) {
    if (!opts.delSession) {
      console.error(JSON.stringify({ author: AUTHOR, status: 0, error: 'session id or all required' }, null, 2));
      process.exit(1);
    }
    if (opts.delSession === 'all') {
      const removed = listSessions().map((s) => s.id).filter((id) => deleteSession(id));
      console.log(JSON.stringify({ author: AUTHOR, deleted: 'all', count: removed.length, ids: removed }, null, 2));
      process.exit(0);
    }
    const ok = deleteSession(opts.delSession);
    console.log(JSON.stringify({ author: AUTHOR, deleted: opts.delSession, ok }, null, 2));
    process.exit(ok ? 0 : 1);
  }
  if (!opts.target && !rest.length) {
    if (opts.stream || opts.tools || opts.web || opts.image || opts.read
      || opts.sendPdf || opts.out !== undefined) {
      const error = (opts.out !== undefined && !opts.out) ? 'output file required'
        : opts.sendPdf === '' ? 'file path required'
          : 'prompt is required';
      console.error(JSON.stringify({ author: AUTHOR, status: 0, error }, null, 2));
      process.exit(1);
    }
    if (opts.cmd === 'session' && !opts.session) {
      console.error(JSON.stringify({ author: AUTHOR, status: 0, error: 'session id required' }, null, 2));
      process.exit(1);
    }
    const existing = opts.cmd === 'session' ? loadSession(opts.session)
      : opts.cmd === 'newchat' ? null : activeSession();
    if (opts.cmd === 'session' && !existing) {
      console.error(JSON.stringify({ author: AUTHOR, error: `session not found: ${opts.session}` }, null, 2));
      process.exit(1);
    }
    const session = existing || makeSession();
    saveSession(session);
    console.log(JSON.stringify({
      author: AUTHOR, status: 200, sessionId: session.id, updated: session.updated,
    }, null, 2));
    process.exit(0);
  }
  (async () => {
    try {
      if (opts.tone && !CUSTOMIZE.tones.includes(opts.tone)) throw new Error(`invalid tone: ${opts.tone}`);
      if (opts.length && !CUSTOMIZE.lengths.includes(opts.length)) throw new Error(`invalid length: ${opts.length}`);
      if (opts.role && !CUSTOMIZE.roles.includes(opts.role)) throw new Error(`invalid role: ${opts.role}`);
      const settings = loadSettings();
      const model = opts.model || settings.model;
      const streaming = !!(opts.stream || settings.stream) && !opts.out;
      const chatOpts = {
        onDelta: streaming ? (t) => process.stdout.write(t) : null,
        tone: opts.tone,
        length: opts.length,
        role: opts.role,
        web: opts.web,
        image: opts.image,
        read: opts.read,
        tools: opts.tools || settings.tools,
        sendPdf: opts.sendPdf,
      };
      const emit = (result) => {
        const json = JSON.stringify(result, null, 2);
        if (opts.out) fs.writeFileSync(opts.out, json);
        else if (streaming) {
          console.log('');
          console.error(JSON.stringify({
            author: AUTHOR, status: result.status, model: result.model,
            id: result.id, created: result.created, sessionId: result.sessionId,
          }));
        } else console.log(json);
      };
      if (opts.cmd === 'session') {
        const session = loadSession(opts.session);
        if (!session) throw new Error(`session not found: ${opts.session}`);
        const prompt = rest.join(' ');
        if (prompt) {
          emit(await chat(prompt, model, 4, session, chatOpts));
          return;
        }
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: `${session.id}> ` });
        console.log(`Session ${session.id} — ketik pesan, 'exit' untuk keluar`);
        rl.prompt();
        for await (const line of rl) {
          const text = line.trim();
          if (!text) { rl.prompt(); continue; }
          if (text === 'exit' || text === 'quit') break;
          try {
            const r = await chat(text, model, 4, session, { ...chatOpts, onDelta: (t) => process.stdout.write(t) });
            console.log('');
          } catch (err) {
            console.error(`ERR: ${err.message}`);
          }
          rl.prompt();
        }
        rl.close();
        return;
      }
      const prompt = opts.target || rest.join(' ');
      if (!prompt) {
        if (!process.argv.slice(2).length) console.error(HELP);
        else console.error(JSON.stringify({ author: AUTHOR, error: 'prompt is required' }, null, 2));
        process.exit(1);
      }
      emit(await (opts.cmd === 'newchat'
        ? newChat(prompt, model, chatOpts)
        : chatActive(prompt, model, chatOpts)));
    } catch (err) {
      console.error(JSON.stringify({
        author: AUTHOR, status: err.status || 0, error: err.message,
      }, null, 2));
      process.exitCode = 1;
    }
  })();
}
