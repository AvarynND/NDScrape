# spotisaver.js

Zero-dependency Node.js scraper for [spotisaver.net](https://spotisaver.net) — reads Spotify playlist, album, or single-track metadata and downloads MP3 files or a playlist ZIP archive. Pure `fetch` + regex: no npm install, no Chromium, no Spotify login.

**Author:** AvarynDev

## Requirements

Node.js 18+ (built-in global `fetch`).

## Usage

```bash
cd spotisaver

# Metadata only (JSON to stdout, no audio downloaded)
node spotisaver.js "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"

# Single track metadata also works
node spotisaver.js "https://open.spotify.com/track/3h5T5JypYU7huFiVYhv1dr"

# Download one MP3 (index starts at 0; filename optional)
node spotisaver.js "<spotify-url>" track 0 lagu.mp3

# Download ZIP archive (0 = all tracks, up to the site's free zip_limit)
node spotisaver.js "<spotify-url>" zip 2 playlist.zip
```

As a module:

```js
const { scrape, downloadTrack, downloadPlaylist } = require('./spotisaver');

const meta = await scrape('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M');
await downloadTrack('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', 0, 'lagu.mp3');
await downloadPlaylist('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', 10, 'playlist.zip');
```

## Output

Metadata mode prints JSON:

```json
{
  "author": "AvarynDev",
  "source": "https://spotisaver.net",
  "url": "https://open.spotify.com/playlist/...",
  "count": 50,
  "playlist": { "id": "...", "name": "...", "owner": "...", "total_tracks": 50, "images": [] },
  "tracks": [
    {
      "name": "...",
      "artists": ["..."],
      "album": "...",
      "image": { "url": "..." },
      "id": "...",
      "external_url": "...",
      "duration_ms": 225834,
      "explicit": false,
      "release_date": "2026-08-07",
      "bpm": null,
      "key": null,
      "camelot_key": null,
      "playcount": null,
      "position": 1
    }
  ],
  "excludedTracks": [],
  "duplicates": []
}
```

Download modes print `{ file, bytes, type, ... }` after saving the file.

## How it works

1. `GET /en1` — collects session cookies (`PHPSESSID`, `_s-uid`), the rotating `playlistRequestSignature` wire config (param names / signature headers), `user_ip`, and `currentLang`.
2. `GET /api/get_signature.php` — sends the request token, action alias, and a base64url-encoded context JSON to obtain a short-lived signature token + expiry.
3. `GET /api/get_playlist.php` — replays the playlist URL with the signature headers to get `playlist_info` and `tracks`.
4. `POST /api/download_track.php` — signed `download_track` request; returns either raw MP3 or JSON with `download_url` / `filename` / `relay` (with relay fallback).
5. `POST /api/download_playlist.php` — signed `download_playlist` request starts an async `task_id`; polls `GET /api/get_download_status.php?task_id=...` until `archive_url` is ready, then saves the ZIP.

## Exports

`AUTHOR`, `BASE`, `session`, `signature`, `scrape`, `downloadTrack`, `downloadPlaylist`.

## Notes

- `shortcut`: the wire parameter names and signature header names rotate with spotisaver.net's build; the script reads them from the HTML on every run, so no hardcoded signature secrets.
- Bare requests to `/api/get_playlist.php` can trigger a Cloudflare 403 challenge; the script sends normal browser headers (`User-Agent`, `Referer`, `Accept-Language`, `Sec-Fetch-*`).
- Email delivery, login/premium, and settings endpoints are intentionally not implemented.
- Only back up content you have the legal right to copy. Spotisaver is an independent service and is not affiliated with Spotify AB.

Errors are printed as JSON on stderr with a non-zero exit code.
