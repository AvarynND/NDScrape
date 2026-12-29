# duckai.js — Duck.ai Scraper

Scraper **duck.ai** langsung ke protokol aslinya (`/duckchat/v1/*`), tanpa Chromium, tanpa login, dan **nol dependency** (Node.js 18+ saja).

**Author:** AvarynDev

## Features

- Chat teks + **sesi persisten** (`sessionId`, riwayat, follow-up berkonteks)
- **Web Search** (`--web`) → menyertakan `sources` & `toolCalls` asli
- **Generate Image** (`--image`) → memanggil tool `GenerateImage`
- **Customize Responses** ala duck.ai: `--tone`, `--length`, `--role`, `--customize`
- **Stream** (`--stream`), **durableStream** (RSA-2048 JWK + dekripsi AES-GCM/GZIP)
- **Attach PDF** (`--sendPdf`) dengan format part persis bundle duck.ai
- Parser SSE role-based: `answer`, `sources`, `images`, `files`, `media` (disimpan ke `.duckai/media/`), `toolCalls`, `reasoning`, `title`
- Antrean serialized + circuit breaker 30 detik saat HTTP 418

## Requirements

Node.js 18+ (global `fetch`, `node:vm`, `node:crypto`, `node:zlib`). Tidak perlu `npm install`.

## Usage

```bash
node duckai.js -h

node duckai.js "Say hi in one word"
node duckai.js --web "Search the web for the capital of France"
node duckai.js --image "Generate an image of a red dot"
node duckai.js --stream "Explain WebAssembly"

node duckai.js --tone                 # tampilkan daftar tone
node duckai.js --role                 # tampilkan daftar role
node duckai.js --customize --tone casual --length short --role writer

node duckai.js --newchat "Hello"
node duckai.js --session <id> "Follow up"
node duckai.js --session <id>         # REPL interaktif
node duckai.js --listSession
node duckai.js --delSession <id|all>
```

## Options

```
-h, --help                  Show this help
-v, --version               Version and author
-m, --model <name>          Model ID
-o, --out <file>            Write JSON to file
    --tone [name]           Response tone
    --length [name]         Response length
    --role [name]           Assistant role
    --customize             Show or save customization
    --web                   Search the web
    --image                 Generate an image
    --read                  Read documents
    --tools                 Enable all tools
    --sendPdf <file>        Attach a PDF
    --stream                Print answer as it arrives
```

## Output

```json
{
  "author": "AvarynDev",
  "status": 200,
  "model": "gpt-6-luna",
  "prompt": "Search the web for the capital of France",
  "answer": "The capital of France is Paris...",
  "sources": [{ "title": "Paris", "url": "https://en.wikipedia.org/wiki/Paris", "site": "Wikipedia" }],
  "toolCalls": [{ "name": "WebSearch", "args": "{\"query\":\"capital of France\"}" }],
  "id": "fc_...",
  "created": 1798546506965,
  "sessionId": "c_..."
}
```

Error selalu berupa `{ "author": "AvarynDev", "status": <kode|0>, "error": "..." }` di stderr.

## How It Works

Mengikuti protokol asli bundle `duck.ai`:

1. `GET /` → `x-fe-version` (`data-version-tag` + `data-version-sha`)
2. `GET /duckchat/v1/status` (`x-vqd-accept: 1`) → challenge JS terobfuscasi di `x-vqd-hash-1`
3. Challenge dieksekusi di **`node:vm`** dengan shim DOM yang memenuhi 15 pemeriksaan lingkungan browser; proof `X-Vqd-Hash-1` = `base64(JSON)` dengan `client_hashes = base64(SHA256(...))`, `origin`, `stack`, `duration >= 250 ms`
4. `POST /duckchat/v1/chat` dengan body & header asli: `canUseTools`, `canUseWebSearch`, `canDelegateImageGeneration`, `canUploadFiles`, `reasoningEffort`, `canShowQuestionCards`, `durableStream: { messageId, conversationId, publicKey (RSA-2048 JWK, RSA-OAEP-256) }`, plus `x-duckai-continuation`, `x-duckai-consent-purposes`, `x-duckai-tool-approval`, `x-duckai-response-id`, `x-duckai-client-tools`, `x-fe-version`, `x-fe-signals`
5. Respons SSE role-based (`assistant`, `source`, `tool-invocation`, `ui-component`) diparse; `images`/`files` otomatis disimpan ke `.duckai/media/`
6. Per-turn challenge lanjutan diambil dari header `x-vqd-hash-1` respons `/chat` dan disimpan di file sesi

State lokal di `.duckai/`: `settings.json` (`model`, `tone`, `length`, `role`, `stream`, `tools`, `web`, `image`, `read`), `<id>.json` (sesi + `durable` keypair), `media/` (hasil generate). Semua di-`.gitignore`.

## Notes

- Untuk penggunaan pribadi. Tidak ada kredensial akun yang dikirim atau disimpan.
- Duck.ai membatasi request anonim per-IP; **HTTP 418** berarti fraud-score/IP cooldown, bukan bug kode. Skrip akan fail-fast 30 detik agar tidak memperparah. Jeda antar chat atau ganti jaringan bila sering terjadi.
- Fitur yang memerlukan akun/login (sync cloud, memory, skills, second opinion, voice-chat real-time, dictation OpenAI milik duck.ai) tidak disertakan.
- Upload gambar (`--sendImage`) tidak disertakan karena memerlukan `moderationToken` dari jalur moderasi internal yang tidak tersedia secara anonim.
