# Insidor

**Every coin starts as a post.** When a post goes viral on X or TikTok, about twelve coins with its
name launch on Solana, and most of them are copies. Insidor finds viral posts early, often before
their coins exist, matches each post to its **most optimal coin**, and alerts traders minutes after
launch. Before you buy, the coin page shows CoinGecko's safety check, who made money on the coin,
and the creator's record.

| | |
| --- | --- |
| **Live app** | [insidor.app](https://insidor.app). Judges: open [insidor.app/i/LONGTAIL](https://insidor.app/i/LONGTAIL) and sign in, or enter invite code `LONGTAIL` at sign-up |
| **Demo video** | **OWNER: YouTube link (3 minutes or less)** |
| **No key, no sign-in** | `curl https://insidor.app/api/read/coin/NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump/coingecko` |
| **In a terminal** | `pnpm risk <mint>` ([below](#run-it)) |
| **Hackathon** | Superteam × CoinGecko Long Tail, Trading & Financial Markets. Full write-up: [HACKATHON.md](HACKATHON.md) |
| **Team** | Hawa ([@hawabuilds](https://x.com/hawabuilds)), co-founder and CTO; Wasim ([@defi_woke](https://x.com/defi_woke)), co-founder and CEO |
| **License** | [MIT](LICENSE) |

<p>
  <img src="docs/hackathon/coin-page.png" width="780" alt="The $Punch coin page: the chart says Data by Coingecko API under it" />
</p>
<p>
  <img src="docs/hackathon/coin-check.png" width="260" alt="The Safety list with CoinGecko's rows and the GT Score chip" />
  <img src="docs/hackathon/top-traders.png" width="260" alt="The Top traders tab: who made money, who still holds and who sold out" />
  <img src="docs/hackathon/not-indexed.png" width="260" alt="A coin a few minutes old: CoinGecko has not indexed it yet, and the page says so" />
</p>

## What Insidor does

- **Finds the posts first.** It reads around 32,000 posts a day from X and TikTok and groups posts
  about the same character or meme into one narrative.
- **Matches the most optimal coin.** It follows every pump.fun launch on Solana as it happens and matches
  each viral post to its most optimal coin, by the post the coin links, its picture, its name and
  how it trades. Rival coins for the same post are shown side by side.
- **Alerts as early as possible.** A push goes out when a coin is matched, after screens that hold
  back coins a bot is painting, coins whose creator bought the whole curve, and coins CoinGecko says
  can still be frozen and has not verified.
- **Trades from your own wallet.** The server prices, builds and simulates an unsigned
  transaction; only your embedded Solana wallet signs it. The server never holds your key.
- **Facts only.** A missing reading is a dash with its reason, never a zero.

Live since 13 Oct 2026: 145 sign-ups, 24 members active each week, and 3,296 coins matched to
1,255 viral posts (14–15 Dec).

## The Long Tail entry (from 14 Dec)

The entry is a CoinGecko check on every coin, and CoinGecko as the first source for every price,
market cap and chart:

1. **`GET /coin/:id/coingecko`** (`services/read/src/coin-gecko.ts`, with tests): the coin's safety
   check, its top traders and its creator's record, each with a typed reason when missing
   (`not_indexed`, `not_recorded`, `busy`, `unavailable`, `not_configured`).
2. **The coin page** (`web/src/features/tokens/`): a Safety list with CoinGecko's rows (can mint,
   can freeze, top-ten share without pool wallets, creator holding, honeypot, verified; a launchpad coin's honeypot "No" is our reading and is
   not credited to CoinGecko), a GT Score
   chip, a Top traders tab, and "not indexed yet" on a coin CoinGecko has not reached.
3. **CoinGecko first for prices, caps and charts** (`services/read/src/gecko-primary.ts`), our own
   data as the backup, and a live CoinGecko price stream for an open coin page our own trade feed
   does not cover (`services/read/src/gecko-stream.ts`). "Data by Coingecko API" shows only while
   CoinGecko drew what is on screen.
4. **The alert screen** (`services/notify/src/freeze-check.ts`, `push-screens.ts`): an alert is held
   when the freeze authority is live and CoinGecko has not verified the coin. An outage or a coin
   not indexed yet never blocks an alert; the missing check is recorded as missing.
5. **`pnpm risk <mint>`** (`tools/risk.ts`): the same check in a terminal, through the same code.

Insidor's own work since 1 Dec, not part of the entry: the new web app at insidor.app (8–9 Dec),
the new coin page with alert pins on the chart (11–13 Dec), search as you type (12–13 Dec),
earlier and cleaner alerts (2–14 Dec), TikTok in the feed (6 Dec) and share cards (9–10 Dec).
[HACKATHON.md](HACKATHON.md#whats-new-since-1-dec) lists each.

## The CoinGecko integration

All calls go to CoinGecko's onchain API (`pro-api.coingecko.com/api/v3/onchain`, Analyst plan).

| Endpoint | Where it is used |
| --- | --- |
| `/networks/solana/tokens/{mint}/info` | Safety list, GT Score chip, alert screen: GT Score and parts, mint and freeze authority, holders, top-ten share, creator holding, honeypot, verified |
| `/networks/solana/tokens/{mint}/top_holders` | Taking the pool's LP wallets out of the top-ten share |
| `/networks/solana/tokens/{mint}/top_traders` | Top traders tab: who made money, who still holds, who sold out |
| `/wallets/{creator}/pnl` | The creator's record across Solana |
| `/networks/solana/tokens/multi/{mints}` | Every coin's price and market cap (30 coins a call): coin page, lists, watchlist, alerts, wallet |
| `/networks/solana/pools/{pool}/ohlcv/{minute,hour,day}` | Every chart's candles |
| WebSocket `OnchainSimpleTokenPrice` | Live price for an open coin page our trade feed does not cover |

**Caps and caching, as in the code** (`services/read/src/main.ts`, `services/notify/src/freeze-check.ts`):

- **Two keys.** `COINGECKO_COIN_PAGE_KEY` for the read service (coin page, prices, charts,
  stream) and `COINGECKO_PUSH_KEY` for the alert screen, so one can never use up the other.
- **Read service key:** 12 calls a minute, 650 an hour, 13,000 a day, plus 15,000 stream messages
  a day (1,500 credits). Worst case 14,500 credits a day, 449,500 in a 31-day month, under the
  Analyst plan's 500,000. Prices leave 4 calls of each minute for reads a person is waiting on.
- **Alert screen key:** 30 calls a minute, 1,500 a day, each answer kept 5 minutes.
- **Per coin, never per person:** a price is kept 1 minute, a chart view 1 to 15 minutes, a coin's
  check and traders 5 minutes, a creator 1 hour, a coin not indexed yet 1 minute.
- **CoinGecko first, ours as the backup:** a read waits on CoinGecko 600 ms at most; past that, or
  on an error or a spent budget, our own data answers. Over a cap the last answer is served, else
  the part says `busy`. Day counts are saved, so a restart never hands out a fresh day.

## Architecture

```mermaid
flowchart TD
  X["X and TikTok"] --> R[runner]
  M["pump.fun launches and trades"] --> CW[chainwatch]
  R --> DB[("Postgres")]
  CW --> DB
  P[project] -->|For You, narratives, coin matches| DB
  DB --> RD[read]
  CG["CoinGecko onchain API"] --> RD
  CG --> N
  DB --> N[notify]
  RD -->|feed, coin pages| APP["web app (insidor.app)"]
  N -->|web push| APP
  APP -->|quote, build, simulate| T[trade]
  T -->|unsigned transaction| APP
  APP -->|signed by your wallet| SOL["Solana mainnet"]
```

| Folder | What it holds |
| --- | --- |
| `contracts/` | Shared types, the ports adapters fill, and every threshold in one policy file |
| `core/` | Pure decision logic: no clock, no network, no vendor names, so every decision can be replayed |
| `adapters/` | One folder per outside source or venue (X, TikTok, CoinGecko / GeckoTerminal, pump.fun, Jupiter…) |
| `services/` | The running processes: runner, chainwatch, project, read, notify, trade, social |
| `store/` | Postgres migrations and repositories |
| `web/`, `mobile/` | The web app at insidor.app, and the earlier phone app |
| `eval/`, `ml/`, `e2e/` | Labelled sets, model training, end-to-end tests |

`pnpm check` fails the build on a vendor word in `contracts/` or `core/`, a clock, network call or
bare number in `core/`, or an import across these boundaries.

## Run it

You need Node 24 and pnpm 11. Docker is needed only for the local database.

```bash
corepack enable
pnpm install
cp .env.example .env.local     # a blank key turns its part off; never commit this file
pnpm check                     # types, rule checks, boundaries and tests
```

The CoinGecko check for a coin. No key needed against the live app:

```bash
curl https://insidor.app/api/read/coin/NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump/coingecko
# or locally, through the same code, on your own Analyst key:
COINGECKO_COIN_PAGE_KEY=<your key> pnpm risk NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump
```

The read service on a local database, and the web app on top of it:

```bash
pnpm db:up && pnpm db:migrate && pnpm db:seed
pnpm dev:read                  # http://localhost:8787
curl http://localhost:8787/coin/NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump/coingecko
cd web && npm install && VITE_READ_URL=http://localhost:8787 npm run dev   # web/ is its own npm package
```

The seeded database holds sample stories, so the creator part reads `not_recorded` there.
[SETUP.md](SETUP.md) covers every service and key; [DEPLOY.md](DEPLOY.md) covers the deploy.
