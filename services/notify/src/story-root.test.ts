import assert from 'node:assert/strict';
import { test } from 'node:test';

import { notePushed, promotes, pushedByStory, storyHeld, storyKey, storyRoot, type ChainStep } from './story-root.ts';

const step = (hop: number, itemId: string, body: string, firstSeenMs: number, handle = itemId): ChainStep => ({ hop, itemId, body, handle, firstSeenMs, thumbUrl: null });
const BOB = 'A3H3i6NApqJhuW17dXV6jdfKcJPmrRdz9dyAufWBXqnD';

test('★ $BOB: the push shows the original the quotes walked back to, not the post the coin linked', () => {
  const chain = [step(0, 'sw3pe', 'lmaooo this edit', 3), step(1, 'gus', 'spongebob face', 1)];
  assert.equal(storyRoot(chain, null, BOB, 'bob', 4)?.itemId, 'gus');
});

test('★ a promotion is never the post shown: the address, the $ticker or a launch link', () => {
  assert.equal(promotes(`ca: ${BOB}`, BOB, 'bob'), true);
  assert.equal(promotes('$BOB to the moon', BOB, 'bob'), true);
  assert.equal(promotes('$BOBBY is a different word', BOB, 'bob'), false);
  assert.equal(promotes('aped https://pump.fun/coin/xyz', BOB, 'bob'), true);
  assert.equal(promotes('bob is so funny', BOB, 'bob'), false);
  const chain = [step(0, 'shill', `$bob ${BOB}`, 3), step(1, 'orig', 'the video', 1)];
  assert.equal(storyRoot(chain, null, BOB, 'bob', 4)?.itemId, 'orig');
  const onlyShill = [step(0, 'shill', `$bob ${BOB}`, 3)];
  assert.equal(storyRoot(onlyShill, null, BOB, 'bob', 4)?.itemId, 'shill', 'nothing else read: the post itself');
});

test('the narrative\'s first post wins when it is older, never when it is a promotion', () => {
  const chain = [step(0, 'reply', 'lol', 5), step(1, 'post', 'the meme', 3)];
  assert.equal(storyRoot(chain, step(0, 'first', 'the first one', 1), BOB, 'bob', 4)?.itemId, 'first');
  assert.equal(storyRoot(chain, step(0, 'first', '$bob launched', 1), BOB, 'bob', 4)?.itemId, 'post');
  assert.equal(storyRoot(chain, step(0, 'later', 'x', 9), BOB, 'bob', 4)?.itemId, 'post');
});

test('maxHops bounds the walk', () => {
  const chain = [step(0, 'a', 'a', 4), step(1, 'b', 'b', 3), step(2, 'c', 'c', 2)];
  assert.equal(storyRoot(chain, null, BOB, 'bob', 1)?.itemId, 'b');
});

test('★ one push per name per story: the copycat waits; a coin of another name still goes', () => {
  const pushed = pushedByStory([storyKey('n1', 'Thesis', 'THESIS1'), 'c:THESIS1', 'p:x:1']);
  assert.equal(storyHeld(['n1'], '$THESIS', 'THESIS2', pushed), true, 'the copycat');
  assert.equal(storyHeld(['n1'], 'Thesis', 'THESIS1', pushed), false, 'the same coin is rule 4\'s, not this');
  assert.equal(storyHeld(['n1'], 'ELON', 'ELON1', pushed), false, '$ELON after $NORESTOCK still goes');
  assert.equal(storyHeld(['n2'], 'Thesis', 'THESIS2', pushed), false);
  assert.equal(storyHeld([], 'Thesis', 'THESIS2', pushed), false);
  const live = pushedByStory([]);
  notePushed(live, ['n3'], 'Orion', 'O1');
  assert.equal(storyHeld(['n3'], 'orion', 'O2', live), true, 'a copycat later in the same pass');
});
