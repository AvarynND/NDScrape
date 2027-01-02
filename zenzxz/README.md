# zenzxz.js — Zenzxz Uploader

Upload file ke **cdn.zenzxz.me** dan dapatkan direct link-nya. Pure Node.js `fetch`, tanpa dependency.

**Author:** AvarynDev

## Usage

```bash
node zenzxz.js <file>
node zenzxz.js <file> --url
node zenzxz.js <file> -o out.json
```

| Option | Description |
|---|---|
| `-h, --help` | Tampilkan bantuan |
| `-v, --version` | Versi dan author |
| `--url` | Cetak direct link saja |
| `-o, --out <file>` | Tulis JSON ke file |

## Output

```json
{
  "author": "AvarynDev",
  "source": "https://cdn.zenzxz.me",
  "status": 200,
  "url": "https://cdn.zenzxz.me/u/xxxxxx/k/yyyyyy.txt",
  "id": "...",
  "size": 13,
  "mime": "application/octet-stream"
}
```

Situs ini hanya punya satu endpoint `POST /api/upload` (maks **100 MB**), tanpa listing/info API. File yang di-upload publik bagi siapa pun yang punya link.
