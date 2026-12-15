# Insidor × CoinGecko: the Long Tail entry

**Every coin starts as a post.** Insidor finds viral posts on X and TikTok early, matches the most
optimal coin launched for each post on Solana, and alerts you as early as it can after launch.
Navigate attention markets on Solana.

**Track:** Trading & Financial Markets.

**The entry is everything we built from 1 Dec to 15 Dec 2026.** That is the desktop web app at
insidor.app, CoinGecko as the main source for every price, chart, market cap and wallet value, the
new coin page with its safety check and Top traders tab, and earlier, cleaner alerts.
[Built during the hackathon](#built-during-the-hackathon-115-dec) lists each part by date.

| | |
| --- | --- |
| Live app | [insidor.app](https://insidor.app). Judges: open [insidor.app/i/LONGTAIL](https://insidor.app/i/LONGTAIL) and sign in, or enter invite code `LONGTAIL` at sign-up |
| Demo video | **OWNER: YouTube link (3 minutes or less)** |
| No key, no sign-in | `curl https://insidor.app/api/read/coin/NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump/coingecko` |
| Try it in a terminal | `pnpm risk <mint>` ([below](#try-it-in-a-terminal)) |
| Team | Hawa ([@hawabuilds](https://x.com/hawabuilds)), CTO, and Wasim ([@defi_woke](https://x.com/defi_woke)), CEO |

## Try it in 30 seconds

1. Open [insidor.app/i/LONGTAIL](https://insidor.app/i/LONGTAIL) and sign up (invite code `LONGTAIL`).
   The app shows coin pages only to signed-in members.
2. Then open the $Punch coin page:
   [insidor.app/coin/NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump](https://insidor.app/coin/NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump).
   The Safety list's CoinGecko rows, the GT Score chip and the Top traders tab are CoinGecko's reading of the coin.
3. No account? Skip the app. Our live CoinGecko route needs no key and no sign-in, and answers in one call:

```bash
curl https://insidor.app/api/read/coin/NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump/coingecko
```

<p>
  <img src="docs/hackathon/home.jpg" width="780" alt="The insidor.app home page on desktop, in three columns" />
</p>

<p>
  <img src="docs/hackathon/coin-page.png" width="780" alt="The $TWO coin page on the 1h chart, with Data by Coingecko API under it" />
</p>

<p>
  <img src="docs/hackathon/coin-check.png" width="260" alt="The coin page's Safety list with CoinGecko's rows and the GT Score chip" />
  <img src="docs/hackathon/top-traders.png" width="260" alt="The Top traders tab: who made money, who still holds and who sold out" />
  <img src="docs/hackathon/source-market.png" width="260" alt="The post that started $TWO, and its market numbers from CoinGecko" />
</p>

## The problem it solves

A viral post typically gets about twelve coins named after it on Solana, most of them copies.
Insidor already picks the most optimal one. The question left is the one every trader asks next: **is this coin safe to buy, and
who is already in it?**

On Solana that means:

- Can the creator still mint more, or freeze my tokens so I can never sell?
- How much of the supply sits with ten wallets, once the pool's own wallet is taken out?
- Did the wallets that made money sell out already, or are they still holding?
- Has the creator done this before, and did it end well for buyers?

CoinGecko's onchain API answers all four. We put those answers on the coin page, in a terminal
tool, and in front of every alert.

## Built during the hackathon (1–15 Dec)

The hackathon started on 1 Dec. Everything in this section was built after that. Each line matches
commits in `git log --since=2026-12-01`.

### The desktop web app at insidor.app

- **8 Dec.** The web app in `web/` runs on live data: sign-in with invite codes, the wallet, buying,
  selling, sending and deposits, profiles, follows, comments, alerts, watchlist and settings.
- **8 Dec.** Posts show in English with a switch to the original. Feed videos play by themselves.
- **9 Dec.** insidor.app serves the web app. Web push notifications. Add to Home Screen on phones.
- **9 Dec.** The desktop home page in three columns: posts with no coin yet by arrival, coins just
  matched by match time, and the most viewed.
- **9–10 Dec.** Share cards: after a sell, a card or a short video of the trade's result.
- **10–11 Dec.** Member search, members' profiles with their catches, and the wallet's own SOL.
- **11–12 Dec.** Every page appears whole, at once, and reopens where you left it. A screen that
  fails shows a message, not a black page.

### The coin page

- **11 Dec.** Liquidity beside the cap, the coin's links, a dated chart and the post's media.
- **12 Dec.** A pin on the chart for every alert, with the poster's picture and the post in a
  pop-up. The post that started the coin is shown as its Source, translated, and plays by itself.
- **13 Dec.** Live coin and post lists beside the chart, and the coin's name above it.
- **14 Dec.** A Top traders tab, one holder count, and the creator's record.

### CoinGecko as the main market source

- **14 Dec.** `GET /coin/:id/coingecko` (`services/read/src/coin-gecko.ts`): the safety check, top
  traders and creator record for a coin. `pnpm risk <mint>` (`tools/risk.ts`) prints the same.
- **14 Dec.** A live CoinGecko price stream for an open coin page our trade feed does not cover
  (`services/read/src/gecko-stream.ts`), capped at 15,000 messages a day.
- **14 Dec.** We measured how fast CoinGecko indexes a new coin (`tools/gecko-index-speed.ts`).
- **15 Dec.** Every price, chart, market cap and wallet value asks CoinGecko first
  (`services/read/src/gecko-primary.ts`). Our own data is the backup. "Data by Coingecko API" shows
  wherever CoinGecko drew the number, and nowhere else.
- **15 Dec.** When our pool lookup names no pool, or is slow, we ask CoinGecko for the coin's pool.

### The safety check

- **14 Dec.** The coin page's Safety list with CoinGecko's rows and a GT Score chip. Details in
  [The coin page's CoinGecko parts](#2-the-coin-pages-coingecko-parts).
- **14 Dec.** An alert is held when CoinGecko says the coin can still be frozen and is not verified.
  Details in [The alert screen](#3-the-alert-screen).
- **14 Dec.** A creator's missing figure is a dash, never $0. Honeypot says "No" only on facts we
  read.

### Alerts

- **2 Dec.** An alert when the maker of a post posts the coin's address. Alerts are held while our
  chain watcher is down, so none go out unscreened.
- **4 Dec.** Coins whose chart a bot is painting are blocked. A coin is alerted when its post's
  story was on For You before the launch.
- **10 Dec.** A heads-up when a rival coin catches up with or passes the one we alerted. An alert
  when an old coin wakes after its poster posts again. Alerts for posts our own model rates memeable.
- **11 Dec.** Coins whose creator bought the whole curve and held are refused. Early picks go
  through the same screens as every other alert.
- **12 Dec.** A coin that links its post is picked within seconds, not on the next full pass.
- **14 Dec.** Older coins are alerted when a big new post is about them.

### Charts

- **9 Dec.** The web chart moves with every trade.
- **11–12 Dec.** Misread prices are kept off the chart.
- **14 Dec.** The one-day chart starts from the coin's first day.
- **15 Dec.** A coin is charted from CoinGecko even when our own trade record names another pool.

### Search

- **12 Dec.** Search answers as you type from our own search engine, with caps and pictures.
- **13 Dec.** Big coins rank above same-name copies. On desktop the search slides out over the page.

### Feed and wallet

- **2–3 Dec.** Celebrity news stays off For You unless it goes viral. Every search language is asked
  at once.
- **6 Dec.** Viral TikToks play in the feed from our own copy. Coins linked to TikTok and Instagram
  posts are matched.
- **9–13 Dec.** A market cap shows only while it is current. A balance is never 0 SOL when a price
  is unread. Spam coins airdropped into a wallet are hidden.

## Before the hackathon

Insidor has been live since 13 Oct 2026. Before 1 Dec it already had:

- **The engine.** It reads posts from X, groups them into narratives, follows every pump.fun launch
  on Solana, matches each viral post to its most optimal coin and sends alerts.
- **The phone app**, where members saw the feed and the alerts and traded from their own wallet.
- **CoinGecko data through the GeckoTerminal API.** A coin's pools, minute and hour candles, recent
  trades, token prices for the wallet, holder counts, search, and the newest pools on Solana as a
  second way to see every launch.

## How the CoinGecko parts work

### 1. The CoinGecko read: `GET /coin/:id/coingecko`

`services/read/src/coin-gecko.ts`, tested in `services/read/src/coin-gecko.test.ts`.

One route returns three parts for a coin, plus the credit line:

| Part | What it says |
| --- | --- |
| `check` | GT Score and its five parts; whether the mint and freeze authorities are still live; holder count; top-ten share, with and without the pool wallets; how much the creator wallet still holds; honeypot as CoinGecko gives it; verified |
| `traders` | The twenty wallets that made the most on the coin, what each bought and sold, and how many still hold versus sold out |
| `creator` | The creator wallet's record across every coin it traded on Solana |
| `credit` | `Data by Coingecko API`, sent with the data so every screen shows the same words |

### 2. The coin page's CoinGecko parts

Code: `web/src/data/live/gecko.ts`, `web/src/features/tokens/TokenSections.tsx`, `web/src/features/tokens/TopTraders.tsx`, `web/src/components/shared/GeckoCredit.tsx`. The chart says **Data by Coingecko API** only when CoinGecko drew part of it (`drawnBy` in `services/read/src/market.ts`).

- A **Safety** list that puts CoinGecko's rows beside our own launch checks: can mint more, can freeze
  wallets, top-ten share with pools left out, creator holding (CoinGecko's when we did not see the
  launch), held by snipers (ours), honeypot, top traders still holding and the creator's record. On
  desktop the credit under it names which rows came from CoinGecko.
- A **GT Score** chip in the Safety list's heading.
- The **holder count** is CoinGecko's when it has one, and ours until then.
- A **Top traders** tab: who made money, what they paid, and whether they still hold.
- **"Not indexed yet"** on a coin a few minutes old, instead of empty or zero values.
- **Data by Coingecko API** under every CoinGecko number.

### 3. The alert screen

Code: `services/notify/src/freeze-check.ts` (the lookup) and `services/notify/src/push-screens.ts` (the rule, reason `freeze_live`). Policy switch: `notify.launch.screens.freeze` in `contracts/src/policy.ts`.

Insidor holds a coin alert when CoinGecko says the **freeze authority is live and the coin is not
verified**. A live freeze authority means the creator can lock any holder's tokens.

- **Checked before it went live.** A replay on past runners held none of them, but most had no
  CoinGecko freeze reading, so that is partly an absence of data. On the 133 alerts sent 7–14 Dec
  it would have held none: 107 had freeze renounced and 26 had no reading.
- **Why freeze and not mint.** Tokenized stocks and bridged tokens keep a live mint authority by
  design and can be verified, so holding on mint alone would hold legitimate coins.
- **An outage never blocks an alert.** If CoinGecko does not answer, the alert goes out as it
  would have before. A missing check is recorded as missing, never treated as a fail.

### 4. `pnpm risk <mint>`

`tools/risk.ts`: the same check in a terminal. See [Try it in a terminal](#try-it-in-a-terminal).

## How Coingecko API is used

All calls go to CoinGecko's onchain API (`https://pro-api.coingecko.com/api/v3/onchain`) with the
`x-cg-pro-api-key` header, on an Analyst plan.

### The endpoints

| Endpoint | Why we call it | Fields we use |
| --- | --- | --- |
| `GET /networks/solana/tokens/{mint}/info` | The coin's safety facts | `gt_score`, `gt_score_details` (pool, transaction, creation, info, holders), `mint_authority`, `freeze_authority`, `holders.count`, `holders.distribution_percentage.top_10`, `is_honeypot`, `gt_verified`, `developer_holding_percentage`, `developer_address`, `launchpad_details` |
| `GET /networks/solana/tokens/{mint}/top_holders?holders=20` | To take the pool's own wallets out of the top-ten share. A pool wallet holding 8% is liquidity, not a whale | `rank`, `label` (`LP`), `percentage` |
| `GET /networks/solana/tokens/{mint}/top_traders?traders=20&sort=realized_pnl_usd_desc` | Who made money, and whether they still hold | `realized_pnl_usd`, `unrealized_pnl_usd`, `total_buy_usd`, `total_sell_usd`, `total_buy_token_amount`, `token_balance` |
| `GET /wallets/{creator}/pnl?networks=solana&per_page=1` | The creator's record across Solana | `realized_pnl_usd`, `unrealized_pnl_usd`, `tokens` |
| `GET /networks/solana/tokens/multi/{mints}` (30 a call) | The main source for every coin's price and market cap: the coin page, the coin page's lists, the watchlist, alerts and the wallet. Our own data answers only when CoinGecko does not | `price_usd`, `market_cap_usd`, `fdv_usd` (a pump.fun coin's cap when `market_cap_usd` is empty) |
| `GET /networks/solana/pools/{pool}/ohlcv/{minute,hour,day}` | The main source for every chart's candles. Our own candles answer only when CoinGecko does not (a coin under a minute old, an error, a spent budget) | `ohlcv_list` |
| WebSocket `wss://stream.coingecko.com/v1`, channel `OnchainSimpleTokenPrice` | A live price for an open coin page our own trade feed does not cover (older coins, coins paired with a stock token). The chart's last candle and the cap move with it, and the credit reads "Live price" beside "Data by Coingecko API" | `p`, `m`, `t` (CoinGecko's own update time) |

The only arithmetic we do is on CoinGecko's own fields:

- **Top ten without pools** = `top_10` minus the top-ten wallets labelled `LP`.
- **Still holds** = `token_balance` is at least 5% of `total_buy_token_amount`. Below that, the
  wallet is counted as sold out.

### Call limits and caching

- **Its own key.** `COINGECKO_COIN_PAGE_KEY` for the coin page and `COINGECKO_PUSH_KEY` for the alert
  screen. Neither is the other services' market key, so one cannot use up another.
- **Hard caps.** At most 12 calls a minute, 650 an hour and 13,000 a day on the coin page's key, shared by the coin page's
  check, the charts and the prices. Prices leave 4 calls of each minute for the reads a person waits on, and charts leave 3 for the coin page's check.
- **CoinGecko first, ours as the backup.** Every price, cap and chart asks CoinGecko first and waits on it 600 ms
  at most, the pool lookup included; past that, or when it errors, has not indexed the coin yet, or the budget is spent, our own data
  answers that read and CoinGecko's answer is kept for the next. "Data by Coingecko API" shows under a chart,
  list or wallet only while CoinGecko drew what it shows.
- **Per coin, never per person.** A coin's price is kept a minute and a chart view one to fifteen minutes, shared
  by everyone, so calls grow with the coins on screen, not the people looking.
- **One cache per coin.** A coin's check and traders are kept 5 minutes, the creator's record an
  hour. However many people open the same coin, it costs at most three calls every 5 minutes, plus
  one an hour for the creator. A part CoinGecko has not indexed yet is asked again each minute.
- **Over a cap, the last answer is served.** With no answer kept, the part says `busy`.
- **The live price stream.** Only the open coin page's own poll subscribes (a hover's prefetch never does), at
  most 10 coins at once, each dropped a minute after its page closes. Each message costs 0.1 credit, so the
  stream is capped at 15,000 messages a day (1,500 credits). CoinGecko's pings count too: we measured one
  every 10 seconds (6 a minute, 8,640 a day for a socket left open all day), and its docs bill every response
  returned without excepting them.
- **The worst case fits the plan.** 13,000 REST calls plus 1,500 credits of stream is 14,500 credits a day,
  449,500 in a 31-day month, under the Analyst plan's 500,000; the 50,500 left covers the alert screen, which is
  capped at 1,500 calls a day. Both day counts are saved to storage, so a
  restart never hands out a fresh day.

### Missing data says why

An absence is never shown as zero. Each part is either a reading or one of these reasons:

| Reason | When |
| --- | --- |
| `not_indexed` | CoinGecko has not indexed the coin yet. Its answer has every field empty. Kept only 1 minute, so the page fills in as soon as CoinGecko catches up |
| `not_recorded` | We do not know the coin's creator wallet |
| `busy` | Over the call caps, with nothing kept |
| `unavailable` | CoinGecko did not answer |
| `not_configured` | No key set |

CoinGecko returns honeypot `unknown` on Solana. For a coin launched on a bonding-curve launchpad (such as
pump.fun) with its freeze authority renounced, the Safety list shows "No", because selling into the curve is
always possible. That "No" is our reading, not CoinGecko's, so the credit line leaves honeypot out. Any other
coin shows "CoinGecko can't tell".

### How fast CoinGecko indexes a new coin

Measured on 14 Dec on 15 random pump.fun launches, each timed from its mint as our own launch socket saw it,
on the keyless API (`tools/gecko-index-speed.ts`). Top traders needs a key, so its row is from an earlier
8-coin run on the paid key.

| Data | When it appeared | Coins |
| --- | --- | --- |
| Price and pool | Already there at our first look, about 33 s after mint (30 to 36 s) | 15 of 15 |
| GT Score | A median 108 s after mint (p90 3.1 min) | 15 of 15 |
| Holder count | Still missing at our last look, 55 to 59 min after mint | 14 of 15 (the other got one 52 to 58 min after mint) |
| Top traders | 4.5 to 5.3 minutes after the pool was created | 8 (the earlier run) |

Insidor often alerts in a coin's first minutes, so a young coin's Safety list can say "not indexed yet".
It is read again every minute and fills in by itself. For the first hours the holders figure is usually
our own (20 of 29 coins checked 1 to 2 h after mint still had no CoinGecko count). The alert screen only holds on a reading it has, never
on a missing one.

## How Solana is used

- **Every launch, as it happens.** Our chain watcher follows every pump.fun launch on Solana: the
  mint, its creator, its trades and its bonding curve. The creator wallet it records is the one the
  CoinGecko creator record reads; only when we have none does it use CoinGecko's own.
- **Coins are Solana mints.** A post is matched to the mint of the most optimal coin made for it.
  Rival coins racing for the same post are shown side by side.
- **SPL token authorities.** The safety check reads whether the token's mint authority and freeze
  authority are still live. A live freeze authority is what holds an alert.
- **Trading from your own wallet.** You buy and sell from an embedded Solana wallet you own, on the
  pump.fun curve or through Jupiter. Our server prices the trade and builds an unsigned
  transaction, then simulates it. Only then does your wallet sign it. Our server never holds your
  key.
- **Wallet links.** Every trader and creator links to its account on Solscan.
- **Deposits.** SOL lands in your wallet directly. Deposits from other chains arrive as SOL.

## Try it in a terminal

No key: `curl https://insidor.app/api/read/coin/NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump/coingecko`
returns the route's live reply for $Punch. To run the same read on your own key:

```bash
corepack enable
pnpm install
COINGECKO_COIN_PAGE_KEY=<your Analyst key> pnpm risk NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump
```

It prints the check, the top traders, the creator record and whether the alert screen would hold
the coin, through the same code as the route. Add `--creator <wallet>` to read a creator by hand,
or `--json` for the route's exact reply. It makes four calls at most.

Output for $Punch on 14 Dec 2026:

```
CoinGecko check
  GT Score          91.7  (pool 77, transactions 100, creation 100, info 100, holders 100)
  Mint authority    renounced
  Freeze authority  renounced
  Holders           31,511
  Top 10 hold       17.9%  (9.2% without pool wallets)
  Honeypot          unknown
  Verified          yes

Top traders (most made first)
  20 wallets: 3 still hold, 13 sold out
  ...

Data by Coingecko API
```

## Setup

You need Node 24 and pnpm 11 (`corepack enable`). Docker is needed only for the database.

```bash
pnpm install
cp .env.example .env.local     # fill in COINGECKO_COIN_PAGE_KEY; never commit this file
pnpm check                     # types, rule checks, boundaries and tests
```

Run the read service with a local database:

```bash
pnpm db:up && pnpm db:migrate && pnpm db:seed
pnpm dev:read                  # port 8787
curl http://localhost:8787/coin/NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump/coingecko
```

The seeded database holds invented sample stories, so the creator part reads `not_recorded`
there. Run the web app against it with `cd web && npm install && VITE_READ_URL=http://localhost:8787 npm run dev`.

`.env.example` lists every variable. A blank key turns its part off, and the screen says so.
`SETUP.md` covers the rest of the services.
