/**
 * Platform-wide booking mode.
 *
 * Request-to-Book is now fully built (host accepts → guest pays → confirmed, with an auto-expiry
 * sweep). It's enabled per LISTING KIND via REQUEST_APPROVAL_KINDS below. A kind in that set goes
 * through host approval before payment — the host confirms availability (protecting those who also
 * list on Airbnb etc. from double-booking) before the guest is ever charged, and declines cost
 * nothing. Every other kind stays instant (pay upfront).
 *
 * Currently: stays only. To extend it to car rentals (or activities), just add the kind here —
 * the whole accept → pay → confirm pipeline is already kind-agnostic.
 */
export const REQUEST_APPROVAL_KINDS: ReadonlySet<string> = new Set(["stay"]);

/** Whether this listing kind goes through host approval before payment. */
export function isRequestApprovalKind(kind: string): boolean {
  return REQUEST_APPROVAL_KINDS.has(kind);
}

/**
 * Whether a booking of this kind uses the instant (pay-upfront) flow. Request-approval kinds are
 * never instant; everything else is. Pass the listing kind ("stay", "car", "experience").
 */
export function isInstantBooking(kind: string): boolean {
  return !isRequestApprovalKind(kind);
}

/**
 * Kept so the host "new listing" forms still hide the per-listing booking-type selector and save a
 * stable bookingType — the live request/instant decision is made by kind via isInstantBooking().
 */
export const INSTANT_BOOK_ONLY = true;
