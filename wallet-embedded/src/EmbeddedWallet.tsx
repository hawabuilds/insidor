/**
 * THE ONE FILE THAT TALKS TO THE WALLET VENDOR'S SDK.
 *
 * Renders the vendor's provider and one invisible component that reads the vendor's hooks and
 * writes what the app needs into the store (store.ts): ready, signed in, the embedded wallet's
 * address, who signed in. Everything the app sees goes through the wallet port; nothing here is
 * exported for a screen to call.
 *
 * ★ NO VENDOR SCREEN IN SIGN-UP OR TRADING (the owner, 2026-10-22). Sign-in is drawn by the app
 * (mobile features/landing and features/onboarding) and done here with the vendor's headless calls:
 * email with `useLoginWithEmail` (sendCode, loginWithCode), and Apple, Google and X with
 * `useLoginWithOAuth` (initOAuth), which leaves for the provider's own page and finishes when the
 * page comes back with this component mounted. The embedded Solana wallet is made on sign-in with
 * no screen (`createOnLogin`, and `useCreateWallet` as the net). `showWalletUIs: false` turns the
 * vendor's approve window off for every signature, so the app's own Buy and Sell pop-ups are the
 * only confirmation a person sees. The vendor's login modal (`useLogin`) is no longer used.
 *
 * ★ NO KEY EVER. Export opens the vendor's own window (`useExportWallet`), which draws the key in a
 * frame on the vendor's domain — the one vendor screen left, on purpose; our code is handed nothing
 * and passes nothing on. The address is read from the user's linked accounts (the embedded wallet
 * is the one the vendor itself created).
 *
 * ★ THE POT IS A SECOND WALLET, NEVER THE FIRST. `createPot` makes the person's second provider
 * wallet and adds our server signer to it; the address written into the store is still the first
 * wallet (store.ts `providerWallets`), so Buy, Sell and Send never sign from the pot. The pot signs
 * on the phone only through `signTransactionWith`, by name, for a withdrawal.
 *
 * What breaks if changed carelessly: the error codes. A vendor error becomes one of the port's
 * closed words (store.ts `emailErrorOf`, `signInEnded`); passing the vendor's text through would
 * put a vendor string where the port promises none can go. And `showWalletUIs`: turned back on, a
 * second confirmation appears over our own pop-ups, and the earlier crash note below applies again.
 */

import { getIdentityToken, PrivyProvider, useIdentityToken, useLinkAccount, useLoginWithEmail, useLoginWithOAuth, usePrivy, useSigners } from '@privy-io/react-auth';
import { defaultSolanaRpcsPlugin, toSolanaWalletConnectors, useCreateWallet, useExportWallet, useSignTransaction, useWallets } from '@privy-io/react-auth/solana';
import { useEffect, useRef, type ReactNode } from 'react';

import { NotOwnWallet, providerWallets, type Bridge, type LinkedWalletFacts } from './store.ts';

/** The vendor's code for a person closing the sign-in themselves. */
const CLOSED_BY_PERSON = 'exited_auth_flow';
/** The vendor's codes for a person saying no on the provider's own page. */
const DENIED_BY_PERSON = new Set([CLOSED_BY_PERSON, 'oauth_user_denied']);
/** The provider's page each of our buttons leaves for. */
const PROVIDER = { x: 'twitter', google: 'google', apple: 'apple' } as const;
/** The provider's page came back to us: the address carries the vendor's state and code. */
const RETURNING = typeof window !== 'undefined' && /[?&]privy_oauth_(state|code)=/.test(window.location.search);
/** How long a returning sign-in may take to finish before the door says it did not. */
const RETURN_WAIT_MS = 20_000;

/* Made once: a new connectors object each render would restart the vendor's wallet discovery. */
const CONNECTORS = toSolanaWalletConnectors();

/*
 * ★ THE APPROVE WINDOW NEEDS A NETWORK CONNECTION, OR IT CRASHES THE WHOLE APP. The vendor's
 * approve screen asks for its chain's connection while it draws (to simulate the transaction and
 * show the fee and balance), and with none configured it throws "No RPC configuration found for
 * chain solana:mainnet" in the middle of rendering. Nothing catches that inside the vendor's window,
 * so React unmounts the app: the screen goes black and no approve window is ever seen. That was
 * Buy, Sell, quick buy and Create, all at once (2026-10-14). Trador hit the same thing and passes
 * its own connections (`solana.rpcs`, through its own /api/rpc); we have no browser-facing RPC, and
 * the approve window only reads, so this uses the vendor's own hosted connection for this app. The
 * trade service still sends every transaction; this connection never broadcasts anything of ours.
 * Made once: the vendor re-registers its plugins whenever the array changes.
 */
