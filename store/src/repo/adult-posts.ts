/**
 * The adult list, as rows (0181): every post named ADULT by the runner's adult question or by the owner.
 *
 * Its own repository because its one writer (the runner's adult screen) and its readers (the projector
 * here; the read and push services through public.adult_post in their own SQL) must agree on one rule:
 * a post once marked stays marked. A later CLEAN answer is never written here, and nothing here deletes.
 *
 * What breaks if changed carelessly: `record` must stay `on conflict do nothing`. An update would let a
 * second, softer answer rewrite who marked the post, and the owner's own mark could be replaced by a
 * model's.
 */

import type { ItemId, Millis } from '@insidor/contracts';

import type { Db } from '../client.ts';

export class PgAdultPostRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Marks posts adult (0181): shown nowhere from then on. A post already marked keeps its first mark. */
  async record(rows: readonly { readonly itemId: ItemId; readonly judgeId: string; readonly promptId: string; readonly confidence: number; readonly at: Millis }[]): Promise<void> {
    if (rows.length === 0) return;
    await this.#db.query(
      `insert into internal.adult_post (item_id, judge_id, prompt_id, confidence, flagged_at)
       select r.item_id, r.judge_id, r.prompt_id, r.confidence, to_timestamp(r.at / 1000.0)
         from jsonb_to_recordset($1::jsonb) as r(item_id text, judge_id text, prompt_id text, confidence real, at double precision)
       on conflict (item_id) do nothing`,
      [JSON.stringify(rows.map((r) => ({ item_id: String(r.itemId), judge_id: r.judgeId, prompt_id: r.promptId, confidence: r.confidence, at: r.at })))],
    );
  }
}
