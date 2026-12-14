/*
 * AN ALERT'S MARKET CAP AS IT IS NOW, NOT AS IT WAS WHEN THE ALERT WAS WRITTEN (the owner, 2026-12-09:
 * "market cap should be displayed accurately inside alerts and everywhere on the app").
 *
 * The alert service writes a row's words once, with the coin's cap of that moment in them ("$3.6K MC.
 * Tap to buy.", "$13.6K cap, 8 min old"). The phone's push is right to say it so: it is read at once.
 * A row in the list is read hours later, and "$1.7K MC" for a coin long since dumped is a claim about
 * now that is false. So on screen the cap in a row's words is:
 *   - the coin's cap now, said "now", when the row is about one coin and its cap is current
 *     (store.ts: a live quote, dashed once it is older than the freshness bar);
 *   - otherwise the number written, said "at alert" — a fact about that moment, labelled as one.
 * A row naming two caps, or none, is left as written apart from that label.
 *
 * Apart from ActivityView.tsx so the rewording is one pure function with its own rules; the screen
 * only draws it.
 *
 * What breaks if changed carelessly: match a dollar amount that is not a cap ("$63.3K traded") and the
 * traded sum is replaced by a cap; drop the "at alert" label and an old number reads as current again.
 */
import { cap, usd } from '@/lib/format'

/** "$3.6K MC", "$13.6K cap": a dollar amount followed by the word for a market cap. */
const CAP = /\$[\d.,]+[KMB]?\s(MC|cap)\b/g

export function liveCapText(text: string, capNow: number | null): string {
  const found = text.match(CAP)
  if (found === null) return text
  if (found.length === 1 && capNow !== null && capNow > 0) return text.replace(CAP, (_m, word: string) => `${cap(capNow)} ${word} now`)
  return text.replace(CAP, (m) => `${m} at alert`)
}
