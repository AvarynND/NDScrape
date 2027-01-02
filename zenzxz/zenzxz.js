'use strict';

const fs = require('node:fs');
const path = require('node:path');

const AUTHOR = 'AvarynDev';
const BASE = 'https://cdn.zenzxz.me';
const MAX_BYTES = 100 * 1000 * 1000;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';

const HELP = [
  'Media Scraper — ' + AUTHOR,
  '',
  'Usage:',
  '  node zenzxz.js <file> [options]',
  '',
  'Options:',
  '  -h, --help              Show this help',
  '  -v, --version           Version and author',
  '      --url               Print only the direct link',
  '  -o, --out <file>        Write JSON to file',
].join('\n');

const ALIASES = {
  '-h': 'help', '--help': 'help', '-v': 'version', '--version': 'version',
  '--url': 'url', '-o': 'out', '--out': 'out',
};

function parseOptions(argv) {
  const opts = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const cmd = ALIASES[argv[i]];
    if (cmd === 'help' || cmd === 'version') opts.cmd = cmd;
    else if (cmd === 'url') opts.url = true;
    else if (cmd === 'out') opts.out = argv[++i];
    else rest.push(argv[i]);
  }
  return { opts, rest };
}

async function upload(filePath) {
  const file = path.resolve(String(filePath || ''));
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error('file not found: ' + filePath);
  const size = fs.statSync(file).size;
  if (size > MAX_BYTES) throw new Error('file exceeds 100 MB limit');
  const body = new FormData();
  body.append('file', new Blob([fs.readFileSync(file)]), path.basename(file));
  const res = await fetch(`${BASE}/api/upload`, {
    method: 'POST', body,
    headers: { 'user-agent': UA, origin: BASE, referer: BASE + '/' },
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`HTTP ${res.status}: invalid response`); }
  if (!res.ok || !json.status || !json.url) throw new Error(json.message || `HTTP ${res.status}`);
  return { author: AUTHOR, source: BASE, status: res.status, url: json.url, id: json.id || '', size: json.size ?? size, mime: json.mime || '' };
}

module.exports = { AUTHOR, BASE, HELP, ALIASES, parseOptions, upload };

if (require.main === module) {
  const { opts, rest } = parseOptions(process.argv.slice(2));
  if (opts.cmd === 'help') { console.log(HELP); process.exit(0); }
  if (opts.cmd === 'version') { console.log(`zenzxz.js 1.0.0 — ${AUTHOR}`); process.exit(0); }
  if (!rest[0]) { console.error(HELP); process.exit(1); }
  upload(rest[0]).then((result) => {
    const out = opts.url ? result.url : JSON.stringify(result, null, 2);
    if (opts.out) fs.writeFileSync(opts.out, out);
    else console.log(out);
  }).catch((err) => {
    console.error(JSON.stringify({ author: AUTHOR, error: err.message }, null, 2));
    process.exitCode = 1;
  });
}
