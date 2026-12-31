'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const AUTHOR = 'AvarynDev';
const BASE = 'https://fruityblox.com';
const STOCK_URL = `${BASE}/stock`;
const VALUE_URL = `${BASE}/blox-fruits-value-list`;
const itemUrl = (slug) => `${BASE}/items/${slug}`;
const PY_FETCH = [
  'import sys',
  'from curl_cffi import requests as c',
  'headers = {',
  '  "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",',
  '  "accept-language": "en-US,en;q=0.9",',
  '  "cache-control": "no-cache",',
  '  "sec-ch-ua": "\\"Chromium\\";v=\\"145\\", \\"Not.A/Brand\\";v=\\"99\\", \\"Google Chrome\\";v=\\"145\\"",',
  '  "sec-ch-ua-mobile": "?0",',
  '  "sec-ch-ua-platform": "\\"Linux\\"",',
  '  "sec-fetch-dest": "document",',
  '  "sec-fetch-mode": "navigate",',
  '  "sec-fetch-site": "none",',
  '  "sec-fetch-user": "?1",',
  '  "upgrade-insecure-requests": "1",',
  '}',
  'r = c.Session(impersonate="chrome").get(sys.argv[1], headers=headers, timeout=30)',
  'if r.status_code != 200: raise RuntimeError("HTTP " + str(r.status_code))',
  'sys.stdout.write(r.text)',
].join('\n');

function fetchHtml(url = STOCK_URL) {
  const run = spawnSync('python3', ['-c', PY_FETCH, url], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60000,
  });
  if (run.status !== 0) throw new Error((run.stderr || run.error?.message || 'fetch failed').trim().slice(-300));
  return run.stdout;
}

function flightOf(html) {
  let flight = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)) {
    try { flight += JSON.parse(`"${m[1]}"`); } catch {}
  }
  return flight;
}

function extractJson(text, start) {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new Error('malformed embedded JSON');
}

