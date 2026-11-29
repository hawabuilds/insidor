/**
 * THE HEALTH BARS: the owner's lines for what counts as broken, shared by the by-hand health check
 * (tools/health.ts) and the alarm that runs them around the clock (health-alarm.ts).
 *
 * ★ WHY ONE FILE, WITH NO IMPORTS. On 2026-10-29 picture storage was cut off at 01:00 UTC and every
 * coin logo, poster and post picture stopped loading; tools/health.ts had the right bar and nobody
 * ran it for 13 hours. The bar now runs every few minutes from the alert service — and if the two
 * copies of it drifted, the tool would call red what the alarm calls healthy, or the reverse. So
 * both import these. Nothing here imports anything, so the tool can load it from a plain script.
 *
 * What breaks if changed carelessly: a bar loosened to make a push go away. A bar moves only when
 * the owner says what normal is (the same rule as tools/health.ts).
 */

/** Coin-logo copies are judged over this window... */
export const LOGO_WINDOW_MS = 60 * 60_000;
/** ...and failing at more than this share is down (tools/health.ts, 2026-10-29). */
export const LOGO_FAIL_PCT = 50;
/**
 * ...out of at least this many copies. Not in the by-hand check, which a person reads: one failed
 * copy in a quiet hour is 100% and would page the owner at night for nothing.
 */
export const LOGO_MIN_COPIES = 5;
/** The Tape (the running coins strip) with fewer coins than this is down. */
export const TAPE_MIN_COINS = 1;
/** Posts judged are counted over this window... */
export const JUDGED_WINDOW_MS = 30 * 60_000;
/** ...and fewer than this is judging stopped (tools/health.ts's floor). */
export const JUDGED_MIN = 10;

/**
 * Picture storage, as the status a stored logo answered with. `null`: no stored logo to try, which
 * is no claim either way. `0`: no answer at all, which is as broken as a refusal.
 */
export const picturesBroken = (status: number | null): boolean => status !== null && status !== 200;

/** The share of the window's coin-logo copies that failed, 0 when there were none. */
export const logoFailPct = (failed: number, copies: number): number => (copies === 0 ? 0 : Math.round((100 * failed) / copies));

export const logosBroken = (failed: number, copies: number, minCopies = LOGO_MIN_COPIES): boolean =>
  copies >= minCopies && logoFailPct(failed, copies) > LOGO_FAIL_PCT;

/** `null`: the read service did not answer, so the strip is empty for the app too. */
export const tapeBroken = (coins: number | null): boolean => coins === null || coins < TAPE_MIN_COINS;

export const judgingBroken = (judged: number): boolean => judged < JUDGED_MIN;

/**
 * ★ YES POSTS READ AGAIN (2026-11-24). A post the judge says yes to joins For You only on a later
 * reading that shows it clearing the views bar, so it must be read again soon after it is found.
 * From at least 20 Nov the runner's re-read queue left most of them on their first reading for
 * hours (35–86% of the young yeses at each sample; the post behind $JIMMY, ~12x on 23 Nov, never
 * reached For You) while every bar above stayed green. Counted over the yeses posted 30 to 90
 * minutes ago that are not on For You (store 0192 internal.yes_unread).
 */
/** More than this share of them still on one reading is broken... */
export const YES_UNREAD_PCT = 25;
/** ...out of at least this many: a quiet hour's two or three say nothing either way. */
export const YES_UNREAD_MIN = 10;

export const yesUnreadPct = (oneReading: number, yeses: number): number => (yeses === 0 ? 0 : Math.round((100 * oneReading) / yeses));

export const rereadsBroken = (oneReading: number, yeses: number): boolean => yeses >= YES_UNREAD_MIN && yesUnreadPct(oneReading, yeses) > YES_UNREAD_PCT;

/**
 * ★ OUTPUT, NOT ONLY RUNNING (the owner, 2026-10-31: "this cant happen again with every change we
 * make or new upgrade"). On 30 Oct a picture change left the namer naming almost nothing; every bar
 * above stayed green because each watches whether a step runs. These watch what two steps PRODUCE —
 * name guesses and coin-to-post ties — over the last `FLOW_WINDOW_HOURS`, against the same hours one
 * and two days before (0155 internal.flow_counts). The larger of the two is the usual, so one bad
 * day does not become the new normal. Posts given a coin are judged so (ties until 19 Nov, 0180); name guesses are judged per
 * post For You took (`namesFallen` below).
 */
export const FLOW_WINDOW_HOURS = 3;
/** Under this share of the usual is fallen: 30 Oct was ~10% of the usual for names, ~40% for ties. */
export const FLOW_FALLEN_SHARE = 0.5;
/** A usual under this is too quiet to judge (a night hour), and says nothing either way. */
export const FLOW_MIN_USUAL = 30;

export type FlowStep = 'names' | 'matching';

/** The usual for a window: the larger of the same hours one and two days before. */
export const flowUsual = (dayBefore: number, twoDaysBefore: number): number => Math.max(dayBefore, twoDaysBefore);

export const flowFallen = (recent: number, usual: number): boolean => usual >= FLOW_MIN_USUAL && recent < FLOW_FALLEN_SHARE * usual;

/**
 * ★ NAMES ARE JUDGED PER POST FOR YOU TOOK, NOT AS A COUNT (the owner, 2026-11-14: "a lot of
 * notifications saying posts are not being named"). The namer names For You's posts and nothing else
 * (981 of the 1,003 posts it named over 12–14 Nov were on For You), so its count rises and falls
 * with For You: on the morning of 14 Nov For You took 7–11 posts an hour instead of 13–20, the count
 * fell under half, and the owner was told twice in half an hour that naming had stopped while every
 * post was being named at the usual ~4.6 guesses a post. Per post the rate held at 4.3–4.8 every day
 * from 27 Oct to 14 Nov except 30 Oct, the real outage, at 2.4 for the day. Replayed 28 Oct–14 Nov:
 * the count rule went down 28 times, this one 3 (30 Oct among them).
 *
 * The usual rate pools the same hours one and two days before (guesses over posts), so one quiet
 * window does not swing it. Fewer than `NAMES_MIN_POSTS` For You posts now or in the usual is too
 * few to judge, and says nothing either way: For You itself stopping is alarm.ts's `fyp`.
 */
export const NAMES_MIN_POSTS = 10;

/** Name guesses per For You post; null when there are too few posts to judge. */
export const namesPerPost = (guesses: number, posts: number): number | null => (posts < NAMES_MIN_POSTS ? null : guesses / posts);

export const namesFallen = (rate: number | null, usualRate: number | null): boolean => rate !== null && usualRate !== null && rate < FLOW_FALLEN_SHARE * usualRate;
