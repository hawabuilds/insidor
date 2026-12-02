/**
 * ★ A REPLY'S CARD CARRIES THE POST IT ANSWERS, FROM THE SOURCE'S OWN PAYLOAD TO THE CARD (0197, 0204).
 *
 * The owner's "Not a meme" taps of 2 Dec 2026 were on replies shown alone ("@pinfushaku @ngnchiikawa
 * まぁそういうこともあるわな"). The source names the post a reply answers and its account on every reply,
 * and the thread's first post: stored by the real item repo on the real schema (PGlite), read back by the
 * projector, and the account's face put on the post above by the read service.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Item, Millis } from '@insidor/contracts';
import { toAuthor, toItem } from '@insidor/platform-x/to-item.ts';
import { loadReplyContext, projectReply } from '@insidor/project/src/reply.ts';
import { projectQuote } from '@insidor/project/src/rising.ts';
import { withQuoteFaces } from '@insidor/read/src/quote-faces.ts';
import { PgAuthorRepo, PgItemRepo } from '@insidor/store';

import { migratedDb } from './db.ts';

const NOW = Date.now() as Millis;

const ROOT = {
  id: '2128142252660904086',
  text: '🎀 https://t.co/xWmtFr2Dgl',
  createdAt: 'Wed Dec 02 15:10:00 +0000 2026',
  author: { id: '1234', userName: 'ngnchiikawa', name: 'ちいかわ', profilePicture: 'https://pbs.twimg.com/profile_images/1/c_normal.jpg' },
  extendedEntities: { media: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/chiikawa.jpg', sizes: { large: { w: 1200, h: 900 } } }] },
  isReply: false,
  conversationId: '2128142252660904086',
};

const REPLY = {
  id: '2128142545326944482',
  text: '@ngnchiikawa まぁそういうこともあるわな',
  createdAt: 'Wed Dec 02 15:12:00 +0000 2026',
  author: { id: '77', userName: 'pinfushaku' },
  isReply: true,
  inReplyToId: '2128142252660904086',
  inReplyToUserId: '1234',
  conversationId: '2128142252660904086',
};

/* The adapter's phrases are folded into one hash by the runner before storing (arrivals.ts); not this test's subject. */
const read = (raw: unknown): Item => ({ ...toItem(raw, NOW), fingerprints: [] });

test('★ a reply is stored with the post it answers, and its card draws that post above it with its account\'s face', async () => {
  const db = await migratedDb();
  const authors = new PgAuthorRepo(db);
  for (const raw of [ROOT, REPLY]) {
    const a = toAuthor(raw, NOW);
    if (a !== null) await authors.upsert([a]);
  }
  await new PgItemRepo(db).upsert([read(ROOT), read(REPLY)]);

  const ctx = await loadReplyContext(db, ['x:2128142545326944482', 'x:2128142252660904086']);
  assert.deepEqual(ctx.links.get('x:2128142545326944482'), { threadOf: 'x:2128142252660904086', replyTo: 'x:2128142252660904086', replyToAuthor: 'x:1234' });
  assert.equal(ctx.links.has('x:2128142252660904086'), false, 'the thread\'s first post is no reply');

  const reply = projectReply({ itemId: 'x:2128142545326944482', body: REPLY.text, handle: 'pinfushaku' }, ctx, projectQuote);
  assert.equal(reply?.aboveIs, 'parent');
  assert.equal(reply?.above?.excerpt, '🎀');
  assert.equal(reply?.above?.thumbUrl, 'https://pbs.twimg.com/media/chiikawa.jpg');
  assert.deepEqual(reply?.above?.thumbSize, { width: 1200, height: 900 });
  assert.deepEqual(reply?.to, [{ label: '@ngnchiikawa', authorPictureUrl: 'https://pbs.twimg.com/profile_images/1/c_400x400.jpg', authorPictureFile: null }]);

  const [card] = await withQuoteFaces(db as never, [{ id: 'x:2128142545326944482', reply }]);
  assert.equal((card as unknown as { reply: { above: Record<string, unknown> } }).reply.above['authorPictureUrl'], 'https://pbs.twimg.com/profile_images/1/c_400x400.jpg');
});

test('a reply stored before the source\'s answer was kept reads its thread\'s first post as unsure; one under a reply we lack, as the thread\'s start', async () => {
  const db = await migratedDb();
  const root = toAuthor(ROOT, NOW);
  if (root !== null) await new PgAuthorRepo(db).upsert([root]);
  await new PgItemRepo(db).upsert([read(ROOT), read({ ...REPLY, inReplyToId: undefined, inReplyToUserId: undefined }), read({ ...REPLY, id: '3', inReplyToId: '2', inReplyToUserId: undefined })]);
  const ctx = await loadReplyContext(db, ['x:2128142545326944482', 'x:3']);
  assert.equal(projectReply({ itemId: 'x:2128142545326944482', body: REPLY.text, handle: 'pinfushaku' }, ctx, projectQuote)?.aboveIs, 'unsure');
  assert.equal(projectReply({ itemId: 'x:3', body: REPLY.text, handle: 'pinfushaku' }, ctx, projectQuote)?.aboveIs, 'threadStart');
});