function nextReset(hours) {
  const ms = 60 * hours * 60000;
  let sec = Math.floor((ms - (Date.now() % ms)) / 1000);
  const hh = String(Math.floor(sec / 3600)).padStart(2, '0');
  sec %= 3600;
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function parseStock(html) {
  const match = flightOf(html).match(/\{"normal":\[[\s\S]*?\],"mirage":\[[\s\S]*?\]\}/);
  if (!match) throw new Error('stock data not found in page');
  const raw = JSON.parse(match[0]);
  const clean = (list) => (list || []).map((f) => ({
    name: f.name,
    price: money(f.price),
    robuxPrice: robux(f.robuxPrice),
    type: f.type,
    image: f.image ? (f.image.startsWith('http') ? f.image : `${BASE}${f.image}`) : null,
  }));
  return {
    normal: { nextReset: nextReset(4), items: clean(raw.normal) },
    mirage: { nextReset: nextReset(2), items: clean(raw.mirage) },
  };
}

async function scrape(opts = {}) {
  const stock = parseStock(fetchHtml());
  let result = { author: AUTHOR, status: 200 };
  if (opts.dealer === 'normal' || opts.dealer === 'mirage') {
    result[opts.dealer] = {
      ...stock[opts.dealer],
      items: opts.search
        ? stock[opts.dealer].items.filter((f) => f.name.toLowerCase().includes(String(opts.search).toLowerCase()))
        : stock[opts.dealer].items,
    };
  } else {
    result.normal = stock.normal;
    result.mirage = stock.mirage;
    if (opts.search) {
      const q = String(opts.search).toLowerCase();
      result.normal.items = result.normal.items.filter((f) => f.name.toLowerCase().includes(q));
      result.mirage.items = result.mirage.items.filter((f) => f.name.toLowerCase().includes(q));
    }
  }
  return result;
}

function money(n) {
  return `$${Number(n || 0).toLocaleString('en-US')}`;
}

function robux(n) {
  return `R ${Number(n || 0).toLocaleString('en-US')}`;
}

function count(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function parseValues(html) {
  const raw = flightOf(html);
  const match = raw.match(/\{"items":\[[\s\S]*?\],"valuesKnown":(?:true|false)\}/);
  if (!match) throw new Error('values data not found in page');
  const items = JSON.parse(match[0]).items || [];
  const clean = (list) => list
    .map((it) => ({
      slug: it.slug || '',
      name: it.name,
      value: money(it.value),
      permValue: money(it.permValue),
      robuxPrice: robux(it.robuxPrice),
      moneyPrice: money(it.moneyPrice),
      rarity: it.rarity || '',
      image: it.image || null,
    }))
    .sort((a, b) => Number(b.value.replace(/[^0-9]/g, '')) - Number(a.value.replace(/[^0-9]/g, '')));
  return {
    fruit: clean(items.filter((it) => it.category === 'fruit')),
    gamepass: clean(items.filter((it) => it.category === 'gamepass')),
    limited: clean(items.filter((it) => it.category === 'limited')),
  };
}

async function scrapeValues(opts = {}) {
  const groups = parseValues(fetchHtml(VALUE_URL));
  const total = groups.fruit.length + groups.gamepass.length + groups.limited.length;
  let result = { author: AUTHOR, status: 200, totalItems: total };
  const cats = opts.category ? [opts.category] : ['fruit', 'gamepass', 'limited'];
  for (const cat of cats) {
    if (!groups[cat]) continue;
    let list = groups[cat];
    if (opts.search) {
      const q = String(opts.search).toLowerCase();
      list = list.filter((it) => it.name.toLowerCase().includes(q));
    }
    result[cat] = list;
  }
  return result;
}

function parseItem(html, slug) {
  const flight = flightOf(html);
  const e = flight.indexOf('"entity":');
  const s = flight.indexOf('"entityStats":');
  if (e < 0 || s < 0) throw new Error('item data not found in page');
  const entity = extractJson(flight, flight.indexOf('{', e));
  const stats = extractJson(flight, flight.indexOf('{', s));
  const activity = stats.thisWeek > 10 ? 'High Activity'
    : stats.thisWeek > 3 ? 'Moderate Activity' : 'Low Activity';
  const result = {
    info: {
      name: entity.name,
      slug: entity.slug || slug,
      category: entity.category || '',
      rarity: entity.rarity || '',
    },
    price: {
      value: money(entity.value),
      permValue: money(entity.permValue),
      robuxPrice: robux(entity.robuxPrice),
      moneyPrice: money(entity.moneyPrice),
    },
    image: {
      url: entity.image || null,
    },
    activity: {
      status: activity,
      totalTrades: count(stats.totalListings),
      last30Days: stats.tradeVolume30d ?? 0,
      thisWeek: stats.thisWeek ?? 0,
    },
    market: {
      totalListings: count(stats.totalListings),
      activeNow: count(stats.activeNow),
      open: count(stats.open),
      inProgress: count(stats.inProgress),
      completed: count(stats.completed),
      lastUpdated: stats.lastUpdated || null,
    },
    volume: {
      daily: stats.dailyVolume || {},
      img: renderVolumePng(stats.dailyVolume, entity.slug || slug),
    },
  };
  return result;
}

async function scrapeItems(slugs = [], opts = {}) {
  let targets = slugs.flatMap((s) => String(s).split(','))
    .map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!targets.length) {
    const catalog = parseValues(fetchHtml(VALUE_URL));
    const all = [...catalog.fruit, ...catalog.gamepass, ...catalog.limited];
    const q = opts.search ? String(opts.search).toLowerCase() : '';
    targets = all
      .filter((it) => !q || it.name.toLowerCase().includes(q) || it.slug.toLowerCase().includes(q))
      .map((it) => it.slug);
  }
  const result = { author: AUTHOR, status: 200 };
  for (let i = 0; i < targets.length; i++) {
    const slug = targets[i];
    if (i) await new Promise((r) => setTimeout(r, 200));
    process.stderr.write(`[${i + 1}/${targets.length}] ${slug}\n`);
    try {
      result[slug] = parseItem(fetchHtml(itemUrl(slug)), slug);
    } catch (err) {
      result[slug] = { author: AUTHOR, status: 0, slug, error: err.message };
    }
  }
  return result;
}

async function scrapeAll(opts = {}) {
  const stock = parseStock(fetchHtml());
  const catalog = parseValues(fetchHtml(VALUE_URL));
  const all = [...catalog.fruit, ...catalog.gamepass, ...catalog.limited];
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const catBySlug = new Map();
  for (const cat of ['fruit', 'gamepass', 'limited']) {
    for (const it of catalog[cat]) catBySlug.set(it.slug, cat);
  }
  const bySlug = new Map(all.map((it) => [it.slug, it]));
  const sMap = {};
  for (const dealer of ['normal', 'mirage']) {
    sMap[dealer] = new Map();
    for (const it of stock[dealer].items) {
      const slug = norm(it.name);
      if (bySlug.has(slug)) sMap[dealer].set(slug, { price: it.price, robuxPrice: it.robuxPrice });
    }
  }
  const q = opts.search ? String(opts.search).toLowerCase() : '';
  let targets = Array.isArray(opts.item) && opts.item.length
    ? opts.item.flatMap((s) => String(s).split(',')).map(norm).filter(Boolean)
    : (opts.dealer === 'normal' || opts.dealer === 'mirage')
      ? [...sMap[opts.dealer].keys()]
      : all.map((it) => it.slug);
  if (opts.category) targets = targets.filter((s) => catBySlug.get(s) === opts.category);
  if (q) targets = targets.filter((s) => (bySlug.get(s)?.name || s).toLowerCase().includes(q) || s.includes(q));
  const result = {
    author: AUTHOR, status: 200, totalItems: targets.length,
    normal: { nextReset: stock.normal.nextReset, items: [...sMap.normal.keys()] },
    mirage: { nextReset: stock.mirage.nextReset, items: [...sMap.mirage.keys()] },
    items: {},
  };
  for (let i = 0; i < targets.length; i++) {
    const slug = targets[i];
    if (i) await new Promise((r) => setTimeout(r, 200));
    process.stderr.write(`[${i + 1}/${targets.length}] ${slug}\n`);
    try {
      const detail = parseItem(fetchHtml(itemUrl(slug)), slug);
      detail.info.category = catBySlug.get(slug) || detail.info.category || '';
      detail.info.rarity = detail.info.rarity || bySlug.get(slug)?.rarity || '';
      detail.stock = {
        normal: sMap.normal.get(slug) || null,
        mirage: sMap.mirage.get(slug) || null,
      };
      result.items[slug] = detail;
    } catch (err) {
      result.items[slug] = { author: AUTHOR, status: 0, slug, error: err.message };
    }
  }
  return result;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const tag = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])));
  return Buffer.concat([len, tag, data, crc]);
}

