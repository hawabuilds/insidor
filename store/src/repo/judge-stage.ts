/**
 * Which step of replacing the live judge with our own model For You is on (0201), read by the projector
 * and the runner each pass, and the nightly gate's record of every check and move.
 *
 * Its own file because three services read the same row and must read it the same way: a missing table
 * (before 0201) or a failed read is "shadow", never a guess at a step, so an outage can only ever take our
 * model's posts OFF For You.
 *
 * What breaks if changed carelessly: the failure answer. Returning the last stage seen, or a default
 * sample, on a failed read would put posts on For You that no step allowed.
 */

import type { Db } from '../client.ts';
import { missingTable } from './image-hash.ts';

export type JudgeStageName = 'shadow' | 'sample';

export interface JudgeStage {
  readonly stage: JudgeStageName;
  /** The memeable score a judge-"no" post needs in `sample`; null in `shadow`. */
  readonly bar: number | null;
  readonly sinceMs: number;
  readonly why: string;
}

export const SHADOW: JudgeStage = Object.freeze({ stage: 'shadow', bar: null, sinceMs: 0, why: 'no stage recorded' });

export class PgJudgeStageRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** The current step; shadow when the table is missing or the read fails. */
  async current(): Promise<JudgeStage> {
    try {
      const rows = await this.#db.query<{ stage: JudgeStageName; bar: number | null; since: Date | string; why: string }>(
        `select stage, bar, since, why from internal.judge_stage where id = 1`,
      );
      const r = rows[0];
      if (r === undefined) return SHADOW;
      return { stage: r.stage, bar: r.bar === null ? null : Number(r.bar), sinceMs: new Date(r.since).getTime(), why: r.why };
    } catch (e) {
      if (missingTable(e)) return SHADOW;
      console.warn(`judge stage not read; shadow this pass: ${e instanceof Error ? e.message : String(e)}`);
      return SHADOW;
    }
  }

  /** A nightly check: moves the row when `moved`, and always records the check with its facts. */
  async record(next: { readonly stage: JudgeStageName; readonly bar: number | null; readonly moved: boolean; readonly why: string; readonly facts: Record<string, unknown> }): Promise<void> {
    if (next.moved) {
      await this.#db.query(
        `insert into internal.judge_stage (id, stage, bar, since, why) values (1, $1, $2, now(), $3)
         on conflict (id) do update set stage = excluded.stage, bar = excluded.bar, since = excluded.since, why = excluded.why`,
        [next.stage, next.bar, next.why],
      );
    }
    await this.#db.query(
      `insert into internal.judge_stage_change (stage, bar, moved, why, facts) values ($1, $2, $3, $4, $5)`,
      [next.stage, next.bar, next.moved, next.why, JSON.stringify(next.facts)],
    );
  }

  /** Whether the gate already checked since `sinceMs` (once a night). */
  async checkedSince(sinceMs: number): Promise<boolean> {
    try {
      const rows = await this.#db.query<{ n: number }>(`select count(*)::int as n from internal.judge_stage_change where at >= $1`, [new Date(sinceMs).toISOString()]);
      return (rows[0]?.n ?? 0) > 0;
    } catch (e) {
      if (missingTable(e)) return true;
      throw e;
    }
  }
}
