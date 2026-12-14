/** ★ No coin or post score ever reaches alert text: every kind is fed facts poisoned with scores, and none comes out. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { ALERT_KINDS } from '@insidor/core';

import { alertText, cutWords, keyWakeText, possessive, span } from './text.ts';

const POISON = { score: 0.97, confidence: 0.88, memeScore: 91, heat: 7.5, probability: 0.61, rank: 'goat', who: '@hawa', excerpt: 'nice call', symbol: 'FERRY', multiple: 5, positionUsd: 1234.5, percent: 92.4, source: 'X', author: '@nordkyst_ferge', views: 41_000, title: 'Ferry horn goes viral' };
const FORBIDDEN = [/0\.97/, /0\.88/, /\b91\b/, /7\.5/, /0\.61/, /score/i, /confidence/i, /probab/i, /heat/i, /pump/i, /moon/i, /will\b/i];

test('★ every alert kind reads only its own facts: no score, probability or prediction gets through', () => {
  for (const kind of ALERT_KINDS) {
    const { title, body } = alertText(kind, POISON);
    for (const bad of FORBIDDEN) assert.ok(!bad.test(`${title} ${body}`), `${kind}: "${title} / ${body}" matched ${bad}`);
  }
});

test('the facts read as facts', () => {
  assert.deepEqual(alertText('holding_multiple', POISON), { title: '$FERRY is up 5x since you bought', body: 'Your position is worth $1.2K' });
  assert.deepEqual(alertText('graduating_soon', POISON), { title: '$FERRY is close to graduating', body: '92% of the way through its curve' });
  assert.deepEqual(alertText('rising_post', POISON), { title: 'New on FYP', body: '@nordkyst_ferge: nice call 41K views' });
  assert.deepEqual(alertText('rising_post', { source: 'X', author: '@a', views: 41_000 }), { title: 'Rising on X', body: 'A post by @a: 41K views' }, 'facts queued before the new wording read as before');
  assert.deepEqual(alertText('rank_up', { rank: 'analyst' }), { title: 'You reached Analyst', body: 'Holders liked your calls.' });
  assert.deepEqual(alertText('comment_useful', { count: 3, excerpt: 'FERRY has a horn now' }), { title: '3 people found your comment useful', body: 'FERRY has a horn now' });
  assert.deepEqual(alertText('post_coin', { symbol: 'FERRY', author: '@ferrycat', excerpt: 'the ferry cat' }), { title: '$FERRY is proven from a post you watch', body: 'A post by @ferrycat: the ferry cat' });
  assert.deepEqual(alertText('comment_useful', { count: 1 }), { title: 'Someone found your comment useful', body: 'A holder liked your comment.' });
  assert.deepEqual(alertText('rising_post', {}), { title: 'Rising on social', body: 'A post by someone is rising.' }, 'a missing fact is said plainly, never a zero');
});

test("a supplier warning names the role and the money, and says so plainly when a number is missing", () => {
  assert.deepEqual(alertText('supplier_warning', { role: 'judge', share: 0.8, spentUsd: 6.4, capUsd: 8 }), { title: 'Judge at 80% of its daily line', body: '$6.40 of $8.00 spent today (UTC).' });
  assert.deepEqual(alertText('supplier_warning', { role: 'short video', share: 0.95, spentUsd: 2.86, capUsd: 3 }), { title: 'Short video at 95% of its daily line', body: '$2.86 of $3.00 spent today (UTC).' });
  assert.deepEqual(alertText('supplier_account', { supplier: 'Anthropic', uses: 'the judge', reason: 'credit balance too low', state: 'refused' }), {
    title: 'Anthropic out of credit (the judge)',
    body: 'Anthropic refused a call for billing: credit balance too low. Top up its account; work using it is paused until then.',
  });
  assert.deepEqual(alertText('supplier_account', { supplier: 'Apify', uses: 'short videos', state: 'recovered' }), {
    title: 'Apify is answering again',
    body: 'Apify (short videos) accepted a call again; work using it has resumed.',
  });
  assert.deepEqual(alertText('supplier_account', {}).title, 'A supplier out of credit');
  assert.deepEqual(alertText('supplier_account', { supplier: 'ScrapeCreators', uses: 'TikTok re-reads', state: 'backup', backup: 'Apify', reason: 'HTTP 500', retryMinutes: 30 }), {
    title: 'ScrapeCreators failing: switched to Apify',
    body: 'ScrapeCreators (TikTok re-reads) failed: HTTP 500. That work now runs on Apify, and ScrapeCreators is tried again every 30 minutes.',
  });
  assert.equal(alertText('supplier_account', { supplier: 'ScrapeCreators', state: 'back', backup: 'Apify' }).title, 'Back on ScrapeCreators');
  assert.deepEqual(alertText('supplier_account', { supplier: 'ScrapeCreators', state: 'low', credits: 412, backup: 'Apify' }), {
    title: 'ScrapeCreators credits low',
    body: '412 credits left. Top up its account; when they run out, that work moves to Apify.',
  });
  assert.deepEqual(alertText('supplier_warning', {}), { title: 'A supplier at a warning share of its daily line', body: 'Its spend today reached that share of the line.' });
});

test("a re-tune summary says applied or kept, each test as passed-of-tested, and a dash for a test nobody could run", () => {
  assert.deepEqual(alertText('retune_summary', { applied: true, goldPassed: 30, goldN: 41, negativePassed: 1, negativeN: 90, missedPassed: 3, missedN: 4, taps: 5, missed: 2, names: 1, added: 6, removed: 2 }), {
    title: 'Judge examples updated',
    body: 'Hand gold 30/41, live non-memes 1/90, missed 3/4 passed. From 5 taps, 2 missed posts, 1 name calls; +6 −2 examples.',
  });
  assert.deepEqual(alertText('retune_summary', { applied: false, goldPassed: 20, goldN: 41, negativePassed: 0, negativeN: 90, missedPassed: 0, missedN: 0, taps: 1, missed: 0, names: 0, added: 1, removed: 0, why: 'gold 20/41 is under 65%' }), {
    title: 'Judge examples kept',
    body: 'Hand gold 20/41, live non-memes 0/90, missed – passed. From 1 taps, 0 missed posts, 0 name calls; +1 −0 examples. Kept the current examples: gold 20/41 is under 65%.',
  });
  assert.deepEqual(
    alertText('retune_summary', { applied: false, goldPassed: 30, goldN: 41, negativePassed: 1, negativeN: 90, missedPassed: 3, missedN: 4, autoPassed: 40, autoN: 77, regressions: 1, lostMissed: ['x:1'], taps: 1, missed: 0, names: 0, added: 1, removed: 0, why: "missed posts caught 3/4 are fewer than live's 4/4" }).body,
    "Hand gold 30/41, live non-memes 1/90, missed 3/4 passed. Auto gold 40/77 (not a gate). 1 missed post caught now is not caught by the new examples (x:1); counted, not a block. From 1 taps, 0 missed posts, 0 name calls; +1 −0 examples. Kept the current examples: missed posts caught 3/4 are fewer than live's 4/4.",
  );
  assert.match(
    alertText('retune_summary', { applied: true, regressions: 2, lostMissed: ['x:1', 'x:2'] }).body,
    /2 missed posts caught now are not caught by the new examples \(x:1, x:2\); counted, not a block\./,
    'an applied block still names the missed posts it lost',
  );
  assert.match(alertText('retune_summary', { applied: true, taps: 5, missed: 2, names: 1, coined: 20, added: 6, removed: 2 }).body, /From 5 taps, 2 missed posts, 1 name calls, 20 posts people coined; \+6 −2 examples\./);
  assert.equal(
    alertText('retune_summary', { applied: true, goldPassed: 58, goldN: 98, negativePassed: 70, negativeN: 422, missedPassed: 7, missedN: 13, cutoffRule: 'A', cutoff: 0.78, cutoffFrom: 0.7, liveGoldPassed: 58, liveGoldN: 98, liveNegativePassed: 77, liveNegativeN: 422, liveMissedPassed: 7, liveMissedN: 13, taps: 1, missed: 0, names: 0, added: 1, removed: 0 }).body,
    'Hand gold 58/98, live non-memes 70/422, missed 7/13 passed. Cutoff 0.78 (rule A; live bar 0.7). Live now: hand gold 58/98, live non-memes 77/422, missed 7/13. From 1 taps, 0 missed posts, 0 name calls; +1 −0 examples.',
  );
  assert.match(alertText('retune_summary', { applied: false, cutoffRule: 'refused', cutoffFrom: 0.7 }).body, /No cutoff from 0\.7 up gave less junk/);
  assert.match(alertText('retune_summary', { applied: true, missReasons: { never_found: 2, rejected: 1 } }).body, /Missed today: never found 2, rejected 1\.$/);
  assert.match(
    alertText('retune_summary', { applied: false, ownerLine: "owner's gate refused: untaught misses caught 1/6 (live 0/6), fixed test set 10/16 (live 10/16)", goldPassed: 1, goldN: 2 }).body,
    /^Owner's gate refused: untaught misses caught 1\/6 \(live 0\/6\), fixed test set 10\/16 \(live 10\/16\)\. Hand gold 1\/2/,
    "the owner's table comes first",
  );
});

test("a re-tune summary carries the order model's refit: each signal's weight, and each held-out group before and after", () => {
  const order = {
    orderApplied: false, orderWhy: 'held-out gold is put above a non-meme 65% of the time, against 77% with today\'s rules',
    orderSignals: [{ signal: 'looked_picture', weight: -2.13 }, { signal: 'judge_held_kind', weight: -1.49 }, { signal: 'picture', weight: 0.79 }],
    orderHandBefore: 3, orderHandAfter: 3, orderHandN: 3, orderNegBefore: 22, orderNegAfter: 22, orderNegN: 48, orderMissedBefore: 0, orderMissedAfter: 0, orderMissedN: 0,
  };
  assert.match(
    alertText('retune_summary', { applied: true, ...order }).body,
    / Order model kept \(held-out gold is put above a non-meme 65% of the time, against 77% with today's rules\)\. Signals: judged on picture -2\.13, held kind -1\.49, picture match \+0\.79\. Held out: hand gold 3→3\/3, non-memes 22→22\/48, missed –\.$/,
  );
  assert.match(alertText('retune_summary', { applied: true, orderApplied: true, orderSignals: [] }).body, /Order model updated\. Signals: –\./);
  assert.match(alertText('retune_summary', { applied: true, orderApplied: false, orderWhy: 'the order model could not be fitted: timeout' }).body, /Order model kept: the order model could not be fitted: timeout\.$/);
  assert.doesNotMatch(alertText('retune_summary', { applied: true }).body, /Order model/, 'no refit in the facts, no sentence');
  assert.match(
    alertText('retune_summary', { applied: true, coinMatchApplied: true, coinGoldN: 23, coinGoldProven: 7, coinGoldWrong: 0, coinGoldLikelyBefore: 0, coinGoldLikelyAfter: 1, coinLabelsN: 2, coinLabelsRightBefore: 1, coinLabelsRightAfter: 1, coinLabelsWrong: 0 }).body,
    /Coin matching refitted\. Held-out gold: 7\/23 proven, 0 wrong, likely 0→1\. Your coin labels: 1→1\/2 right, 0 wrong\.$/,
  );
  assert.match(alertText('retune_summary', { applied: true, coinMatchApplied: false, coinMatchWhy: 'the coin match could not be refitted: timeout' }).body, /Coin matching kept: the coin match could not be refitted: timeout\.$/);
  assert.doesNotMatch(alertText('retune_summary', { applied: true }).body, /Coin matching/, 'no coin refit in the facts, no sentence');
});

test('a re-tune summary counts the taps it tested as well as the ones it taught', () => {
  assert.match(alertText('retune_summary', { applied: false, taps: 58, tapsTested: 121, missed: 5, names: 0, added: 1, removed: 0 }).body, /From 58 taps \(121 more taps tested\), 5 missed posts/);
});

/* The owner's own examples (2026-10-14), word for word: the first line the title, the second the body. */
test("★ the owner's examples, exactly", () => {
  assert.deepEqual(alertText('rising_post', { author: '@rawsalerts', excerpt: 'Goliath at Six Flags closed after a man died yesterday', views: 751_000, gain: 38_000, gainMinutes: 5 }), {
    title: 'New on FYP',
    body: '@rawsalerts: Goliath at Six Flags closed after a man died… 751K views, +38K in 5m',
  });
  assert.deepEqual(alertText('fyp_coin', { symbol: 'GOLIATH', author: '@rawsalerts', launchedAfterMs: 33 * 60_000, mcUsd: 12_000 }), {
    title: 'Coin launched for this post',
    body: "$GOLIATH launched 33m after @rawsalerts' post. $12K MC. Tap to buy.",
  });
  assert.deepEqual(alertText('fyp_proven', { symbol: 'argon', author: '@OfficialLoganK', subject: 'Gemini 4 Argon', launchedAfterMs: 2 * 60_000, mcUsd: 4_100 }), {
    title: 'Coin links this post',
    body: "$argon links @OfficialLoganK's Gemini 4 Argon post. Launched 2m after. $4.1K MC.",
  });
  assert.deepEqual(alertText('watch_coin', { found: 'found', symbol: 'VOID', author: '@blackscats', excerpt: 'the void is falling', mcUsd: 86_000, change24h: 64.2 }), {
    title: 'Watchlist: coin found',
    body: '"the void is falling" (@blackscats) now has a coin: $VOID, $86K MC, up 64%.',
  });
  assert.deepEqual(alertText('watch_coin', { found: 'launched', symbol: 'FALCON', author: null, subject: 'SpaceX Falcon 9', ageMs: 60_000, mcUsd: 3_000 }), {
    title: 'Watchlist: coin launched',
    body: "$FALCON just launched for the SpaceX Falcon 9 post you're watching. 1m old, $3K MC.",
  });
  assert.deepEqual(alertText('story_post', { story: 'GTA 6', author: '@Rockstar', symbol: 'GTA', mcUsd: 410_000, mine: true }), {
    title: 'Coin for this story',
    body: 'GTA 6: new post from @Rockstar is on FYP. Your coin $GTA is $410K MC.',
  });
  assert.deepEqual(alertText('push_test', {}), { title: 'Test', body: 'Notifications are working.' });
  assert.deepEqual(alertText('push_test', { test: 'alarm' }).title, 'Test alert from Insidor — alarms are working', 'the alarm test says it is a test');
});

