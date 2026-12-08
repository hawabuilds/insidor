/*
 * WHAT IS SWITCHED ON IN THIS BUILD, one word per feature, so a feature that is not out yet is
 * hidden everywhere at once and comes back with one change.
 *
 * Auto-buy: held back (the owner, 2026-12-08: "remove autobuy button for now, we will bring this
 * feature out end of year"). Every button, tab, settings section and landing picture of it checks
 * this; the form and the service calls stay in the code for when it is switched on.
 *
 * What breaks if changed carelessly: turning this on shows buttons whose form saves nothing yet
 * (features/auto-buy/AutoBuyForm.tsx only asks the alert service whether the member may).
 */
export const AUTO_BUY_OPEN: boolean = false
