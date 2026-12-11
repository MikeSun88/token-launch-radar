# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/MikeSun88/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/MikeSun88/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for make.fun's **Build the best token launch radar** (`token-radar-01`).

Every protocol in the sealed DefiLlama snapshot that records no token — and is
not a wrapped, staked, bridged or exchange product of a token that already
trades — ranked by what a launch would be worth if its record stayed as it is,
with a concrete farm plan for each. It does not predict whether or when a
token launches.

## Model — peer-priced radar v1

A pre-token protocol is priced by what the market already pays for traded
protocols of the same kind, using only the snapshot's own figures:

```
multiple   = median(mcap / TVL) of live-token peers in the same category,
             winsorised to [0.01, 3], shrunk toward the global median
             with weight n / (n + 6); categories with < 3 peers use global
momentum   = 1 + 0.35 * clamp(change_7d, -40, 80) / 100
maturity   = 0.65 + 0.35 * min(age_days, 1460) / 1460   (unknown age: 540d)
confidence = 0.85 + 0.15 * min(peer_count, 10) / 10
implied    = TVL * multiple * momentum * maturity * confidence
```

Each row also carries a band: the same protocol re-priced at its peer set's
25th and 75th percentile multiple, plus a one-sentence derivation. Protocols
whose token already trades are shown separately as the pricing peers, never
ranked. The board covers the whole 40-protocol watchlist (the $50M floor)
and every smaller launch candidate the same screen finds.

Farm plans are generated from each protocol's own record — category action,
first chain and its gas, capital sized to TVL, weekly cadence, hold window
from age — seven steps, each with its cost and time.

## Run

Needs Node.js 22.18 or later; standard library only, nothing to install.

```
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/`
and `out/dossier.json` (via `vendor/makefun-board.ts` from the kit, unchanged).
Open `out/dashboard/index.html` in a browser — it renders with no network.
Views are linkable by hash: `#detail=<slug>`, `#cat=<category>`,
`#chain=<chain>`, `#q=<search>`, `#watch=1`, `#sort=<key>`.

## Layout

- `main.ts` — entrypoint: snapshot in, board + dashboard + dossier out
- `lib/model.ts` — screen, peer-pricing model, farm plans, self-check
- `dashboard/` — static page (`index.html`, `app.css`, `app.js`)
- `screenshots/` — board, detail view, filtered view (1440×800)
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte

## License

MIT — see `LICENSE`.
