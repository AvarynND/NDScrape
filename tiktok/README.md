# tiktok.js — Direct TikTok Scraper

Scraper TikTok **langsung ke `tiktok.com`**, tanpa TikWM, tanpa mirror pihak ketiga, tanpa Chromium, dan tanpa login/akun. Cocok dipakai manual lewat CLI maupun diintegrasikan ke bot Node.js.

**Author:** AvarynDev

## Wajib Di-install

Hanya **3 hal ini** yang wajib ada (tidak ada `npm install`, tidak ada Chromium, tidak ada `ffmpeg`):

| # | Kebutuhan | Versi | Fungsi |
| --- | --- | --- | --- |
| 1 | **Node.js** | 18+ | Menjalankan `tiktok.js` (CLI / integrasi bot) |
| 2 | **Python** | 3.10+ | Menjalankan `tiktok_direct.py` + `tiktok_signer.py` |
| 3 | **`curl_cffi`** | latest | **Satu-satunya paket Python** — TLS impersonation Chrome untuk `tiktok.com` |

**Termux:**
```bash
pkg install nodejs python
python3 -m pip install curl_cffi --break-system-packages
```

**Linux / macOS:**
```bash
sudo apt install nodejs python3 python3-pip   # atau brew install node python
python3 -m pip install curl_cffi
```

Cek berhasil:
```bash
node -v
python3 -V
python3 -c "import curl_cffi; print('curl_cffi OK')"
node tiktok.js -v
```

Kalau `ModuleNotFoundError: No module named 'curl_cffi'` muncul saat scraping, berarti langkah `pip install curl_cffi` belum jalan di `python3` yang dipakai `tiktok.js` (`spawn('python3', ...)`).

**Opsional (total likes LIVE):**
```bash
python3 -m pip install piratetok-live-py --break-system-packages
```
Tanpa paket ini, `--live` tetap jalan tapi `likes` jatuh ke `0` dari endpoint HTTP. Dengan paket ini, `likes` diambil dari WebSocket `LikeEvent.total` (tanpa login / tanpa signing server pihak ketiga).

## Features

- `--search <kata kunci>` — cari video teratas + metadata lengkap
- `-u, --users <nama>` — cari akun teratas beserta `id` dan `secUid`
- `--user <nama>` — ambil **1 profil** dari hasil pencarian nama (tanpa `@`)
- `-s, --stalk <@user|id|secUid>` — profil lengkap + statistik (20 field, tanpa array `videos` dan tanpa timestamp)
- `-m` / detail URL — metadata video saja tanpa mengunduh
- `--download <url|id> [video|photo|audio]` — **auto-detect**: video MP4 dari `playAddr`, foto carousel (URL + file) dari `imagePost.images`, atau audio dari `music.playUrl` (tanpa crop / tanpa pemrosesan ulang)
- `--custom -c <n>` — untuk foto carousel, ambil **hanya `n` foto pertama** (slide 1 sampai `n`); harus ada minimal `n` foto
- `--live <room_id|url|@handle>` — info ruang LIVE lengkap (penonton, total penonton, likes, follower & follower bertambah, gift, `streamUrl` saat aktif) langsung dari `webcast.tiktok.com`; short link / `@handle` di-resolve ke `roomId` dari body SSR `/@handle`
- Mendukung short link `vm.tiktok.com`, `vt.tiktok.com`, `m.tiktok.com`, `lite.tiktok.com`, dan `tiktok.com/t/...`
- Antrean **async** (tidak memblokir event loop bot) + cache sesi & cache profil otomatis

## Folder Structure

```
tiktok/
├── tiktok.js          # CLI + antrean async (untuk bot)
├── tiktok_direct.py   # klien API langsung ke tiktok.com
├── tiktok_signer.py   # signer webmssdk 2.0.0.561 (Apache-2.0)
├── license/
│   ├── LICENSE        # Apache-2.0 + atribusi tiktok_signer.py
│   └── .LICENSE       # MIT (AvarynDev) untuk tiktok_direct.py & tiktok.js
└── .cache/            # auto dibuat
    ├── cache_file     # cookie sesi anonim (TTL 15 menit)
    └── cache_stalk    # hasil stalk (TTL 5 menit)
```

## Usage

Jalankan dari folder `scraper/` atau langsung di dalam folder `tiktok/`:

