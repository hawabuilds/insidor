/*
 * The sign-in provider's part of the app, in a file of its own so the build can load it after
 * the first screen has drawn (main.tsx). It draws nothing: it restores a session, runs a
 * sign-in, and writes what it learns into the wallet object (session/wallet.ts).
 *
 * What breaks if changed carelessly: importing this file statically from anything the first
 * paint reaches puts the whole SDK back in front of the landing page.
 */
import { EmbeddedWalletProvider } from '@insidor/wallet-embedded/EmbeddedWallet.tsx'
import { PRIVY_APP_ID, bridge } from './wallet'

export default function WalletVendor() {
  return (
    <EmbeddedWalletProvider appId={PRIVY_APP_ID} bridge={bridge}>
      {null}
    </EmbeddedWalletProvider>
  )
}
