import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../js/session.js';
import { createStore } from '../js/store.js';
import { config } from '../config.js';
import { FakeSocket } from './fake-socket.js';

const CAPS = 'sasl=PLAIN server-time batch message-tags echo-message account-tag account-notify away-notify multi-prefix extended-join draft/chathistory';
const flush = () => new Promise(resolve => setImmediate(resolve));
const realSocket = globalThis.WebSocket;
let sessions = [];

beforeEach(() => {
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 });
});
afterEach(() => {
  sessions.forEach(s => s.disconnect());
  sessions = [];
  mock.timers.reset();
  globalThis.WebSocket = realSocket;
});

const sock = () => FakeSocket.instances.at(-1);

function make(network = config.networks[0]) {
  const store = createStore({ maxMessages: 1000 });
  store.addNetwork(network.id, network.name);
  const session = createSession({ network, store, config });
  sessions.push(session);
  const events = [];
  for (const name of ['registration', 'name-owned', 'name-lost', 'login-failed']) session.on(name, (...a) => events.push([name, ...a]));
  const net = () => store.networks.get(network.id);
  const buffer = key => net().buffers.get(key);
  const texts = key => buffer(key).messages.filter(m => m.kind !== 'event').map(m => m.text);
  return { store, session, events, net, buffer, texts };
}
// Plays the server's side of a successful connection.
function welcome({ nick = 'Ryan', caps = CAPS, login = false } = {}) {
  const s = sock();
  s.open();
  s.receive(`:s CAP * LS :${caps}`);
  const req = s.sent.find(l => l.startsWith('CAP REQ'));
  if (req) s.receive(`:s CAP * ACK ${req.slice(8)}`);
  if (login) s.receive('AUTHENTICATE +', `:s 900 ${nick} ${nick}!u@h Ryan :You are now logged in as Ryan.`, `:s 903 ${nick} :ok`);
  s.receive(`:s 001 ${nick} :Welcome`, `:s 005 ${nick} PREFIX=(qaohv)~&@%+ CHANTYPES=# CHANMODES=beI,fkL,lFH,imnprst :are supported`, `:s 422 ${nick} :No MOTD`);
  return s;
}
async function online(opts = {}, network) {
  const made = make(network);
  const result = made.session.connect({ name: 'Ryan', channels: ['#a'], ...opts.connect });
  const s = welcome(opts);
  assert.deepEqual(await result, { ok: true });
  for (const chan of opts.joins ?? ['#a']) joined(s, chan);
  return { ...made, s };
}
function joined(s, chan, names = '@op n +v Ryan') {
  s.receive(`:Ryan!u@h JOIN ${chan} * :r`, `:s 353 Ryan = ${chan} :${names}`, `:s 366 Ryan ${chan} :End`);
}
const history = (s, chan, ...ids) => {
  s.receive(`:s BATCH +h chathistory ${chan}`);
  for (const id of ids) s.receive(`@batch=h;msgid=m${id};time=2023-01-01T00:00:${String(id).padStart(2, '0')}.000Z :n!u@h PRIVMSG ${chan} :old${id}`);
  s.receive(':s BATCH -h');
};