test('a fact we do not have is left out of the sentence, never a 0 or a dash; one $ only', () => {
  assert.deepEqual(alertText('rising_post', { author: '@a', excerpt: 'short words', views: null }), { title: 'New on FYP', body: '@a: short words' });
  assert.deepEqual(alertText('rising_post', { author: '@a', excerpt: 'short words', views: 9_000, gain: 0, gainMinutes: 5 }), { title: 'New on FYP', body: '@a: short words 9K views' });
  assert.deepEqual(alertText('fyp_coin', { symbol: '$$GOLIATH', author: '@rawsalerts', launchedAfterMs: null }), { title: 'Coin found for this post', body: "$GOLIATH has the name of @rawsalerts' post. Tap to buy." });
  assert.deepEqual(alertText('fyp_coin', { symbol: 'OLD', author: '@cat', launchedAfterMs: -3 * 3_600_000, mcUsd: 2_500_000 }), { title: 'Coin found for this post', body: "$OLD launched 3h before @cat's post. $2.5M MC. Tap to buy." });
  assert.deepEqual(alertText('fyp_proven', { symbol: 'X1', author: '@dog' }), { title: 'Coin links this post', body: "$X1 links @dog's post." });
  assert.deepEqual(alertText('fyp_proven', { symbol: 'AKITA', author: '@nikkei', bio: true, launchedAfterMs: 72 * 60_000 }), { title: 'Coin links this post', body: "@nikkei's bio names $AKITA. Launched 1h after." }, 'a profile proof is said as the profile, never as a link');
  assert.deepEqual(alertText('watch_coin', { found: 'launched', symbol: 'NEW', author: '@dogs' }), { title: 'Watchlist: coin launched', body: "$NEW just launched for @dogs' post you're watching." });
  assert.deepEqual(alertText('watch_coin', { found: 'found', symbol: 'V', author: '@b' }), { title: 'Watchlist: coin found', body: "@b's post now has a coin: $V." });
  assert.deepEqual(alertText('story_post', { author: '@R', symbol: 'GTA' }), { title: 'Coin for this story', body: 'New post from @R is on FYP. Its coin $GTA.' });
  for (const kind of ['rising_post', 'fyp_coin', 'fyp_proven', 'story_post', 'watch_coin', 'push_test'] as const) {
    const { title, body } = alertText(kind, { symbol: 'A', author: '@b', excerpt: 'c' });
    assert.ok(!/·|\$\$|\b0 views|–|NaN|undefined|null/.test(`${title} ${body}`), `${kind}: ${title} / ${body}`);
  }
});

