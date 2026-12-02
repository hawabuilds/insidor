/**
 * A reply's card: the post it answers above it, said which post that is, and who it answers. Shaped on
 * the owner's "Not a meme" taps of 2 Dec 2026 (@pinfushaku's "@ngnchiikawa まぁそういうこともあるわな" under
 * @ngnchiikawa's "🎀" picture) and on $JaoJiu's @grok reply, which answered a reply, not the zoo's post.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { QuotedRow } from './quoted.ts';
import { leadingHandles, projectReply, type ReplyContext } from './reply.ts';
import { projectQuote, projectRisingPost } from './rising.ts';

const ROOT: QuotedRow = {
  item_id: 'x:2128142252660904086',
  source: 'x',
  source_item_id: '2128142252660904086',
  body: '🎀 https://t.co/xWmtFr2Dgl',
  media: [{ kind: 'image', uri: 'https://pbs.twimg.com/media/chiikawa.jpg', width: 1200, height: 900, durationMs: null }],
  posted_at: '2026-12-02T15:10:00Z',
  handle: 'ngnchiikawa',
  display_name: 'ちいかわ',
};

const MIDDLE: QuotedRow = {
  item_id: 'x:2125479743613292653',
  source: 'x',
  source_item_id: '2125479743613292653',
  body: '@KhaokheowZoo what is her name?',
  media: [],
  posted_at: '2026-11-25T06:50:00Z',
  handle: 'bruceflips',
  display_name: 'Bruce',
};

const REPLY = { itemId: 'x:2128142545326944482', body: '@ngnchiikawa まぁそういうこともあるわな', handle: 'pinfushaku' };

const FACE = 'https://pbs.twimg.com/profile_images/1/chiikawa_400x400.jpg';

function ctx(o: Partial<ReplyContext> & { links: ReplyContext['links'] }): ReplyContext {
  return { posts: new Map([[ROOT.item_id, ROOT], [MIDDLE.item_id, MIDDLE]]), faces: new Map(), ...o };
}

test('the accounts a reply answers are the ones its words open with, in order, each once', () => {
  assert.deepEqual(leadingHandles('@RockstarGames @thegameawards Voted 🫡'), ['RockstarGames', 'thegameawards']);
  assert.deepEqual(leadingHandles('  @a @A @b_2 hi @later'), ['a', 'b_2'], 'a mention later in the words is talk, not who it answers');
  assert.deepEqual(leadingHandles('High-performing US open-weights model'), []);
  assert.deepEqual(leadingHandles('@트위터안하면이럼 ㅋㅋ'), [], 'not a handle the source allows');
  assert.deepEqual(leadingHandles('@ukhomeoffice'), ['ukhomeoffice']);
});

test('★ the source named the post it answers and we hold it: that post is drawn above, called the parent', () => {
  const reply = projectReply(REPLY, ctx({
    links: new Map([[REPLY.itemId, { threadOf: ROOT.item_id, replyTo: ROOT.item_id, replyToAuthor: 'x:1234' }]]),
    faces: new Map([['x:1234', { handle: 'ngnchiikawa', pictureUrl: FACE, pictureFile: null }]]),
  }), projectQuote);
  assert.deepEqual(reply, {
    to: [{ label: '@ngnchiikawa', authorPictureUrl: FACE, authorPictureFile: null }],
    above: {
      id: ROOT.item_id,
      authorLabel: '@ngnchiikawa',
      authorName: 'ちいかわ',
      permalink: 'https://x.com/ngnchiikawa/status/2128142252660904086',
      excerpt: '🎀',
      thumbUrl: 'https://pbs.twimg.com/media/chiikawa.jpg',
      thumbIsVideo: false,
      postedAt: { at: Date.parse('2026-12-02T15:10:00Z') },
      thumbSize: { width: 1200, height: 900 },
    },
    aboveIs: 'parent',
  });
});

test('★ a reply under a reply we do not hold: the thread\'s first post is drawn, called the thread\'s start, never the parent', () => {
  const grok = { itemId: 'x:2125479916686675995', body: '@bruceflips @KhaokheowZoo The zoo calls her เจ้าจิ๋ว', handle: 'grok' };
  const zoo: QuotedRow = { ...ROOT, item_id: 'x:2125478838293651888', source_item_id: '2125478838293651888', handle: 'KhaokheowZoo', body: 'first steps', media: [] };
  const reply = projectReply(grok, {
    links: new Map([[grok.itemId, { threadOf: zoo.item_id, replyTo: 'x:999', replyToAuthor: null }]]),
    posts: new Map([[zoo.item_id, zoo]]),
    faces: new Map(),
  }, projectQuote);
  assert.equal(reply?.aboveIs, 'threadStart');
  assert.equal(reply?.above?.id, zoo.item_id);
  assert.deepEqual(reply?.to.map((t) => t.label), ['@bruceflips', '@KhaokheowZoo']);
  assert.equal(reply?.above?.thumbSize, undefined, 'no picture, no size');
});

test('★ held, the post it answers wins over the thread\'s first post', () => {
  const grok = { itemId: 'x:2125479916686675995', body: '@bruceflips @KhaokheowZoo The zoo calls her เจ้าจิ๋ว', handle: 'grok' };
  const reply = projectReply(grok, ctx({ links: new Map([[grok.itemId, { threadOf: ROOT.item_id, replyTo: MIDDLE.item_id, replyToAuthor: null }]]) }), projectQuote);
  assert.equal(reply?.aboveIs, 'parent');
  assert.equal(reply?.above?.id, MIDDLE.item_id);
});

test('★ never told which post it answers (stored before 0204): the thread\'s first post, said to be unsure', () => {
  const reply = projectReply(REPLY, ctx({ links: new Map([[REPLY.itemId, { threadOf: ROOT.item_id, replyTo: null, replyToAuthor: null }]]) }), projectQuote);
  assert.equal(reply?.aboveIs, 'unsure');
  assert.equal(reply?.above?.id, ROOT.item_id);
  assert.deepEqual(reply?.to, [{ label: '@ngnchiikawa', authorPictureUrl: null, authorPictureFile: null }], 'no face held: the app draws the post above\'s, or the letter');
});

test('★ nothing held above: the card still says who it answers, from its own words', () => {
  const thai = { itemId: 'x:2128148079669064129', body: '@jipjoice55 เหมือนสลอธมาก ให้ตายเถอะะะะ', handle: 'itscharlotty' };
  const reply = projectReply(thai, ctx({ links: new Map([[thai.itemId, { threadOf: 'x:2128142105885491453', replyTo: null, replyToAuthor: null }]]) }), projectQuote);
  assert.deepEqual(reply, { to: [{ label: '@jipjoice55', authorPictureUrl: null, authorPictureFile: null }] });
});

test('a post not known to be a reply gets nothing, even one that opens with an @', () => {
  assert.equal(projectReply({ itemId: 'x:1', body: '@someone look at this', handle: 'me' }, ctx({ links: new Map() }), projectQuote), null);
});

test('a reply in the poster\'s own thread, its words naming nobody: the post above, and no "Replying to"', () => {
  const bezos = { itemId: 'x:2127828101250134067', body: 'High-performing US open-weights model.', handle: 'JeffBezos' };
  const root: QuotedRow = { ...ROOT, item_id: 'x:2127828099622695164', source_item_id: '2127828099622695164', handle: 'JeffBezos', body: 'Ergo is a new open model', media: [] };
  const reply = projectReply(bezos, {
    links: new Map([[bezos.itemId, { threadOf: root.item_id, replyTo: root.item_id, replyToAuthor: 'x:bezos' }]]),
    posts: new Map([[root.item_id, root]]),
    faces: new Map([['x:bezos', { handle: 'JeffBezos', pictureUrl: FACE, pictureFile: null }]]),
  }, projectQuote);
  assert.deepEqual(reply?.to, []);
  assert.equal(reply?.aboveIs, 'parent');
  /* Nothing held above and nobody named: nothing to say. */
  assert.equal(projectReply(bezos, { links: new Map([[bezos.itemId, { threadOf: 'x:0', replyTo: null, replyToAuthor: null }]]), posts: new Map(), faces: new Map() }, projectQuote), null);
});

