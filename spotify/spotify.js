'use strict';

const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');

const AUTHOR = 'AvarynDev';
const WEB = 'https://open.spotify.com';
const PARTNER_API = 'https://api-partner.spotify.com/pathfinder/v1/query';
const SEARCH_HASH = '384b40abf8539c17d0627bc004f87b92b98bead65ff7173f68895633c66b1c06';
const TOKEN_SEED_TRACK = '4cOdK2wGLETKBW3PvgPWqT';
const ALBUM_TRACK_LIMIT = 5;
const UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36';

function httpRequest(url, extra = {}, body = undefined) {
  return new Promise((resolve, reject) => {
    const headers = {
      'user-agent': UA,
      'accept': 'text/html,application/json;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.8',
      ...extra,
    };
    const options = { method: body ? 'POST' : 'GET', headers };
    const req = https.request(url, options, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(httpRequest(new URL(res.headers.location, url).href, extra, body));
      }
      if (res.statusCode !== 200) {
        res.resume();
        const err = new Error(`HTTP ${res.statusCode} from ${new URL(url).host}`);
        err.status = res.statusCode;
        return reject(err);
      }
      const enc = res.headers['content-encoding'] || '';
      let out = res;
      if (/gzip/i.test(enc)) out = res.pipe(zlib.createGunzip());
      else if (/br/i.test(enc)) out = res.pipe(zlib.createBrotliDecompress());
      else if (/deflate/i.test(enc)) out = res.pipe(zlib.createInflate());
      const chunks = [];
      out.on('data', (c) => chunks.push(c));
      out.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      out.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('request timeout')));
    req.end(body);
  });
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function formatDuration(ms) {
  if (!ms) return null;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function formatDate(value) {
  return value ? String(value).slice(0, 10) : null;
}

function buildTrackUrl(id) {
  return id ? `${WEB}/track/${id}` : null;
}

function pickCoverImage(visualIdentity, fallback) {
  const images = visualIdentity?.image || [];
  const best = images.slice().sort((a, b) => (b.maxWidth || 0) - (a.maxWidth || 0))[0];
  return best?.url || fallback || null;
}

function parseSpotifyInput(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('keyword or Spotify URL is required');
  const m = text.match(/(?:spotify:|\/)(track|album|playlist|artist|episode|show)(?::|\/)([A-Za-z0-9]{22})/i);
  if (m) {
    const type = m[1].toLowerCase();
    if (type !== 'track' && type !== 'album') {
      throw new Error(`Unsupported Spotify type: ${type} (only track and album)`);
    }
    return { type, id: m[2] };
  }
  if (/^https?:\/\//i.test(text)) {
    throw new Error('Unsupported URL - use an open.spotify.com track or album URL');
  }
  return { type: 'search', query: text };
}

async function fetchEmbedState(type, id) {
  const html = await httpRequest(`${WEB}/embed/${type}/${id}`);
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('Unable to read Spotify embed data');
  const state = JSON.parse(m[1])?.props?.pageProps?.state || {};
  if (!state.data?.entity) throw new Error('Spotify entity not found (check the URL)');
  return { entity: state.data.entity, settings: state.settings || {} };
}

async function fetchPageMeta(type, id) {
  const html = await httpRequest(`${WEB}/${type}/${id}`);
  const meta = {};
  const songs = [];
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)="([^"]+)"[^>]+content="([^"]*)"/g)) {
    meta[m[1]] = decodeEntities(m[2]);
    if (m[1] === 'music:song') songs.push(m[2]);
  }
  return { meta, songs };
}

let anonymousTokenCache = null;

async function getAnonymousToken() {
  if (anonymousTokenCache && anonymousTokenCache.expires > Date.now() + 60000) {
    return anonymousTokenCache;
  }
  const { settings } = await fetchEmbedState('track', TOKEN_SEED_TRACK);
  const session = settings.session || {};
  if (!session.accessToken) throw new Error('Unable to obtain a Spotify access token');
  anonymousTokenCache = {
    token: session.accessToken,
    expires: session.accessTokenExpirationTimestampMs || Date.now() + 30 * 60 * 1000,
  };
  return anonymousTokenCache;
}

