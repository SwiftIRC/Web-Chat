import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettings } from '../js/settings.js';

const memory = (initial = {}) => {
  const data = { ...initial };
  return { data, getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};
const swift = { id: 'swiftirc', name: 'SwiftIRC', url: 'wss://x', protocol: 'p', nick: 'Ryan_away', account: 'Ryan', password: 'hunter2', channels: ['#a'] };
const other = { ...swift, id: 'libera', password: 'sesame' };

test('starts with defaults when storage is empty, corrupt, or the wrong shape', () => {
  for (const stored of [undefined, '{nope', '[]', 'null', '{"networks":5,"lastName":{}}', '{"networks":[null,{"id":1}]}']) {
    const s = createSettings(memory(stored === undefined ? {} : { 'Web-Chat.settings': stored })).get();
    assert.deepEqual(s, { lastName: '', networks: [], notifications: false, staySignedIn: false }, stored);
  }
});
test('works when storage is blocked or full', () => {
  const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const s = createSettings(blocked);
  assert.doesNotThrow(() => s.update({ lastName: 'Ryan' }));
  assert.equal(s.get().lastName, 'Ryan');
  assert.doesNotThrow(() => createSettings(undefined).update({ lastName: 'x' }));
});
test('survives a reload', () => {
  const store = memory();
  createSettings(store).update({ lastName: 'Ryan', staySignedIn: true, networks: [swift] });
  assert.deepEqual(createSettings(store).get().networks, [swift]);
});
test('a password is saved only for SwiftIRC and only while staying signed in', () => {
  const store = memory();
  const s = createSettings(store);
  s.update({ staySignedIn: false, networks: [swift, other] });
  assert.ok(!JSON.stringify(store.data).includes('hunter2'));
  s.update({ staySignedIn: true, networks: [swift, other] });
  assert.ok(JSON.stringify(store.data).includes('hunter2'));
  assert.ok(!JSON.stringify(store.data).includes('sesame'));
  s.update({ staySignedIn: false });
  assert.ok(!JSON.stringify(store.data).includes('hunter2'));
});
test('signing out forgets the password and account', () => {
  const store = memory();
  const s = createSettings(store);
  s.update({ staySignedIn: true, networks: [swift] });
  s.signOut('swiftirc');
  assert.ok(!JSON.stringify(store.data).includes('hunter2'));
  assert.equal(s.get().networks[0].account, '');
  assert.equal(s.get().staySignedIn, false);
  assert.deepEqual(s.get().networks[0].channels, ['#a']);
});
test('callers cannot change settings by accident', () => {
  const s = createSettings(memory());
  s.get().networks.push(swift);
  assert.deepEqual(s.get().networks, []);
});