test('a guest connects and lands in the default channel', async () => {
  const { session, net } = make();
  const result = session.connect({ name: 'Ryan' });
  assert.equal(net().status, 'connecting');
  const s = welcome();
  assert.deepEqual(await result, { ok: true });
  assert.deepEqual(s.sent.slice(0, 3), ['CAP LS 302', 'NICK Ryan', 'USER Ryan 0 * :Ryan']);
  assert.ok(s.sent.includes('JOIN #swiftirc'));
  assert.equal(net().status, 'online');
  assert.equal(net().me, 'Ryan');
});
test('nothing is joined when asked not to', async () => {
  const { session } = make();
  const result = session.connect({ name: 'Ryan', joinNothing: true });
  const s = welcome();
  await result;
  assert.ok(!s.sent.some(l => l.startsWith('JOIN')));
});
test('channels with keys are joined with them', async () => {
  const { session } = make();
  session.connect({ name: 'Ryan', channels: ['#a', '#k secret', '#b'] });
  const s = welcome();
  assert.deepEqual(s.sent.filter(l => l.startsWith('JOIN')), ['JOIN #a,#b', 'JOIN #k secret']);
});
test('logging in', async () => {
  const { s, net, events } = await online({ connect: { password: 'hunter2' }, login: true });
  assert.ok(s.sent.includes('AUTHENTICATE PLAIN'));
  assert.equal(net().account, 'Ryan');
  assert.deepEqual(events, [['registration', 'Ryan']]);
});
test('a wrong password stops there', async () => {
  const { session, net } = make();
  const result = session.connect({ name: 'Ryan', password: 'nope' });
  const s = sock();
  s.open();
  s.receive(`:s CAP * LS :${CAPS}`, `:s CAP * ACK :${CAPS.replace('=PLAIN', '')}`, 'AUTHENTICATE +', ':s 904 Ryan :SASL authentication failed');
  const r = await result;
  assert.equal(r.reason, 'bad-password');
  assert.equal(s.readyState, 3);
  assert.equal(net().status, 'offline');
  mock.timers.tick(120_000);
  assert.equal(FakeSocket.instances.length, 1);
  assert.ok(!s.sent.some(l => l.startsWith('JOIN')));
});
test('a password is never ignored when the server cannot check it', async () => {
  const { session } = make();
  const result = session.connect({ name: 'Ryan', password: 'x' });
  const s = welcome({ caps: 'batch' });
  assert.equal((await result).reason, 'login-unavailable');
  assert.ok(!s.sent.some(l => l.startsWith('JOIN')));
});
test('a guest whose name is in use is told', async () => {
  const { session } = make();
  const result = session.connect({ name: 'Ryan' });
  sock().open();
  sock().receive(':s 433 * Ryan :Nickname is already in use.');
  assert.equal((await result).reason, 'name-in-use');
});
test('an account holder whose name is in use gets in with another', async () => {
  const { session, events } = make();
  const result = session.connect({ name: 'Ryan', password: 'x' });
  sock().open();
  sock().receive(':s 433 * Ryan :Nickname is already in use.');
  const nick = sock().sent.at(-1);
  assert.match(nick, /^NICK Ryan_\d\d$/);
  sock().receive(`:s CAP * LS :${CAPS}`, `:s CAP * ACK :sasl`, ':s 903 * :ok', `:s 001 ${nick.slice(5)} :hi`, ':s 422 x :none');
  assert.deepEqual(await result, { ok: true });
  assert.deepEqual(events.at(-1), ['name-lost', 'Ryan']);
});
test('bad names, bans and dead servers are told apart', async () => {
  for (const [line, reason] of [[':s 432 * 9x :Erroneous', 'bad-name'], [':s 465 * :You are banned', 'banned'], [null, 'unreachable']]) {
    const { session } = make();
    const result = session.connect({ name: 'x' });
    if (line) { sock().open(); sock().receive(line); } else sock().drop();
    assert.equal((await result).reason, reason);
  }
  const { session } = make();
  const slow = session.connect({ name: 'x' });
  mock.timers.tick(20_000);
  assert.equal((await slow).reason, 'unreachable');
});
test('when the server says why it hung up, that is passed on', async () => {
  const { session } = make();
  const result = session.connect({ name: 'x' });
  sock().open();
  sock().receive('ERROR :Closing Link: [1.2.3.4] (Throttled: Reconnecting too fast)');
  sock().drop();
  assert.deepEqual(await result, { ok: false, reason: 'refused', text: 'The server closed the connection: Throttled: Reconnecting too fast' });
});
test('a dropped connection is retried with growing delays and rejoins', async () => {
  const { s, net, session, buffer } = await online({ joins: ['#a', '#b'] });
  session.part('#b');
  s.receive(':Ryan!u@h PART #b');
  s.drop();
  assert.equal(net().status, 'reconnecting');
  assert.equal(buffer('#a').joined, false);
  let count = 1;
  for (const seconds of [1, 2, 4, 8, 16, 30, 30]) {
    mock.timers.tick(seconds * 1000 - 1);
    assert.equal(FakeSocket.instances.length, count, `${seconds}s early`);
    mock.timers.tick(1);
    assert.equal(FakeSocket.instances.length, ++count, `${seconds}s`);
    sock().drop();
  }
  mock.timers.tick(30_000);
  const again = welcome();
  assert.equal(net().status, 'online');
  assert.deepEqual(again.sent.filter(l => l.startsWith('JOIN')), ['JOIN #a']);
});
test('disconnecting cancels a retry', async () => {
  const { s, session, net } = await online();
  s.drop();
  session.disconnect();
  mock.timers.tick(60_000);
  assert.equal(FakeSocket.instances.length, 1);
  assert.equal(net().status, 'offline');
});
test('a connection that goes silent is replaced', async () => {
  const { net } = await online();
  mock.timers.tick(200_000);
  assert.ok(FakeSocket.instances.length > 1 || net().status === 'reconnecting');
});
test('a ban while reconnecting stops the retries', async () => {
  const { s, net } = await online();
  s.drop();
  mock.timers.tick(1000);
  sock().open();
  sock().receive(':s 465 Ryan :You are banned');
  mock.timers.tick(60_000);
  assert.equal(FakeSocket.instances.length, 2);
  assert.equal(net().status, 'offline');
});
test('a guest whose old connection lingers still gets back in', async () => {
  const { s } = await online();
  s.drop();
  mock.timers.tick(1000);
  sock().open();
  sock().receive(':s 433 * Ryan :in use');
  assert.match(sock().sent.at(-1), /^NICK Ryan_\d\d$/);
});
test('joining asks for modes, people and history, and nothing operators-only', async () => {
  const { s, buffer, store } = await online();
  const after = s.sent.slice(s.sent.indexOf('JOIN #a') + 1);
  assert.deepEqual(after, ['MODE #a', 'WHO #a', 'CHATHISTORY LATEST #a * 50']);
  assert.equal(buffer('#a').joined, true);
  assert.equal(store.active.bufferKey, '#a');
});
test('older history is asked for by message id', async () => {
  const { s, session, buffer, texts } = await online();
  history(s, '#a', ...Array.from({ length: 50 }, (_, i) => i + 5));
  assert.equal(buffer('#a').atStart, false);
  session.loadOlder('#a');
  session.loadOlder('#a');
  assert.deepEqual(s.sent.filter(l => l.includes('BEFORE')), ['CHATHISTORY BEFORE #a msgid=m5 50']);
  assert.equal(buffer('#a').loadingOlder, true);
  history(s, '#a', 1, 2);
  assert.deepEqual([buffer('#a').atStart, buffer('#a').loadingOlder], [true, false]);
  assert.equal(texts('#a')[0], 'old1');
  session.loadOlder('#a');
  assert.equal(s.sent.filter(l => l.includes('BEFORE')).length, 1);
});
test('history falls back to time, and gives up when refused', async () => {
  const { s, session, buffer } = await online();
  s.receive('@time=2023-01-01T00:00:01.000Z :n!u@h PRIVMSG #a :x');
  session.loadOlder('#a');
  assert.equal(s.sent.at(-1), 'CHATHISTORY BEFORE #a timestamp=2023-01-01T00:00:01.000Z 50');
  s.receive(':s FAIL CHATHISTORY INVALID_TARGET BEFORE #a :no');
  assert.deepEqual([buffer('#a').atStart, buffer('#a').loadingOlder], [true, false]);
});
test('without history support nothing is asked', async () => {
  const { s, buffer } = await online({ caps: 'batch' });
  assert.ok(!s.sent.some(l => l.startsWith('CHATHISTORY')));
  assert.equal(buffer('#a').atStart, true);
});
test('reconnecting does not repeat messages or raise badges', async () => {
  const { s, store, buffer, texts } = await online();
  history(s, '#a', 1, 2);
  store.setFocused(false);
  s.drop();
  mock.timers.tick(1000);
  const again = welcome();
  joined(again, '#a');
  history(again, '#a', 1, 2, 3);
  assert.deepEqual(texts('#a'), ['old1', 'old2', 'old3']);
  assert.equal(buffer('#a').unread, 0);
});
test('a sent message appears once, with or without echo', async () => {
  for (const caps of [CAPS, 'batch']) {
    const { s, session, texts, buffer } = await online({ caps });
    session.send('#a', 'hello');
    assert.equal(s.sent.at(-1), 'PRIVMSG #a :hello');
    if (caps === CAPS) s.receive('@msgid=z :Ryan!u@h PRIVMSG #a :hello');
    assert.deepEqual(texts('#a'), ['hello']);
    assert.equal(buffer('#a').messages.at(-1).self, true);
  }
});
test('long messages are split and actions are wrapped', async () => {
  const { s, session } = await online();
  session.send('#a', 'x'.repeat(900));
  assert.equal(s.sent.filter(l => l.startsWith('PRIVMSG')).length, 3);
  session.send('#a', 'waves', { action: true });
  assert.equal(s.sent.at(-1), 'PRIVMSG #a :\x01ACTION waves\x01');
});
test('sending while offline says so', async () => {
  const { s, session, buffer } = await online();
  s.drop();
  session.send('#a', 'hello');
  assert.equal(buffer('#a').messages.at(-1).kind, 'error');
});
test('replies go out and come in', async () => {
  const { s, session, buffer } = await online();
  session.send('#a', 'yes', { replyTo: 'm1' });
  assert.equal(s.sent.at(-1), '@+draft/reply=m1 PRIVMSG #a :yes');
  s.receive('@msgid=m2;+draft/reply=m1 :n!u@h PRIVMSG #a :indeed');
  assert.equal(buffer('#a').messages.at(-1).replyTo, 'm1');
});
test('typing is throttled, shown, and expires', async () => {
  const { s, session, buffer } = await online();
  const sent = () => s.sent.filter(l => l.includes('TAGMSG'));
  session.typing('#a', 'active'); session.typing('#a', 'active');
  assert.deepEqual(sent(), ['@+typing=active TAGMSG #a']);
  mock.timers.tick(3000);
  session.typing('#a', 'active');
  session.typing('#a', 'done'); session.typing('#a', 'done');
  assert.equal(sent().length, 3);
  s.receive('@+typing=active :n!u@h TAGMSG #a', '@+typing=active :op!u@h TAGMSG #a', '@+typing=active :Ryan!u@h TAGMSG #a');
  assert.deepEqual(buffer('#a').typing, ['n', 'op']);
  s.receive(':n!u@h PRIVMSG #a :hi');
  assert.deepEqual(buffer('#a').typing, ['op']);
  mock.timers.tick(6000);
  assert.deepEqual(buffer('#a').typing, []);
});
test('mentions match the whole name in any case', async () => {
  const { s, buffer } = await online();
  for (const text of ['hey RYAN!', 'ryan: yo', 'bryan', 'Ryan2', 'ok']) s.receive(`:n!u@h PRIVMSG #a :${text}`);
  assert.deepEqual(buffer('#a').messages.slice(-5).map(m => m.mention), [true, true, false, false, false]);
});
test('private messages open a chat with the other person', async () => {
  const { s, buffer, store } = await online();
  s.receive(':n!u@h PRIVMSG Ryan :psst', ':Ryan!u@h PRIVMSG op :yo');
  assert.equal(buffer('n').type, 'dm');
  assert.equal(buffer('op').messages[0].self, true);
  assert.equal(store.active.bufferKey, '#a');
  s.receive(':n!u@h NICK :nn');
  assert.equal(buffer('nn').messages[0].text, 'psst');
});
test('status messages show in their channel', async () => {
  const { s, texts } = await online();
  s.receive(':n!u@h PRIVMSG @#a :ops only');
  assert.deepEqual(texts('#a'), ['ops only']);
});
test('CTCP is answered sparingly and never shown', async () => {
  const { s, texts, net } = await online();
  s.receive(':n!u@h PRIVMSG Ryan :\x01VERSION\x01', ':n!u@h PRIVMSG Ryan :\x01VERSION\x01', ':n!u@h PRIVMSG #a :\x01FINGER\x01');
  assert.equal(s.sent.filter(l => l.startsWith('NOTICE n :\x01VERSION ')).length, 1);
  assert.deepEqual(texts('#a'), []);
  assert.equal(net().buffers.has('n'), false);
});
test('people coming and going are events in the right channels', async () => {
  const { s, buffer } = await online({ joins: ['#a', '#b'] });
  s.receive(':z!u@h JOIN #a acc :real', ':z!u@h NICK :zz', ':zz!u@h QUIT :bye');
  assert.deepEqual(buffer('#a').messages.filter(m => m.event).slice(-3).map(m => [m.event, m.nick, m.text]),
    [['join', 'z', 'joined'], ['nick', 'z', 'is now known as zz'], ['quit', 'zz', 'quit (bye)']]);
  assert.ok(!buffer('#b').messages.some(m => m.nick === 'z'));
});
test('being kicked keeps the messages', async () => {
  const { s, buffer, session } = await online();
  s.receive(':n!u@h PRIVMSG #a :hi', ':op!u@h KICK #a Ryan :behave');
  assert.equal(buffer('#a').joined, false);
  assert.equal(buffer('#a').messages.at(-1).text, 'was kicked by op (behave)');
  assert.deepEqual(session.members('#a'), []);
});
test('topic and modes are kept up to date', async () => {
  const { s, buffer } = await online();
  s.receive(':s 332 Ryan #a :First', ':s 324 Ryan #a +nrt');
  assert.equal(buffer('#a').topic, 'First');
  assert.ok(buffer('#a').modes.includes('r'));
  s.receive(':op!u@h TOPIC #a :Second', ':op!u@h MODE #a -r');
  assert.equal(buffer('#a').topic, 'Second');
  assert.ok(!buffer('#a').modes.includes('r'));
  s.receive(':op!u@h TOPIC #a :');
  assert.equal(buffer('#a').topic, '');
});
test('refusals appear where they matter', async () => {
  const { s, buffer, store } = await online();
  s.receive(':s 482 Ryan #a :You’re not channel operator', ':s 474 Ryan #x :Cannot join channel (+b)');
  assert.deepEqual(buffer('#a').messages.filter(m => m.kind === 'error').map(m => m.text),
    ['You’re not channel operator', '#x: Cannot join channel (+b)']);
  assert.equal(store.active.bufferKey, '#a');
});
test('members carry rank, away and account', async () => {
  const { s, session } = await online({ joins: [] });
  joined(s, '#a', '~@own &adm @op %half +v Ryan');
  s.receive(':v!u@h AWAY :lunch', ':v!u@h ACCOUNT vacc');
  await flush();
  const m = Object.fromEntries(session.members('#a').map(x => [x.nick, x]));
  assert.deepEqual(['own', 'adm', 'op', 'half', 'v', 'Ryan'].map(n => m[n].rank), [5, 4, 3, 2, 1, 0]);
  assert.deepEqual([m.v.away, m.v.account, m.op.away], [true, 'vacc', false]);
  assert.equal(session.myRank('#a'), 0);
  s.receive(':op!u@h MODE #a +o Ryan');
  assert.equal(session.myRank('#A'), 3);
});
test('passwords sent to NickServ leave no trace', async () => {
  const { s, session, net, store } = await online();
  session.raw('PRIVMSG NickServ :identify hunter2');
  session.send('NickServ', 'identify hunter2');
  s.receive(':Ryan!u@h PRIVMSG NickServ :identify hunter2', ':Ryan!u@h PRIVMSG NickServ :info bob');
  assert.equal(s.sent.filter(l => l.includes('hunter2')).length, 2);
  const all = JSON.stringify([...net().buffers.values()]);
  assert.ok(!all.includes('hunter2'));
  assert.ok(all.includes('info bob'));
  assert.ok(store);
});
test('one raw line cannot smuggle in a second', async () => {
  const { s, session } = await online();
  session.raw('AWAY :x\r\nQUIT');
  assert.equal(s.sent.at(-1), 'AWAY :xQUIT');
});
test('notices go to whoever claims them, otherwise to the log', async () => {
  const { s, session, texts } = await online();
  const off = session.on('notice', (nick, text) => nick === 'ChanServ' && text === 'mine');
  s.receive(':ChanServ!s@s NOTICE Ryan :mine', ':ChanServ!s@s NOTICE Ryan :other');
  off();
  s.receive(':ChanServ!s@s NOTICE Ryan :mine');
  assert.deepEqual(texts('*').filter(t => /mine|other/.test(t)), ['other', 'mine']);
});
test('a registered name starts a countdown and the forced rename is shown', async () => {
  const { s, events, net, buffer } = await online();
  s.receive(
    ':NickServ!services@swiftirc.services NOTICE Ryan :This nickname is registered and has protection enabled. If it belongs to you, type',
    ':NickServ!services@swiftirc.services NOTICE Ryan :/msg NickServ IDENTIFY Ryan password to identify to your account.',
    ':NickServ!services@swiftirc.services NOTICE Ryan :Your nickname will be changed in 1 minute if you do not identify.');
  assert.deepEqual(events, [['name-owned', 'Ryan', 60]]);
  s.receive(':Ryan!u@h NICK :Guest123');
  assert.equal(net().me, 'Guest123');
  assert.ok(buffer('#a').messages.some(m => m.kind === 'info' && m.text === 'You’re now Guest123.'));
  s.receive(':evil!u@h NOTICE Guest123 :This nickname is registered');
  mock.timers.tick(1000);
  assert.equal(events.length, 1);
});
test('whois, list and bans collect their replies', async () => {
  const { s, session, texts } = await online();
  const who = session.whois('n');
  assert.equal(s.sent.at(-1), 'WHOIS n');
  s.receive(':s 311 Ryan n user host * :Real Name', ':s 312 Ryan n irc.x :Server', ':s 319 Ryan n :@#a #b', ':s 330 Ryan n nacc :is logged in as', ':s 317 Ryan n 65 1700000000 :idle', ':s 318 Ryan n :End');
  assert.deepEqual(await who, { nick: 'n', user: 'user', host: 'host', realName: 'Real Name', server: 'irc.x', channels: ['@#a', '#b'], account: 'nacc', idle: 65, signedOn: 1700000000 });
  const missing = session.whois('ghost');
  s.receive(':s 401 Ryan ghost :No such nick', ':s 318 Ryan ghost :End');
  assert.equal(await missing, null);
  const list = session.list();
  s.receive(':s 321 Ryan Channel :Users', ':s 322 Ryan #a 5 :[+nt] Hi \x02there', ':s 322 Ryan #b 9 :', ':s 323 Ryan :End');
  assert.deepEqual(await list, [{ name: '#b', users: 9, topic: '' }, { name: '#a', users: 5, topic: 'Hi \x02there' }]);
  const bans = session.bans('#a');
  s.receive(':s 367 Ryan #a *!*@x op 1700000000', ':s 368 Ryan #a :End');
  assert.deepEqual(await bans, [{ mask: '*!*@x', by: 'op', time: 1700000000000 }]);
  assert.ok(!texts('*').some(t => /End|Real Name/.test(t)));
  const never = session.list();
  mock.timers.tick(30_000);
  assert.deepEqual(await never, []);
});
test('a typed whois shows in the log', async () => {
  const { s, session, texts } = await online();
  session.raw('WHOIS n');
  s.receive(':s 311 Ryan n user host * :Real Name');
  assert.ok(texts('*').at(-1).includes('Real Name'));
});
test('logging in later keeps the open channels', async () => {
  const { session, s, net } = await online();
  const result = session.login('Ryan', 'hunter2');
  assert.equal(s.readyState, 3);
  const again = welcome({ login: true });
  assert.deepEqual(await result, { ok: true });
  assert.ok(again.sent.includes('JOIN #a'));
  assert.equal(net().account, 'Ryan');
});
test('a failed later login goes back to being a guest', async () => {
  const { session } = await online();
  const result = session.login('Ryan', 'nope');
  sock().open();
  sock().receive(`:s CAP * LS :${CAPS}`, ':s CAP * ACK :sasl', ':s 904 Ryan :failed');
  await flush();
  const guest = welcome();
  assert.equal((await result).reason, 'bad-password');
  assert.ok(guest.sent.includes('JOIN #a'));
  assert.ok(!guest.sent.includes('AUTHENTICATE PLAIN'));
});
test('a joined channel opens when the user asked for it', async () => {
  const { session, s, store } = await online();
  session.join('#b');
  joined(s, '#b');
  assert.equal(store.active.bufferKey, '#b');
  s.receive(':op!u@h INVITE Ryan #c');
  joined(s, '#forced');
  assert.equal(store.active.bufferKey, '#b');
});
test('a name registered during the visit is used when reconnecting', async () => {
  const { s, session } = await online();
  session.setLogin('Ryan', 'hunter2');
  s.drop();
  mock.timers.tick(1000);
  const again = welcome({ login: true });
  assert.ok(again.sent.includes('AUTHENTICATE PLAIN'));
});
test('a name being held by services still lets its owner in', async () => {
  const { session, events } = make();
  const result = session.connect({ name: 'Ryan', password: 'x' });
  sock().open();
  sock().receive(':s 432 * Ryan :Held for registered user');
  assert.match(sock().sent.at(-1), /^NICK Ryan_\d\d$/);
  sock().receive(`:s CAP * LS :${CAPS}`, ':s CAP * ACK :sasl', ':s 903 * :ok', ':s 001 Ryan_11 :hi', ':s 422 x :none');
  assert.equal((await result).ok, true);
  assert.equal(events.at(-1)[0], 'name-lost');
});
test('a name that can never work is given up on', async () => {
  const { session } = make();
  const result = session.connect({ name: '9x', password: 'x' });
  sock().open();
  for (let i = 0; i < 6; i++) sock().receive(':s 432 * 9x :Erroneous');
  assert.equal((await result).reason, 'bad-name');
});
test('a dropped guest is not shown as logged in', async () => {
  const { s, net } = await online();
  s.receive(':s 900 Ryan Ryan!u@h Ryan :You are now logged in as Ryan.');
  assert.equal(net().account, 'Ryan');
  s.drop();
  mock.timers.tick(1000);
  welcome();
  assert.equal(net().account, null);
});
test('many messages at once are paced, in order', async () => {
  const { s, session } = await online();
  for (let i = 0; i < 12; i++) session.send('#a', `m${i}`);
  const sent = () => s.sent.filter(l => l.startsWith('PRIVMSG')).map(l => l.split(':m')[1]);
  assert.equal(sent().length, 5);
  mock.timers.tick(1000);
  assert.equal(sent().length, 6);
  for (let i = 0; i < 6; i++) mock.timers.tick(1000);
  assert.deepEqual(sent(), Array.from({ length: 12 }, (_, i) => String(i)));
});
test('messages still waiting when the connection drops are reported', async () => {
  const { s, session, buffer } = await online();
  for (let i = 0; i < 8; i++) session.send('#a', `m${i}`);
  s.drop();
  assert.match(buffer('#a').messages.at(-1).text, /3 messages weren’t sent/);
  mock.timers.tick(1000);
  const again = welcome();
  mock.timers.tick(5000);
  assert.ok(!again.sent.some(l => l.startsWith('PRIVMSG')));
});
const page = (s, from, count) => {
  s.receive(':s BATCH +h chathistory #a');
  for (let i = from; i < from + count; i++) s.receive(`@batch=h;msgid=m${i};time=${new Date(Date.UTC(2023, 0, 1, 0, i)).toISOString()} :n!u@h PRIVMSG #a :old${i}`);
  s.receive(':s BATCH -h');
};
test('everything missed while away is fetched, however long it was', async () => {
  const { s, texts } = await online();
  page(s, 0, 50);
  s.drop();
  mock.timers.tick(1000);
  const again = welcome();
  joined(again, '#a');
  page(again, 150, 50);
  assert.equal(again.sent.at(-1), 'CHATHISTORY BEFORE #a msgid=m150 50');
  page(again, 100, 50);
  assert.equal(again.sent.at(-1), 'CHATHISTORY BEFORE #a msgid=m100 50');
  const asked = again.sent.length;
  page(again, 40, 60);
  assert.equal(again.sent.length, asked);
  assert.deepEqual(texts('#a'), Array.from({ length: 200 }, (_, i) => `old${i}`));
});
test('a gap too long to fill is marked', async () => {
  const { s, buffer } = await online();
  page(s, 0, 50);
  s.drop();
  mock.timers.tick(1000);
  const again = welcome();
  joined(again, '#a');
  for (let i = 0; i < 12; i++) page(again, 2000 - i * 50, 50);
  assert.equal(again.sent.filter(l => l.includes('BEFORE')).length, 9);
  const gap = buffer('#a').messages.findIndex(m => /missing/.test(m.text));
  assert.equal(buffer('#a').messages[gap - 1].text, 'old49');
});
test('answers to a typed command appear where it was typed', async () => {
  const { s, session, buffer } = await online();
  const infos = () => buffer('#a').messages.filter(m => m.kind === 'info').map(m => m.text);
  session.raw('WHOIS n', { typed: true });
  s.receive(':s 311 Ryan n user host * :Real Name', ':s 318 Ryan n :End of /WHOIS list.');
  assert.ok(infos().at(-1).includes('Real Name'));
  session.raw('NAMES #a', { typed: true });
  s.receive(':s 353 Ryan = #a :@op n', ':s 366 Ryan #a :End');
  assert.equal(infos().at(-1), 'In #a: @op n');
  session.raw('TOPIC #a', { typed: true });
  s.receive(':s 332 Ryan #a :Hello');
  assert.equal(infos().at(-1), 'Topic for #a: Hello');
  session.raw('AWAY :lunch', { typed: true });
  s.receive(':s 306 Ryan :You have been marked as being away');
  assert.equal(infos().at(-1), 'You have been marked as being away');
  const count = infos().length;
  s.receive(':s 353 Ryan = #a :@op n', ':s 366 Ryan #a :End');
  assert.equal(infos().length, count);
});
test('a long list of channels is rejoined in lines the server accepts', async () => {
  const { session } = make();
  const channels = Array.from({ length: 50 }, (_, i) => `#channel-with-a-long-name-${i}`);
  session.connect({ name: 'Ryan', channels });
  const lines = welcome().sent.filter(l => l.startsWith('JOIN'));
  assert.ok(lines.every(l => l.length < 450));
  assert.deepEqual(lines.flatMap(l => l.slice(5).split(',')), channels);
});
test('an account can be used under another name', async () => {
  const { session, net } = make();
  const result = session.connect({ name: 'Ryan_phone', account: 'Ryan', password: 'hunter2' });
  const s = welcome({ nick: 'Ryan_phone', login: true });
  assert.equal((await result).ok, true);
  assert.ok(s.sent.includes('NICK Ryan_phone'));
  assert.ok(s.sent.includes(`AUTHENTICATE ${btoa('Ryan\0Ryan\0hunter2')}`));
  assert.deepEqual([net().me, net().account], ['Ryan_phone', 'Ryan']);
  session.login('Ryan_desk', 'hunter2', 'Ryan');
  const again = welcome({ nick: 'Ryan_desk', login: true });
  assert.ok(again.sent.includes('NICK Ryan_desk'));
  assert.ok(again.sent.includes(`AUTHENTICATE ${btoa('Ryan\0Ryan\0hunter2')}`));
});
test('someone logged in is still warned when their name belongs to another account', async () => {
  const { s, events } = await online({ connect: { password: 'x' }, login: true });
  s.receive(':NickServ!s@s NOTICE Ryan :This nickname is registered and has protection enabled. If it belongs to you, type',
    ':NickServ!s@s NOTICE Ryan :Your nickname will be changed in 1 minute if you do not identify.');
  assert.deepEqual(events.at(-1), ['name-owned', 'Ryan', 60]);
});
