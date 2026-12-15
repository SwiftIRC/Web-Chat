import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { IRCClient } from '../js/ircclient.js';
import { FakeSocket } from './fake-socket.js';

let clients = [];
const realSocket = globalThis.WebSocket;
beforeEach(() => { globalThis.WebSocket = FakeSocket; FakeSocket.instances = []; });
afterEach(() => {
  for (const c of clients) { clearInterval(c.PingSocket); c.WSClose(); }
  clients = [];
  globalThis.WebSocket = realSocket;
});

function boot({ login } = {}) {
  const c = new IRCClient(1, 'me', '');
  if (login) [c.SaslNick, c.SaslPass] = login;
  c.WSConnect('me', 'wss://x', 'text.ircv3.net');
  clients.push(c);
  c.Socket.open();
  return c;
}
function listen(c, event) {
  const calls = [];
  c.addListener(event, null, (...args) => calls.push(args));
  return calls;
}
function joined(...chans) {
  const c = boot();
  for (const chan of chans) {
    c.ParseLine(`:me!u@h JOIN ${chan}`);
    c.ParseLine(`:s 353 me = ${chan} :me @op!u@h n!u@h z!u@h`);
  }
  return c;
}
function tagsOf(line) {
  const c = boot();
  const calls = listen(c, 'privmsg');
  c.ParseLine(line);
  return calls[0].at(-1);
}
function requestedFor(offered) {
  const c = boot();
  c.ParseLine(`:s CAP * LS :${offered}`);
  const line = c.Socket.sent.find(l => l.startsWith('CAP REQ'));
  return line.slice('CAP REQ :'.length).split(' ');
}