test('the small rules: possessive, cut words, spans', () => {
  assert.equal(possessive('@rawsalerts'), "@rawsalerts'");
  assert.equal(possessive('@Rockstar'), "@Rockstar's");
  assert.equal(cutWords('FORTNITE IS COMING TO LINUX • Easy Anti-Cheat\'s Linux support couldn\'t protect games…', 50), 'FORTNITE IS COMING TO LINUX • Easy Anti-Cheat\'s…');
  assert.equal(cutWords('was already cut by the feed…', 50), 'was already cut by the feed…');
  assert.equal(cutWords('   ', 50), null);
  assert.equal(span(20_000), '1m');
  assert.equal(span(33 * 60_000), '33m');
  assert.equal(span(5 * 3_600_000), '5h');
  assert.equal(span(72 * 3_600_000), '3d');
});

test("a prepaid account in dollars: what is left and how long it lasts; topped up says so", () => {
  assert.deepEqual(alertText('supplier_account', { supplier: 'OpenRouter', uses: 'the open-model judge', state: 'low', usd: 3.25, lineUsd: 5, dailyUsd: 1.6 }), {
    title: 'OpenRouter credit low: $3.25 left',
    body: "OpenRouter (the open-model judge) has $3.25 left, about 2 days at the last day's spend of $1.60. Top up its account before it runs out.",
  });
  assert.equal(alertText('supplier_account', { supplier: 'OpenRouter', state: 'low', usd: 3.25, dailyUsd: 0 }).body, 'OpenRouter has $3.25 left. Top up its account before it runs out.');
  assert.deepEqual(alertText('supplier_account', { supplier: 'OpenRouter', uses: 'the open-model judge', state: 'topped', usd: 50 }), { title: 'OpenRouter credit topped up', body: 'OpenRouter (the open-model judge) has $50.00 left again.' });
  assert.equal(alertText('supplier_account', { supplier: 'X', state: 'low', credits: 40, backup: 'Y' }).title, 'X credits low', 'a credit count reads as before');
});

