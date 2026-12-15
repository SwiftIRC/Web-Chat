import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../js/store.js';

function setup(maxMessages = 1000) {
  const store = createStore({ maxMessages });
  store.addNetwork('n', 'Net');
  store.openBuffer('n', '#a', 'channel');
  store.openBuffer('n', '#b', 'channel');
  store.setActive('n', '#b');
  const buffer = name => store.networks.get('n').buffers.get(name);
  const add = (key, m) => store.addMessage('n', key, { time: 1, kind: 'message', nick: 'x', text: 't', ...m });
  const texts = key => buffer(key).messages.map(m => m.text);
  return { store, buffer, add, texts };
}

test('the same message twice is kept once', () => {
  const { add, buffer } = setup();
  add('#a', { msgid: 'm' }); add('#a', { msgid: 'm' });
  assert.equal(buffer('#a').messages.length, 1);
  assert.equal(buffer('#a').unread, 1);
});
test('messages are ordered by time, ties by arrival', () => {
  const { add, texts } = setup();
  add('#a', { time: 5, text: 'c' }); add('#a', { time: 1, text: 'a' }); add('#a', { time: 5, text: 'd' }); add('#a', { time: 3, text: 'b' });
  assert.deepEqual(texts('#a'), ['a', 'b', 'c', 'd']);
});
test('the oldest message is dropped at the limit', () => {
  const { add, texts, buffer } = setup(2);
  buffer('#a').atStart = true;
  for (const [i, text] of ['a', 'b', 'c'].entries()) add('#a', { time: i, text, msgid: text });
  assert.deepEqual(texts('#a'), ['b', 'c']);
  assert.equal(buffer('#a').atStart, false);
  add('#a', { time: 0, text: 'a', msgid: 'a', history: true });
  assert.deepEqual(texts('#a'), ['a', 'b', 'c']);
});
test('older history may exceed the limit until the channel is left', () => {
  const { store, add, texts } = setup(2);
  store.setActive('n', '#a');
  add('#a', { time: 8, text: 'y' }); add('#a', { time: 9, text: 'z' });
  add('#a', { time: 1, text: 'old', history: true });
  add('#a', { time: 10, text: 'new' });
  assert.deepEqual(texts('#a').slice(-3), ['y', 'z', 'new']);
  store.setActive('n', '#b');
  assert.deepEqual(texts('#a'), ['z', 'new']);
});
test('only live chat from others counts as unread', () => {
  const { add, buffer } = setup();
  add('#a', { kind: 'message' }); add('#a', { kind: 'action' }); add('#a', { kind: 'notice' });
  add('#a', { history: true }); add('#a', { self: true }); add('#a', { kind: 'event' }); add('#a', { kind: 'info' }); add('#a', { kind: 'error' });
  assert.equal(buffer('#a').unread, 3);
  assert.equal(buffer('#a').mentions, 0);
});
test('the open channel counts only while the window is not focused', () => {
  const { store, add, buffer } = setup();
  add('#b', {});
  assert.equal(buffer('#b').unread, 0);
  store.setFocused(false);
  add('#b', { mention: true });
  assert.deepEqual([buffer('#b').unread, buffer('#b').mentions], [1, 1]);
  store.setFocused(true);
  assert.deepEqual([buffer('#b').unread, buffer('#b').mentions], [0, 0]);
});
test('opening a channel clears its counts', () => {
  const { store, add, buffer } = setup();
  add('#a', { mention: true });
  assert.deepEqual(store.totals(), { unread: 1, mentions: 1 });
  store.setActive('n', '#A');
  assert.equal(store.active.bufferKey, '#a');
  assert.deepEqual([buffer('#a').unread, buffer('#a').mentions], [0, 0]);
});
test('a private message counts as a mention', () => {
  const { store, add, buffer } = setup();
  store.openBuffer('n', 'Bob', 'dm');
  add('bob', {});
  assert.equal(buffer('bob').mentions, 1);
});
test('names ignore case and reopening keeps the messages', () => {
  const { store, add, buffer } = setup();
  add('#A', {});
  assert.equal(store.openBuffer('n', '#A', 'channel').messages.length, 1);
  assert.equal(buffer('#a').name, '#a');
});
test('a renamed private chat keeps its messages and stays open', () => {
  const { store, add, buffer } = setup();
  store.openBuffer('n', 'Bob', 'dm'); add('bob', {});
  store.setActive('n', 'bob');
  store.renameDm('n', 'Bob', 'Rob');
  assert.equal(buffer('rob').messages.length, 1);
  assert.equal(buffer('bob'), undefined);
  assert.equal(store.active.bufferKey, 'rob');
  store.renameDm('n', 'Rob', 'ROB');
  assert.equal(buffer('rob').name, 'ROB');
  store.renameDm('n', 'stranger', 'x');
  assert.equal(buffer('x'), undefined);
});
test('closing the open channel moves to another one', () => {
  const { store } = setup();
  store.closeBuffer('n', '#b');
  assert.deepEqual(store.active, { networkId: 'n', bufferKey: '#a' });
  store.removeNetwork('n');
  assert.deepEqual(store.active, { networkId: null, bufferKey: null });
});
test('listeners hear about changes until they stop listening', () => {
  const { store, add } = setup();
  const heard = [];
  const off = store.on(c => heard.push([c.what, c.networkId, c.bufferKey]));
  store.patchNetwork('n', { status: 'online' });
  store.patchBuffer('n', '#A', { topic: 'x' });
  add('#a', {});
  off();
  add('#a', {});
  assert.deepEqual(heard, [['network', 'n', undefined], ['buffer', 'n', '#a'], ['message', 'n', '#a']]);
});
test('changes to things that are gone are ignored', () => {
  const { store } = setup();
  assert.doesNotThrow(() => {
    store.patchBuffer('n', '#gone', {}); store.patchNetwork('gone', {}); store.addMessage('n', '#gone', {}); store.closeBuffer('n', '#gone'); store.setActive('n', '#gone');
  });
  assert.equal(store.active.bufferKey, '#b');
});
