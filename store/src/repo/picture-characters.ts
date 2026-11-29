/**
 * The character model's names for post pictures (0186 internal.picture_character): written by the runner's
 * picture step for the pictures it has just embedded, read by nothing yet.
 *
 * Its own repository because it is log-only and must stay cheap: one multi-row insert a pass, no read
 * before it (the picture step already knows which pictures it embedded), and nothing at all before 0186
 * is applied — the step then simply has no names.
 *
 * What breaks if changed carelessly: the conflict rule. A picture named twice by one model keeps its first
 * answer; a second model's answer is a second row, never an overwrite, so two trainings stay comparable.
 */

import type { Millis } from '@insidor/contracts';

import type { Db } from '../client.ts';
import { toTimestamp } from '../rows.ts';

export interface PictureCharacterRow {
  readonly itemId: string;
  readonly uri: string;
  readonly model: string;
  readonly name: string;
  readonly p: number;
  readonly second: string;
  readonly secondP: number;
}

export class PgPictureCharacterRepo {
  readonly #db: Db;
  #migrated: Promise<boolean> | null = null;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Whether 0186 is applied, asked once. */
  async migrated(): Promise<boolean> {
    this.#migrated ??= this.#db
      .query<{ ok: boolean }>(`select to_regclass('internal.picture_character') is not null as ok`)
      .then((r) => r[0]?.ok === true);
    return this.#migrated;
  }

  /** Every row in one statement; how many were new. Nothing is written before 0186. */
  async record(rows: readonly PictureCharacterRow[], at: Millis): Promise<number> {
    if (rows.length === 0 || !(await this.migrated())) return 0;
    const params: unknown[] = [];
    const values = rows.map((r) => {
      const n = params.length;
      params.push(r.itemId, r.uri, r.model, r.name, r.p, r.second, r.secondP, toTimestamp(at));
      return `($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, $${n + 5}, $${n + 6}, $${n + 7}, $${n + 8})`;
    });
    const out = await this.#db.query<{ item_id: string }>(
      `insert into internal.picture_character (item_id, uri, model, name, p, second, second_p, named_at)
       values ${values.join(', ')}
       on conflict (item_id, uri, model) do nothing
       returning item_id`,
      params,
    );
    return out.length;
  }
}