test('names down is said per post For You took; an older alert with counts only reads as it did', () => {
  assert.deepEqual(alertText('outage', { what: 'names', state: 'down', recent: 20, posts: 55, rate: 0.4, usualRate: 4.6, windowHours: 3 }), {
    title: 'Posts are not being named',
    body: '0.4 name guesses per post For You took in the last 3 hours (20 for 55 posts), against 4.6 usually. Coins are matched by name less, and alerts come later.',
  });
  assert.equal(
    alertText('outage', { what: 'names', state: 'down', recent: 106, usual: 217, windowHours: 3 }).body,
    '106 name guesses in the last 3 hours, against 217 in the same hours the day before. Coins are matched by name less, and alerts come later.',
  );
});

test('matching down is said as posts given a coin; an older alert without the unit reads as coin matches', () => {
  assert.deepEqual(alertText('outage', { what: 'matching', state: 'down', recent: 94, usual: 208, windowHours: 3, unit: 'posts' }), {
    title: 'Coins are not being matched to posts',
    body: '94 posts given a coin in the last 3 hours, against 208 in the same hours the day before. Fewer coins reach posts, and alerts come later.',
  });
  assert.match(alertText('outage', { what: 'matching', state: 'down', recent: 5494, usual: 13719, windowHours: 3 }).body, /^5494 coin matches in the last 3 hours/);
});