async function queryPartnerApi(operationName, variables, hash) {
  const { token } = await getAnonymousToken();
  const body = JSON.stringify({
    operationName,
    variables,
    extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
  });
  const data = JSON.parse(await httpRequest(PARTNER_API, {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    origin: WEB,
    referer: `${WEB}/`,
  }, body));
  if (data.errors?.length) throw new Error(data.errors[0].message || 'Spotify search failed');
  return data.data;
}

function formatPartnerTrack(t) {
  const album = t.albumOfTrack || {};
  const images = album.coverArt?.sources || [];
  return {
    type: 'track',
    id: t.id,
    title: t.name,
    artists: (t.artists?.items || []).map((a) => a.profile?.name).filter(Boolean),
    album: album.name
      ? { name: album.name, url: album.id ? `${WEB}/album/${album.id}` : null }
      : null,
    cover: images.slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || null,
    duration: formatDuration(t.duration?.totalMilliseconds),
    durationMs: t.duration?.totalMilliseconds || null,
    explicit: t.contentRating?.label === 'EXPLICIT',
    url: buildTrackUrl(t.id),
  };
}

async function getTrack(id) {
  const [{ entity }, { meta }] = await Promise.all([
    fetchEmbedState('track', id),
    fetchPageMeta('track', id),
  ]);
  const artists = (entity.artists || []).map((a) => a.name).filter(Boolean);
  const albumPart = (meta['og:description'] || '').split(' · ')[1];
  return {
    type: 'track',
    id: entity.id || id,
    title: entity.name || meta['og:title'] || null,
    artists,
    album: meta['music:album'] && albumPart
      && !/^(Song|Single|Album|EP|Compilation)$/i.test(albumPart)
      ? { name: albumPart, url: meta['music:album'] }
      : null,
    cover: pickCoverImage(entity.visualIdentity, meta['og:image']),
    duration: formatDuration(entity.duration),
    durationMs: entity.duration || null,
    releaseDate: formatDate(entity.releaseDate?.isoString) || meta['music:release_date'] || null,
    explicit: !!entity.isExplicit,
    previewUrl: entity.audioPreview?.url || null,
    url: buildTrackUrl(entity.id || id),
  };
}

async function getAlbum(id) {
  const [{ entity }, { meta, songs }] = await Promise.all([
    fetchEmbedState('album', id),
    fetchPageMeta('album', id),
  ]);
  const topTracks = (entity.trackList || []).slice(0, ALBUM_TRACK_LIMIT).map((t, i) => {
    const tid = t.uri?.split(':').pop() || null;
    return {
      position: i + 1,
      id: tid,
      title: t.title || null,
      artists: t.subtitle ? [t.subtitle] : [],
      duration: formatDuration(t.duration),
      durationMs: t.duration || null,
      explicit: !!t.isExplicit,
      previewUrl: t.audioPreview?.url || null,
      url: buildTrackUrl(tid),
    };
  });
  return {
    type: 'album',
    id: entity.id || id,
    title: entity.name
      || (meta['og:title'] || '').replace(/^Listen to /, '').replace(/ - Album by .*$/, '')
      || null,
    artist: entity.subtitle || null,
    cover: pickCoverImage(entity.visualIdentity, meta['og:image']),
    releaseDate: meta['music:release_date'] || formatDate(entity.releaseDate?.isoString) || null,
    totalTracks: songs.length || (entity.trackList || []).length || null,
    url: `${WEB}/album/${id}`,
    topTracks,
  };
}

async function searchTracks(keyword, limit = 5) {
  if (!keyword) throw new Error('keyword is required');
  const data = await queryPartnerApi('searchSuggestions', { query: keyword }, SEARCH_HASH);
  const items = data?.searchV2?.topResultsV2?.itemsV2 || [];
  const seen = new Set();
  const results = [];
  for (const entry of items) {
    const t = entry.item?.data;
    if (t?.__typename !== 'Track' || seen.has(t.id)) continue;
    seen.add(t.id);
    results.push(formatPartnerTrack(t));
    if (results.length >= limit) break;
  }
  return { author: AUTHOR, query: keyword, results };
}

