import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whyUnreachable } from '../js/reach.js';

const why = (fetch, online = true, blocked = []) => whyUnreachable('wss://irc.example.org:4443/chat', { fetch, online, blocked: new Set(blocked), site: 'chat.example.net' });

test('a server that answers but refuses the chat connection is told apart from a dead one', async () => {
  const asked = [];
  assert.equal(await why(async (url, options) => { asked.push([url, options.mode, options.credentials]); return {}; }),
    'irc.example.org is running, but it refused the connection. It may not accept visitors from chat.example.net, or you may have tried too many times in a row.');
  assert.deepEqual(asked, [['https://irc.example.org:4443/chat', 'no-cors', 'omit']]);
  assert.equal(await why(async () => { throw new TypeError('NetworkError'); }),
    'Couldn’t reach irc.example.org. The server may be down, or its address may have changed.');
});
test('being offline is said plainly, without asking anyone', async () => {
  assert.equal(await why(() => assert.fail('asked'), false), 'You seem to be offline. Check your connection and try again.');
});
test('a plain ws:// address is asked over http', async () => {
  let asked;
  await whyUnreachable('ws://localhost:8000', { fetch: async url => { asked = url; }, online: true, site: 'x' });
  assert.equal(asked, 'http://localhost:8000/');
});
test('a site whose own rules forbid the connection says so', async () => {
  assert.equal(await why(async () => ({}), true, ['wss://irc.example.org:4443']),
    'chat.example.net isn’t set up to connect to irc.example.org. Whoever runs this site needs to allow it.');
});
test('nothing is claimed when the rules stop us from asking', async () => {
  assert.equal(await why(async () => { throw new TypeError('NetworkError'); }, true, ['https://irc.example.org:4443']),
    'Couldn’t connect to irc.example.org. It may be down, or it may not accept visitors from chat.example.net.');
});
