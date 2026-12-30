'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');

const AUTHOR = 'AvarynDev';
const BASE = 'https://www.tiktok.com';
const QUEUE_GAP_MS = 350;
const TIMEOUT_MS = 180000;

let queue = Promise.resolve();

function enqueue(job) {
  const result = queue.then(job, job);
  queue = result.catch(() => {}).then(() => new Promise((r) => setTimeout(r, QUEUE_GAP_MS)));
  return result;
}

async function direct(mode, ...args) {
  return enqueue(() => new Promise((resolve, reject) => {
    const proc = spawn('python3', [path.join(__dirname, 'tiktok_direct.py'), mode, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => { if (out.length < 64 * 1024 * 1024) out += d; });
    proc.stderr.on('data', (d) => { if (err.length < 64 * 1024) err += d; });
    const timer = setTimeout(() => proc.kill('SIGKILL'), TIMEOUT_MS);
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error((err || 'request failed').trim().slice(-300)));
      try { resolve(JSON.parse(out)); } catch { reject(new Error('invalid python output')); }
    });
  }));
}

const searchVideos = async (keyword, count = 10) => direct('search', keyword, String(count));
const getMetadata = async (input) => direct('detail', input);
const downloadVideo = async (input, outFile = '', kind = 'auto', custom = '') => direct('download', input, outFile, kind, custom);
const searchUsers = async (name, count = 10) => direct('users', name, String(count));
const getUser = async (name, count = 10) => direct('user', name, String(count));
const stalk = async (target, count = 10) => direct('stalk', target, String(count));
const live = async (target) => direct('live', target);

function clipStrings(value) {
  if (typeof value === 'string' && value.length > 55) return value.slice(0, 20) + '... (' + value.length + ')';
  if (Array.isArray(value)) return value.map(clipStrings);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clipStrings(v)]));
  return value;
}

const HELP = [
  'Media Scraper — ' + AUTHOR,
  '',
  'Usage:',
  '  node tiktok.js [option|command] [args...]',
  '',
  'Options:',
  '  -h, --help                 Show this help',
  '  -v, --version              Version and author',
  '  -c, --count <n>            Results (default: 10)',
  '  -m, --meta                 Metadata only',
  '  -o, --out <file>           Output file',
  '      --custom              First -c photos',
  '      --raw                 Full URLs, no clipping',
  '',
  'Commands:',
  '      --search <query>       Search videos',
  '      --download <url|id>    Download media (auto)',
  '  -u, --users <name>         Search accounts',
  '      --user <name>          Profile by name',
  '  -s, --stalk <@user|id>     Profile by handle or ID',
  '      --live <room|url>      LIVE room info',
  '',
  'Examples:',
  '  node tiktok.js "query" -c 5          # search',
  '  node tiktok.js "url" -m              # metadata',
  '  node tiktok.js --download "url"      # auto',
  '  node tiktok.js --download "url" --custom -c 5  # 5 photos',
  '  node tiktok.js --stalk @handle -c 3  # profile',
  '  node tiktok.js --live 7164947213481691905  # live',
].join('\n');

const ALIASES = {
  '-h': 'help', '--help': 'help', '-v': 'version', '--version': 'version',
  '-c': 'count', '--count': 'count', '-m': 'meta', '--meta': 'meta',
  '-o': 'out', '--out': 'out', '-u': 'users', '--users': 'users',
  '--user': 'user',
  '-s': 'stalk', '--stalk': 'stalk', '--search': 'search', '--download': 'download',
  '--custom': 'custom', '--live': 'live', '--raw': 'raw',
};

function parseOptions(argv) {
  const opts = { count: 10 };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const cmd = ALIASES[a];
    if (cmd === 'help' || cmd === 'version') opts.cmd = cmd;
    else if (cmd === 'raw') opts.raw = true;
    else if (cmd === 'meta') opts.meta = true;
    else if (cmd === 'count') opts.count = Number(argv[++i]) || 10;
    else if (cmd === 'out') opts.out = argv[++i];
    else if (cmd === 'custom') {
      opts.custom = true;
      if (argv[i + 1] && /^\d+$/.test(argv[i + 1])) opts.customValue = argv[++i];
    }
    else if (cmd === 'users' || cmd === 'user' || cmd === 'stalk' || cmd === 'search' || cmd === 'download' || cmd === 'live') {
      opts.cmd = cmd;
      if (argv[i + 1] && !ALIASES[argv[i + 1]]) opts.target = argv[++i];
    } else rest.push(a);
  }
  return { opts, rest };
}

const downloadMedia = downloadVideo;

module.exports = { AUTHOR, BASE, HELP, ALIASES, parseOptions, direct, searchVideos, getMetadata, downloadVideo, downloadMedia, searchUsers, getUser, stalk, live };

if (require.main === module) {
  const { opts, rest } = parseOptions(process.argv.slice(2));
  if (opts.cmd === 'help') { console.log(HELP); process.exit(0); }
  if (opts.cmd === 'version') { console.log(`tiktok.js 1.0.0 — ${AUTHOR}`); process.exit(0); }
  const target = opts.target || rest[0];
  const kind = rest.find((a) => ['video', 'photo', 'audio'].includes(a)) || 'auto';
  const custom = opts.custom ? String(opts.customValue || opts.count) : '';
  if (!target && !opts.cmd) { console.error(HELP); process.exit(1); }
  (async () => {
    try {
      let result;
      if (opts.cmd === 'users') {
        const users = await searchUsers(target, opts.count);
        result = { author: AUTHOR, source: BASE, query: target, count: users.length, users };
      } else if (opts.cmd === 'user') {
        result = { author: AUTHOR, source: BASE, ...(await direct('user', target, String(opts.count))) };
      } else if (opts.cmd === 'stalk') {
        result = { author: AUTHOR, source: BASE, ...(await stalk(target, opts.count)) };
      } else if (opts.cmd === 'live') {
        result = { author: AUTHOR, source: BASE, ...(await live(target)) };
      } else if (opts.cmd === 'download') {
        result = { author: AUTHOR, source: BASE, ...(await downloadVideo(target, opts.out || '', kind, custom)) };
      } else if (opts.cmd === 'search') {
        const videos = await searchVideos(target, opts.count);
        result = { author: AUTHOR, source: BASE, query: target, count: videos.length, videos };
      } else {
        const isVideo = /^https?:\/\//i.test(target) || /^\d{15,22}$/.test(target)
          || /(?:vm|vt|m|lite)\.tiktok\.com\/|tiktok\.com\/t\/[A-Za-z0-9_-]+/i.test(target)
          || /tiktok\.com\/@[^/]+\/video\/\d+/.test(target);
        if (isVideo) {
          result = opts.meta
            ? { author: AUTHOR, source: BASE, video: await getMetadata(target) }
            : { author: AUTHOR, source: BASE, ...(await downloadVideo(target, opts.out || '', kind, custom)) };
        } else {
          const videos = await searchVideos(target, opts.count);
          result = { author: AUTHOR, source: BASE, query: target, count: videos.length, videos };
        }
      }
      console.log(JSON.stringify(opts.raw ? result : clipStrings(result), null, 2));
    } catch (err) {
      console.error(JSON.stringify({ author: AUTHOR, error: err.message }, null, 2));
      process.exitCode = 1;
    }
  })();
}