```bash
node tiktok.js -h
node tiktok.js -v

# Cari video
node tiktok.js "alight motion" -c 5
node tiktok.js --search "minecraft" -c 10

# Cari akun (banyak)
node tiktok.js -u "Avaryn" -c 10
node tiktok.js --users "alight motion"

# Ambil 1 profil berdasarkan nama / keyword
node tiktok.js --user "Avaryn" -c 2

# Stalk profil persis (paling akurat)
node tiktok.js -s @avaryn -c 2
node tiktok.js --stalk 7683910276126901265

# Metadata video saja, tanpa download
node tiktok.js "https://example.com/item/123" -m

# Download (auto-detect video / foto / audio)
node tiktok.js --download "https://example.com/item/123"
node tiktok.js --download "https://example.com/short/abc123" -o video.mp4

# Pilih type secara eksplisit (arg kedua tanpa flag)
node tiktok.js --download "https://example.com/item/123" audio
node tiktok.js --download "https://example.com/photo/123" photo -o folder_foto
node tiktok.js --download "https://example.com/photo/123" audio

# Ambil hanya 5 (atau 2) foto pertama dari carousel
node tiktok.js --download "https://example.com/photo/123" --custom -c 5
node tiktok.js --download "https://example.com/photo/123" --custom -c 2

# Info LIVE (room_id, short link, link live, atau @handle)
node tiktok.js --live 1234567890123456789
node tiktok.js --live "https://vt.example.com/XXXXXXXX/"
node tiktok.js --live "https://example.com/@user/live?room_id=1234567890123456789"
node tiktok.js --live @user
```

### Options

| Opsi | Keterangan |
| --- | --- |
| `-h, --help` | Tampilkan bantuan |
| `-v, --version` | Versi & author |
| `-c, --count <n>` | Jumlah hasil (default `10`) |
| `-m, --meta` | Metadata video saja, tanpa mengunduh |
| `-o, --out <file>` | Simpan MP4 ke nama file tertentu |
| `--custom -c <n>` | Foto carousel: hanya `n` foto pertama (butuh minimal `n` foto; tanpa `--custom` → semua foto). `--custom 5` juga diterima |
| `--live <room\|url\|@handle>` | Info ruang LIVE; short link & `@handle` di-resolve dari `roomId` di body SSR `/@user` |
| `--search <query>` | Cari video |
| `-u, --users <nama>` | Cari banyak akun + `id`/`secUid` |
| `--user <nama>` | 1 profil dari hasil cari nama (tanpa `@`) |
| `-s, --stalk <@user\|id>` | Profil lengkap berdasarkan `@username`, ID numerik, atau `secUid` |
| `--download <url\|id> [video\|photo\|audio]` | Unduh media otomatis (default `auto`: `imagePost` → `photo`, `playAddr` → `video`, else `music.playUrl` → `audio`) |

Perbedaan penting: **`-s/--stalk`** mencocokkan `@username`/ID/secUid secara **presis** lewat SSR `/@handle`, sedangkan **`--user`** mencari berdasarkan **nama/keyword** dan mengambil akun pertama yang muncul.

## Output Examples

### Stalk (`-s`)

```json
{
  "author": "AvarynDev",
  "source": "https://www.tiktok.com",
  "status": 200,
  "private": false,
  "verified": true,
  "business": true,
  "seller": false,
  "id": "6756006616414487554",
  "secUid": "MS4wLjABAAAA...",
  "name": "Alight Motion",
  "username": "alightmotion",
  "bio": "Alight Motion is the first motion graphics app...",
  "avatar": "https://...",
  "category": "",
  "liked": "92",
  "likes": "435.2K",
  "followers": "658.2K",
  "following": "0",
  "friends": "0",
  "videos": "74",
  "reposts": "5.3K",
  "views": "6.8M"
}
```

- `liked` = `diggCount` (suka yang diberikan akun)
- `likes` = `heartCount` (suka di postingan mereka)
- `reposts` & `views` = akumulasi `shareCount` / `playCount` dari `-c` post terbaru

### Video (`--search` / `-m`)

```json
{
  "id": "1234567890123456789",
  "webUrl": "https://www.tiktok.com/@user/video/1234567890123456789",
  "title": "example video title ...",
  "hashtags": ["Minecraft"],
  "author": { "uniqueId": "tiktok", "nickname": "TikTok", "avatar": "https://..." },
  "duration": "0:24",
  "cover": "https://...",
  "stats": { "views": "...", "likes": "...", "comments": "...", "shares": "...", "saves": "..." },
  "music": { "title": "...", "author": "...", "url": "https://..." },
  "playAddr": "https://..."
}
```

