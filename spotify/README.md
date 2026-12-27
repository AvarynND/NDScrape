# spotify.js

Zero-login Node.js scraper for **open.spotify.com**: track & album metadata, official 30-second previews, track search, and full-length MP3 downloads.

**Author:** AvarynDev

## What it does

- **Search tracks** by keyword through Spotify Web Player's `searchSuggestions` persisted query.
- **Track metadata** from `/embed/track/<id>` (`__NEXT_DATA__`) plus Open Graph meta from the track page.
- **Album metadata** with cover, release date, track count, and top tracks.
- **Official preview URL** (30-second MP3) on track and search results.
- **Full MP3 download** (`--download` / `-d`): reads the Spotify track's metadata, finds the best-matching audio on YouTube Music via `@distube/ytdl-core`, falls back to `yt-dlp`, then encodes to 192 kbps MP3 with cover art and ID3 tags from Spotify.

No Spotify login, cookie, OAuth, or API key is required.

## Requirements

- Node.js 18+ (global `fetch`)
- `npm install` in this folder (installs `@distube/ytdl-core` ^5.2.3, needed only for `--download`)
- `ffmpeg` on `PATH` (used to tag/embed cover and as fallback encoder)
- `yt-dlp` on `PATH` (optional, used only as last-resort download fallback)

On Termux: `pkg install ffmpeg` and `npm install --no-bin-links` (sdcard filesystems do not allow symlinks in `node_modules/.bin`).

## Usage

```bash
node spotify.js -h
node spotify.js -v

node spotify.js "Silver Palace" -c 5
node spotify.js --search "Yu-Peng Chen" -c 3
node spotify.js "https://open.spotify.com/track/3h5T5JypYU7huFiVYhv1dr"
node spotify.js --track 3h5T5JypYU7huFiVYhv1dr
node spotify.js --album 7a0lnWtCz0eW15WsWu3dHQ -o album.json

node spotify.js --download 3h5T5JypYU7huFiVYhv1dr
node spotify.js -d "https://open.spotify.com/track/4LVyeaAgHO1dH4f8TVxkXF?si=..." -o my-song.mp3
```

### Options

| Flag | Description |
| --- | --- |
| `-h, --help` | Show help |
| `-v, --version` | Version and author |
| `-c, --count <n>` | Number of search results (default `5`) |
| `-o, --out <file>` | Write JSON to file, or set MP3 output path for `--download` |
| `-d, --download <url\|id>` | Download full MP3 into this folder (or `-o` path) |
| `--search <query>` | Search tracks explicitly |
| `--track <url\|id>` | Track metadata explicitly |
| `--album <url\|id>` | Album metadata and top tracks explicitly |

A positional argument is auto-detected: a 22-character Spotify ID or URL selects track/album, anything else runs a search.

## Output

Search (`--search` or keyword):

```json
{
  "author": "AvarynDev",
  "query": "Silver Palace",
  "results": [
    {
      "type": "track", "id": "1BCODDpC74n720HD6bZnj3",
      "title": "Daybreak - Silver Palace (Chinese Theme Song)",
      "artists": ["Yu-Peng Chen", "真栗", "Vesper Sound"],
      "album": { "name": "...", "url": "https://open.spotify.com/album/..." },
      "cover": "https://i.scdn.co/image/...",
      "duration": "3:10", "durationMs": 189599,
      "explicit": false,
      "url": "https://open.spotify.com/track/1BCODDpC74n720HD6bZnj3"
    }
  ]
}
```

Track (`--track` or track URL) adds `releaseDate` and `previewUrl` (the official 30-second MP3 clip). Album (`--album` or album URL) returns `title`, `artist`, `cover`, `releaseDate`, `totalTracks`, `url`, and `topTracks` (first 5).

Download (`--download`):

```json
{
  "author": "AvarynDev",
  "file": "/path/to/scraper/3h5T5JypYU7huFiVYhv1dr.mp3",
  "track": "BbY WOW",
  "source": "https://www.youtube.com/watch?v=...",
  "method": "distube",
  "attempts": 1
}
```

`method` is `distube` or `yt-dlp`. Errors are printed as JSON on stderr with a non-zero exit code.

## Module API

```js
const {
  spotify, searchTracks, getTrack, getAlbum,
  downloadTrackAudio, parseOptions, HELP, ALIASES, AUTHOR,
} = require('./spotify');

const meta = await spotify('https://open.spotify.com/track/3h5T5JypYU7huFiVYhv1dr');
const found = await searchTracks('Silver Palace', 5);
const track = await getTrack('3h5T5JypYU7huFiVYhv1dr');
const album = await getAlbum('7a0lnWtCz0eW15WsWu3dHQ');
const file = await downloadTrackAudio('3h5T5JypYU7huFiVYhv1dr', 'out.mp3');
```

## How it works

- **Metadata**: fetches `/embed/<type>/<id>` and reads `__NEXT_DATA__` (`props.pageProps.state`), combined with `<meta>` tags from the public entity page.
- **Search**: obtains an anonymous web-player access token by loading the embed of a stable public track (`TOKEN_SEED_TRACK`), then sends a `searchSuggestions` persisted query (`SEARCH_HASH`) to `api-partner.spotify.com/pathfinder/v1/query`.
- **Download**: `getTrack` → YouTube Music search via `@distube/ytdl-core` → candidate ranked by title, artist, and duration proximity → highest audio-only format → `ffmpeg` transcode to 192 kbps MP3 with Spotify cover and ID3 tags. If `distube` fails twice (with a fresh instance on retry), `yt-dlp` is used as a fallback using the resolved URL or a `ytsearch3:` query. Temporary files are cleaned up in `finally`.

## Limitations

- `--download` **does not extract Spotify's own audio stream**. Spotify only exposes a 30-second `preview_url` publicly; full Spotify audio requires an account-based client (e.g. librespot with a Premium account), which this script does not implement.
- The downloaded audio comes from a YouTube match, so bitrate is bounded by what YouTube serves on a free connection (~128–192 kbps) and the version/length can differ by a few seconds from the Spotify release.
- `SEARCH_HASH` is tied to the Spotify Web Player build and may need updating when Spotify rotates its persisted queries. Metadata for tracks and albums does not depend on it.
- YouTube or Spotify may rate-limit or block datacenter IPs; the `yt-dlp` fallback helps but cannot bypass a hard IP block.
- Only `track` and `album` URLs are supported; playlists, artists, podcasts, and shows are rejected.

## Notes

For personal, private use. No credentials are stored or sent by this script.
