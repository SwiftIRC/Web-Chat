import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFormat, stripFormat, isImageUrl } from '../js/format.js';

test('bold ends where it is switched off', () => {
  assert.deepEqual(parseFormat('\x02hi\x02 x'), [{ text: 'hi', bold: true }, { text: ' x' }]);
});
test('every toggle is recognised', () => {
  const keys = { '\x02': 'bold', '\x1d': 'italic', '\x1f': 'underline', '\x1e': 'strike', '\x11': 'mono', '\x16': 'reverse' };
  for (const [code, key] of Object.entries(keys)) assert.equal(parseFormat(code + 'a')[0][key], true, key);
});
test('reset clears everything', () => {
  assert.deepEqual(parseFormat('\x02\x0304a\x0fb')[1], { text: 'b' });
});
test('palette colours', () => {
  const [s] = parseFormat('\x0304,01red');
  assert.equal(s.fg, '#FF0000');
  assert.equal(s.bg, '#000000');
  assert.equal(s.text, 'red');
});
test('a bare colour code clears the colour', () => {
  assert.deepEqual(parseFormat('\x034a\x03b')[1], { text: 'b' });
});
test('a comma that is not a background colour is kept', () => {
  assert.equal(parseFormat('\x034,hi')[0].text, ',hi');
});
test('hex colours', () => {
  assert.equal(parseFormat('\x04ff8800x')[0].fg, '#ff8800');
});
test('colour 99 means default', () => {
  assert.deepEqual(parseFormat('\x0399x'), [{ text: 'x' }]);
});
test('strip removes all codes', () => {
  assert.equal(stripFormat('\x0304Welcome\x0f 1\x02!'), 'Welcome 1!');
});
test('links keep balanced brackets and drop trailing punctuation', () => {
  const s = parseFormat('see https://a.io/x_(y).');
  assert.equal(s[1].href, 'https://a.io/x_(y)');
  assert.equal(s[2].text, '.');
  assert.equal(parseFormat('(https://a.io)')[1].href, 'https://a.io');
});
test('a link with formatting inside stays one target', () => {
  const s = parseFormat('https://a.io/\x02b\x02');
  assert.deepEqual(s.map(x => x.href), ['https://a.io/b', 'https://a.io/b']);
});
test('only web links are linked', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd'])
    assert.ok(parseFormat(bad).every(s => s.href === undefined), bad);
});
test('markup is plain text', () => {
  assert.equal(parseFormat('<img src=x onerror=1>')[0].text, '<img src=x onerror=1>');
});
test('channels are recognised', () => {
  assert.equal(parseFormat('join #help now')[1].channel, '#help');
  assert.equal(parseFormat('join #help, ok')[1].channel, '#help');
  assert.ok(parseFormat('issue#4 and # alone').every(s => !s.channel));
});
test('empty text gives no segments', () => assert.deepEqual(parseFormat(''), []));
test('image links', () => {
  assert.equal(isImageUrl('https://a.io/b.PNG?w=1'), true);
  assert.equal(isImageUrl('https://a.io/b.html?x=.png'), false);
  assert.equal(isImageUrl('javascript:x.png'), false);
});