### Download — Video (`auto` / `video`)

```json
{
  "author": "AvarynDev",
  "source": "https://www.tiktok.com",
  "mediaType": "video",
  "file": "/path/to/video.mp4",
  "bytes": 3288875,
  "type": "video/mp4",
  "video": { "...": "metadata video" }
}
```

### Download — Foto (`auto` / `photo`)

`photos` siap langsung dikirim bot sebagai carousel (`sendMediaGroup`), `files` untuk upload dari disk. **Semua foto dikembalikan tanpa batas jumlah / tanpa pemotongan** — bot yang memecah pengiriman sesuai batas platformnya:

```json
{
  "author": "AvarynDev",
  "source": "https://www.tiktok.com",
  "mediaType": "photo",
  "count": 12,
  "total": 12,
  "photos": ["https://p16-common-sign.tiktokcdn.com/...jpeg?x-expires=..."],
  "files": ["/path/to/folder/01.jpg", "..."],
  "meta": { "...": "metadata item" }
}
```

### LIVE (`--live`)

`streamUrl` hanya diisi saat `live: true` (status `2`); kalau sudah selesai, `streamUrl: ""`:

```json
{
  "author": "AvarynDev",
  "source": "https://www.tiktok.com",
  "status": 200,
  "live": false,
  "id": "1234567890123456789",
  "title": "example live title",
  "username": "user",
  "nickname": "User",
  "avatar": "https://...",
  "cover": "https://...",
  "viewers": "1.7K",
  "totalViewers": "8.7M",
  "likes": "4.2M",
  "comments": "0",
  "shares": "0",
  "followers": "5.4M",
  "followersGained": "1",
  "gifts": "3.6K",
  "giftSenders": "3",
  "shareUrl": "https://m.tiktok.com/share/live/1234567890123456789/?language=en",
  "streamUrl": "https://pull-flv-....flv?expire=..."
}
```

- `viewers` = penonton saat ini, `totalViewers` = total yang pernah masuk
- `followers` = total follower host, `followersGained` = follower baru selama live (`stats.follow_count`)
- `gifts` = fan ticket / gift dari `stats.fan_ticket` atau akumulasi `top_fans`, `giftSenders` = `stats.gift_uv_count` atau jumlah `top_fans` yang memberi
- `likes` = **total like kumulatif yang tampil saat itu** dari WebSocket `LikeEvent.total` (butuh `piratetok-live-py`, tunggu maksimal 25 detik sampai event like pertama masuk). Tanpa paket itu atau kalau belum pernah ada like, `likes` = `0` dari body HTTP
- `comments` & `shares` selalu `0` untuk sesi anonim (TikTok tidak mengirim total kumulatif keduanya di HTTP maupun WS tanpa login); `followers`, `followersGained`, `gifts`, `viewers`, `totalViewers` sudah snapshot saat itu

### Download — Audio (`audio`)

Sumber `music.playUrl`. Ekstensi file `.m4a` kalau CDN mengembalikan `video/mp4`, selain itu `.mp3`:

```json
{
  "author": "AvarynDev",
  "source": "https://www.tiktok.com",
  "mediaType": "audio",
  "file": "/path/to/audio.m4a",
  "bytes": 385403,
  "type": "video/mp4",
  "title": "original sound",
  "author": "tiktok",
  "audioUrl": "https://v16m.tiktokcdn.com/...",
  "meta": { "...": "metadata item" }
}
```

Error selalu dicetak sebagai JSON di stderr dengan exit code `1` (mis. `photo_missing`, `playAddr_missing`, `audio_missing`, `photo_count_insufficient`, `custom_photo_only`).

`total` = jumlah foto asli di carousel, `count` = jumlah foto yang dikembalikan (`--custom -c <n>` memotong ke `n` pertama; tanpa `--custom` keduanya sama).

## Node.js Bot Integration

Semua fungsi **async** dan berjalan lewat **antrean serialized** (1 proses Python pada satu waktu + jeda 350 ms), sehingga tidak memblokir event loop bot dan tidak menembak TikTok secara berbarengan.

