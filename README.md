# Insidor

Catch the meme before the coin. A mobile web app that finds viral, memeable posts on X and
TikTok before anyone has launched a coin for them, then tells you which coin for that post is
the one actually running, so you can research it, launch it yourself, or buy it on Solana.

## Dev3pack submission at a glance

| | |
| --- | --- |
| **Live app** | [insidor.app](https://insidor.app), live on Solana mainnet since 19 Oct 2026, 140 users |
| **Judges' access** | **[insidor.app/i/DEV3PACK](https://insidor.app/i/DEV3PACK)**: open it on your phone and sign in. The app is invite-only, and this link lets you straight in (code `DEV3PACK`) |
| **Built this weekend** | The Pot: an auto-buy wallet that buys every coin Insidor pushes and sells at your take-profit targets, with its rules enforced by our own Solana program ([details](#built-for-this-hackathon-the-pot), [before vs during](#built-before-vs-during-the-hackathon)) |
| **Solana program** | `insidor_pot`, Rust + Anchor, **mainnet** [`F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr`](https://solscan.io/account/F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr), source in [`onchain/`](onchain/) |
| **Live proof** | A Pot buy landed 3.1 s after its claim ([buy](https://solscan.io/tx/sogZWGtgb1Cd49Du3hY3krrsosELvTBhygVKqSiLduAx7oTWSwa9JK5knsiohzGCec69Ttazt8bvo6FRCjTSAhd)), then recorded on chain by the Pot wallet ([`RecordBuy`](https://solscan.io/tx/5fiDQ8XBFKvmMVe8ZbVTvFMbn3sDPVQx5gNg8M9xJa3VGXyDpwHmVdRNA145ZNXm14pC4gGAKJPFK65mxXiBas3d)) under rules locked by the owner's wallet ([Pot account](https://solscan.io/account/89PD5dzgAizCMifsPSVehDvJw6LBcXEtR8EBfJCkTekw)). Its first automatic take-profit: $nelson reached its 1.5x target and the Pot sold half by itself ([sell](https://solscan.io/tx/3U3v9DSP6XgZCbAgASr5E9fWJfVSW4LdaBZCUZvFdTEwZFNyAy1SkTTUmLLwypJ8wCkZ5tUUmNo1LSuVcUPkBtMP)) |
| **Demo video** | **[Dev3pack demo (2 min)](https://youtu.be/i9LQgskU8RA)** · earlier Encode demo: [youtu.be/uSD8lO8d3c8](https://youtu.be/uSD8lO8d3c8) |
| **Setup** | [Run it](#run-it) below, [`SETUP.md`](SETUP.md) for the services, [`onchain/README.md`](onchain/README.md) for the program |
| **Team** | Hawa ([@hawabuilds](https://x.com/hawabuilds)) and Wasim ([@defi_woke](https://x.com/defi_woke)) |
| **License** | [MIT](LICENSE) |

<p>
  <img src="docs/screenshots/for-you.jpg" width="300" alt="The For You feed: memeable posts, their views, and whether a coin exists yet" />
  <img src="docs/screenshots/token.jpg" width="300" alt="A token page: the coin's chart from the pool it trades in, the post it came from, and its trades" />
</p>

## Built for this hackathon: the Pot

**Insidor already tells you which coin to buy. The Pot buys it for you before you've opened the notification, and takes the profit for you.**

<p>
  <img src="docs/screenshots/pot-overview.jpg" width="200" alt="The Pot: its value, cash, auto-buy switched on, rules locked on Solana, and two open positions up 28% and 22%" />
  <img src="docs/screenshots/pot-position.jpg" width="200" alt="An open position: 0.01 SOL in, cap $40K when bought and $52K now, half selling at 1.5x and the rest at 3x" />
  <img src="docs/screenshots/pot-rules.jpg" width="200" alt="The Pot's rules: 0.2 SOL each buy, a market cap ceiling, max slippage and take-profit steps" />
  <img src="docs/screenshots/pot-deposit.jpg" width="200" alt="Moving 0.4 SOL from the main wallet into the Pot" />
</p>

The Pot is a second wallet of your own, inside the Wallet tab. You put SOL in, pick a buy size and your take-profit rules once, and from then on:

1. **Every coin Insidor pushes to your phone is bought instantly from the Pot.** The buy starts the moment the push is queued, not when you tap it. On mainnet, claim to landed took **4.6 s** ([first live buy on Solscan](https://solscan.io/tx/3rGhbycQLYYMQ6vkrndcpBTQhWMJa3RyVMysuXciyBSvSLfV8hmpj92F8mf8Mpf7ME51ZDfudmgDtasn2MRJ2QJt)).
2. **It sells itself at your targets**, set as multiples ("1.5x") or gains ("+60%"), each selling a share of what was bought. The default is half at 1.5x and the rest at 3x, chosen by replaying every push since the push screens went live (`tools/pot-replay.ts`).
3. **You never see the plumbing.** The Pot shows its value, its cash and each coin in dollars. Deposits and withdrawals between Wallet and Pot move both balances on screen at once.

| Piece | What it does | Where |
| --- | --- | --- |
| Pot wallet | A second Privy embedded wallet owned by the user, with a server signer added under a **Privy policy** that only reaches the pump.fun curve, PumpSwap, Jupiter, compute budget and token-account programs. The server cannot send the Pot's SOL anywhere else | `tools/pot-setup.ts`, `adapters/identity/privy/src/wallets.ts` |
| Instant buyer | Claims the buy the moment a push is queued, then quotes, builds, **simulates** and only then signs and sends | `services/notify/src/pot.ts`, `services/trade/src/pot.ts` |
| One buy per coin | A claim row (`people.pot_buy`, primary key user + coin) is written *before* anything is built, so a restart, a retry or a coin pushed twice never buys twice. Each take-profit rung has its own claim (`people.pot_sell`) | `store/migrations/0199_pot.sql` |
| One balance | Every Pot trade routes through Jupiter paid in wrapped SOL, so curve coins and coins that have already left pump.fun are bought the same way. Deposits arrive wrapped and keep 0.05 SOL plain for fees | `adapters/venue/jupiter`, `adapters/venue/solana-pumpfun/src/transfer.ts` |
| Hard limits | Owner-only while live, 0.2 SOL max per buy and 20 buys a day, enforced again on the trade service whatever the caller sends. The trading kill switch stops the Pot too | `contracts/src/policy.ts` (`notify.pot`) |
| The screen | Wallet and Pot share one top bar and one tab, with value, cash, auto-buy on/off, open and closed positions and the rules sheet | `mobile/src/features/pot`, `mobile/src/features/portfolio/WalletA.tsx` |

### The Pot's Solana program (Rust, Anchor, on mainnet)

| | |
| --- | --- |
| Program | `insidor_pot`, written in Rust with Anchor 1.1.2: [`onchain/`](onchain/) |
| **Mainnet address** | **`F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr`** ([Solscan](https://solscan.io/account/F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr)) |

The program puts the Pot's rulebook on Solana, so a person does not have to trust our server:

- **One buy per coin**, guaranteed by the account address `[b"position", pot, mint]`.
- **Buy size and a daily limit** are enforced on chain.
- **Every recorded buy is checked** against the tokens the Pot wallet really holds.
- **Take-profit sells are refused below their target.** Each rung sells once.
- **Your main wallet owns the rules**, and can pause the Pot or revoke the wallet that trades at any time.

Every landed Pot trade is recorded in it by the Pot wallet, and the Pot screen locks a person's rules there with one signature. Build, tests and how it fits the live app are in [`onchain/README.md`](onchain/README.md).

Every buy is simulated before it is signed, and every Pot transaction is checked to be paid by the Pot itself before it is sent. The user's main wallet is never signed by the server.

## Built before vs during the hackathon

Insidor itself was built before the hackathon, from July 2026: the post finder, the judge, narratives, coin matching, token pages, trading, alerts and the phone app. **Everything below was built during the hackathon (27–29 Nov 2026)**, and the git history shows each piece with its date:

- **The Pot:** the auto-buy wallet, the instant buyer, take-profit sells, the Pot screen, moves between Wallet and Pot, and the Wallet tab redesign it sits in (`services/notify/src/pot.ts`, `services/trade/src/pot.ts`, `mobile/src/features/pot`, `store/migrations/0199_pot.sql`).
- **The Solana program** `insidor_pot`, in Rust, deployed to mainnet, with its client and tests (`onchain/`).
- **On-chain recording:** each landed Pot trade is written to the program, and the Pot screen has a "Lock your rules on Solana" step (`adapters/venue/solana-pumpfun/src/pot-program.ts`).
- **Replays** used to choose the default take-profit rules (`tools/pot-replay.ts`).

## The problem

Every viral post on X now gets coined on pump.fun, usually within a minute, by bots. One meme
can spawn hundreds of tokens with the same name. By the time a person sees the post, the
copies are already there, and almost all of them go to zero. The one that runs is rarely the
first one minted.

So the useful questions are not "is there a coin" but:

1. **Which posts are memeable enough to become a coin at all**, found early, in any language.
2. **Which of the coins named after a post is the real one**, and is it actually running.

Insidor answers both, and shows its working: where a fact is unknown the screen says so, and an
absence is a dash with a reason, never a zero.

## What's live

| Feature | Where it lives |
| --- | --- |
| **For You**: memeable posts from X and TikTok, found by our own search lanes, judged by a vision model and sorted by New, Trending and Most viewed | `services/runner`, `services/project`, `mobile/src/features/feed` |
| **The judge**: decides whether a post is memeable from its text and its picture or video, taught from the team's own calls and re-tested against a fixed set of past misses before any change goes live | `adapters/judge`, `core/src/qualify` |
| **Narratives**: posts about the same thing grouped into one story, by words and by the same picture | `core/src/group`, `mobile/src/features/narratives` |
| **One coin per post**: the coins launched for a post matched to it (its link, its picture, its name, the creator's profile), and the one that is running picked. Rival coins racing for the same post are shown as a PvP | `core/src/match`, `services/runner/src/work/one-coin.ts` |
| **Token page**: the chart from the pool the coin really trades in (including coins paired with tokenized stocks), the post it came from, live trades, comments and info | `services/read`, `services/market`, `mobile/src/features/token` |
| **Trading**: buy and sell from an embedded wallet, on the pump.fun curve or through Jupiter, every transaction simulated before it is signed | `services/trade`, `adapters/venue`, `wallet-embedded`, `mobile/src/features/trade` |
| **Create a coin** for a post that has none yet | `mobile/src/features/create` |
| **Portfolio and profiles**: holdings, deposit, follow people and see their trades | `mobile/src/features/portfolio`, `services/social` |
| **The Pot** (hackathon feature): auto-buys every pushed coin from a wallet of your own and sells at your take-profit targets | `services/notify/src/pot.ts`, `services/trade/src/pot.ts`, `mobile/src/features/pot` |
| **Alerts**: a push only when a coin launched after we found the post and is actually running, plus alerts for posts you watch | `services/notify` |
| **Account safety**: posts from old accounts emptied and dressed up as an official organisation are kept off the feed | `core/src/admit/reskin.ts` |

The server never holds a private key. It prices a trade, builds an unsigned transaction,
simulates it, and hands it to the wallet to sign.

## How it works

```mermaid
flowchart TD
  X["X and TikTok"] -->|search lanes, every few minutes| R[runner]
  M["pump.fun mint stream and chain"] -->|every launch| CW[chainwatch]
  R -->|new posts| DB[("Postgres")]
  CW -->|coins and trades| DB
  R -->|picture and text| J["the judge"]
  J -->|memeable or not| DB
  P[project] -->|For You, narratives, coin picks| DB
  DB --> RD[read]
  DB --> N[notify]
  RD -->|feed, token pages| APP["mobile web app"]
  N -->|web push| APP
  APP -->|quote, build, simulate| T[trade]
  T -->|unsigned transaction| APP
  APP -->|signed by the embedded wallet| SOL["Solana mainnet"]
```

| Piece | Role |
| --- | --- |
| `services/runner` | Finds posts (X and TikTok search lanes, watched accounts, coin links) and judges them |
| `services/chainwatch` | Follows every pump.fun launch and its trades |
| `services/project` | Builds For You, groups narratives and picks the coin for each post |
| `services/read` | The app's read API: feed, token pages, search |
| `services/market` | Prices, candles and pools |
| `services/trade` | Quotes, builds and simulates trades; sends signed ones |
| `services/social` | Profiles, follows, comments, invites |
| `services/notify` | Alerts and web push |
| `mobile` | The app (React, Vite), deployed on Vercel |

## The layout

Each folder is one job, and the boundaries are enforced by the build:

| Folder | What it holds |
| --- | --- |
| `contracts/` | The shared vocabulary: every type, every port an adapter must fill, and every threshold in one policy file |
| `core/` | The logic, pure: no clock, no network, no randomness, so every decision can be replayed |
| `adapters/` | The outside world: each platform, chain, market, judge and wallet behind a port |
| `store/` | The database: numbered migrations and repositories |
| `services/` | The running processes listed above |
| `mobile/` | The app, split by feature under `src/features/` |
| `wallet/`, `wallet-embedded/` | What a browser may do with a wallet, and the embedded wallet itself |
| `eval/`, `ml/`, `e2e/` | Labelled sets, model training, and end-to-end tests against a real database |
| `tools/` | Checks, migrations and the operator's scripts |

`pnpm check` runs the rules that keep this honest, and fails the build on any of them:

- no platform or vendor word in `contracts/` or `core/`
- no clock, network or bare number in `core/`
- none of the system's internal words on the app's screens
- no import across the boundaries: `core` never imports an adapter, the app never imports `core`

## Run it

```bash
corepack enable
pnpm install
pnpm check
```

The Solana program builds and tests on its own: `cd onchain && npm install && anchor build && npm test` (see [`onchain/README.md`](onchain/README.md)).

`SETUP.md` covers the database, what runs on free data, and which keys turn on which source.
`DEPLOY.md` and `docs/deploy-railway-vercel.md` cover the deploy (Railway for the services,
Vercel for the app).
