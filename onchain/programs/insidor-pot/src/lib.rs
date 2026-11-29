//! INSIDOR POT: THE POT'S RULEBOOK, KEPT ON CHAIN.
//!
//! Insidor pushes a person the coin that is actually running for a viral post, and the Pot buys it
//! at once from a wallet of the person's own, then sells it at their take-profit targets. Off
//! chain, a server signs those trades (services/trade pot.ts) under a wallet-provider policy. This
//! program is the part a person does not have to take on trust: the rules they set, and every buy
//! and sell made under them, are written here, and the chain refuses any record that breaks them.
//!
//!   create_pot      the person (owner) opens their Pot: the wallet that trades for it (executor),
//!                   the buy size, the daily limit and up to four take-profit rungs.
//!   set_rules       the owner changes size, limit or rungs; set_on pauses or resumes buying.
//!   set_executor    the owner replaces or revokes the wallet allowed to trade.
//!   record_buy      the executor records a buy. ★ ONE BUY PER COIN is the account's address:
//!                   a Position lives at [b"position", pot, mint] and `init` fails if it exists,
//!                   so a coin pushed twice, a retry or a restart can never be bought twice.
//!                   The buy must fit the size and today's count, and the tokens it claims are
//!                   checked against the executor's real token account.
//!   record_sell     the executor records a take-profit sell. ★ The rung's target must be met:
//!                   the cap at the sell must be at least entry cap x the rung's multiple, each rung
//!                   sells once, and never more than what is still held.
//!   close_position  the owner closes a finished position and takes its rent back.
//!
//! Why it is separate from the trade itself: a buy is routed by an aggregator whose accounts change
//! with every route, so the swap stays off this program and the record is a second instruction,
//! placed after the swap in the same transaction or sent alone. Either way the token balance it
//! checks is the one the swap left.
//!
//! What breaks if changed carelessly: making Position's address anything but [pot, mint] drops the
//! one-buy-per-coin guarantee; letting anyone but the executor record lets a stranger burn the
//! daily limit; letting the executor change the rules lets the server grant itself a bigger buy.

use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount};

declare_id!("F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr");

/// The most a single Pot buy may be, whatever the owner sets: 1 SOL. The live app caps lower (0.2).
pub const MAX_BUY_LAMPORTS: u64 = 1_000_000_000;
/// The most buys a Pot may make in one UTC day.
pub const MAX_PER_DAY: u8 = 50;
/// Take-profit rungs per Pot.
pub const MAX_RUNGS: usize = 4;
/// A multiple in basis points: 10_000 is 1x, 15_000 is 1.5x, 16_000 is +60%.
pub const ONE_X_BPS: u32 = 10_000;
/// A rung's target may not be above 1,000x.
pub const MAX_TARGET_BPS: u32 = 10_000_000;
const SECONDS_PER_DAY: i64 = 86_400;

#[program]
pub mod insidor_pot {
    use super::*;

    pub fn create_pot(ctx: Context<CreatePot>, executor: Pubkey, rules: Rules) -> Result<()> {
        rules.check()?;
        let pot = &mut ctx.accounts.pot;
        pot.owner = ctx.accounts.owner.key();
        pot.executor = executor;
        pot.rules = rules;
        pot.is_on = true;
        pot.day = 0;
        pot.bought_today = 0;
        pot.buys = 0;
        pot.sells = 0;
        pot.bump = ctx.bumps.pot;
        emit!(PotOpened { pot: pot.key(), owner: pot.owner, executor });
        Ok(())
    }

    pub fn set_rules(ctx: Context<OwnerOnly>, rules: Rules) -> Result<()> {
        rules.check()?;
        ctx.accounts.pot.rules = rules;
        Ok(())
    }

    pub fn set_on(ctx: Context<OwnerOnly>, on: bool) -> Result<()> {
        ctx.accounts.pot.is_on = on;
        Ok(())
    }

    /// Pubkey::default() revokes: no one can record until a new executor is set.
    pub fn set_executor(ctx: Context<OwnerOnly>, executor: Pubkey) -> Result<()> {
        ctx.accounts.pot.executor = executor;
        Ok(())
    }