async function spotify(input, limit = 5) {
  const parsed = parseSpotifyInput(input);
  if (parsed.type === 'track') return { author: AUTHOR, ...(await getTrack(parsed.id)) };
  if (parsed.type === 'album') return { author: AUTHOR, ...(await getAlbum(parsed.id)) };
  return searchTracks(parsed.query, limit);
}

function runProcess(cmd, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${code}: ${err.trim().slice(-300)}`));
    });
  });
}

function normalizeText(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function pickBestMatch(items, meta) {
  const want = normalizeText(meta.title);
  const artists = (meta.artists || []).map(normalizeText).join(' ');
  const dur = (meta.durationMs || 0) / 1000;
  const words = new Set(want.split(' ').filter((w) => w.length > 2));
  let best = null;
  let top = -Infinity;
  for (const c of items) {
    const title = normalizeText(c.title);
    const author = normalizeText(c.author && c.author.name);
    let score = 0;
    if (title.includes(want) || want.includes(title)) score += 40;
    else score += 30 * [...words].filter((w) => title.includes(w)).length / Math.max(1, words.size);
    if (artists && author && artists.includes(author)) score += 20;
    const delta = c.lengthSeconds && dur ? Math.abs(c.lengthSeconds - dur) : 60;
    score -= delta * 8;
    if (score > top) { top = score; best = c; }
  }
  return best;
}

async function encodeMp3WithTags(input, output, meta, cover) {
  const args = ['-y', '-loglevel', 'error', '-i', input];
  if (cover) args.push('-i', cover);
  args.push('-map', '0:a:0');
  if (cover) args.push('-map', '1:v:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic');
  args.push(
    '-c:a', 'libmp3lame', '-b:a', '192k',
    '-metadata', `title=${meta.title || ''}`,
    '-metadata', `artist=${(meta.artists || []).join(', ')}`,
    '-metadata', `album=${(meta.album && meta.album.name) || ''}`,
    output,
  );
  await runProcess('ffmpeg', args);
}

async function downloadViaDistube(query, meta, raw, hintUrl) {
  const { Ytdl, SearchType, Quality, chooseFormat } = require('@distube/ytdl-core');
  const yt = new Ytdl();
  let url = hintUrl;
  if (!url) {
    const list = await yt.search(query, { type: SearchType.Song, limit: 8 });
    const pick = pickBestMatch(list, meta);
    if (!pick) throw new Error('no YouTube match');
    url = pick.url;
  }
  const info = await yt.getInfo(url);
  const format = chooseFormat(info.formats, { quality: Quality.HighestAudio });
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(raw);
    const stream = yt.download(info, { format });
    stream.on('error', reject);
    out.on('error', reject);
    out.on('finish', resolve);
    stream.pipe(out);
  });
  return url;
}

async function downloadViaYtdlp(target, raw) {
  await runProcess('yt-dlp', [
    '--no-warnings', '-f', 'bestaudio', '-x',
    '--audio-format', 'mp3', '--audio-quality', '192K', '-o', raw, target,
  ]);
  const produced = `${raw}.mp3`;
  if (fs.existsSync(produced)) fs.renameSync(produced, raw);
}

async function downloadTrackAudio(id, outFile = '') {
  const meta = await getTrack(id);
  const dest = path.resolve(outFile || path.join(__dirname, `${id}.mp3`));
  const base = path.join(path.dirname(dest), `.${id}.${process.pid}`);
  const raw = `${base}.raw`;
  const cover = `${base}.jpg`;
  const query = `${meta.title} ${(meta.artists || []).join(' ')}`;
  const errors = [];
  let hintUrl = '';
  try {
    try {
      const coverRes = await fetch(meta.cover);
      if (coverRes.ok) fs.writeFileSync(cover, Buffer.from(await coverRes.arrayBuffer()));
    } catch {}

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        hintUrl = await downloadViaDistube(query, meta, raw, hintUrl);
        await encodeMp3WithTags(raw, dest, meta, fs.existsSync(cover) ? cover : '');
        return {
          author: AUTHOR, file: dest, track: meta.title,
          source: hintUrl, method: 'distube', attempts: attempt + 1,
        };
      } catch (err) {
        errors.push(`distube#${attempt + 1}: ${err.message}`);
        try { fs.unlinkSync(raw); } catch {}
      }
    }
    try {
      await downloadViaYtdlp(hintUrl || `ytsearch3:${query}`, raw);
      await encodeMp3WithTags(raw, dest, meta, fs.existsSync(cover) ? cover : '');
      return { author: AUTHOR, file: dest, track: meta.title, source: hintUrl || query, method: 'yt-dlp' };
    } catch (err) {
      errors.push(`yt-dlp: ${err.message}`);
    }
    throw new Error(errors.join(' | ').slice(-600));
  } finally {
    for (const f of [raw, `${raw}.mp3`, cover]) { try { fs.unlinkSync(f); } catch {} }
  }
}

