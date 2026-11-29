/**
 * `node --env-file=.env.local --experimental-strip-types tools/pot-setup.ts [print | create]`
 *
 * THE POT'S SIGNING POLICY, MADE ONCE (the owner, 2026-11-28; store 0199, services/trade pot.ts). The
 * phone adds our key as a signer on the person's pot wallet WITH this policy attached, and the wallet
 * provider checks every transaction we ask it to sign against it before signing. It is the last line
 * that holds if everything of ours is wrong or stolen.
 *
 *   print    the policy as JSON, nothing sent (the default)
 *   create   sends it to the provider and prints the policy id to set as POT_POLICY_ID
 *
 * Needs PRIVY_APP_ID, PRIVY_APP_SECRET, POT_AUTHORIZATION_KEY and POT_SIGNER_ID (the key quorum id the
 * dashboard showed when the authorization key was made). The policy is owned by that quorum, so only
 * our key may change it, and a change is a new id the phone must attach again.
 *
 * ★ WHAT IT ALLOWS: transactions whose every instruction is the launchpad's curve or pool, the
 * aggregator, a compute-budget setting or creating the pot's own token account. Nothing else — in
 * particular no System program transfer and no Token program transfer, so our key can never move SOL
 * or a coin out of the pot to anyone; a withdrawal is the person's own signature on the phone.
 * Wrapping SOL needs SyncNative, which a policy cannot allow alone, so the pot never wraps: each deposit
 * wraps half of itself under the person's own signature (venue transfer.ts), and on a pool the pot pays
 * with and is paid in that wrapped SOL (trade pot.ts keepWrapped). Its trades need no Token or System
 * instruction at all; sign-only tests of a curve buy, a pool buy and a pool sell passed on 2026-11-28.
 *
 * What breaks if changed carelessly: adding the System or Token program to the list allows every
 * transfer they can make, which is the whole pot to any address.
 */

import { walletApi } from '../adapters/identity/privy/src/wallets.ts';

const PROGRAMS = {
  launchpadCurve: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
  launchpadPool: 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA',
  aggregator: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
  computeBudget: 'ComputeBudget111111111111111111111111111111',
  associatedToken: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
};

const POT_RULEBOOK = 'F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr';

export const potPolicy = (ownerId: string | null) => ({
  version: '1.0',
  name: 'Insidor pot: trade only',
  chain_type: 'solana',
  ...(ownerId === null ? {} : { owner_id: ownerId }),
  rules: [
    {
      name: 'Trades only: launchpad, aggregator, token accounts',
      method: 'signTransaction',
      action: 'ALLOW',
      conditions: [{ field_source: 'solana_program_instruction', field: 'programId', operator: 'in', value: Object.values(PROGRAMS) }],
    },
    /* The pot's on-chain rulebook (onchain/programs/insidor-pot): the pot wallet records each landed trade there.
       The program moves no SOL but a position's rent, which closing returns to the person's main wallet. */
    {
      name: 'Pot rulebook records (insidor_pot)',
      method: 'signTransaction',
      action: 'ALLOW',
      conditions: [{ field_source: 'solana_program_instruction', field: 'programId', operator: 'in', value: [POT_RULEBOOK, PROGRAMS.computeBudget] }],
    },
  ],
});

const mode = process.argv[2] ?? 'print';
const env = (k: string): string | null => process.env[k]?.trim() || null;

if (mode === 'print') {
  console.log(JSON.stringify(potPolicy(env('POT_SIGNER_ID')), null, 2));
} else if (mode === 'create') {
  const appId = env('PRIVY_APP_ID') ?? env('VITE_PRIVY_APP_ID');
  const appSecret = env('PRIVY_APP_SECRET');
  const key = env('POT_AUTHORIZATION_KEY');
  const signer = env('POT_SIGNER_ID');
  const missing = Object.entries({ PRIVY_APP_ID: appId, PRIVY_APP_SECRET: appSecret, POT_AUTHORIZATION_KEY: key, POT_SIGNER_ID: signer }).filter(([, v]) => v === null).map(([k]) => k);
  if (missing.length > 0) {
    console.error(`Set ${missing.join(', ')} first (never paste them into chat).`);
    process.exit(1);
  }
  const body = potPolicy(signer);
  const api = walletApi({ appId: appId!, appSecret: appSecret!, authorizationKey: key, fetch: globalThis.fetch });
  const created = await api.createPolicy(body);
  console.log(`Policy created. Set POT_POLICY_ID=${created} on the notify service.`);
} else {
  console.error('usage: tools/pot-setup.ts [print | create]');
  process.exit(1);
}