    pub fn record_buy(ctx: Context<RecordBuy>, lamports_in: u64, tokens_in: u64, entry_cap_usd: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let pot = &mut ctx.accounts.pot;
        require!(pot.is_on, PotError::PotOff);
        require!(lamports_in > 0 && lamports_in <= pot.rules.buy_lamports, PotError::OverBuySize);
        require!(tokens_in > 0, PotError::NothingBought);
        require!(entry_cap_usd > 0, PotError::NoEntryCap);
        /* The tokens claimed must be in the executor's own account for this coin: the record can not
           say more was bought than the wallet holds. */
        require!(ctx.accounts.tokens.amount >= tokens_in, PotError::TokensNotHeld);

        let day = now.div_euclid(SECONDS_PER_DAY);
        if pot.day != day {
            pot.day = day;
            pot.bought_today = 0;
        }
        require!(pot.bought_today < pot.rules.per_day, PotError::DailyLimit);
        pot.bought_today += 1;
        pot.buys = pot.buys.checked_add(1).ok_or(PotError::Overflow)?;

        let position = &mut ctx.accounts.position;
        position.pot = pot.key();
        position.mint = ctx.accounts.mint.key();
        position.bought_at = now;
        position.lamports_in = lamports_in;
        position.tokens_in = tokens_in;
        position.tokens_left = tokens_in;
        position.lamports_out = 0;
        position.entry_cap_usd = entry_cap_usd;
        position.rungs = pot.rules.rungs;
        position.rung_count = pot.rules.rung_count;
        position.sold_mask = 0;
        position.bump = ctx.bumps.position;
        emit!(BuyRecorded { pot: pot.key(), mint: position.mint, lamports_in, tokens_in, entry_cap_usd });
        Ok(())
    }

    pub fn record_sell(ctx: Context<RecordSell>, rung: u8, tokens_out: u64, lamports_out: u64, cap_usd: u64) -> Result<()> {
        let position = &mut ctx.accounts.position;
        let i = rung as usize;
        require!(i < position.rung_count as usize, PotError::NoSuchRung);
        require!(position.sold_mask & (1 << i) == 0, PotError::RungAlreadySold);
        let r = position.rungs[i];
        /* ★ The target: cap now >= entry cap x multiple. Both sides in u128 so no product overflows. */
        let need = (position.entry_cap_usd as u128) * (r.target_bps as u128);
        let have = (cap_usd as u128) * (ONE_X_BPS as u128);
        require!(have >= need, PotError::TargetNotReached);
        require!(tokens_out > 0 && tokens_out <= position.tokens_left, PotError::OverHeld);

        position.sold_mask |= 1 << i;
        position.tokens_left -= tokens_out;
        position.lamports_out = position.lamports_out.checked_add(lamports_out).ok_or(PotError::Overflow)?;
        let pot = &mut ctx.accounts.pot;
        pot.sells = pot.sells.checked_add(1).ok_or(PotError::Overflow)?;
        emit!(SellRecorded { pot: pot.key(), mint: position.mint, rung, tokens_out, lamports_out, cap_usd });
        Ok(())
    }

    pub fn close_position(_ctx: Context<ClosePosition>) -> Result<()> {
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, Debug, PartialEq, InitSpace)]
pub struct Rung {
    /// The multiple of the entry cap that triggers this rung, in basis points (15_000 = 1.5x).
    pub target_bps: u32,
    /// Percent of what was bought that this rung sells.
    pub sell_pct: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, Debug, PartialEq, InitSpace)]
pub struct Rules {
    pub buy_lamports: u64,
    pub per_day: u8,
    pub rung_count: u8,
    pub rungs: [Rung; MAX_RUNGS],
}

