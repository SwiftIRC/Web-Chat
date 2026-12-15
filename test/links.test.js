import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../config.js';
import { parseLink } from '../js/links.js';

const parse = search => parseLink(search, config);

test('the link swiftirc.net uses today works', () => {
  const link = parse('?perform=/server+-j+%23bullshit,%23discord,%23swiftirc+wss://irc.swiftirc.net:4443');
  assert.deepEqual(link.channels, ['#bullshit', '#discord', '#swiftirc']);
  assert.equal(link.networkId, 'swiftirc');
  assert.equal(link.url, 'wss://irc.swiftirc.net:4443');
});
test('the Web-IRC README links work', () => {
  assert.deepEqual(parse('?perform=/server+-j+%23swiftirc,%23bullshit+wss://fiery.swiftirc.net:4443').channels, ['#swiftirc', '#bullshit']);
  const libera = parse('?perform=/server+-j+%23libera+wss://web.libera.chat/webirc/websocket/');
  assert.equal(libera.networkId, 'libera');
  assert.deepEqual(libera.channels, ['#libera']);
});
test('a link can suggest a name', () => {
  const link = parse('?perform=/server+-i+Ryan+-j+%23a+wss://fiery.swiftirc.net:4443');
  assert.equal(link.nick, 'Ryan');
  assert.deepEqual(link.channels, ['#a']);
});
test('channel keys are kept apart from names', () => {
  assert.deepEqual(parse('?perform=/server+-j+%23a:key,%23b+wss://fiery.swiftirc.net:4443').channels, ['#a key', '#b']);
});
test('join links', () => {
  assert.deepEqual(parse('?join=%23a,%23b'), { networkId: 'swiftirc', url: config.networks[0].url, nick: '', channels: ['#a', '#b'] });
});
test('nothing else in a link is obeyed', () => {
  for (const bad of [
    '', '?perform=/raw+OPER+x', '?perform=/server+-j+%23a+wss://evil.io', '?perform=/server+-j+%23a+wss://swiftirc.net.evil.io',
    '?perform=/server+-j+%23a+wss://evilswiftirc.net', '?perform=/server+-j+%23a+ws://irc.swiftirc.net',
    '?perform=/server+-j+%23a+wss://swiftirc.net@evil.io', '?perform=/server+-j+%23a+wss://u:p@irc.swiftirc.net', '?perform=/server+-j+%23a',
    '?join=%23a%0D%0AQUIT', '?join=0', '?join=%23a%20%23b%07',
  ]) {
    const link = parse(bad);
    assert.deepEqual(link.channels, [], bad);
    assert.equal(link.nick, '', bad);
  }
});
test('a login in a link is ignored', () => {
  const link = parse('?perform=/server+-l+sasl:me:hunter2+-j+%23a+wss://irc.swiftirc.net:4443');
  assert.ok(!JSON.stringify(link).includes('hunter2'));
  assert.deepEqual(link.channels, ['#a']);
});

test('server addresses', async () => {
  const { addressProblem } = await import('../js/links.js');
  assert.equal(addressProblem('wss://irc.example.org:4443/x', 'https:'), null);
  assert.equal(addressProblem('ws://localhost:8000', 'http:'), null);
  assert.ok(addressProblem('ws://irc.example.org', 'https:'));
  for (const bad of ['', 'irc.example.org', 'https://x.y', 'javascript:alert(1)', 'wss://']) assert.ok(addressProblem(bad, 'http:'), bad);
});
