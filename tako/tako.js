'use strict';

const fs = require('node:fs');
const path = require('node:path');

const AUTHOR = 'AvarynDev';
const BASE = 'https://tako.id';
const ENV_FILE = path.join(__dirname, '.env');
const USER_REQUIRED = 'Masukan username Tako.id';
const DEFAULT_FAST_AMOUNTS = [5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000];
const PAY_ACTION = '40096ac4a3edbc473c87f8f2f5cd9f37f13dcee1c2';
const CURRENCIES = {
  indonesia: 'idr', idr: 'idr', id: 'idr', 'united-states': 'usd', usa: 'usd', us: 'usd', usd: 'usd',
  malaysia: 'myr', my: 'myr', myr: 'myr', singapore: 'sgd', sg: 'sgd', sgd: 'sgd',
};
const METHODS = ['qris', 'gopay', 'paypal'];
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
  'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
  'cache-control': 'no-cache',
  'origin': BASE,
};

function cookieHeader() {
  const sid = process.env.TAKO_SESSION_ID || '';
  if (!sid) return '';
  const idc = process.env.TAKO_TARGET_IDC || 'useast1a';
  return `sessionid=${sid}; sessionid_ss=${sid}; sid_tt=${sid}; tt-target-idc=${idc}`;
}

async function fetchText(url, opts = {}) {
  const cookie = cookieHeader();
  const headers = { ...HEADERS, ...(cookie ? { cookie } : {}), ...(opts.headers || {}) };
  const res = await fetch(url, { ...opts, headers });
  if (opts.allow204 && res.status === 204) return '';
  const text = await res.text();
  if (![200, 206].includes(res.status)) {
    let msg = '';
    try { msg = JSON.parse(text).error?.message || ''; } catch {}
    throw new Error(`HTTP ${res.status}${msg ? ' ' + msg : ''}`);
  }
  return text;
}

const fetchJson = async (url) => JSON.parse(await fetchText(url, { headers: { accept: 'application/json' } }));

function flightOf(html) {
  let flight = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)) {
    try { flight += JSON.parse(`"${m[1]}"`); } catch {}
  }
  return flight;
}

