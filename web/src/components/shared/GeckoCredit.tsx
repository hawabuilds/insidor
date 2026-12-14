import { GECKO_CREDIT, GECKO_CREDIT_URL } from '@/data/live'

/*
 * "Data by Coingecko API", under every block that shows CoinGecko's data and nowhere else (the Long Tail
 * hackathon's attribution rule, 2026-12-14; the owner's mockup draws it as one small grey line with the credit
 * a shade brighter). One component so the words, the link and the look are the same on the Safety list, the Top
 * traders tab and the chart.
 *
 * What breaks if changed carelessly: the wording is CoinGecko's own and the hackathon checks it; reword it and
 * the attribution no longer counts. Showing it under a block CoinGecko did not draw claims their data where it
 * is not, which is as wrong as leaving it off.
 */
/** `lead` goes before the credit ("Live price" while the chart's price streams from CoinGecko); `note` after it. */
export function GeckoCredit({ lead, note, className = '' }: { lead?: string; note?: string; className?: string }) {
  return (
    <p className={`text-10 leading-3 text-fg-5 ${className}`}>
      {lead && <>{lead} · </>}
      <a href={GECKO_CREDIT_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-fg-3 transition-colors hover:text-fg">
        {GECKO_CREDIT}
      </a>
      {note && <> · {note}</>}
    </p>
  )
}
