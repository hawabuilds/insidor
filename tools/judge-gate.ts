/**
 * `node --env-file=.env.local --experimental-strip-types tools/judge-gate.ts [due | run | print]`
 *
 * THE NIGHTLY GATE THAT MOVES OUR OWN JUDGE ALONG ITS STEPS (0201; the owner, 2026-11-28: "Do all the
 * stages … I want you to handle it all from now on"). Our judge model's own picks reach For You in the
 * `sample` step through the safety-net route, at a memeable-score bar (judge-cutoff.ts). The owner's ordinary
 * scrolling labels them like any For You post: seen and kept, or Not a meme. Each night this compares the
 * two judges on exactly that, over the posts first shown since the step began (at most the last 7 days, the
 * last day left out so a seen post has had its day to be called):
 *
 *   our model's picks   For You posts the live judge said no to, whose memeable score is at the bar
 *   the judge's passes  For You posts the live judge said yes to
 *
 * and moves the bar by the plan's rule (reports/model-judge-plan.md, "no higher than Nemotron's"):
 *
 *   (the rule and its numbers: tools/lib/judge-gate.ts)
 *   worse     `RAISE_MIN_SEEN` of its picks seen and their Not a meme rate more than `MARGIN` above the judge's:
 *             the bar goes up `STEP` (at most `TOP`); already at `TOP`, back to shadow. Checked every night, so junk is pulled fast
 *   as good   after 7 days on the step, `LOWER_MIN_SEEN` seen and a rate no higher than the judge's: the bar goes
 *             down `STEP` (more of its picks), never under the applied memeable fit's own bar, the score at which
 *             it passes as many posts as the live judge (0096). At that floor it is ready to decide alone
 *   else      unchanged, and the check is recorded with its numbers
 *
 * Every check is a row of internal.judge_stage_change with its facts; every move is also an owner alert.
 *
 *   due    what the projector's schedule asks every ten minutes: after 04:00 UTC, once a UTC day, `run`
 *   run    tonight's check now (writes)
 *   print  the numbers and what it would do (writes nothing)
 *
 * Free: our own tables only.
 *
 * What breaks if changed carelessly: the day left out. Counting posts shown in the last hours, nothing has
 * been seen or called yet, every rate reads 0, and the bar would step down on no evidence.
 */

import process from 'node:process';

import { DEFAULT_POLICY as P } from '../contracts/src/policy.ts';
import { asDb, createPool, DB_ROLE, PgJudgeStageRepo, PgOwnerAlertRepo } from '../store/src/index.ts';
import { decide, LOWER_AFTER_DAYS, type Side } from './lib/judge-gate.ts';

const MODE = process.argv[2] ?? 'print';
const DAY = 86_400_000;
const DUE_HOUR_UTC = 4;
const ALERT_KIND = 'judge_scoreboard';

const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-judge-gate', max: 1 } as never);
const db = asDb(pool);


/** Each judge's For You posts first shown in [from, to): how many, how many the owner saw, how many he called Not a meme. */
async function sides(fromMs: number, toMs: number, bar: number): Promise<{ readonly model: Side; readonly judge: Side }> {
  const rows = await db.query<{ side: string; shown: number; seen: number; nots: number }>(
    `with shown as (
       select f.item_id from public.feed_post f where f.feed_id = 'fyp' and f.first_shown_at >= $1 and f.first_shown_at < $2
     ), first as (
       select distinct on (j.item_id) j.item_id, j.coinable from internal.post_judgement j
        where j.item_id in (select item_id from shown) and j.prompt_id not like 'post-kind%'
        order by j.item_id, j.judged_at, j.id
     ), sided as (
       select s.item_id,
              case when fj.coinable then 'judge'
                   when exists (select 1 from internal.coin_model_score c where c.item_id = s.item_id and c.target = 'memeable' and c.probability >= $3) then 'model'
              end as side
         from shown s join first fj using (item_id)
     )
     select side, count(*)::int as shown,
            count(*) filter (where exists (select 1 from internal.owner_seen o where o.item_id = sided.item_id))::int as seen,
            count(*) filter (where exists (select 1 from internal.owner_feedback b where b.item_id = sided.item_id and b.subject_kind = 'post' and b.verdict = 'not'))::int as nots
       from sided where side is not null group by side`,
    [new Date(fromMs).toISOString(), new Date(toMs).toISOString(), bar],
  );
  const of = (side: string): Side => {
    const r = rows.find((x) => x.side === side);
    return { shown: r?.shown ?? 0, seen: r?.seen ?? 0, not: r?.nots ?? 0 };
  };
  return { model: of('model'), judge: of('judge') };
}

/** The applied memeable fit's own bar: where it passes as many posts as the live judge. */
async function floorBar(): Promise<number | null> {
  const rows = await db.query<{ threshold: number | null }>(
    `select threshold from internal.coin_model where target = 'memeable' and applied order by fitted_at desc limit 1`,
  );
  const t = rows[0]?.threshold;
  return t === undefined || t === null ? null : Number(t);
}

async function check(write: boolean): Promise<void> {
  const repo = new PgJudgeStageRepo(db);
  const stage = await repo.current();
  const now = Date.now();
  const from = Math.max(stage.sinceMs, now - LOWER_AFTER_DAYS * DAY);
  const to = now - DAY;
  const bar = stage.bar ?? 1;
  const { model, judge } = to > from ? await sides(from, to, bar) : { model: { shown: 0, seen: 0, not: 0 }, judge: { shown: 0, seen: 0, not: 0 } };
  const floor = await floorBar();
  const d = decide(stage, model, judge, floor, now);
  const facts = { from: new Date(from).toISOString(), to: new Date(to).toISOString(), bar: stage.bar, floor, model, judge, ready: d.ready };
  console.log(JSON.stringify({ ...d, facts }));
  if (!write) return;
  await repo.record({ stage: d.stage, bar: d.bar, moved: d.moved, why: d.why, facts });
  if (d.moved || d.ready) {
    const alerts = new PgOwnerAlertRepo(db);
    const subject = d.ready ? `Our judge is as good as the live judge at its own volume: ${d.why}` : `Our judge moved: ${d.why}`;
    for (const userId of await alerts.ownerIds(P.owner.wallets)) await alerts.queue(userId, { kind: ALERT_KIND, subject, rung: 1, href: '/#/alerts', facts: { day: new Date(now).toISOString().slice(0, 10), ...facts } } as never);
  }
}

async function main(): Promise<void> {
  try {
    if (MODE === 'due') {
      const now = new Date();
      if (now.getUTCHours() < DUE_HOUR_UTC) return;
      const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), DUE_HOUR_UTC);
      if (await new PgJudgeStageRepo(db).checkedSince(dayStart)) return;
      await check(true);
    } else await check(MODE === 'run');
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(`judge-gate failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