const HELP = [
  'Media Scraper — ' + AUTHOR,
  '',
  'Usage:',
  '  node spotify.js [option|command] [args...]',
  '',
  'Options:',
  '  -h, --help                 Show this help',
  '  -v, --version              Version and author',
  '  -c, --count <n>            Number of results (default: 5)',
  '  -o, --out <file>           Write JSON / MP3 to file',
  '',
  'Commands:',
  '      --search <query>       Search tracks',
  '      --track <url|id>       Track metadata',
  '      --album <url|id>       Album metadata and top tracks',
  '  -d, --download <url|id>    Download full audio MP3 into spotifyr/',
  '',
  'Examples:',
  '  node spotify.js "Silver Palace" -c 5',
  '  node spotify.js "https://open.spotify.com/track/3h5T5JypYU7huFiVYhv1dr"',
  '  node spotify.js --album 7a0lnWtCz0eW15WsWu3dHQ -o album.json',
  '  node spotify.js --download 3h5T5JypYU7huFiVYhv1dr',
].join('\n');

const ALIASES = {
  '-h': 'help', '--help': 'help',
  '-v': 'version', '--version': 'version',
  '-c': 'count', '--count': 'count',
  '-o': 'out', '--out': 'out',
  '-d': 'download', '--download': 'download',
  '--search': 'search', '--track': 'track', '--album': 'album',
};

function parseOptions(argv) {
  const opts = { count: 5 };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const cmd = ALIASES[a];
    if (cmd === 'help' || cmd === 'version') opts.cmd = cmd;
    else if (cmd === 'count') opts.count = Number(argv[++i]) || 5;
    else if (cmd === 'out') opts.out = argv[++i];
    else if (cmd === 'search' || cmd === 'track' || cmd === 'album' || cmd === 'download') {
      opts.cmd = cmd;
      if (argv[i + 1] && !ALIASES[argv[i + 1]]) opts.target = argv[++i];
    } else rest.push(a);
  }
  return { opts, rest };
}

module.exports = {
  AUTHOR, HELP, ALIASES, parseOptions,
  spotify, searchTracks, getTrack, getAlbum, downloadTrackAudio,
};

if (require.main === module) {
  const { opts, rest } = parseOptions(process.argv.slice(2));
  if (opts.cmd === 'help') { console.log(HELP); process.exit(0); }
  if (opts.cmd === 'version') { console.log(`spotify.js 1.0.0 — ${AUTHOR}`); process.exit(0); }
  const target = opts.target || rest.join(' ');
  if (!target) { console.error(HELP); process.exit(1); }
  (async () => {
    try {
      const id = target.match(/[A-Za-z0-9]{22}/)?.[0];
      if (opts.cmd === 'download') {
        if (!id) throw new Error('invalid track URL or ID');
        console.log(JSON.stringify(await downloadTrackAudio(id, opts.out), null, 2));
        return;
      }
      let result;
      if (opts.cmd === 'search') result = await searchTracks(target, opts.count);
      else if (opts.cmd === 'track' || opts.cmd === 'album') {
        if (!id) throw new Error(`invalid ${opts.cmd} URL or ID`);
        result = {
          author: AUTHOR,
          ...(opts.cmd === 'track' ? await getTrack(id) : await getAlbum(id)),
        };
      } else result = await spotify(target, opts.count);
      const json = JSON.stringify(result, null, 2);
      if (opts.out) fs.writeFileSync(opts.out, json);
      else console.log(json);
    } catch (err) {
      console.error(JSON.stringify({ author: AUTHOR, error: err.message }, null, 2));
      process.exitCode = 1;
    }
  })();
}