impl Rules {
    /// Rungs rise strictly, each above 1x, each selling something, together at most everything.
    pub fn check(&self) -> Result<()> {
        require!(self.buy_lamports > 0 && self.buy_lamports <= MAX_BUY_LAMPORTS, PotError::BadBuySize);
        require!(self.per_day > 0 && self.per_day <= MAX_PER_DAY, PotError::BadDailyLimit);
        let n = self.rung_count as usize;
        require!(n >= 1 && n <= MAX_RUNGS, PotError::BadRungs);
        let mut last = ONE_X_BPS;
        let mut total: u16 = 0;
        for r in &self.rungs[..n] {
            require!(r.target_bps > last && r.target_bps <= MAX_TARGET_BPS, PotError::BadRungs);
            require!(r.sell_pct > 0, PotError::BadRungs);
            last = r.target_bps;
            total += r.sell_pct as u16;
        }
        require!(total <= 100, PotError::BadRungs);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Pot {
    pub owner: Pubkey,
    pub executor: Pubkey,
    pub rules: Rules,
    pub is_on: bool,
    /// The UTC day (unix seconds / 86_400) `bought_today` counts.
    pub day: i64,
    pub bought_today: u8,
    pub buys: u32,
    pub sells: u32,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub pot: Pubkey,
    pub mint: Pubkey,
    pub bought_at: i64,
    pub lamports_in: u64,
    pub tokens_in: u64,
    pub tokens_left: u64,
    pub lamports_out: u64,
    pub entry_cap_usd: u64,
    /// The rungs as they were at the buy: changing the rules later never moves an open target.
    pub rungs: [Rung; MAX_RUNGS],
    pub rung_count: u8,
    /// Bit i set: rung i has sold.
    pub sold_mask: u8,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct CreatePot<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init, payer = owner, space = 8 + Pot::INIT_SPACE, seeds = [b"pot", owner.key().as_ref()], bump)]
    pub pot: Account<'info, Pot>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct OwnerOnly<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"pot", owner.key().as_ref()], bump = pot.bump, has_one = owner @ PotError::NotOwner)]
    pub pot: Account<'info, Pot>,
}

#[derive(Accounts)]
pub struct RecordBuy<'info> {
    #[account(mut)]
    pub executor: Signer<'info>,
    #[account(mut, seeds = [b"pot", pot.owner.as_ref()], bump = pot.bump, has_one = executor @ PotError::NotExecutor)]
    pub pot: Account<'info, Pot>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(token::mint = mint, token::authority = executor)]
    pub tokens: InterfaceAccount<'info, TokenAccount>,
    #[account(init, payer = executor, space = 8 + Position::INIT_SPACE, seeds = [b"position", pot.key().as_ref(), mint.key().as_ref()], bump)]
    pub position: Account<'info, Position>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RecordSell<'info> {
    pub executor: Signer<'info>,
    #[account(mut, seeds = [b"pot", pot.owner.as_ref()], bump = pot.bump, has_one = executor @ PotError::NotExecutor)]
    pub pot: Account<'info, Pot>,
    #[account(mut, seeds = [b"position", pot.key().as_ref(), position.mint.as_ref()], bump = position.bump, has_one = pot)]
    pub position: Account<'info, Position>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [b"pot", owner.key().as_ref()], bump = pot.bump, has_one = owner @ PotError::NotOwner)]
    pub pot: Account<'info, Pot>,
    #[account(mut, close = owner, seeds = [b"position", pot.key().as_ref(), position.mint.as_ref()], bump = position.bump, has_one = pot)]
    pub position: Account<'info, Position>,
}

#[event]
pub struct PotOpened {
    pub pot: Pubkey,
    pub owner: Pubkey,
    pub executor: Pubkey,
}

#[event]
pub struct BuyRecorded {
    pub pot: Pubkey,
    pub mint: Pubkey,
    pub lamports_in: u64,
    pub tokens_in: u64,
    pub entry_cap_usd: u64,
}

#[event]
pub struct SellRecorded {
    pub pot: Pubkey,
    pub mint: Pubkey,
    pub rung: u8,
    pub tokens_out: u64,
    pub lamports_out: u64,
    pub cap_usd: u64,
}

#[error_code]
pub enum PotError {
    #[msg("Only the Pot's owner may do this")]
    NotOwner,
    #[msg("Only the Pot's executor may record trades")]
    NotExecutor,
    #[msg("The Pot is paused")]
    PotOff,
    #[msg("Buy size must be above 0 and at most 1 SOL")]
    BadBuySize,
    #[msg("Daily limit must be 1 to 50")]
    BadDailyLimit,
    #[msg("Rungs must rise above 1x, each sell something, and sell at most 100% together")]
    BadRungs,
    #[msg("This buy is bigger than the Pot's buy size")]
    OverBuySize,
    #[msg("A buy must deliver tokens")]
    NothingBought,
    #[msg("A buy needs its entry market cap")]
    NoEntryCap,
    #[msg("The executor does not hold the tokens this buy claims")]
    TokensNotHeld,
    #[msg("The Pot has made its buys for today")]
    DailyLimit,
    #[msg("No such take-profit rung")]
    NoSuchRung,
    #[msg("This rung has already sold")]
    RungAlreadySold,
    #[msg("The rung's target has not been reached")]
    TargetNotReached,
    #[msg("Cannot sell more than is held")]
    OverHeld,
    #[msg("Counter overflow")]
    Overflow,
}
