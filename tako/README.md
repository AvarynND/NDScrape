# tako.js — Tako.id Scraper & Gift QR

Scraper info hadiah kreator dari **tako.id** sekaligus pembuat permintaan hadiah (QR QRIS / link GoPay / PayPal).

**Author:** AvarynDev

## Two Files — Read First

| File | Transport | Kebutuhan |
|---|---|---|
| **`tako.js`** (utama) | Node.js `fetch` + `FormData` murni | **Node.js 18+ saja** — tanpa Python, tanpa `pip install` |
| **`tako.js.backup`** (cadangan) | Python inline `curl_cffi` (Chrome TLS impersonation) | Node.js 18+ **dan** Python 3.10+ dengan `curl_cffi` |

Keduanya punya **CLI, opsi, output, dan fitur yang persis sama**. `tako.js` adalah pilihan utama: Tako.id saat ini menerima TLS Node, jadi lebih ringan & cepat (tanpa spawn Python). Kalau Tako.id nanti memperketat cek TLS/Cloudflare hingga `tako.js` balas `403` atau kosong, pakai cadangan dengan perilaku identik + Chrome TLS:

```bash
cp tako.js.backup tako.js      # atau langsung: node tako.js.backup --search @tako --table
python3 -m pip install curl_cffi
```

## Commands

```bash
node tako.js --search <@username> [options]   # stalk info hadiah kreator
node tako.js --send <@username> [options]     # buat hadiah + QR / redirect pembayaran
node tako.js --setup                          # auto-detect cookie.txt & simpan .env
```

**Username wajib** — kalau kosong, mencetak `Masukan username Tako.id` dan keluar dengan kode `1`.

| Perintah / Opsi | Keterangan |
|---|---|
| `--search <@user>` | Profil kreator, followers, nominal hadiah, setting, kanal pembayaran |
| `--send <@user>` | Buat order hadiah, balas `qrUrl` / `payment.redirectUrl` / `paymentUrl` |
| `--setup` | Auto-detect `cookie.txt`, validasi ke `/api/v1/session`, simpan `.env` |
| `--from <name>` | Nama pengirim |
| `--email <mail>` | Email pengirim `[public\|private]` (`private` menyembunyikan email) |
| `--message <text>` | Pesan hadiah (maks 200 karakter) |
| `--amount <n>` | Nominal hadiah |
| `--country <name>` | `indonesia`, `us`, `malaysia`, `singapore` |
| `--method <name>` | `Qris`, `GoPay` atau `PayPal` |
| `--table` | Cetak ringkasan singkat |
| `-o, --out <file>` | Tulis JSON ke file |

## Examples

```bash
node tako.js --setup
node tako.js --search @tako --table
node tako.js --send @tako --from Avaryn --email a@b.c private \
    --message "Hi" --amount 5000 --country indonesia --method Qris
```

## Cookies & PayPal

`Qris` dan `GoPay` jalan tanpa login. **PayPal mewajibkan akun Tako yang sudah login**:

1. Tempel cookie browser kamu ke `tako/cookie.txt` (format `sessionid=...; tt-target-idc=...`, string cookie, atau `cookies.txt` Netscape)
2. Jalankan `node tako.js --setup` — memvalidasi cookie lewat `/api/v1/session` lalu menyimpan `tako/.env` (mode `0600`)
3. `--send ... --method PayPal` otomatis memakai cookie itu

Error dibedakan jelas: `Cookie kurang: tempel cookie di cookie.txt lalu jalankan --setup` atau `Cookie salah / expired: sessionid tidak dikenali (HTTP 204)`.

## Output Notes

- `Qris` → `payment.qrData` (string EMV QRIS; tag `54` = `--amount` persis), `qrUrl` (gambar QR publik di-render dari `qrData`), `paymentUrl` (`https://tako.id/pay/<id>`).
- `GoPay` → `payment.redirectUrl` (deep link Midtrans; bisa ada biaya gateway).
- `PayPal` → `payment.redirectUrl` bila ada sesi login, jika tidak error jelas.
- Tako / Asteripay / Xendit **tidak menyediakan URL gambar QR**; `qrUrl` hanya me-render `qrData` lewat layanan QR publik.
- Membuat hadiah = **order unpaid**; Tako membatasi ~45 detik antar order dari IP sama.
- `.env`, `cookie.txt`, `cookies.txt`, dan `.media/` masuk `.gitignore`.
