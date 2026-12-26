'use strict';

const fs = require('node:fs');
const path = require('node:path');

const AUTHOR = 'AvarynDev';
const BASE = 'https://spotisaver.net';
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function headers(cookie = '', extra = {}) {
  return {
    'user-agent': UA,
    'accept': 'application/json, text/plain, */*',
    'accept-language': 'en-US,en;q=0.9',
    'referer': `${BASE}/en1`,
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    ...(cookie ? { cookie } : {}),
    ...extra,
  };
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(25000), ...opts });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) throw new Error(`${res.status} ${url}${data?.error ? ': ' + data.error : ''}`);
  return data;
}

function config(html) {
  const block = html.match(/const playlistRequestSignature\s*=\s*(\{[\s\S]*?\});/)?.[1] || '';
  return {
    lang: html.match(/currentLang\s*=\s*['"]([^'"]+)['"]/)?.[1] || 'en',
    token: block.match(/requestToken:\s*['"]([^'"]+)['"]/)?.[1] || '',
    endpoint: block.match(/endpoint:\s*['"]([^'"]+)['"]/)?.[1] || '/api/get_signature.php',
    wire: JSON.parse(block.match(/wire:\s*(\{[\s\S]*?\}\})/)?.[1] || '{}'),
  };
}

async function session() {
  const res = await fetch(`${BASE}/en1`, { headers: headers(), signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`${res.status} ${BASE}/en1`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const html = await res.text();
  const userIp = html.match(/const user_ip\s*=\s*["']([^"']+)["']/)?.[1] || '';
  return { cookie, userIp, ...config(html) };
}

async function signature(cfg, cookie, action, context, allowRefresh = true) {
  const wire = cfg.wire;
  const params = new URLSearchParams({
    [wire.token_param]: cfg.token,
    [wire.action_param]: wire.actions[action],
    [wire.ctx_param]: Buffer.from(JSON.stringify(context)).toString('base64url'),
  });
  const res = await fetch(`${BASE}${cfg.endpoint}?${params}`, { headers: headers(cookie) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success || !data.token || !data.exp) {
    if (allowRefresh && res.status === 403 && data.error === 'signature_rejected') {
      const fresh = await fetchJson(`${BASE}/api/get_request_token.php`, { headers: headers(cookie) });
      if (fresh.success && fresh.request_token) {
        cfg.token = fresh.request_token;
        return signature(cfg, cookie, action, context, false);
      }
    }
    throw new Error(`signature_failed: ${data.error || res.status}`);
  }
  return { [wire.sig_header]: data.token, [wire.exp_header]: String(data.exp) };
}

async function getPlaylist(cfg, playlistUrl) {
  const sig = await signature(cfg, cfg.cookie, 'get_playlist', { url: playlistUrl, lang: cfg.lang });
  const api = `${BASE}/api/get_playlist.php?url=${encodeURIComponent(playlistUrl)}&lang=${encodeURIComponent(cfg.lang)}`;
  return fetchJson(api, { headers: headers(cfg.cookie, sig) });
}

async function postSigned(cfg, endpoint, action, context, body) {
  const sig = await signature(cfg, cfg.cookie, action, context);
  return fetch(`${BASE}${endpoint}`, {
    method: 'POST',
    headers: headers(cfg.cookie, { 'Content-Type': 'application/json', ...sig }),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
}

function saveBinary(res, outFile, fallbackName) {
  const ct = res.headers.get('content-type') || '';
  if (!res.ok || ct.includes('json')) {
    return res.json().catch(() => ({})).then((e) => { throw new Error(e.error || e.message || `HTTP ${res.status}`); });
  }
  const cd = res.headers.get('content-disposition') || '';
  const serverName = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/i)?.[1] || cd.match(/filename="?([^";]+)"?/i)?.[1] || fallbackName);
  return res.arrayBuffer().then((buf) => {
    const dest = outFile || path.basename(serverName);
    fs.writeFileSync(dest, Buffer.from(buf));
    return { file: dest, bytes: buf.byteLength, type: ct };
  });
}

async function scrape(playlistUrl) {
  const cfg = await session();
  const data = await getPlaylist(cfg, playlistUrl);
  return {
    author: AUTHOR,
    source: BASE,
    url: playlistUrl,
    count: data.tracks?.length || 0,
    playlist: data.playlist_info || {},
    tracks: data.tracks || [],
    excludedTracks: data.excluded_tracks || [],
    duplicates: data.duplicates || [],
  };
}

async function downloadTrack(playlistUrl, index = 0, outFile = '') {
  const cfg = await session();
  const data = await getPlaylist(cfg, playlistUrl);
  const track = data.tracks?.[index];
  if (!track) throw new Error(`track index ${index} out of range (${data.tracks?.length || 0})`);
  const ctx = { lang: cfg.lang, id: String(track.id), name: String(track.name), duration_ms: String(Math.trunc(track.duration_ms)) };
  const body = {
    track, playlist_info: data.playlist_info, download_dir: 'downloads',
    filename_tag: 'SPOTISAVER', user_ip: cfg.userIp, is_premium: false,
    lang: cfg.lang, direct: true,
  };
  let res = await postSigned(cfg, '/api/download_track.php', 'download_track', ctx, body);
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('json')) {
    const info = await res.json();
    if (!info.status || !info.download_url) throw new Error(info.error || 'download_url_missing');
    const node = await fetch(info.download_url, { signal: AbortSignal.timeout(120000) });
    if (node.ok) return { ...(await saveBinary(node, outFile, info.filename)), track: track.name };
    const relay = await fetch(`${BASE}/api/download_track.php`, {
      method: 'POST',
      headers: headers(cfg.cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ relay: info.relay }),
      signal: AbortSignal.timeout(120000),
    });
    return { ...(await saveBinary(relay, outFile, info.filename)), track: track.name };
  }
  return saveBinary(res, outFile, `${track.name}.mp3`);
}

async function downloadPlaylist(playlistUrl, limit = 0, outFile = '', pollMs = 3000, maxWaitMs = 180000) {
  const cfg = await session();
  const data = await getPlaylist(cfg, playlistUrl);
  const tracks = limit ? data.tracks.slice(0, limit) : data.tracks;
  if (!tracks?.length) throw new Error('no tracks');
  const info = data.playlist_info || {};
  const body = {
    playlist_url: info.external_url || playlistUrl, tracks, playlist_info: info,
    user_ip: cfg.userIp, is_premium: false, playlist_name: info.name || '', lang: cfg.lang,
  };
  const res = await postSigned(cfg, '/api/download_playlist.php', 'download_playlist', {
    url: String(body.playlist_url), count: String(tracks.length), lang: cfg.lang,
  }, body);
  const task = await res.json().catch(() => ({}));
  if (!task.task_id) throw new Error(task.error || `task_id_missing (HTTP ${res.status})`);

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollMs));
    const status = await fetchJson(`${BASE}/api/get_download_status.php?task_id=${encodeURIComponent(task.task_id)}`, {
      headers: headers(cfg.cookie),
    });
    if (status.status === 'failed' || status.status === 'error' || status.status === 'cancelled') {
      throw new Error(`zip_task_${status.status}`);
    }
    const url = status.archive_url || status.zip_url || status.download_now_url;
    if (url) {
      const zip = await fetch(url, { signal: AbortSignal.timeout(600000) });
      const name = status.zip_filename || `${status.playlist_name || 'playlist'}.zip`;
      return { ...(await saveBinary(zip, outFile, name)), taskId: task.task_id, tracks: status.completed_tracks?.length ?? tracks.length };
    }
  }
  throw new Error(`zip_timeout: ${task.task_id}`);
}

module.exports = { AUTHOR, BASE, session, signature, scrape, downloadTrack, downloadPlaylist };

if (require.main === module) {
  const [url, mode = 'meta', a, b] = process.argv.slice(2);
  if (!url) {
    console.error('Usage:\n  node spotisaver.js "<url>"\n  node spotisaver.js "<url>" track [index] [out.mp3]\n  node spotisaver.js "<url>" zip [limit] [out.zip]');
    process.exit(1);
  }
  const job = mode === 'track' ? downloadTrack(url, Number(a || 0), b || '')
    : mode === 'zip' ? downloadPlaylist(url, Number(a || 0), b || '')
    : scrape(url);
  job.then((r) => console.log(JSON.stringify(r, null, 2))).catch((err) => {
    console.error(JSON.stringify({ author: AUTHOR, error: err.message }, null, 2));
    process.exit(1);
  });
}