const FONT = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
};

function renderVolumePng(daily, slug) {
  const W = 900;
  const H = 280;
  const padL = 44;
  const padR = 20;
  const padT = 28;
  const padB = 44;
  const entries = Object.entries(daily || {}).sort(([a], [b]) => a.localeCompare(b)).slice(-30);
  const max = Math.max(1, ...entries.map(([, v]) => Number(v) || 0));
  const px = Buffer.alloc(W * H * 3);
  const fill = (x, y, w, h, r, g, b) => {
    for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) {
        const i = (yy * W + xx) * 3;
        px[i] = r; px[i + 1] = g; px[i + 2] = b;
      }
    }
  };
  const text = (str, x, y, r, g, b, scale = 1) => {
    let cx = x;
    for (const ch of String(str)) {
      const glyph = FONT[ch];
      if (glyph) {
        glyph.forEach((row, ry) => {
          [...row].forEach((bit, rx) => {
            if (bit === '1') fill(cx + rx * scale, y + ry * scale, scale, scale, r, g, b);
          });
        });
      }
      cx += 6 * scale;
    }
  };
  fill(0, 0, W, H, 31, 41, 55);
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  for (let k = 0; k <= 4; k++) {
    const y = padT + Math.round(chartH * k / 4);
    for (let x = padL; x < W - padR; x += 8) fill(x, y, 4, 1, 55, 65, 81);
  }
  text(String(max), 6, padT - 8, 156, 163, 175, 2);
  text('0', 6, H - padB - 14, 156, 163, 175, 2);
  const n = Math.max(1, entries.length);
  const slot = chartW / n;
  const bw = Math.max(4, Math.floor(slot * 0.6));
  entries.forEach(([, v], i) => {
    const val = Number(v) || 0;
    const h = Math.round(val / max * (chartH - 24));
    const bx = padL + Math.round(i * slot + (slot - bw) / 2);
    const by = H - padB - h;
    fill(bx, by, bw, h, 139, 92, 246);
    if (val) text(String(val), bx - 2, Math.max(2, by - 18), 229, 231, 235, 2);
  });
  const label = (idx) => {
    const d = entries[idx]?.[0];
    return d ? `${d.slice(5, 7)}/${d.slice(8, 10)}` : '';
  };
  text(label(0), padL, H - padB + 12, 156, 163, 175, 2);
  text(label(Math.floor(n / 2)), padL + Math.round(chartW / 2) - 30, H - padB + 12, 156, 163, 175, 2);
  text(label(n - 1), W - padR - 60, H - padB + 12, 156, 163, 175, 2);
  const raw = Buffer.alloc(H * (W * 3 + 1));
  for (let y = 0; y < H; y++) {
    const off = y * (W * 3 + 1);
    raw[off] = 2;
    for (let i = 0; i < W * 3; i++) {
      const up = y > 0 ? px[(y - 1) * W * 3 + i] : 0;
      raw[off + 1 + i] = (px[y * W * 3 + i] - up) & 0xFF;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  const rel = path.join('.media', `${slug}.png`);
  fs.mkdirSync(path.join(__dirname, '.media'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, rel), png);
  return rel;
}

function itemTable(block) {
  if (!block || !block.market) return null;
  const lines = [String(block.info?.name || '').toUpperCase(), '',
    `${block.activity?.status}   ${block.activity?.totalTrades} Total Trades`, '',
    'Market Overview',
    `  Total Listings: ${block.market.totalListings}`,
    `  Active Now:     ${block.market.activeNow}`,
    `  Open:           ${block.market.open}`,
    `  In Progress:    ${block.market.inProgress}`,
    `  Completed:      ${block.market.completed}`,
    '', 'Activity Stats',
    `  Last 30 Days:   ${block.activity?.last30Days}`,
    `  This Week:      ${block.activity?.thisWeek}`,
  ];
  return lines.join('\n');
}

function toTable(result) {
  if (result.items) {
    const lines = ['Blox Fruits — Full Details', '',
      `Normal reset: ${result.normal?.nextReset || '-'}  |  Mirage reset: ${result.mirage?.nextReset || '-'}`, ''];
    for (const [slug, it] of Object.entries(result.items)) {
      if (it.error) { lines.push(`  ${slug}: ${it.error}`); continue; }
      lines.push(`  ${String(it.info?.name || slug).padEnd(22)} ${String(it.price?.value || '').padStart(12)}  ${String(it.activity?.status || '').padEnd(16)} stock:${it.stock?.normal ? 'N' : '-'}${it.stock?.mirage ? 'M' : '-'}`);
    }
    return lines.join('\n');
  }
  if (result.market) return itemTable(result);
  const itemKeys = Object.keys(result).filter((k) => result[k] && result[k].market);
  if (itemKeys.length) return itemKeys.map((k) => itemTable(result[k])).join('\n\n');
  if (result.fruit && !result.normal && !result.mirage) {
    const lines = ['Blox Fruits Values (Updated)', `Showing ${result.totalItems} of ${result.totalItems} items`, ''];
    for (const cat of ['fruit', 'gamepass', 'limited']) {
      const list = result[cat];
      if (!list) continue;
      lines.push(`${cat} (${list.length})`);
      for (const it of list) lines.push(`  ${it.name.padEnd(24)} ${it.value.padStart(14)}  ${it.robuxPrice}`);
      lines.push('');
    }
    return lines.join('\n');
  }
  const lines = ['Blox Fruits Stock Right Now', ''];
  for (const dealer of ['normal', 'mirage']) {
    const block = result[dealer];
    if (!block) continue;
    lines.push(dealer === 'normal' ? 'Normal' : 'Mirage');
    lines.push(`Next reset ${block.nextReset}`);
    for (const f of block.items) {
      lines.push(`  ${f.name.padEnd(14)} ${String(f.type || '').padEnd(10)} ${f.price}  ${f.robuxPrice}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

const HELP = [
  'Media Scraper — ' + AUTHOR,
  '',
  'Usage:',
  '  node fruityblox.js [options]',
  '',
  'Options:',
  '  -h, --help              Show this help',
  '  -v, --version           Version and author',
  '  -d, --dealer <name>     Filter stock: normal or mirage',
  '  -s, --search <query>    Search by name',
  '      --values            Full catalog (all 76 items)',
  '  -i, --item [slug...]    Filter to given slugs',
  '  -c, --category <name>   fruit, gamepass or limited',
  '      --table             Print a compact list',
  '  -o, --out <file>        Write JSON to file',
  '',
  'Examples:',
  '  node fruityblox.js',
  '  node fruityblox.js -d normal --table',
  '  node fruityblox.js -c limited --search azura',
  '  node fruityblox.js -i dragon-west kitsune',
].join('\n');

const ALIASES = {
  '-h': 'help', '--help': 'help', '-v': 'version', '--version': 'version',
  '-d': 'dealer', '--dealer': 'dealer',
  '-s': 'search', '--search': 'search',
  '-i': 'item', '--item': 'item',
  '-c': 'category', '--category': 'category',
  '-o': 'out', '--out': 'out',
  '--values': 'values', '--table': 'table',
};

function parseOptions(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const cmd = ALIASES[argv[i]];
    if (cmd === 'help' || cmd === 'version') opts.cmd = cmd;
    else if (cmd === 'table' || cmd === 'values') opts[cmd] = true;
    else if (cmd === 'item') {
      opts.item = [];
      while (argv[i + 1] && !ALIASES[argv[i + 1]]) opts.item.push(argv[++i]);
    } else if (cmd && argv[i + 1] && !ALIASES[argv[i + 1]]) opts[cmd] = argv[++i];
  }
  return opts;
}

module.exports = {
  AUTHOR, BASE, STOCK_URL, VALUE_URL, HELP, ALIASES, parseOptions,
  fetchHtml, flightOf, extractJson, nextReset, parseStock, parseValues, parseItem,
  scrape, scrapeValues, scrapeItems, scrapeAll, toTable,
};

if (require.main === module) {
  const opts = parseOptions(process.argv.slice(2));
  if (opts.cmd === 'help') { console.log(HELP); process.exit(0); }
  if (opts.cmd === 'version') { console.log(`fruityblox.js 1.0.0 — ${AUTHOR}`); process.exit(0); }
  (async () => {
    try {
      const result = await scrapeAll(opts);
      const out = opts.table ? toTable(result) : JSON.stringify(result, null, 2);
      if (opts.out) fs.writeFileSync(opts.out, out);
      else console.log(out);
    } catch (err) {
      console.error(JSON.stringify({ author: AUTHOR, error: err.message }, null, 2));
      process.exitCode = 1;
    }
  })();
}
