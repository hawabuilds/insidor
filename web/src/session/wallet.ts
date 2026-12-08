/*
 * THE SIGNED-IN PERSON'S WALLET, AS THIS APP HOLDS IT.
 *
 * Sign-in here is the phone app's own package (the repository's wallet-embedded/): the same
 * provider, the same app id, so an account made on the phone signs in here as the same person
 * with the same wallet. This file makes the one wallet object the whole app reads; the
 * provider's SDK itself is loaded apart (WalletVendor.tsx), because it is most of the app's
 * weight and no public screen needs it to draw.
 *
 * ★ A SIGNED TRANSACTION LEAVES THIS BROWSER ONE WAY ONLY: the trade service's send call
 * (session/trade.ts `sendSigned`), given to the wallet as its `broadcast` exactly as the phone
 * app does in mobile/src/main.tsx. The wallet signs what it is handed and passes the signed
 * bytes there as base64; nothing else in the app can send. The only callers that ask for a
 * signature are in session/trade.ts, and they sign only a transaction the trade service built
 * and simulated.
 *
 * What breaks if changed carelessly: a second `embeddedWallet()` anywhere. Two objects mean the
 * screens read one and the sign-in writes the other, and everyone looks signed out for ever.
 */
import { embeddedWallet } from '@insidor/wallet-embedded/store.ts'
import { sendSigned, toBase64 } from './trade'

export const PRIVY_APP_ID = ((import.meta.env.VITE_PRIVY_APP_ID as string | undefined) ?? '').trim()
/** Read once, at build time: a build without the app id has no sign-in and says so. */
export const SIGN_IN_CONFIGURED = PRIVY_APP_ID !== ''

export const { wallet, bridge } = embeddedWallet({ broadcast: (signed) => sendSigned(toBase64(signed)) })