test("a language's finds down, or every language's, said as counts against the day before; back says when it fell", () => {
  assert.deepEqual(alertText('outage', { what: 'lang', state: 'down', source: 'X', lang: 'en', language: 'English', finds: 310, baselineFinds: 1034, windowHours: 3, sinceAt: '2026-10-17T00:50:00.000Z' }), {
    title: 'X English finds down 70%',
    body: '310 English posts found by the X searches in the last 3 hours, against 1034 in the same hours the day before.',
  });
  assert.equal(alertText('outage', { what: 'lang', state: 'down', source: 'TikTok', lang: null, language: null, finds: 85, baselineFinds: 320, windowHours: 3 }).title, 'TikTok finds down 73%');
  assert.deepEqual(alertText('outage', { what: 'lang', state: 'back', source: 'X', lang: 'en', language: 'English', finds: 600, baselineFinds: 1034, windowHours: 3, sinceAt: '2026-10-17T00:50:00.000Z' }), {
    title: 'X English finds are back',
    body: '600 found in the last 3 hours, against 1034 the day before the drop (down since 00:50 UTC).',
  });
});

test('the disk alerts say the size against the inferred disk; the bill says its parts and that compute is assumed', () => {
  assert.deepEqual(alertText('outage', { what: 'disk', state: 'over', dbGb: 6.5, provisionedGb: 8, percent: 81, gbPerDay: 0.12, growAtPercent: 90 }), {
    title: 'The database is 81% of its 8 GB disk',
    body: '6.5 GB used, growing 0.12 GB a day. The host grows the disk at 90% full; the log files are not counted here, so the disk is fuller than this.',
  });
  assert.equal(alertText('outage', { what: 'disk', state: 'grew', fromGb: 8, toGb: 12, dbGb: 7.3 }).title, 'The database disk has probably grown to 12 GB');
  assert.deepEqual(alertText('outage', { what: 'bill', projectedUsd: 75, overUsd: 40, planUsd: 25, computeUsd: 50, computeConfirmed: false, diskUsd: 0, storageUsd: null }), {
    title: 'Database bill heading for $75.00 this month',
    body: 'Over your $40 line. Plan $25.00, compute $50.00 (assumed, please confirm), disk $0.00, files unknown. Egress is not counted.',
  });
  assert.deepEqual(alertText('outage', { what: 'transfer', projectedGb: 212.4, includedGb: 250, percent: 85, gbPerDay: 6.1 }), {
    title: 'Database transfer heading for about 212.4 GB this month',
    body: "That is 85% of the plan's 250 GB, at about 6.1 GB a day now. The host restricts the project when it runs out and the spend cap is on. Estimated from the rows read, not the host's own count.",
  });
});

test('the judge cost alert says the hour\'s cost a call against the median, from the ledger', () => {
  assert.deepEqual(alertText('outage', { what: 'judge-cost', perCallUsd: 0.0096, medianUsd: 0.0013, ratio: 7.3, factor: 2, calls: 119, usd: 1.14, windowMinutes: 60, baselineDays: 7 }), {
    title: 'The judge costs 7.3× its usual per call',
    body: '$0.0096 a call over the last 60 minutes (119 calls, $1.14), against a median of $0.0013 over the 7 days before. A call that got no reply is booked at its estimate.',
  });
});