test('unescapes tag values', () => {
  assert.equal(tagsOf('@k=a\\sb\\:c\\\\ :n!u@h PRIVMSG me :x').k, 'a b;c\\');
});
test('accepts a tag without a value', () => {
  assert.equal(tagsOf('@solo;k=1 :n!u@h PRIVMSG me :x').solo, '');
});
test('keeps client-only tags apart', () => {
  assert.equal(tagsOf('@+typing=active :n!u@h PRIVMSG me :x').clientonly.typing, 'active');
});
test('requests the capabilities the new client needs', () => {
  const requested = requestedFor('echo-message account-tag draft/chathistory batch');
  for (const cap of ['echo-message', 'account-tag', 'draft/chathistory', 'batch']) assert.ok(requested.includes(cap), cap);
});
test('does not request capabilities that were not offered', () => {
  assert.deepEqual(requestedFor('batch unknown/cap'), ['batch']);
});
test('reports a failed login and does not continue', () => {
  const c = boot({ login: ['me', 'hunter2'] });
  const calls = listen(c, 'sasl');
  c.ParseLine(':s 904 me :SASL authentication failed');
  c.ParseLine(':s 906 me :SASL authentication aborted');
  assert.deepEqual(calls.map(a => a.slice(1)), [[false, '904', 'SASL authentication failed']]);
  assert.ok(!c.Socket.sent.includes('CAP END'));
});
test('reports a successful login and continues', () => {
  const c = boot({ login: ['me', 'hunter2'] });
  const calls = listen(c, 'sasl');
  c.ParseLine(':s 903 me :SASL authentication successful');
  assert.equal(calls[0][1], true);
  assert.ok(c.Socket.sent.includes('CAP END'));
});
test('encodes non-ASCII passwords as UTF-8', () => {
  const c = boot({ login: ['me', 'pässword€'] });
  c.ParseLine('AUTHENTICATE +');
  const sent = c.Socket.sent.at(-1).split(' ')[1];
  assert.equal(Buffer.from(sent, 'base64').toString('utf8'), 'me\0me\0pässword€');
});
test('reports a nickname in use', () => {
  const c = boot();
  const calls = listen(c, 'nickinuse');
  c.ParseLine(':s 433 * Ryan :Nickname is already in use.');
  assert.deepEqual(calls[0].slice(1), ['Ryan', 'Nickname is already in use.']);
});
test('reports account changes', () => {
  const c = joined('#a');
  const calls = listen(c, 'account');
  c.ParseLine(':s 900 me me!u@h Ryan :You are now logged in as Ryan.');
  c.ParseLine(':s 901 me me!u@h :You are now logged out');
  c.ParseLine(':n!u@h ACCOUNT nacc');
  assert.deepEqual(calls.map(a => a.slice(1)), [['me', 'Ryan'], ['me', null], ['n', 'nacc']]);
});
test('a part reason that looks like a channel does not change the channel', () => {
  const c = joined('#a', '#b');
  c.ParseLine(':me!u@h PART #a :#b is better');
  assert.ok(!c.ICL['#a']);
  assert.ok(c.ICL['#b']);
});
test('events for unknown channels and status messages do not throw', () => {
  const c = joined('#a');
  for (const line of [
    ':n!u@h PRIVMSG @#a :ops only', ':n!u@h PRIVMSG #gone :x', ':n!u@h PART #gone', ':n!u@h JOIN #gone',
    ':n!u@h KICK #gone z :x', ':n!u@h KICK #a stranger :x', ':n!u@h MODE #gone +o z', ':n!u@h MODE #a -b *!*@x', ':q!u@h PART #a',
    ':s 366 me #gone :End', ':ghost!u@h QUIT :x', ':ghost!u@h NICK ghost2'
  ]) assert.doesNotThrow(() => c.ParseLine(line), line);
});
test('debug output hides secrets', () => {
  const c = boot({ login: ['me', 'hunter2'] });
  c.Debug = true;
  const calls = listen(c, 'debugrawdata');
  c.ParseLine('AUTHENTICATE +');
  for (const cmd of ['REGISTER hunter2 a@b.c', 'IDENTIFY hunter2', 'id hunter2', 'SET PASSWORD hunter2', 'CONFIRM RESETPASS me hunter2', 'RECOVER me hunter2'])
    c.WSSend(`PRIVMSG NickServ :${cmd}`);
  c.ParseLine(':me!u@h PRIVMSG NickServ :IDENTIFY hunter2');
  const text = calls.map(a => a[1]).join('\n');
  assert.ok(calls.length >= 7);
  assert.ok(!text.includes('hunter2'), text);
  assert.ok(!text.includes(btoa('me\0me\0hunter2')), text);
});
test('emits every line with its parameters before changing state', () => {
  const c = joined('#a');
  const calls = [];
  c.addListener('line', null, (cid, command, params, tags, nick) => calls.push([command, params, nick, !!c.ICL['#a']]));
  c.ParseLine(':me!u@h PART #a :bye now');
  c.ParseLine(':s 311 me n user host * :Real Name');
  assert.deepEqual(calls, [['PART', ['#a', 'bye now'], 'me', true], ['311', ['me', 'n', 'user', 'host', '*', 'Real Name'], 's', false]]);
});
test('marks replayed history and reports the end of the batch', () => {
  const c = joined('#a');
  const messages = listen(c, 'privmsg'), ends = listen(c, 'batchend');
  c.ParseLine(':s BATCH +x chathistory #a');
  c.ParseLine('@batch=x;msgid=m1 :n!u@h PRIVMSG #a :old');
  assert.equal(messages.length, 0);
  c.ParseLine(':s BATCH -x');
  c.ParseLine(':n!u@h PRIVMSG #a :new');
  assert.equal(messages[0].at(-1).history, true);
  assert.equal(messages[1].at(-1).history, undefined);
  assert.deepEqual(ends[0][1], { type: 'chathistory', params: ['#a'], count: 1 });
});
test('nicknames and channels named like JavaScript internals are ordinary', () => {
  const c = joined('#a', '#constructor');
  for (const nick of ['hasOwnProperty', '__proto__', 'constructor', 'toString']) {
    const heard = listen(c, 'privmsg');
    c.Socket.receive(`:${nick}!u@h JOIN #a`, `:${nick}!u@h PRIVMSG #a :hi`, `:op!u@h PRIVMSG #a :still here`, `:${nick}!u@h NICK ${nick}2`, `:${nick}2!u@h QUIT :bye`);
    assert.equal(heard.length, 2, nick);
  }
  assert.deepEqual(c.ICL['#a'].Nicks, ['op', 'me', 'n', 'z']);
});
test('one line that cannot be handled does not stop the next', t => {
  t.mock.method(console, 'error', () => {});
  const c = joined('#a');
  let calls = 0;
  c.addListener('privmsg', null, () => { calls++; throw new Error('boom'); });
  assert.doesNotThrow(() => c.Socket.receive(':n!u@h PRIVMSG #a :x', ':n!u@h PRIVMSG #a :y'));
  assert.equal(calls, 2);
});
test('asking who is in another channel does not disturb this one', () => {
  const c = joined('#a');
  c.ParseLine(':s 353 me = #other :n');
  assert.doesNotThrow(() => c.ParseLine(':n!u@h NICK nn'));
  assert.ok(c.ICL['#a'].Nicks.includes('nn'));
});
