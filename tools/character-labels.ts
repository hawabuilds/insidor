/**
 * `node --env-file=.env.local --experimental-strip-types tools/character-labels.ts [--model google/gemini-3.8-flash] [--out <file>]`
 *
 * OUR CHARACTER MODEL'S TRAINING LABELS, EXPORTED. From policy.v269 the same-character question is answered by
 * Gemini 3.8 Flash, and every answer is stored with both pictures in internal.image_pair_check (the narratives
 * pass's join and its coin check alike). Those answers are the labels our own character model learns from
 * — the live question's and the nightly lesson's (tools/character-teach.ts, `teach:`) alike — (~/insidor-train/comparer.py, scored on the 120 eye-checked pairs it never trains on) until it answers as
 * well and takes over the question. This writes them as JSON lines: {a, b, answer, at}, yes and no only.
 *
 * Why its own tool: the training runs on the owner's Mac, which never connects to the database; this is the
 * one read that hands it the labels. Free: our own table only. Read-only.
 *
 * What breaks if changed carelessly: the model filter. The prompt id carries the model (questions.ts), and
 * answers from Nemotron (before v269) are about 80% right: mixed in, they teach our model Nemotron's mistakes.
 */

import { writeFileSync } from 'node:fs';
import process from 'node:process';

import { createPool, DB_ROLE } from '../store/src/index.ts';

const arg = (name: string, d: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : d;
};
const MODEL = arg('model', 'google/gemini-3.8-flash');
const OUT = arg('out', 'character-labels.jsonl');

const pool = createPool(DB_ROLE.internal, { applicationName: 'character-labels' });
try {
  const rows = (await pool.query(
    `select uri_a, uri_b, answer, checked_at from internal.image_pair_check
      where (starts_with(prompt_id, 'same-character@') or starts_with(prompt_id, 'teach:same-character@')) and right(prompt_id, $1) = $2 and answer in ('yes', 'no')
      order by checked_at`,
    [MODEL.length + 1, `:${MODEL}`],
  )).rows as { uri_a: string; uri_b: string; answer: string; checked_at: Date }[];
  writeFileSync(OUT, rows.map((r) => JSON.stringify({ a: r.uri_a, b: r.uri_b, answer: r.answer, at: r.checked_at.toISOString() })).join('\n') + (rows.length > 0 ? '\n' : ''));
  const yes = rows.filter((r) => r.answer === 'yes').length;
  console.log(`${rows.length} labels from ${MODEL} (yes ${yes}, no ${rows.length - yes}) → ${OUT}`);
} finally {
  await pool.end();
}
