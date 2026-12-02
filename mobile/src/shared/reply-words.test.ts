/**
 * A reply's card on the phone, shaped on the owner's "Not a meme" taps of 2 Dec 2026: the decoder reads
 * the post above and the accounts answered, never refusing the card for another account's post; the words
 * lose only the handles at their head that the server named; and "Replying to" names whom X would.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { decodeRisingPost } from './api/decode.ts';
import type { PostReply } from './api/wire/rising.ts';
import { replyFace, replyingTo, replyWords } from './reply-words.ts';

const POST = {
  id: 'x:2128142545326944482', sourceLabel: 'X', authorLabel: '@pinfushaku', permalink: 'https://x.com/pinfushaku/status/2128142545326944482',
  excerpt: '@ngnchiikawa まぁそういうこともあるわな', thumbUrl: null, postedAt: { at: 1_000 }, reach: { v: 6_200 }, readAt: { at: 2_000 },
  spark: { points: [], windowMs: 1_800_000 }, storyId: null, coins: null,
};

const ABOVE = {
  id: 'x:2128142252660904086', authorLabel: '@ngnchiikawa', authorName: 'ちいかわ', authorPictureUrl: 'https://pbs.twimg.com/profile_images/1/c_400x400.jpg', authorPictureFile: null,
  permalink: 'https://x.com/ngnchiikawa/status/2128142252660904086', excerpt: '🎀', thumbUrl: 'https://pbs.twimg.com/media/chiikawa.jpg', thumbIsVideo: false,
  postedAt: { at: 900 }, thumbSize: { width: 1200, height: 900 },
};

const TO = { label: '@ngnchiikawa', authorPictureUrl: null, authorPictureFile: null };

test('★ the post above and whom it answers decode, the picture\'s size with them', () => {
  const post = decodeRisingPost({ ...POST, reply: { to: [TO], above: ABOVE, aboveIs: 'parent' } });
  assert.equal(post.reply?.aboveIs, 'parent');
  assert.equal(post.reply?.above?.excerpt, '🎀');
  assert.deepEqual(post.reply?.above?.thumbSize, { width: 1200, height: 900 });
  assert.equal(post.reply?.above?.authorPictureUrl, ABOVE.authorPictureUrl);
  assert.deepEqual(post.reply?.to, [TO]);
});

test('★ a card from before the field, or with an unreadable reply, shows as it always did', () => {
  assert.equal(decodeRisingPost(POST).reply, undefined, 'a card kept on the phone from before has none');
  assert.equal(decodeRisingPost({ ...POST, reply: null }).reply, undefined);
  assert.equal(decodeRisingPost({ ...POST, reply: 'yes' }).reply, undefined);
  /* An unreadable post above goes with its `aboveIs`; the accounts stay. */
  const broken = decodeRisingPost({ ...POST, reply: { to: [TO], above: { id: 'x:4' }, aboveIs: 'parent' } });
  assert.deepEqual(broken.reply, { to: [TO] });
  /* An `aboveIs` this phone does not know draws no post above rather than guessing what it is. */
  assert.deepEqual(decodeRisingPost({ ...POST, reply: { to: [TO], above: ABOVE, aboveIs: 'sibling' } }).reply, { to: [TO] });
  /* An account that is not a handle is dropped; nothing left to say is no field. */
  assert.equal(decodeRisingPost({ ...POST, reply: { to: [{ label: 'ngnchiikawa' }, { label: '@트위터' }] } }).reply, undefined);
});

test('★ only the handles at the head that the server named come off the words', () => {
  const reply: PostReply = { to: [TO] };
  assert.equal(replyWords('@ngnchiikawa まぁそういうこともあるわな', reply), 'まぁそういうこともあるわな');
  assert.equal(replyWords('@NGNCHIIKAWA hi @ngnchiikawa', reply), 'hi @ngnchiikawa', 'a mention inside the words stays');
  assert.equal(replyWords('@someoneelse @ngnchiikawa hi', reply), '@someoneelse @ngnchiikawa hi', 'an account the server did not name stops the cut');
  assert.equal(replyWords('@ngnchiikawa', reply), '', 'nothing but its handles: no words, never an empty line drawn');
  assert.equal(replyWords('@ngnchiikawa hi', undefined), '@ngnchiikawa hi', 'not a reply: words as sent');
  const two: PostReply = { to: [{ ...TO, label: '@RockstarGames' }, { ...TO, label: '@thegameawards' }] };
  assert.equal(replyWords('@RockstarGames @thegameawards Voted 🫡', two), 'Voted 🫡');
});

test('★ "Replying to": the parent\'s own account is left to the post above; a thread\'s first post never stands in for it', () => {
  const above = decodeRisingPost({ ...POST, reply: { to: [TO], above: ABOVE, aboveIs: 'parent' } }).reply as PostReply;
  assert.equal(replyingTo(above), null, 'the post it answers is right above, joined to it');
  const unsure: PostReply = { ...above, aboveIs: 'unsure' };
  assert.deepEqual(replyingTo(unsure)?.named.map((t) => t.label), ['@ngnchiikawa'], 'the thread\'s first post is not called the parent');
  assert.deepEqual(replyingTo({ ...above, aboveIs: 'threadStart' })?.named.map((t) => t.label), ['@ngnchiikawa']);
  const many: PostReply = { to: ['@a', '@b', '@c', '@d'].map((label) => ({ ...TO, label })) };
  assert.deepEqual(replyingTo(many), { named: many.to.slice(0, 2), others: 2 });
  assert.equal(replyingTo(undefined), null);
  assert.equal(replyingTo({ to: [] }), null);
});

test('every account named has a face: its own, else the post above\'s when it is that post\'s account', () => {
  const reply = decodeRisingPost({ ...POST, reply: { to: [TO, { label: '@other', authorPictureUrl: 'https://p/o.jpg', authorPictureFile: null }], above: ABOVE, aboveIs: 'unsure' } }).reply as PostReply;
  const [chiikawa, other] = reply.to;
  assert.deepEqual(replyFace(chiikawa as never, reply), { file: null, url: ABOVE.authorPictureUrl });
  assert.deepEqual(replyFace(other as never, reply), { file: null, url: 'https://p/o.jpg' });
  assert.deepEqual(replyFace({ ...TO, label: '@nobody' }, reply), { file: null, url: null }, 'none held: the letter');
});
