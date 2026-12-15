import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupMessages } from '../js/ui/grouping.js';

let id = 0;
const DAY = new Date(2026, 5, 10, 12).getTime();
const msg = (nick, minute, extra) => ({ id: id++, time: DAY + minute * 60_000, kind: 'message', nick, text: 'x', replyTo: null, event: null, ...extra });
const event = (name, minute, extra) => msg('z', minute, { kind: 'event', event: name, ...extra });
const shape = messages => groupMessages(messages).map(g => `${g.type}:${g.messages?.length ?? ''}`);

test('one author within seven minutes is one group', () => {
  assert.deepEqual(shape([msg('a', 0), msg('a', 6), msg('a', 13), msg('b', 13)]), ['day:', 'chat:2', 'chat:1', 'chat:1']);
});
test('a reply, an action or another kind starts afresh', () => {
  assert.deepEqual(shape([msg('a', 0), msg('a', 0, { replyTo: 'm' }), msg('a', 0, { kind: 'action' }), msg('a', 0), msg('a', 0, { kind: 'notice' })]),
    ['day:', 'chat:1', 'chat:1', 'line:1', 'chat:1', 'chat:1']);
});
test('a run of comings and goings is one group', () => {
  assert.deepEqual(shape([event('join', 0), event('part', 1), event('quit', 2), event('nick', 2), event('kick', 3), msg('a', 3), event('join', 4)]),
    ['day:', 'traffic:4', 'line:1', 'chat:1', 'traffic:1']);
});
test('each day gets a divider', () => {
  assert.deepEqual(shape([msg('a', 0), msg('a', 24 * 60)]), ['day:', 'chat:1', 'day:', 'chat:1']);
});
test('keys stay the same when messages are added after', () => {
  const list = [msg('a', 0), msg('a', 1), event('join', 2)];
  const before = groupMessages(list).map(g => g.key);
  const after = groupMessages([...list, event('part', 3), msg('b', 4)]).map(g => g.key);
  assert.deepEqual(after.slice(0, before.length), before);
  assert.equal(new Set(after).size, after.length);
});