test('★ the notification design in its own words (2026-10-18)', () => {
  assert.deepEqual(alertText('starred_speed', { title: 'Pancake the cat', newPosts: 6, viewsGained: 2_100_000 }), { title: 'Pancake the cat is taking off', body: '6 new posts, +2.1M views in the last hour' });
  assert.deepEqual(alertText('blowing_up', { what: 'post', author: '@rawsalerts', excerpt: 'Goliath at Six Flags closed', views: 1_200_000, gain: 240_000, gainMinutes: 30, noCoin: true }), { title: 'Rising fast, no coin yet', body: '@rawsalerts: Goliath at Six Flags closed 1.2M views, +240K in 30m' });
  assert.equal(alertText('blowing_up', { what: 'post', author: '@a', excerpt: 'x', views: 10, symbol: 'GOL', mcUsd: 12_000, noCoin: false }).body, '@a: x 10 views $GOL $12K MC.');
  assert.deepEqual(alertText('follow', { grouped: true, count: 5, who: '@e', others: ['@d', '@c'] }), { title: '5 new followers', body: '@e, @d, @c and 2 others followed you' });
  assert.deepEqual(alertText('follow', { grouped: true, count: 1, who: '@e' }), { title: 'New follower', body: '@e followed you' });
  assert.deepEqual(alertText('comment_useful', { grouped: true, count: 12, comments: 3 }), { title: '12 people liked your comments', body: 'On 3 of your comments.' });
  assert.equal(alertText('holding_down', { symbol: 'GOL', downPercent: 52.4, positionUsd: 48 }).title, '$GOL is down 52% since you bought');
  assert.deepEqual(alertText('creator_buyers', { symbol: 'PAN', buyers: 1 }), { title: '$PAN has its first buyer', body: 'A wallet bought the coin you made.' });
  assert.equal(alertText('starred_big_account', { author: '@elonmusk', title: 'Pancake', followers: 220_000_000, excerpt: 'lol' }).body, '220M followers: lol');
});

test('★ a saved post\'s two pushes (2026-10-24): launched from it, then the one running if another', () => {
  assert.deepEqual(alertText('watched_first_coin', { saved: 'launched', symbol: 'KURIBO', excerpt: 'インスタ最高の瞬間', author: '@AOYAN_xD', mcUsd: null }), { title: '$KURIBO launched from a post you saved', body: '"インスタ最高の瞬間" (@AOYAN_xD).' });
  assert.deepEqual(alertText('watched_first_coin', { saved: 'running', symbol: 'KURIBO', excerpt: 'インスタ最高の瞬間', author: '@AOYAN_xD', mcUsd: 206_800 }), { title: '$KURIBO is the one running for a post you saved', body: '"インスタ最高の瞬間" (@AOYAN_xD). $206.8K MC.' });
});

test("★ a key person's post and a running coin: who posted, the coin, its market — facts only", () => {
  const t = alertText('coin_launched', { keyPerson: true, symbol: 'JENSEN', author: '@rajgokal', excerpt: 'if you’re in high fashion and you make a white leather bomber, you should have exactly one focus right now', mcUsd: 170_000, volume1hUsd: 1_900_000 });
  assert.equal(t.title, '@rajgokal just posted, and $JENSEN is running');
  assert.match(t.body, /^"if you’re in high fashion.*"\. \$170K cap, \$1\.9M traded in the last hour\.$/);
  assert.deepEqual(alertText('coin_launched', { keyPerson: true, symbol: 'JENSEN', author: '@rajgokal', mcUsd: null, volume1hUsd: null }), { title: '@rajgokal just posted, and $JENSEN is running', body: 'A new post.' }, 'no market read: left out, never a zero');
});

test("★ a coined post's maker posted the coin's address: who, the coin, its market — never that we call them its maker", () => {
  const t = alertText('coin_launched', { makerPost: true, symbol: 'Jellykit', author: '@AbhinavXJ', excerpt: 'Someone launched a coin on pumpfun for Jellykit and send the fees to me.', mcUsd: 52_000, volume1hUsd: 40_000 });
  assert.equal(t.title, "@AbhinavXJ posted $Jellykit's address");
  assert.equal(t.body, '"Someone launched a coin on pumpfun for Jellykit…". $52K cap, $40K traded in the last hour.');
  assert.deepEqual(alertText('coin_launched', { makerPost: true, symbol: 'PAW', author: '', mcUsd: null }), { title: "The poster posted $PAW's address", body: 'A new post.' }, 'no market read: left out, never a zero');
  assert.doesNotMatch(t.title + t.body, /maker|creator|endorse/i);
});

test('★ the one push says the coin, the post and its cap, and nothing of why', () => {
  assert.deepEqual(alertText('coin_launched', { symbol: 'FALCON', excerpt: 'Falcon 9 lands on the drone ship again tonight, the tenth time', author: '@SpaceX', mcUsd: 48_200 }), {
    title: '$FALCON launched for a post you may have seen',
    body: '"Falcon 9 lands on the drone ship again tonight…" (@SpaceX). $48.2K MC.',
  });
  assert.deepEqual(alertText('coin_launched', { symbol: '$KIM', author: '@rawsalerts', mcUsd: null }), { title: '$KIM launched for a post you may have seen', body: 'A post by @rawsalerts.' }, 'no words, no cap: left out, never a zero');
  assert.deepEqual(alertText('coin_launched', {}), { title: '$COIN launched for a post you may have seen', body: 'A post on For You.' });
});

test('★ the runner hand-over: "A new coin from @X\'s post is running", facts only', () => {
  assert.deepEqual(alertText('coin_launched', { runner: true, symbol: 'baldcat', excerpt: 'this cat doesnt even know how stupid it looks', author: '@catposter', mcUsd: 45_000 }), {
    title: "A new coin from @catposter's post is running: $baldcat, $45K cap",
    body: '"this cat doesnt even know how stupid it looks".',
  });
  assert.deepEqual(alertText('coin_launched', { runner: true, symbol: 'RUN', mcUsd: null }), { title: 'A new coin from a post on For You is running: $RUN', body: 'A post on For You.' }, 'no cap: left out, never a zero');
});

