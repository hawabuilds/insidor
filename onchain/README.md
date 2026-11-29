# Insidor Pot: the on-chain program

The Pot is Insidor's auto-buy wallet. Every coin Insidor pushes you is bought from it instantly, then sold at your take-profit targets. This Anchor program is the part you don't have to take on trust: **your rules, and every buy and sell made under them, live on Solana, and the chain refuses any record that breaks them.**

| | |
| --- | --- |
| Program | `insidor_pot`, Rust, Anchor 1.1.2 |
| **Mainnet address** | **`F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr`** ([Solscan](https://solscan.io/account/F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr), deployed 29 Nov 2026, [deploy transaction](https://solscan.io/tx/43arcrxZsBXTEaGTTokEyzq7teH67y3NUmqXSidYGbRMACvR3P3yp9bfLo9VGb9B1W4FwTWXL4f84c9Frn2JJJj8)) |
| Source | [`programs/insidor-pot/src/lib.rs`](programs/insidor-pot/src/lib.rs) |
| Client | [`client/pot.ts`](client/pot.ts): instructions and account decoding with `@solana/web3.js` only |
| Tests | [`tests/pot.test.ts`](tests/pot.test.ts): every rule tried both ways on a local validator |
| Demo script | [`scripts/demo-devnet.ts`](scripts/demo-devnet.ts): a full Pot life (open, buy, refused double buy, refused under-target sell, two take-profits), run on a local validator or any cluster with `RPC_URL` |

## What the chain enforces

| Rule | How |
| --- | --- |
| **One buy per coin** | A position lives at the address `[b"position", pot, mint]`. The system program won't create the same account twice, so a coin pushed twice, a retry or a restart can never be bought twice |
| **Buy size and daily limit** | `record_buy` refuses more than the owner's `buy_lamports` (hard cap 1 SOL) and more than `per_day` buys in a UTC day, counted from the cluster clock |
| **Tokens really held** | The buy's token amount is checked against the executor's own token account for that mint (SPL Token or Token-2022), so a record can't claim more than the wallet holds |
| **Take profit only at target** | `record_sell` for a rung needs `cap_now × 10,000 ≥ entry_cap × target_bps`. Each rung sells once, and never more than is still held. A position keeps the rungs it was bought under, so changing the rules later never moves an open target |
| **Owner controls, executor executes** | Only the owner (your main wallet) opens the Pot, changes its rules, pauses it, or replaces or revokes the executor (the Pot wallet that trades). Only the executor records trades. A revoked executor records nothing |
| **Rules make sense** | Rungs must rise above 1x, each must sell something, and together they sell at most 100% |

Targets use one unit, a multiple of the entry in basis points: `1.5x` is `15000` and `+60%` is `16000` (`targetBps()` in the client converts the app's two ways of saying a target).

## Instructions

| Instruction | Signer | Does |
| --- | --- | --- |
| `create_pot(executor, rules)` | owner | Opens the Pot at `[b"pot", owner]` |
| `set_rules(rules)` / `set_on(bool)` / `set_executor(key)` | owner | Changes size, limit and rungs; pauses or resumes; replaces or revokes the executor |
| `record_buy(lamports_in, tokens_in, entry_cap_usd)` | executor | Opens the coin's position, checked as above. Emits `BuyRecorded` |
| `record_sell(rung, tokens_out, lamports_out, cap_usd)` | executor | Marks a rung sold if its target is met. Emits `SellRecorded` |
| `close_position()` | owner | Closes a finished position and returns its rent to the owner |

The swap itself stays outside this program. An aggregator route changes accounts with every trade, so the record is a separate instruction, sent after the swap or in the same transaction. Either way, the token balance it checks is the one the swap left.

## How it fits the live app

In the live app on mainnet ([insidor.app](https://insidor.app)), the Pot is a Privy embedded wallet. Its server signer is fenced by a Privy policy that only reaches pump.fun, PumpSwap, Jupiter, compute budget, token-account programs and this program.

- **Locking the rules:** the Pot screen's "Lock your rules on Solana" builds `create_pot` (or `set_rules`) for the person's main wallet to sign (`adapters/venue/solana-pumpfun/src/pot-program.ts`, trade route `/pot/onchain/open`).
- **Recording each trade:** after each Pot buy or take-profit sell lands, the trade service has the Pot wallet sign `record_buy` or `record_sell` as its own transaction (`services/trade/src/pot.ts`). It's simulated first and never holds up or undoes the trade.
- **Off chain too:** the same rules are also kept off chain, as claim rows in `store/migrations/0199_pot.sql`, so a coin is never bought twice even before a person locks their rules.

## Build, test, deploy

Needs Rust, the Solana CLI (Agave 3.x) and Anchor 1.1.2. The one-line installer at [solana.com/docs/intro/installation](https://solana.com/docs/intro/installation) sets up all three.

```bash
cd onchain
npm install                 # @solana/web3.js and @solana/spl-token for the client and tests
anchor build                # target/deploy/insidor_pot.so
npm test                    # starts a local validator with the program loaded, runs tests/pot.test.ts
solana program deploy target/deploy/insidor_pot.so --program-id target/deploy/insidor_pot-keypair.json   # needs about 1.2 SOL of rent
RPC_URL=http://127.0.0.1:8899 npm run demo:devnet   # a full Pot life against a local validator
```