```js
const tiktok = require('./tiktok');

(async () => {
  const videos = await tiktok.searchVideos('alight motion', 5);
  const accounts = await tiktok.searchUsers('Avaryn', 10);
  const byName = await tiktok.getUser('Avaryn', 2);
  const profile = await tiktok.stalk('@avaryn', 2);
  const meta = await tiktok.getMetadata('https://example.com/item/123');
  const video = await tiktok.downloadVideo('https://example.com/item/123', 'video.mp4');
  const photo = await tiktok.downloadMedia('https://example.com/photo/123', '', 'photo');
  const audio = await tiktok.downloadMedia('https://example.com/item/123', '', 'audio');
  const room = await tiktok.live('1234567890123456789');
})().catch(console.error);
```

Fungsi yang diekspor: `direct`, `searchVideos`, `searchUsers`, `getUser`, `stalk`, `live`, `getMetadata`, `downloadVideo` / `downloadMedia` (arg: `input, outFile='', kind='auto', custom=''`), plus `HELP`, `ALIASES`, `parseOptions`, `AUTHOR`, `BASE`.

**Saran untuk bot ramai:** beri cooldown per user untuk `--stalk` / `--user`, dan kalau muncul error `tiktok_throttled` atau `tiktok_empty_response`, jeda antrean 2–5 menit daripada retry terus-menerus.

## How It Works & Cache

- `boot()` mengambil **`wid`** dan cookie **`msToken`** asli dari SSR `/@tiktok` (token buatan akan membuat API balas `200` dengan body kosong).
- `tiktok_signer.py` menghasilkan parameter `X-Dynosaur`, `msToken`, `X-Bogus=1`, dan `X-Gnarly` sesuai `webmssdk 2.0.0.561` milik web TikTok.
- `curl_cffi` dipakai untuk meniru TLS Chrome agar endpoint resmi menerima request.
- **`.cache/cache_file`** — menyimpan `wid` + cookie sesi anonim, TTL **15 menit** (4× boot/jam). Kalau API balas 0 byte, cache dihapus otomatis lalu `boot()` ulang sekali.
- **`.cache/cache_stalk`** — menyimpan hasil stalk per `<target>|<count>`, TTL **5 menit**. Hasil `private: true` atau error throttle **tidak** di-cache.
- Kedua cache ditulis sebagai JSON rapi (`indent=2`, `sort_keys=True`) dan dibuat otomatis.

## Limitations & Troubleshooting

| Gejala | Penyebab | Penanganan |
| --- | --- | --- |
| `tiktok_empty_response` / `search_empty` / `tiktok_throttled` | IP kena rate limit TikTok | Tunggu 2–5 menit, hapus `.cache/cache_file` kalau perlu; jangan retry beruntun |
| Semua endpoint signed tiba-tiba 0 byte, tetap setelah jeda & ganti IP | `webmssdk` di TikTok sudah di-update | Perbarui `tiktok_signer.py` dari upstream `Evil0ctal/Douyin_TikTok_Download_API` |
| `@username` salah tandai `private: true` | Username tidak ketemu / akun genuinely private | Pastikan handle benar; cek `--user` untuk cari berdasarkan nama |
| `--stalk` angka `reposts`/`views` berubah mengikuti `-c` | Dihitung dari `-c` post terbaru, bukan total seumur hidup | Sesuai desain |
| `--live @user` → `live_room_missing` | SSR `/@user` tidak memuat `roomId` (akun sedang tidak live) | Pakai `room_id` atau link live saat akun sedang siaran |

`reposts` dan `views` dihitung dari post yang berhasil diambil (`-c`), bukan counter total resmi akun.

URL di `photos` / `audioUrl` memuat `x-expires` dari CDN TikTok: kirim atau unduh segera setelah `--download`, jangan disimpan sebagai link permanen.

## License

- **`tiktok_signer.py`** — Apache-2.0, di-vendor dari `Evil0ctal/Douyin_TikTok_Download_API` (`src/dtk/signing/native/tiktok_sign.py`). Teks lengkap & atribusi ada di `license/LICENSE`.
- **`tiktok_direct.py` & `tiktok.js`** — MIT, Copyright (c) 2026 AvarynDev, ada di `license/.LICENSE`.

Untuk penggunaan pribadi. Tidak ada kredensial akun yang disimpan atau dikirim oleh skrip ini.
