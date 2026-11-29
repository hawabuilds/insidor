/**
 * `node --env-file=.env.local --experimental-strip-types tools/character-progress.ts <report.json>`
 *
 * OUR OWN CHARACTER MODEL'S WEEKLY RESULT, TO THE OWNER. The weekly retrain on the owner's Mac
 * (~/insidor-train/weekly.sh: tools/character-labels.ts, then comparer.py) writes run7/report.json; this
 * sends its numbers as one owner alert, so the progress toward replacing the stronger vision model on the
 * same-character question is in the app without anyone asking: precision on the 120 eye-checked pairs at
 * the cut-off that keeps every $hello pair, agreement with the stronger model on labels it never trained
 * on, the labels it learned from, and whether it passes the switch bar (95% and 95%).
 *
 * Why its own tool: the training runs where Python is allowed (the Mac, ml/train's rule), and only this
 * small read of its result touches the database. Writes one queued alert; nothing else.
 *
 * What breaks if changed carelessly: the alert kind. It is the judge scoreboard's, the one the owner's
 * alert settings already know; a new kind would need its own place in notify.
 */

import { readFileSync } from 'node:fs';
import process from 'node:process';

import { DEFAULT_POLICY as P } from '../contracts/src/policy.ts';
import { asDb, createPool, DB_ROLE, PgOwnerAlertRepo } from '../store/src/index.ts';

const file = process.argv[2];
if (file === undefined) throw new Error('usage: character-progress.ts <report.json>');
const r = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
const eye = (r['comparer (run5 features + head)'] as { all_hello?: string } | undefined)?.all_hello ?? 'unread';
const agree = r['teacher_agreement_held_back'];
const labels = r['labels'] as { teacher?: number; teacher_yes?: number } | undefined;
const passes = r['passes_switch_bar'] === true;
const subject = passes
  ? `Our character model passes the switch bar: ${eye} on the eye pairs, ${agree} agreement — ready to take the question over`
  : `Our character model this week: ${eye} on the eye pairs, ${agree} agreement with the stronger model, from ${labels?.teacher ?? '?'} labels (${labels?.teacher_yes ?? '?'} same); the bar is 95% and 95%`;
console.log(subject);

const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-character-progress', max: 1 } as never);
try {
  const alerts = new PgOwnerAlertRepo(asDb(pool));
  for (const userId of await alerts.ownerIds(P.owner.wallets)) {
    await alerts.queue(userId, { kind: 'judge_scoreboard', subject, rung: 1, href: '/#/alerts', facts: { day: new Date().toISOString().slice(0, 10), report: r } } as never);
  }
} finally {
  await pool.end();
}
