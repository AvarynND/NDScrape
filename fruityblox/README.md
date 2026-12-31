# fruityblox.js — Blox Fruits Scraper

Single-command scraper for **fruityblox.com**: full detail for all 76 items (43 fruits, 9 gamepasses, 24 limited) plus dealer stock, values, market/activity, and a generated volume PNG chart.

**Author:** AvarynDev

## Requirements

- **Node.js** 18+
- **Python** 3.10+ with **`curl_cffi`** (Chrome TLS impersonation for Cloudflare)

```bash
python3 -m pip install curl_cffi
```

No `npm install`, no Chromium, no login.

## Usage

```bash
node fruityblox.js
node fruityblox.js -d normal --table
node fruityblox.js -c limited --search azura
node fruityblox.js -i dragon-west kitsune
node fruityblox.js -o result.json
```

Default fetches all 76 items (~3 min, serial to stay bot-friendly); every item needs one `/items/<slug>` request. Filters (`-d`, `-c`, `--search`, `-i`) narrow the target list first.

## Options

| Option | Description |
|---|---|
| `-h, --help` | Show help |
| `-v, --version` | Version and author |
| `-d, --dealer <name>` | Filter stock: `normal` or `mirage` |
| `-s, --search <query>` | Search by name |
| `--values` | Full catalog (all 76 items) |
| `-i, --item [slug...]` | Filter to given slugs |
| `-c, --category <name>` | `fruit`, `gamepass` or `limited` |
| `--table` | Print a compact list |
| `-o, --out <file>` | Write JSON to file |

## Output

```json
{
  "author": "AvarynDev",
  "status": 200,
  "totalItems": 76,
  "normal": { "nextReset": "03:05:09", "items": ["rocket", "spin"] },
  "mirage": { "nextReset": "01:05:09", "items": ["rocket"] },
  "items": {
    "dragon-west": {
      "info": { "name": "dragon west", "slug": "dragon-west", "category": "fruit", "rarity": "..." },
      "price": { "value": "$1,450,000,000", "permValue": "...", "robuxPrice": "R ...", "moneyPrice": "..." },
      "image": "...",
      "stock": { "normal": null, "mirage": null },
      "activity": { "status": "High Activity", "totalTrades": "...", "last30Days": 0, "thisWeek": 0 },
      "market": { "totalListings": "...", "activeNow": "...", "open": "...", "inProgress": "...", "completed": "...", "lastUpdated": null },
      "volume": { "daily": {}, "img": ".media/dragon-west.png" }
    }
  }
}
```

`volume.img` is a PNG chart (900×280) generated locally into `.media/` (gitignored). Progress lines like `[1/76] slug` are printed to **stderr** so stdout stays valid JSON.
