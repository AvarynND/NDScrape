# tako.js — Tako.id Scraper & Gift QR

Scrapes creator gift info from **tako.id** and creates gift payment requests (QRIS QR / GoPay / PayPal link).

**Author:** AvarynDev

## Two files — read this first

| File | Transport | Requirements |
|---|---|---|
| **`tako.js`** (primary) | Pure Node.js `fetch` + `FormData` | **Node.js 18+ only** — no Python, no `pip install` |
| **`tako.js.backup`** (fallback) | Python inline `curl_cffi` (Chrome TLS impersonation) | Node.js 18+ **and** Python 3.10+ with `curl_cffi` |

Both files have **the exact same CLI, options, output and features**. `tako.js` is the default: Tako.id currently accepts Node's TLS fingerprint, so it is lighter and faster (zero Python spawn). If Tako.id ever enables stricter TLS/Cloudflare checks and `tako.js` starts returning `403` or empty responses, switch to the backup — identical behavior with Chrome TLS impersonation:

```bash
cp tako.js.backup tako.js      # or: node tako.js.backup --search @tako --table
python3 -m pip install curl_cffi
```

## Commands

```bash
node tako.js --search <@username> [options]   # stalk creator gift info
node tako.js --send <@username> [options]     # create gift + payment QR / redirect
node tako.js --setup                          # auto-detect cookie.txt & save .env
```

**Username is required** — if omitted, prints `Masukan username Tako.id` and exits with code `1`.

| Command / Option | Description |
|---|---|
| `--search <@user>` | Creator profile, followers, gift amounts, settings, payment channels |
| `--send <@user>` | Create gift order, return `qrUrl` / `payment.redirectUrl` / `paymentUrl` |
| `--setup` | Auto-detect `cookie.txt`, validate against `/api/v1/session`, save `.env` |
| `--from <name>` | Sender name |
| `--email <mail>` | Sender email `[public\|private]` (`private` hides email) |
| `--message <text>` | Gift message (max 200 chars) |
| `--amount <n>` | Gift amount |
| `--country <name>` | `indonesia`, `us`, `malaysia`, `singapore` |
| `--method <name>` | `Qris`, `GoPay` or `PayPal` |
| `--table` | Print a compact list |
| `-o, --out <file>` | Write JSON to file |

## Examples

```bash
node tako.js --setup
node tako.js --search @tako --table
node tako.js --send @tako --from Avaryn --email a@b.c private \
    --message "Hi" --amount 5000 --country indonesia --method Qris
```

## Cookies & PayPal

`Qris` and `GoPay` work anonymously. **PayPal requires a logged-in Tako account**:

1. Paste your browser cookie into `tako/cookie.txt` (raw `sessionid=...; tt-target-idc=...`, a cookie string, or Netscape `cookies.txt`)
2. Run `node tako.js --setup` — validates the cookie via `/api/v1/session` and saves `tako/.env` (`0600`)
3. `--send ... --method PayPal` now uses that cookie automatically

Errors are explicit: `Cookie kurang: tempel cookie di cookie.txt lalu jalankan --setup` or `Cookie salah / expired: sessionid tidak dikenali (HTTP 204)`.

## Output notes

- `Qris` → `payment.qrData` (EMV QRIS string; tag `54` = exact `--amount`), `qrUrl` (public QR image rendered from `qrData`), `paymentUrl` (`https://tako.id/pay/<id>`).
- `GoPay` → `payment.redirectUrl` (Midtrans deep link; may include a gateway fee).
- `PayPal` → `payment.redirectUrl` with session cookie, otherwise clear error.
- Tako / Asteripay / Xendit do **not** host a QR image URL; `qrUrl` renders `qrData` via a public QR service.
- Creating a gift creates an **unpaid order**; Tako rate-limits ~45s between orders from the same IP.
- `.env`, `cookie.txt`, `cookies.txt`, and `.media/` are gitignored.