const PLUGINS = [defaultSolanaRpcsPlugin()];

export function EmbeddedWalletProvider({ appId, bridge, children }: { appId: string; bridge: Bridge; children: ReactNode }) {
  return (
    <PrivyProvider
      appId={appId}
      config={{
        /* Our own sign-in screens use these four; each must be switched on in the vendor's dashboard too. */
        loginMethods: ['email', 'google', 'twitter'],
        /* Made on sign-in with no screen; the vendor's approve window is off (see the header). */
        embeddedWallets: { solana: { createOnLogin: 'users-without-wallets' }, showWalletUIs: false },
        /* Outside wallets are joined for viewing only, through the vendor's own connect window. */
        externalWallets: { solana: { connectors: CONNECTORS } },
        plugins: PLUGINS,
        appearance: { theme: 'dark', accentColor: '#9945FF', walletChainType: 'solana-only', walletList: ['phantom', 'solflare', 'backpack', 'detected_solana_wallets'] },
      }}
    >
      <VendorBridge bridge={bridge} />
      {children}
    </PrivyProvider>
  );
}

function VendorBridge({ bridge }: { bridge: Bridge }) {
  const { ready, authenticated, user, logout, getAccessToken } = usePrivy();
  const ended = {
    onComplete: () => bridge.signInEnded('done'),
    onError: (code: unknown) => bridge.signInEnded(typeof code === 'string' && DENIED_BY_PERSON.has(code) ? 'closed' : 'error'),
  };
  const { initOAuth, state: oauth } = useLoginWithOAuth(ended);
  const { sendCode, loginWithCode } = useLoginWithEmail(ended);

  /* Back from the provider's page: connecting while the vendor finishes, never the door flashing,
     and an error if it never does. */
  const signedInNow = useRef(authenticated);
  signedInNow.current = authenticated;
  useEffect(() => {
    if (!RETURNING) return;
    bridge.signInPending();
    const t = setTimeout(() => {
      if (!signedInNow.current) bridge.signInEnded('error');
    }, RETURN_WAIT_MS);
    return () => clearTimeout(t);
  }, [bridge]);
  /* Finished: the vendor's state and code are taken off the address, so a reload is not a second return. */
  useEffect(() => {
    if (!RETURNING || !(authenticated || oauth.status === 'error')) return;
    const url = new URL(window.location.href);
    for (const k of [...url.searchParams.keys()]) if (k.startsWith('privy_oauth_')) url.searchParams.delete(k);
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [authenticated, oauth.status]);
  useEffect(() => {
    if (oauth.status === 'error') {
      const code = (oauth.error as { privyErrorCode?: unknown } | null)?.privyErrorCode;
      bridge.signInEnded(typeof code === 'string' && DENIED_BY_PERSON.has(code) ? 'closed' : 'error');
    }
  }, [oauth, bridge]);

  /* The embedded wallet: the Solana wallet the vendor created for this user. ★ Never the pot: a
     second wallet from the same seed is taken out first (store.ts `providerWallets`), and the
     fallback to the first connected wallet skips it too. */
  const own = providerWallets((user?.linkedAccounts ?? []) as readonly LinkedWalletFacts[]);
  const potsKey = own.pots.join(',');
  const { wallets, ready: walletsReady } = useWallets();
  const address = own.primary ?? (wallets.find((w) => !own.pots.includes(w.address))?.address ?? null);

  /*
   * ★ SIGNED IN WITH NO WALLET IS NOT A STATE TO WAIT IN. The vendor makes the wallet on sign-in,
   * but an account that signed in before Solana wallets were switched on, or whose creation
   * failed, comes back with none — and the store would say "connecting" for ever, the door stuck
   * on Loading. So it is made here, once; if that fails, the person is signed out and told sign-in
   * did not finish, and Join now is offered again.
   */
  const { createWallet } = useCreateWallet();
  const creating = useRef(false);
  useEffect(() => {
    if (!ready || !authenticated || !walletsReady || address !== null || creating.current) return;
    creating.current = true;
    createWallet()
      .catch(async () => {
        await logout().catch(() => undefined);
        bridge.signInEnded('error');
      })
      .finally(() => {
        creating.current = false;
      });
  }, [ready, authenticated, walletsReady, address, createWallet, logout, bridge]);

  /* Signing: the vendor's Solana wallet for this address. Signs only; sending is the caller's. */
  const { signTransaction } = useSignTransaction();
  const { exportWallet } = useExportWallet();
  const { identityToken } = useIdentityToken();
  const { linkWallet } = useLinkAccount({
    onSuccess: () => bridge.linkEnded('linked'),
    onError: (code: unknown) => bridge.linkEnded(code === CLOSED_BY_PERSON ? 'closed' : 'error'),
  });
  /* Outside Solana wallets joined to this account: addresses only, for viewing. */
  const linked = (user?.linkedAccounts ?? []).flatMap((a) =>
    a.type === 'wallet' && 'chainType' in a && a.chainType === 'solana' && 'walletClientType' in a && a.walletClientType !== 'privy' && 'address' in a && typeof a.address === 'string' ? [a.address] : [],
  );
  const linkedKey = linked.join(',');
  const signer = wallets.find((w) => w.address === address) ?? null;
  const { addSigners } = useSigners();
  /* One pot made at a time: a second tap while the first is under way waits for the same wallet. */
  const makingPot = useRef<Promise<string> | null>(null);

  useEffect(() => {
    bridge.actions({
      /* Leaves for the provider's own page; nothing is drawn by the vendor. With no method named
         (a Sign in button inside the app), X, as the door offered first before sign-up. */
      signIn: (via) => {
        initOAuth({ provider: PROVIDER[via ?? 'x'] }).catch(() => bridge.signInEnded('error'));
      },
      sendEmailCode: (email) => sendCode({ email }),
      loginWithEmailCode: (code) => loginWithCode({ code }),
      signOut: () => logout(),
      showExport: () => (address === null ? Promise.reject(new Error('no embedded wallet')) : exportWallet({ address })),
      linkWallet: () => linkWallet({ walletChainType: 'solana-only' }),
      signTransaction: async (payload) => {
        if (signer === null) throw new Error('no embedded wallet to sign with');
        const { signedTransaction } = await signTransaction({ transaction: payload, wallet: signer, chain: 'solana:mainnet' });
        return signedTransaction;
      },
      /*
       * ★ THE POT: the person's second wallet, made with no screen, and our server signer added to
       * it under the limits named by `limitsId`. Made once: a person who already has a second
       * wallet gets that one back (its signer added again only if adding it now works; the server
       * checks the signer is there before it takes the address). The vendor's answer is read for
       * the address and nothing else.
       */
      createPot: (grant) => {
        makingPot.current ??= (async () => {
          const held = potsKey === '' ? null : (potsKey.split(',')[0] ?? null);
          const pot = held ?? (await createWallet({ createAdditional: true })).wallet.address;
          if (pot === address) throw new Error('the new wallet is the first one');
          const adding = addSigners({ address: pot, signers: [{ signerId: grant.signerId, policyIds: [grant.limitsId] }] });
          /* A wallet made before may carry the signer already, and the vendor refuses a second copy. */
          if (held === null) await adding;
          else await adding.catch(() => undefined);
          return pot;
        })().finally(() => {
          makingPot.current = null;
        });
        return makingPot.current;
      },
      /* Only one of this person's own provider wallets signs here: an outside wallet never does. */
      signTransactionWith: async (from, payload) => {
        const mine = from === address || potsKey.split(',').includes(from);
        const wallet = mine ? wallets.find((w) => w.address === from) : undefined;
        if (wallet === undefined) throw new NotOwnWallet();
        const { signedTransaction } = await signTransaction({ transaction: payload, wallet, chain: 'solana:mainnet' });
        return signedTransaction;
      },
      /* Asking for the access token is what makes the vendor renew the session; the identity
         token is renewed with it and read after. Null from either means the session is gone. */
      renewToken: async () => ((await getAccessToken()) === null ? null : getIdentityToken()),
    });
    return () => bridge.actions(null);
  }, [bridge, initOAuth, sendCode, loginWithCode, logout, signer, signTransaction, exportWallet, linkWallet, address, getAccessToken, potsKey, wallets, createWallet, addSigners]);

  /* Who signed in, as the vendor reports it: the X account, or the Google account's name. An
     email address is never passed on — it is not a name, and nothing here needs it. */
  const x = user?.twitter;
  const name = x?.name ?? user?.google?.name ?? null;
  const handle = x?.username ?? null;
  const pictureUrl = x?.profilePictureUrl ?? null;
  /* Which sign-in this account has, in this order: only the kind is passed on, never the address. */
  const signedInWith = x != null ? 'x' : user?.google != null ? 'google' : user?.apple != null ? 'apple' : user?.email != null ? 'email' : null;

  useEffect(() => {
    bridge.snapshot({ ready, signedIn: authenticated, address, identity: { name, handle, pictureUrl, signedInWith }, token: identityToken, linked: linkedKey === '' ? [] : linkedKey.split(',') });
  }, [bridge, ready, authenticated, address, name, handle, pictureUrl, signedInWith, identityToken, linkedKey]);

  return null;
}
