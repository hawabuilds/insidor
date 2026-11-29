/**
 * A CALL THE VENDOR SAYS IT DID NOT CHARGE FOR: one typed error, and the one question the money path
 * asks of any failure — did this cost anything?
 *
 * WHY ITS OWN ERROR. Every other failure at a paid vendor's edge is booked at its estimate, because a
 * vendor bills on receipt and not on our ability to read the answer (the meter's own rule). That rule
 * is right while nothing says otherwise, and wrong when the answer itself says otherwise. On
 * 2026-11-22 the posts supplier answered about 1,150 searches with a 503 reading "You were not
 * charged"; each was booked at twenty posts, about $3.45 in twelve hours, and the paced searches
 * stood down for money nobody had been billed. The next morning its account ran dry: 754 refused
 * calls were booked at $1.90, and after the top-up no search was asked, and no post re-read, because
 * the day read as overspent.
 *
 * `NotCharged` IS a `VendorUnavailable`, so every caller that degrades on an outage keeps doing
 * exactly that. What it adds is permission, for the two places that need it: the meter books nothing
 * for it, and a caller may ask again without paying twice.
 *
 * ★ ONLY THE VENDOR'S OWN WORD MAKES ONE. A client builds it when the answer itself says no charge
 * was made, never from a status alone: a 503 that says nothing is billed like any other failure. A
 * billing refusal (`OutOfCredit`) is the other failure that cost nothing — an account that cannot pay
 * was not charged — and `costNothing` answers for both.
 *
 * What breaks if changed carelessly: widening `costNothing` to every outage. The ledger would then
 * read under the invoice on exactly the days a vendor is failing, and a cap that reads low is a cap
 * that does not stop.
 */

import { OutOfCredit } from './billing.ts';
import { VendorUnavailable } from './errors.ts';

/** The words every such failure's message carries, so a caller that kept only the message can still tell. */
export const NOT_CHARGED = 'not charged';

/** The vendor could not complete the call and said, in the answer, that it charged nothing for it. */
export class NotCharged extends VendorUnavailable {
  /** `note` is ours, never the vendor's body: what came back, in a few fixed words ("responded 503"). */
  constructor(vendor: string, endpoint: string, note: string, status?: number) {
    super(vendor, endpoint, `${note}, ${NOT_CHARGED}`, status);
    this.name = 'NotCharged';
  }
}

/** True when the vendor said this failed call was not charged. Such a call may be asked again for nothing. */
export function isNotCharged(error: unknown): error is NotCharged {
  return error instanceof NotCharged;
}

/**
 * True when a failed call cost nothing: the vendor said so, or it refused the call for billing.
 * Everything else, a timeout and a 500 included, was billed for all we know.
 */
export function costNothing(error: unknown): boolean {
  return error instanceof NotCharged || error instanceof OutOfCredit;
}