test('★ the early pick: "$TICKER from @X\'s post: $14K cap, 9 min old, 5× the other coins", facts only', () => {
  const facts = { what: 'early-pick', symbol: 'baldcat', excerpt: 'this cat doesnt even know how stupid it looks', author: '@queasy_f_bby', mcUsd: 14_275, ageMs: 528_000, rivals: 4, multiple: 9.49 };
  assert.deepEqual(alertText('outage', facts), {
    title: "$baldcat from @queasy_f_bby's post: $14.3K cap, 9 min old, 9× the other coins",
    body: '"this cat doesnt even know how stupid it looks".',
  });
  assert.deepEqual(alertText('coin_launched', { ...facts, what: undefined, early: true }), alertText('outage', facts), 'widened to everyone, the same words');
  assert.equal(alertText('outage', { ...facts, multiple: null }).title, "$baldcat from @queasy_f_bby's post: $14.3K cap, 9 min old, the other 4 coins flat");
  assert.equal(alertText('outage', { ...facts, rivals: 0, multiple: null, author: null, mcUsd: null }).title, '$baldcat from a post on For You: 9 min old, the only coin for it', 'no cap: left out, never a zero');
});

test('★ a launch from the post that started a narrative says so, in place of the normal first line, with the same body', () => {
  assert.deepEqual(alertText('coin_launched', { symbol: 'DOGZILLA', started: 'Dogzilla', excerpt: 'Dogzilla is coming for the city', author: '@trpost', mcUsd: 21_000 }), {
    title: '$DOGZILLA launched from the post that started Dogzilla',
    body: '"Dogzilla is coming for the city" (@trpost). $21K MC.',
  });
  assert.equal(
    alertText('coin_launched', { symbol: 'VEG', started: 'Vegeta is Algerian and the whole of France is arguing about it tonight' }).title,
    '$VEG launched from the post that started Vegeta is Algerian and the whole of…',
    'a long title is cut on a word',
  );
  for (const started of [undefined, null, '', '   ', 42]) {
    assert.equal(alertText('coin_launched', { symbol: 'KIM', started }).title, '$KIM launched for a post you may have seen', `no title (${String(started)}): the normal wording`);
  }
});

test('★ a PvP push names every coin of the post with its cap (the owner, 2026-10-26, $Marvin)', () => {
  const t = alertText('coin_launched', { symbol: 'Marvin', mcUsd: 132_000, author: '@cb_doge', excerpt: 'I don\'t ever give up.', pvp: [{ symbol: 'Marvin', mcUsd: 35_000 }] });
  assert.equal(t.title, "PvP on @cb_doge's post: 2 coins");
  assert.match(t.body, /^\$Marvin \$132K vs \$Marvin \$35K\. Tap to see both\.$/);
});

test('★ a held coin passed in a PvP says which coin passed it and both caps', () => {
  const t = alertText('holding_down', { pvp: true, symbol: 'Marvin', heldCapUsd: 58_000, rivalSymbol: 'Marvin', rivalCapUsd: 75_000 });
  assert.equal(t.title, 'PvP: the other $Marvin for this post just passed yours');
  assert.equal(t.body, '$Marvin $75K, yours $Marvin $58K.');
});

test('★ a PvP on a post already pushed: the new coin passed the first, both caps, tap to see both (31 Oct)', () => {
  const t = alertText('coin_launched', { pvpSwitch: true, symbol: 'KJI', mcUsd: 51_000, firstSymbol: 'KIJ', firstMcUsd: 12_000, author: '@cb_doge', excerpt: 'kim jong un just said this' });
  assert.equal(t.title, "PvP on @cb_doge's post: $KJI just passed $KIJ");
  assert.equal(t.body, '$KJI $51K, $KIJ $12K. Tap to see both.');
});

test('the nightly launch summary: counts, rates with their bases, "too few yet" for a rate with none, and that nothing changed', () => {
  const t = alertText('launch_intel', { launches: 477265, smart: 45, teams: 4323, rugPct: 31.2, rugN: 407, pushBefore: 86, pushAfter: null, pushN: 12, picksAsPicked: 46, picksWithRule: 52.5, picksN: 120 });
  assert.equal(t.title, 'Launch data: 477,265 launches, 45 smart wallets, 4,323 teams');
  assert.match(t.body, /Rug within an hour: 31\.2% of 407\./);
  assert.match(t.body, /86%, too few yet with a \$13k early line \(12 pushes\)/);
  assert.match(t.body, /Nothing changed; yours to decide\./);
  assert.doesNotMatch(t.body, /smart wallet early/);
  const h = alertText('launch_intel', { launches: 10, smart: 3, teams: 1, smartN: 120, smartWinPct: 4.2, baseWinPct: 1.1, rugPct: null, rugN: 0, pushBefore: null, pushAfter: null, pushN: 0, picksAsPicked: null, picksWithRule: null, picksN: 0 });
  assert.match(h.body, /^Last week, launches with a smart wallet early ran 4\.2% of 120, against 1\.1% of all \(list learned on the weeks before\)\. Rug/);
});

