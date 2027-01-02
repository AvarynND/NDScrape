# NDScrape

Scrapers by **AvarynDev**.

| Tool | Description |
|---|---|
| [duckai](duckai/) | Duck.ai chat, web search, image generation, Customize Responses — pure Node.js (`node:vm`), zero dependency |
| [tiktok](tiktok/) | Direct tiktok.com scraper: search, users, profile stalk, video download — Node.js + Python `curl_cffi` |
| [spotify](spotify/) | Spotify track & album metadata, search, 30s preview, full MP3 via `@distube/ytdl-core` |
| [spotisaver](spotisaver/) | Spotify playlist/album/track metadata, MP3 & ZIP downloader via spotisaver.net |
| [fruityblox](fruityblox/) | Blox Fruits full item details, dealer stock, values, market & volume chart — Node.js + Python `curl_cffi` |
| [tako](tako/) | Tako.id creator gift info, gift requests & QRIS QR — pure Node.js `fetch` (with Python `curl_cffi` backup) |
| [zenzxz](zenzxz/) | Upload file ke cdn.zenzxz.me & dapat direct link — pure Node.js `fetch`, zero dependency |

## Requirements

- Node.js 18+ for `duckai`, `spotify`, `tiktok`, and `tako`
- Python 3.10+ with `curl_cffi` for `tiktok`, `fruityblox`, and `tako/tako.js.backup` (optional fallback)
- `npm install` in `spotify/` for `@distube/ytdl-core` (full MP3 download)

See each folder's README for options and examples.