function money(n) {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

function cleanUser(raw) {
  return String(raw || '').replace(/^-{0,2}@?/, '').trim();
}

function parseProfile(html) {
  const flight = flightOf(html);
  const pair = flight.match(/"handle":"([^"]+)","name":"([^"]+)"/) || [];
  const id = (flight.match(/"currentCreatorId":"([^"]+)"/) || [])[1] || '';
  const tabs = [...flight.matchAll(/"label":"([^"]+)","href":"([^"]+)"/g)]
    .map((m) => ({ label: m[1], href: m[2] }))
    .filter((t) => t.href.includes('/'));
  return { handle: pair[1] || '', name: pair[2] || '', id, tabs };
}

function loadEnvFile() {
  if (!fs.existsSync(ENV_FILE)) return {};
  const out = {};
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && m[2]) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

function cookieCandidates() {
  const list = [];
  const add = (sid, idc) => { if (sid) list.push({ sid, idc: idc || 'useast1a' }); };
  for (const name of ['cookie.txt', 'cookies.txt']) {
    const file = path.join(__dirname, name);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const sid = (text.match(/TAKO_SESSION_ID\s*=\s*([^\s"']+)/)
      || text.match(/(?:^|;\s*)sessionid=([^;\s]+)/i)
      || text.match(/^\s*\.tako\.id\s+\S+\s+\S+\s+\S+\s+\S+\s+sessionid\s+([^\s]+)/im)
      || [])[1];
    const idc = (text.match(/TAKO_TARGET_IDC\s*=\s*([^\s"']+)/)
      || text.match(/(?:^|;\s*)tt-target-idc=([^;\s]+)/i)
      || text.match(/\btt-target-idc\s+([^\s]+)/i)
      || [])[1];
    add(sid, idc);
  }
  const saved = loadEnvFile();
  add(saved.TAKO_SESSION_ID || process.env.TAKO_SESSION_ID,
      saved.TAKO_TARGET_IDC || process.env.TAKO_TARGET_IDC);
  return list;
}

async function setup() {
  const candidates = cookieCandidates();
  if (!candidates.length) {
    throw new Error('Cookie kurang: tempel cookie di cookie.txt lalu jalankan --setup');
  }
  let message = 'Cookie salah / expired';
  for (const c of candidates) {
    process.env.TAKO_SESSION_ID = c.sid;
    process.env.TAKO_TARGET_IDC = c.idc;
    const text = await fetchText(`${BASE}/api/v1/session`, { allow204: true, headers: { accept: 'application/json' } });
    const res = text ? JSON.parse(text) : { statusCode: 204, result: null };
    const user = res.result?.user;
    if (user) {
      fs.writeFileSync(ENV_FILE, `TAKO_SESSION_ID=${c.sid}\nTAKO_TARGET_IDC=${c.idc}\n`, { mode: 0o600 });
      return {
        author: AUTHOR, status: 200, cookie: 'valid', saved: ENV_FILE,
        account: { username: user.username || user.unique_id || '', nickname: user.nickname || '', role: user.role || '' },
      };
    }
    message = `Cookie salah / expired: sessionid tidak dikenali (HTTP ${res.statusCode || 204})`;
  }
  throw new Error(message);
}

async function scrape(username) {
  const user = cleanUser(username);
  if (!user) throw new Error(USER_REQUIRED);
  let profile;
  let form;
  let stats;
  let cfg;
  try {
    profile = parseProfile(await fetchText(`${BASE}/${encodeURIComponent(user)}/gift`));
    form = (await fetchJson(`${BASE}/api/v1/creator/${encodeURIComponent(user)}/gift-form`)).result || {};
    stats = (await fetchJson(`${BASE}/api/v1/creator/${encodeURIComponent(user)}/stats`)).result || {};
    cfg = (await fetchJson(`${BASE}/api/v1/site-config`)).result || {};
  } catch (err) {
    if (/HTTP 404|Creator not found/.test(err.message)) throw new Error(`Creator not found: @${user}`);
    throw err;
  }
  const customAmounts = Array.isArray(form.fastAmounts) && form.fastAmounts.length ? form.fastAmounts : null;
  const fastAmounts = customAmounts || [...DEFAULT_FAST_AMOUNTS];
  return {
    author: AUTHOR, source: BASE, status: 200,
    creator: { handle: profile.handle || user, name: profile.name, id: profile.id, followers: stats.followersCount ?? 0 },
    gift: {
      currency: 'IDR', fastAmounts, fastAmountsSource: customAmounts ? 'creator' : 'default',
      minimumGiftAmount: money(fastAmounts[0]),
      defaultEffectId: form.defaultEffectId || null, settings: form.settings || {},
      giftUnits: form.giftUnits || [], customStickers: form.customStickers || [],
      vipQueueFields: form.vipQueueFields || [], polling: form.polling || { options: [] },
    },
    payment: { channels: cfg.availablePaymentChannels || [], currencies: cfg.currencies || {} },
    tabs: profile.tabs,
  };
}

async function createGift(username, opts) {
  const user = cleanUser(username);
  if (!user) throw new Error(USER_REQUIRED);
  const name = String(opts.from || '').trim();
  const email = String(opts.email || '').trim();
  const amount = Number(opts.amount);
  const method = String(opts.method || 'qris').toLowerCase();
  const currency = CURRENCIES[String(opts.country || 'indonesia').toLowerCase()];
  if (!name || !/^[a-zA-Z0-9_. -]+$/.test(name)) throw new Error('invalid --from name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('invalid --email');
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('invalid --amount');
  if (!METHODS.includes(method)) throw new Error('invalid --method (qris|gopay|paypal)');
  if (method === 'paypal' && !process.env.TAKO_SESSION_ID) {
    throw new Error('paypal requires TAKO_SESSION_ID (and TAKO_TARGET_IDC) from a logged-in browser');
  }
  if (!currency) throw new Error('invalid --country (indonesia|us|malaysia|singapore)');
  const message = String(opts.message || '');
  if (message.length > 200) throw new Error('--message max 200 chars');

  const pageUrl = `${BASE}/${encodeURIComponent(user)}/gift`;
  try { await fetchText(pageUrl); } catch (err) {
    if (/HTTP 404|Creator not found/.test(err.message)) throw new Error(`Creator not found: @${user}`);
    throw err;
  }
  const body = new FormData();
  Object.entries({
    name, email, amount, paymentMethod: method, currency,
    message, hideEmail: opts.private ? 'true' : 'false',
  }).forEach(([k, v]) => body.append(k, String(v)));
  const created = JSON.parse(await fetchText(`${BASE}/api/v1/gift/${encodeURIComponent(user)}`, { method: 'POST', body }));
  if (created.statusCode !== 206 || !created.result?.transactionId) {
    throw new Error(created.error?.message || 'gift creation failed');
  }
  const tx = created.result.transactionId;
  await fetchText(`${BASE}/pay/${tx}`);
  const action = await fetchText(`${BASE}/pay/${tx}`, {
    method: 'POST',
    headers: {
      'Next-Action': PAY_ACTION,
      'Content-Type': 'text/plain;charset=UTF-8',
      'Accept': 'text/x-component',
    },
    body: JSON.stringify([tx]),
  });
  const line = action.split('\n').find((l) => l.startsWith('1:'));
  const payment = line ? JSON.parse(line.slice(2)) : {};
  const qrUrl = payment.qrData
    ? `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(payment.qrData)}`
    : '';
  return {
    author: AUTHOR, source: BASE, status: 206,
    giftId: created.result.giftId, transactionId: tx, paymentUrl: created.result.paymentUrl,
    qrUrl, payment,
  };
}

function toTable(result) {
  if (result.transactionId) {
    const p = result.payment || {};
    return [
      `Transaction: ${result.transactionId}`,
      `Method: ${String(p.paymentMethod || '').toUpperCase()} | Amount: ${money(p.amount)} | Status: ${p.status}`,
      `QR URL: ${result.qrUrl || '-'}`,
      `Payment URL: ${result.paymentUrl}`,
    ].join('\n');
  }
  const g = result.gift;
  const s = g.settings || {};
  const shortMoney = (n) => n >= 1e6 ? `${n / 1e6}M` : n >= 1e3 ? `${n / 1e3}k` : String(n);
  const lines = [
    `${result.creator.name} (@${result.creator.handle})`,
    `Creator ID: ${result.creator.id}`,
    `Followers: ${result.creator.followers}`,
    `Amounts (${g.fastAmountsSource}): ${g.fastAmounts.map(shortMoney).join(' ')}`,
  ];
  if (s.alert) lines.push(`Alert: ${s.alert.enabled ? 'on' : 'off'}, min ${money(s.alert.minimumGiftAmount)}`);
  if (s.songShare) lines.push(`Song share: ${s.songShare.enabled ? 'on' : 'off'}, min ${money(s.songShare.minimumGiftAmount)}`);
  lines.push(`Gift units: ${g.giftUnits.length} | Custom stickers: ${g.customStickers.length}`);
  lines.push(`Payments: ${(result.payment.channels || []).join(', ')}`);
  return lines.join('\n');
}

const HELP = [
  'Media Scraper — ' + AUTHOR,
  '',
  'Usage:',
  '  node tako.js --search <@username> [options]',
  '  node tako.js --send <@username> [options]',
  '',
  'Commands:',
  '      --search <@user>    Stalk creator info',
  '      --send <@user>      Send gift / create payment',
  '      --setup             Auto-detect cookie.txt & save .env',
  '',
  'Options:',
  ...[
    ['  -h, --help', 'Show this help'],
    ['  -v, --version', 'Version and author'],
    ['      --from <name>', 'Sender name'],
    ['      --email <mail>', 'Sender email [public|private]'],
    ['      --message <text>', 'Gift message'],
    ['      --amount <n>', 'Gift amount'],
    ['      --country <name>', 'indonesia|us|my|sg'],
    ['      --method <name>', 'Qris, GoPay or PayPal'],
    ['      --table', 'Print a compact list'],
    ['  -o, --out <file>', 'Write JSON to file'],
  ].map(([k, v]) => k.padEnd(26) + v),
  '',
  'Examples:',
  '  node tako.js --setup',
  '  node tako.js --search @tako --table',
  '  node tako.js --send @tako --from Avaryn --email a@b.c private',
  '      --message "Hi" --amount 5000 --country indonesia --method Qris',
].join('\n');

const ALIASES = {
  '-h': 'help', '--help': 'help', '-v': 'version', '--version': 'version',
  '--search': 'search', '--send': 'send', '--setup': 'setup',
  '--table': 'table', '-o': 'out', '--out': 'out',
  '--from': 'from', '--email': 'email', '--message': 'message', '--amount': 'amount',
  '--country': 'country', '--method': 'method',
};

function parseOptions(argv) {
  const opts = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const cmd = ALIASES[argv[i]];
    if (cmd === 'help' || cmd === 'version') opts.cmd = cmd;
    else if (cmd === 'table') opts.table = true;
    else if (cmd === 'setup') opts.cmd = 'setup';
    else if (cmd === 'search' || cmd === 'send') {
      opts.cmd = cmd;
      if (argv[i + 1] && !ALIASES[argv[i + 1]]) opts.target = argv[++i];
    } else if (cmd || argv[i] === 'public' || argv[i] === 'private') {
      if (argv[i] === 'public' || argv[i] === 'private') opts[argv[i]] = true;
      else opts[cmd] = argv[++i];
    } else rest.push(argv[i]);
  }
  return { opts, rest };
}

module.exports = { AUTHOR, BASE, HELP, ALIASES, parseOptions, fetchText, fetchJson, loadEnvFile, cookieCandidates, setup, flightOf, parseProfile, scrape, createGift, toTable };

if (require.main === module) {
  const { opts, rest } = parseOptions(process.argv.slice(2));
  if (opts.cmd === 'help') { console.log(HELP); process.exit(0); }
  if (opts.cmd === 'version') { console.log(`tako.js 1.0.0 — ${AUTHOR}`); process.exit(0); }
  const saved = loadEnvFile();
  for (const [k, v] of Object.entries(saved)) if (!process.env[k]) process.env[k] = v;
  const fail = (err) => {
    console.error(JSON.stringify({ author: AUTHOR, error: err.message }, null, 2));
    process.exitCode = 1;
  };
  if (opts.cmd === 'setup') {
    setup().then((r) => console.log(JSON.stringify(r, null, 2))).catch(fail);
    return;
  }
  const target = opts.target || rest[0];
  if (!cleanUser(target)) { console.error(USER_REQUIRED); process.exit(1); }
  (async () => {
    try {
      const result = opts.cmd === 'send' ? await createGift(target, opts) : await scrape(target);
      const out = opts.table ? toTable(result) : JSON.stringify(result, null, 2);
      if (opts.out) fs.writeFileSync(opts.out, out);
      else console.log(out);
    } catch (err) {
      fail(err);
    }
  })();
}