test('the nightly judge scoreboard: runners each caught, named, and a junk rate with the passes it stands on', () => {
  const t = alertText('judge_scoreboard', { days: 7, judgePasses: 8513, runnersJudged: 15, judgeRunners: 9, modelRunners: 7, judgeOnly: ['$GTAVI', '$ANT'], modelOnly: [], judgeNot: 283, judgeLabelled: 980, modelNot: 0, modelLabelled: 0, memes: 11, judgeMemes: 11, modelMemes: 8 });
  assert.equal(t.title, 'Our model vs the judge: runners 7 vs 9 of 15');
  assert.match(t.body, /only the judge caught: \$GTAVI, \$ANT\. Only the model: none\./i);
  assert.match(t.body, /judge 29% of 980, model no word yet\./);
  assert.match(t.body, /model 8 of 11\. Nothing changed\./);
});

test('★ the story surge and its PvP, as the owner reads them ($FIONA, 19 Nov)', () => {
  const surge = alertText('outage', {
    what: 'story-surge', story: 'FIONA', address: 'B34nX', ticker: 'FIONA', name: 'Fiona the Hippo', capUsd: 44_151, baselineUsd: 4_791, buys: 409,
    minuteAt: '2026-11-19T20:53:00.000Z', launchedAt: '2026-11-17T18:58:06.000Z', posts: 7,
    rivals: [{ address: 'B7nc', ticker: 'Fiona', name: 'Hippowifhat', capUsd: 266_485 }],
  });
  assert.deepEqual(surge, {
    title: '$FIONA is surging: $44.2K',
    body: 'Fiona the Hippo went from $4.8K to $44.2K in one minute on 409 buys. 2 days old, on 7 posts about FIONA. PvP: $Fiona (Hippowifhat) $266.5K also being bought.',
  });
  const alone = alertText('outage', { what: 'story-surge', story: 'FOOD', ticker: 'FOOD', name: 'FOOD', capUsd: 2_276_000, baselineUsd: null, buys: 1839, posts: 6, rivals: [] });
  assert.equal(alone.body, 'FOOD went to $2.3M in one minute on 1839 buys. On 6 posts about FOOD. No other coin of the story is trading.');
  const pvp = alertText('outage', { what: 'story-pvp', story: 'FIONA', ticker: 'FIONA', name: 'Fiona the Hippo', capUsd: 169_038, passed: { ticker: 'Fiona', name: 'Hippowifhat', capUsd: 157_974 } });
  assert.deepEqual(pvp, { title: 'PvP on FIONA: $FIONA passed $Fiona', body: '$FIONA (Fiona the Hippo) $169K is now worth more than $Fiona (Hippowifhat) $158K.' });
});

test('★ a comeback names who posted again, the coin, and its cap now and when they posted', () => {
  const { title, body } = alertText('coin_launched', { comeback: true, symbol: 'LAURA', author: '@saylor', excerpt: 'Déjà FUD', mcUsd: 16_526, baselineUsd: 6_410 });
  assert.equal(title, '@saylor posted again, and $LAURA is moving');
  assert.equal(body, '"Déjà FUD". $16.5K cap, $6.4K when they posted.');
  assert.equal(alertText('coin_launched', { comeback: true, symbol: 'LAURA' }).body, 'A new post.', 'a missing fact is left out, never a 0');
});

test('★ the owner\'s key wake names every key post and picks none ($GROKIA 12 Dec)', () => {
  const t = keyWakeText({
    what: 'key-wake', ticker: 'Grokia', capUsd: 27_005, baselineUsd: 11_343, buys: 82,
    posts: [
      { by: '@jessepollak', kind: 'post', text: 'man I love building with agents', minutesBefore: 0.8 },
      { by: '@elonmusk', kind: 'repost', text: 'six models got in a room and wrote a song about the others', minutesBefore: 0.7 },
    ],
  });
  assert.equal(t.title, "$Grokia woke after @jessepollak's post (+1 more): $11.3K → $27K on 82 buys in a minute");
  assert.match(t.body, /@elonmusk repost, 0\.7 min before: "six models got in a room/);
});

test('★ v324 news push: who posted, the coin, its cap and the post\'s views — facts only', () => {
  const { title, body } = alertText('coin_launched', { newsPost: true, symbol: 'BROK', author: '@news', excerpt: 'JUST IN: Brok', mcUsd: 49_000, views: 47_000 });
  assert.equal(title, '@news posted about $BROK');
  assert.match(body, /^"JUST IN: Brok"\. \$49K cap, 47K views\.$/);
  assert.equal(alertText('coin_launched', { newsPost: true, symbol: 'BROK' }).body, 'A new post.', 'a missing fact is left out, never a 0');
});