test('a reply whose words name nobody, to another account the source named: "Replying to" that account', () => {
  const r = { itemId: 'x:5', body: 'so true', handle: 'me' };
  const reply = projectReply(r, ctx({
    links: new Map([[r.itemId, { threadOf: 'x:4', replyTo: 'x:4', replyToAuthor: 'x:77' }]]),
    faces: new Map([['x:77', { handle: '@them', pictureUrl: 'http://not-https/face.jpg', pictureFile: '0123456789abcdef0123456789abcdef' }]]),
  }), projectQuote);
  assert.deepEqual(reply, { to: [{ label: '@them', authorPictureUrl: null, authorPictureFile: '0123456789abcdef0123456789abcdef' }] });
});

test('a cover standing in for a video carries no size: its numbers are the player\'s', () => {
  const cover: QuotedRow = { ...ROOT, media: [{ kind: 'image', uri: 'https://pbs.twimg.com/media/v.jpg', width: 720, height: 720, durationMs: 9000 }] };
  const reply = projectReply(REPLY, { links: new Map([[REPLY.itemId, { threadOf: ROOT.item_id, replyTo: ROOT.item_id, replyToAuthor: null }]]), posts: new Map([[ROOT.item_id, cover]]), faces: new Map() }, projectQuote);
  assert.equal(reply?.above?.thumbIsVideo, true);
  assert.equal(reply?.above?.thumbSize, undefined);
});

test('the reply\'s own card is unchanged: its words keep their @, its picture stays its own', () => {
  const row = {
    item_id: REPLY.itemId, source: 'x', source_item_id: '2128142545326944482', posted_at: '2026-12-02T15:12:00Z', first_seen_at: '2026-12-02T15:13:00Z',
    body: REPLY.body, media: [], handle: 'pinfushaku', display_name: null, source_author_id: '9', coinable: true, confidence: 0.9, looked_at: 'text' as const,
    proposed_name: null, picture_similarity: null, story_id: null,
  };
  const card = projectRisingPost(row, [], new Map(), 1_800_000);
  assert.equal(card.excerpt, REPLY.body);
  assert.equal(card.thumbUrl, null, 'the parent\'s picture never leads the reply\'s card');
  assert.equal(card.reply, undefined, 'the reply is added by the frame, after every route has spoken');
});
