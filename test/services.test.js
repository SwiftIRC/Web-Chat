import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServices, checkPassword } from '../js/services.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const sent = [], claimed = [];
  let listener;
  const session = { raw: l => sent.push(l), on: (_n, fn) => { listener = fn; return () => { listener = null; }; } };
  const services = createServices(session, { timeout: 10_000 });
  // Delivers notices, then waits out the quiet period that ends a reply.
  const reply = async (from, ...lines) => {
    for (const line of lines) claimed.push(listener(from, line));
    mock.timers.tick(500);
    await flush();
  };
  return { services, sent, claimed, reply };
}
const ask = async (call, from, ...lines) => {
  const s = setup();
  const result = call(s.services);
  await flush();
  await s.reply(from, ...lines);
  return { ...s, result: await result };
};

const REGISTERED = [
  'Nickname \x02WebChatTest488\x02 registered.',
  'All new accounts must be confirmed. To confirm your account, type',
  '\x02/msg NickServ CONFIRM REGISTER AbCdEf123456789\x02.',
  'Your account will expire, if not confirmed, in 1 day.',
];

test('registering a name picks up the confirmation code', async () => {
  const { result, sent, claimed } = await ask(s => s.registerName('correct-horse', 'a@b.c'), 'NickServ', ...REGISTERED);
  assert.deepEqual(sent, ['PRIVMSG NickServ :REGISTER correct-horse a@b.c']);
  assert.equal(result.ok, true);
  assert.equal(result.data.code, 'AbCdEf123456789');
  assert.deepEqual(claimed, [true, true, true, true]);
});
test('when the code is only emailed, it is missing from the result', async () => {
  const { result } = await ask(s => s.registerName('correct-horse', 'a@b.c'), 'NickServ', REGISTERED[0],
    'Your account is not confirmed. To confirm it, follow the instructions that were emailed to you.');
  assert.deepEqual([result.ok, result.data.code], [true, null]);
});
test('known refusals are named', async () => {
  const cases = [
    ['Nickname \x02Ryan\x02 is already registered!', 'taken'],
    ['Nickname \x02Ryan\x02 may not be registered.', 'not-allowed'],
    ['Please wait 30 seconds before using the REGISTER command again.', 'wait'],
    ['You must have been using this nick for at least 60 seconds to register.', 'wait'],
    ['Please try again with a more obscure password. Passwords should be at least', 'weak-password'],
    ['\x02a@b\x02 is not a valid e-mail address.', 'bad-email'],
  ];
  for (const [line, code] of cases) {
    const { result } = await ask(s => s.registerName('correct-horse', 'a@b'), 'NickServ', line);
    assert.deepEqual([result.ok, result.code], [false, code], line);
  }
});
test('refusals when registering a channel', async () => {
  const cases = [
    ['You must be a channel operator to register the channel.', 'not-operator'],
    ['You must confirm your account before you can register a channel.', 'unconfirmed'],
    ['Channel \x02#a\x02 is already registered!', 'taken'],
    ['Sorry, you have already reached your limit of \x0220\x02 channels.', 'limit'],
    ['You need to be identified to use this command.', 'not-logged-in'],
    ['Access denied.', 'denied'],
  ];
  for (const [line, code] of cases) {
    const { result } = await ask(s => s.registerChannel('#a', ''), 'ChanServ', line);
    assert.deepEqual([result.ok, result.code], [false, code], line);
  }
});
test('registering a channel', async () => {
  const { result, sent } = await ask(s => s.registerChannel('#a', 'A place\r\nQUIT'), 'ChanServ', 'Channel \x02#a\x02 registered under your account: Ryan');
  assert.deepEqual(sent, ['PRIVMSG ChanServ :REGISTER #a A placeQUIT']);
  assert.equal(result.ok, true);
});
test('wording we do not know is passed on unchanged', async () => {
  const { result } = await ask(s => s.registerChannel('#a', ''), 'ChanServ', 'The moon is \x02full\x02.', 'Try later.');
  assert.deepEqual(result, { ok: false, code: 'unknown', text: 'The moon is full.\nTry later.', data: {} });
});
test('silence times out', async () => {
  const s = setup();
  const result = s.services.recoverName('Ryan');
  await flush();
  mock.timers.tick(10_000);
  assert.equal((await result).code, 'timeout');
});
test('only the service that was asked can answer', async () => {
  const s = setup();
  const result = s.services.registerChannel('#a', '');
  await flush();
  await s.reply('NickServ', 'Nickname registered.');
  await s.reply('ChanServ_', 'Channel #a registered under your account: x');
  await s.reply('ChanServ', 'Access denied.');
  assert.deepEqual(s.claimed, [false, false, true]);
  assert.equal((await result).code, 'denied');
});
test('requests to one service wait their turn', async () => {
  const s = setup();
  const one = s.services.confirmName('abc'), two = s.services.recoverName('Ryan');
  await flush();
  assert.equal(s.sent.length, 1);
  await s.reply('NickServ', 'Nick \x02Ryan\x02 has been confirmed.');
  assert.equal((await one).ok, true);
  await flush();
  assert.equal(s.sent[1], 'PRIVMSG NickServ :RECOVER Ryan');
  await s.reply('NickServ', 'You have regained control of \x02Ryan\x02.');
  assert.equal((await two).ok, true);
});
test('confirming with a wrong or stale code', async () => {
  const wrong = await ask(s => s.confirmName('x'), 'NickServ', 'The registration confirmation code you specified for Ryan is incorrect.');
  assert.equal(wrong.result.code, 'bad-code');
  assert.deepEqual(wrong.sent, ['PRIVMSG NickServ :CONFIRM REGISTER x']);
  const stale = await ask(s => s.confirmName('x'), 'NickServ', 'There is no registration confirmation pending for Ryan.');
  assert.equal(stale.result.code, 'nothing-pending');
});
test('recovering a name', async () => {
  for (const line of ['Ghost with your nick has been killed.', 'Services\' hold on \x02Ryan\x02 has been released.', 'The user with your nick has been removed. Use this command again', 'No one is using your nick, and services are not holding it.'])
    assert.equal((await ask(s => s.recoverName('Ryan'), 'NickServ', line)).result.ok, true, line);
});
test('asking for a password reset', async () => {
  const good = await ask(s => s.requestReset('Ryan', 'a@b.c'), 'NickServ', 'Password reset email for \x02Ryan\x02 has been sent.');
  assert.deepEqual(good.sent, ['PRIVMSG NickServ :RESETPASS Ryan a@b.c']);
  assert.equal(good.result.ok, true);
  assert.equal((await ask(s => s.requestReset('x', 'a@b.c'), 'NickServ', 'Nick \x02x\x02 isn\'t registered.')).result.code, 'not-registered');
  assert.equal((await ask(s => s.requestReset('x', 'a@b.c'), 'NickServ', 'Incorrect email address.')).result.code, 'wrong-email');
});
test('finishing a password reset confirms, then sets the password', async () => {
  const s = setup();
  const confirmed = s.services.confirmReset('Ryan', 'c0de');
  await flush();
  await s.reply('NickServ', 'You are now identified as \x02Ryan\x02. Change your password now using /msg NickServ SET PASSWORD.');
  assert.equal((await confirmed).ok, true);
  const result = s.services.setPassword('new-password-1');
  await flush();
  await s.reply('NickServ', 'Password for \x02Ryan\x02 changed.');
  assert.equal((await result).ok, true);
  assert.deepEqual(s.sent, ['PRIVMSG NickServ :CONFIRM RESETPASS Ryan c0de', 'PRIVMSG NickServ :SET PASSWORD new-password-1']);
  const bad = await ask(x => x.confirmReset('Ryan', 'nope'), 'NickServ', 'The password reset code you specified for Ryan is incorrect.');
  assert.equal(bad.result.code, 'bad-code');
  assert.equal(bad.sent.length, 1);
});
test('changing who has access', async () => {
  for (const [role, level] of [['operator', 'AUTOOP'], ['half-operator', 'AUTOHALFOP'], ['voice', 'AUTOVOICE']]) {
    const { sent, result } = await ask(s => s.accessAdd('#a', 'bob', role), 'ChanServ', `\x02bob\x02 added to #a access list at privilege ${level} (level 5)`);
    assert.deepEqual(sent, [`PRIVMSG ChanServ :ACCESS #a ADD bob ${level}`]);
    assert.equal(result.ok, true);
  }
  const removed = await ask(s => s.accessRemove('#a', 'bob'), 'ChanServ', '\x02bob\x02 deleted from #a access list.');
  assert.deepEqual([removed.sent[0], removed.result.ok], ['PRIVMSG ChanServ :ACCESS #a DEL bob', true]);
  const missing = await ask(s => s.accessRemove('#a', 'bob'), 'ChanServ', '\x02bob\x02 not found on #a access list.');
  assert.equal(missing.result.code, 'not-found');
  const stranger = await ask(s => s.accessAdd('#a', 'bob', 'voice'), 'ChanServ', 'Masks and unregistered users may not be on access lists.');
  assert.equal(stranger.result.code, 'not-registered');
  const absent = await ask(s => s.accessAdd('#a', 'bob', 'voice'), 'ChanServ', 'Nick \x02bob\x02 isn\'t currently in use.');
  assert.equal(absent.result.code, 'not-registered');
});
test('reading the access list in both layouts', async () => {
  const want = [{ name: 'Ryan', level: 10 }, { name: 'bob', level: 5 }];
  const table = await ask(s => s.accessList('#a'), 'ChanServ', 'Access list for #a:', 'Number  Level  Mask  Description', '1       10     Ryan', '2       5      bob   A friend', 'End of access list');
  assert.deepEqual(table.result.data.entries, want);
  const flexible = await ask(s => s.accessList('#a'), 'ChanServ', 'Access list for #a:', '\x021\x02: \x02Ryan\x02 = 10', '\x022\x02: \x02bob\x02 = 5 (A friend)', 'End of access list');
  assert.deepEqual(flexible.result.data.entries, want);
  const empty = await ask(s => s.accessList('#a'), 'ChanServ', '#a access list is empty.');
  assert.deepEqual([empty.result.ok, empty.result.data.entries], [true, []]);
  assert.equal((await ask(s => s.accessList('#a'), 'ChanServ', 'Access denied.')).result.code, 'denied');
});
const VC_ON = ['Video chat for #a: https://vc.swiftirc.net/a', 'Your personal video chat link (opens with your channel role):', 'https://vc.swiftirc.net/a#i=SeCrEt-1'];
test('video chat gives a link to share and one to keep', async () => {
  const on = await ask(s => s.videoChat('#a'), 'ChanServ', ...VC_ON);
  assert.deepEqual(on.sent, ['PRIVMSG ChanServ :VC #a']);
  assert.deepEqual(on.result.data, { link: 'https://vc.swiftirc.net/a', personal: 'https://vc.swiftirc.net/a#i=SeCrEt-1' });
  assert.ok(!on.result.text.includes('SeCrEt'));
  const guest = await ask(s => s.videoChat('#a'), 'ChanServ', VC_ON[0]);
  assert.deepEqual(guest.result.data, { link: 'https://vc.swiftirc.net/a', personal: null });
  const odd = await ask(s => s.videoChat('#a'), 'ChanServ', 'Video chat for #a: javascript:alert(1)');
  assert.equal(odd.result.ok, false);
});
test('video chat that is off, and switching it on', async () => {
  const off = await ask(s => s.videoChat('#a'), 'ChanServ', 'Video chat isn\'t enabled here — an op can run \x02/msg ChanServ VC #a SET ENABLED ON\x02.');
  assert.equal(off.result.code, 'video-off');
  const s = setup();
  const result = s.services.setVideoChat('#a', true);
  await flush();
  await s.reply('ChanServ', 'Whatever it says.');
  await flush();
  await s.reply('ChanServ', ...VC_ON);
  assert.equal((await result).ok, true);
  assert.deepEqual(s.sent, ['PRIVMSG ChanServ :VC #a SET ENABLED ON', 'PRIVMSG ChanServ :VC #a']);
});
test('passwords are checked before they are sent', () => {
  assert.equal(checkPassword('correct-horse', 'Ryan'), null);
  for (const bad of ['short', 'has a space in it', 'Ryan', 'ryanryanryan', '', 'tab\tinpassword', 'x'.repeat(51)]) {
    if (bad === 'ryanryanryan') assert.ok(checkPassword(bad, 'RyanRyanRyan'));
    else assert.ok(checkPassword(bad, 'Ryan'), bad);
  }
});
test('people named like JavaScript internals are not services', () => {
  const s = setup();
  for (const nick of ['constructor', 'toString', '__proto__']) assert.doesNotThrow(() => s.reply(nick, 'hi'));
  assert.deepEqual(s.claimed, [false, false, false]);
});
