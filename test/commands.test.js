import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, splitText, isSecret, COMMANDS } from '../js/commands.js';

const ctx = { target: '#a', isChannel: true };
const raw = text => parseInput(text, ctx)[0].line;

test('each pasted line becomes a message and blank lines are dropped', () => {
  assert.deepEqual(parseInput('one\r\n\r\ntwo', ctx), [
    { type: 'say', target: '#a', text: 'one' }, { type: 'say', target: '#a', text: 'two' }]);
});
test('only the first line of a paste can be a command', () => {
  assert.deepEqual(parseInput('hi\n/quit', ctx).map(a => a.type), ['say', 'say']);
  assert.deepEqual(parseInput('/me waves\n/quit', ctx).map(a => a.type), ['action', 'say']);
});
test('a double slash sends a literal slash', () => {
  assert.equal(parseInput('//shrug', ctx)[0].text, '/shrug');
});
test('channel commands default to the open channel', () => {
  assert.equal(raw('/kick bob too loud'), 'KICK #a bob :too loud');
  assert.equal(raw('/kick #b bob'), 'KICK #b bob');
  assert.equal(raw('/ban bob'), 'MODE #a +b bob!*@*');
  assert.equal(raw('/ban *!*@spam.example'), 'MODE #a +b *!*@spam.example');
  assert.equal(raw('/unban *!*@x'), 'MODE #a -b *!*@x');
  assert.equal(raw('/op bob'), 'MODE #a +o bob');
  assert.equal(raw('/deop bob al'), 'MODE #a -oo bob al');
  assert.equal(raw('/voice bob'), 'MODE #a +v bob');
  assert.equal(raw('/devoice #b bob'), 'MODE #b -v bob');
  assert.equal(raw('/topic new one'), 'TOPIC #a :new one');
  assert.equal(raw('/topic'), 'TOPIC #a');
  assert.equal(raw('/part'), 'PART #a');
  assert.equal(raw('/part #b bye all'), 'PART #b :bye all');
  assert.equal(raw('/invite bob'), 'INVITE bob #a');
});
test('other commands', () => {
  assert.equal(raw('/join help'), 'JOIN #help');
  assert.equal(raw('/join #a,#b key'), 'JOIN #a,#b key');
  assert.equal(raw('/nick Ryan'), 'NICK Ryan');
  assert.equal(raw('/notice bob hi there'), 'NOTICE bob :hi there');
  assert.equal(raw('/whois bob'), 'WHOIS bob');
  assert.equal(raw('/away lunch time'), 'AWAY :lunch time');
  assert.equal(raw('/away'), 'AWAY');
  assert.equal(raw('/cs info #a'), 'PRIVMSG ChanServ :info #a');
  assert.equal(raw('/raw MODE #a +m'), 'MODE #a +m');
  assert.equal(raw('/lusers'), 'lusers');
  assert.equal(raw('/JOIN #x'), 'JOIN #x');
});
test('messages, queries, browsing and quitting', () => {
  assert.deepEqual(parseInput('/msg bob hi you', ctx), [{ type: 'say', target: 'bob', text: 'hi you' }]);
  assert.deepEqual(parseInput('/query bob', ctx), [{ type: 'open', target: 'bob' }]);
  assert.deepEqual(parseInput('/query bob yo', ctx).map(a => a.type), ['open', 'say']);
  assert.deepEqual(parseInput('/me waves', ctx), [{ type: 'action', target: '#a', text: 'waves' }]);
  assert.deepEqual(parseInput('/list', ctx), [{ type: 'browse' }]);
  assert.deepEqual(parseInput('/quit bye', ctx), [{ type: 'quit', text: 'bye' }]);
});
test('missing arguments and misplaced commands explain themselves', () => {
  assert.deepEqual(parseInput('/msg', ctx), [{ type: 'error', text: 'Usage: /msg name message' }]);
  const dm = { target: 'bob', isChannel: false };
  assert.equal(parseInput('/kick al', dm)[0].type, 'error');
  assert.equal(parseInput('/me waves', { target: null })[0].type, 'error');
  assert.equal(parseInput('hello', { target: null })[0].type, 'error');
});
test('lines with passwords are marked secret however they are typed', () => {
  for (const text of ['/ns id pw', '/ns identify pw', '/ns register pw a@b.c', '/msg NickServ identify pw', '/query nickserv id pw',
    '/raw PRIVMSG NickServ :identify pw', '/nickserv identify pw', '/ns set password pw', '/ns confirm register code', '/identify pw'])
    assert.ok(parseInput(text, ctx).some(a => a.type === 'raw' && a.secret), text);
  assert.ok(parseInput('identify pw', { target: 'NickServ', isChannel: false })[0].secret);
  assert.equal(parseInput('/ns info bob', ctx)[0].secret, false);
  assert.equal(isSecret('PRIVMSG #a :identify yourself'), false);
});
test('control characters cannot add protocol lines', () => {
  assert.ok(parseInput('/raw A\0B', ctx).every(a => !/[\r\n\0]/.test(a.line)));
});
test('splitting keeps text whole and within the byte limit', () => {
  const long = 'é'.repeat(300);
  assert.equal(splitText(long, 400).join(''), long);
  assert.ok(splitText(long, 400).every(s => Buffer.byteLength(s) <= 400));
  assert.equal(splitText('👩‍🚀'.repeat(50), 60).join(''), '👩‍🚀'.repeat(50));
  assert.ok(splitText('👩‍🚀'.repeat(50), 60).every(s => s.startsWith('👩‍🚀')));
  assert.deepEqual(splitText('aaa bbb ccc', 8), ['aaa bbb', 'ccc']);
  assert.deepEqual(splitText('short', 400), ['short']);
  assert.ok(splitText('a ' + 'x'.repeat(398) + '👩‍🚀', 400).every(s => Buffer.byteLength(s) <= 400));
  const zalgo = 'a' + '́'.repeat(300);
  assert.equal(splitText(zalgo, 100).join(''), zalgo);
  assert.ok(splitText(zalgo, 100).every(s => Buffer.byteLength(s) <= 100));
});
test('commands are described for the suggestion list', () => {
  const names = COMMANDS.map(c => c.name);
  for (const n of 'join part msg query me notice nick topic kick ban unban op deop voice devoice invite whois away list ns cs raw quit'.split(' ')) assert.ok(names.includes(n), n);
  assert.ok(COMMANDS.every(c => c.help));
});
test('a password command that is not a command is stopped, not sent as chat', () => {
  for (const text of ['/join #staff\n/ns identify hunter2', ' /ns identify hunter2', 'hi\n  /msg NickServ id hunter2', 'ns identify hunter2', 'nickserv register hunter2 a@b.c', '//ns id hunter2', 'x\n/identify hunter2']) {
    const actions = parseInput(text, ctx);
    assert.deepEqual(actions.map(a => a.type), ['error'], text);
    assert.ok(!JSON.stringify(actions).includes('hunter2'));
  }
  assert.equal(parseInput('ns is down again', ctx)[0].type, 'say');
});
test('extra spaces do not hide a password', () => {
  for (const text of ['/ns set  password pw', '/ns   identify  pw', '/raw PRIVMSG  NickServ :identify pw']) assert.equal(parseInput(text, ctx)[0].secret, true, text);
});
