import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedActions } from '../js/ui/actions.js';

const base = ['message', 'whois'];
test('members and voiced people can only talk and look', () => {
  for (const mine of [0, 1]) for (const theirs of [0, 1, 3]) assert.deepEqual(allowedActions(mine, theirs), base);
});
test('half-operators look after people below them', () => {
  assert.deepEqual(allowedActions(2, 0), [...base, 'voice', 'kick', 'ban']);
  assert.deepEqual(allowedActions(2, 1), [...base, 'devoice', 'kick', 'ban']);
  assert.deepEqual(allowedActions(2, 2), base);
  assert.deepEqual(allowedActions(2, 3), base);
});
test('operators can act on other operators but not above', () => {
  assert.deepEqual(allowedActions(3, 0), [...base, 'op', 'voice', 'kick', 'ban']);
  assert.deepEqual(allowedActions(3, 3), [...base, 'deop', 'kick', 'ban']);
  assert.deepEqual(allowedActions(3, 4), base);
  assert.deepEqual(allowedActions(5, 4), [...base, 'kick', 'ban']);
});
