import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openChat, closeBrowser } from '../browser.js';

after(closeBrowser);
const BOX = '.composer textarea';
const atBottom = () => { const e = document.querySelector('.scroller'); return e.scrollHeight - e.scrollTop - e.clientHeight < 4; };
const fill = (page, count, prefix = 'line') => page.eval((n, p) => { for (let i = 0; i < n; i++) server.say(i % 2 ? 'n' : 'Kat', '#swiftirc', `${p} ${i}`); }, count, prefix);

test('messages show who said what, safely', async () => {
  const page = await openChat();
  await page.eval(() => {
    server.say('Kat', '#swiftirc', '<script>window.hacked=1</script> \x02bold\x02 https://a.io/x?y=1. see #help');
    server.say('Kat', '#swiftirc', 'again');
  });
  await page.seeText('<script>window.hacked=1</script>');
  assert.equal(await page.eval(() => document.querySelectorAll('.messages script').length), 0);
  assert.deepEqual(await page.eval(() => { const a = document.querySelector('.messages a'); return [a.href, a.target, a.rel]; }), ['https://a.io/x?y=1', '_blank', 'noopener noreferrer']);
  assert.equal((await page.texts('.chat-group .author')).filter(t => t === 'Kat').length, 1);
  await page.press('#help');
  await page.until(() => document.querySelector('.channel-header h1').innerText === '#help');
  await page.close();
});
test('comings and goings are one line that opens', async () => {
  const page = await openChat();
  await page.eval(() => server.receive(':a!u@h JOIN #swiftirc * :r', ':b!u@h JOIN #swiftirc * :r', ':a!u@h PART #swiftirc :gone fishing'));
  await page.seeText('2 joined, 1 left');
  assert.equal(await page.eval(() => document.body.innerText.includes('gone fishing')), false);
  await page.click('.traffic summary');
  await page.seeText('gone fishing');
  await page.close();
});
test('images load only when asked', async () => {
  const page = await openChat();
  await page.eval(() => server.say('Kat', '#swiftirc', `look ${location.origin}/images/logo-64.png`));
  await page.press('Show image');
  assert.equal(await page.eval(() => new URL(document.querySelector('.messages img.preview').src).pathname), '/images/logo-64.png');
  assert.equal(await page.eval(() => document.querySelector('.messages img.preview').referrerPolicy), 'no-referrer');
  await page.close();
});
test('a broken image says so', async () => {
  const page = await openChat();
  await page.eval(() => server.say('Kat', '#swiftirc', 'look http://127.0.0.1:1/cat.png'));
  await page.press('Show image');
  await page.seeText('That image couldn’t be loaded.');
  await page.close();
});
test('sending, new lines, and input-method typing', async () => {
  const page = await openChat();
  await page.type(BOX, 'hello');
  await page.key('Enter', { shift: true });
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), 'hello\n');
  await page.eval(s => document.querySelector(s).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true })), BOX);
  assert.ok(!(await page.sent()).some(l => l.startsWith('PRIVMSG')));
  await page.key('Enter');
  await page.until(() => server.sent.includes('PRIVMSG #swiftirc :hello'));
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), '');
  await page.until(() => [...document.querySelectorAll('.message-text')].filter(t => t.innerText === 'hello').length === 1);
  await page.key('ArrowUp');
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), 'hello\n'.trim());
  await page.close();
});
test('drafts stay with their channel', async () => {
  const page = await openChat();
  await page.eval(() => server.join('#help'));
  await page.type(BOX, 'half a thought');
  await page.click('[data-buffer="#help"]');
  await page.until(s => document.querySelector(s).value === '', BOX);
  await page.click('[data-buffer="#swiftirc"]');
  await page.until(s => document.querySelector(s).value === 'half a thought', BOX);
  await page.close();
});
test('slash suggests commands and Tab completes names and channels', async () => {
  const page = await openChat();
  await page.type(BOX, '/to');
  await page.seeText('See or change the topic');
  await page.key('Tab');
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), '/topic ');
  await page.type(BOX, 'mo');
  await page.key('Tab');
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), 'Moss: ');
  await page.type(BOX, 'ask ka');
  await page.key('Tab');
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), 'ask Kat ');
  await page.type(BOX, 'see #sw');
  await page.key('Tab');
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), 'see #swiftirc ');
  await page.close();
});
test('Tab leaves the box when there is nothing to complete', async () => {
  const page = await openChat();
  await page.click(BOX);
  await page.key('Tab');
  assert.notEqual(await page.eval(() => document.activeElement.tagName), 'TEXTAREA');
  await page.close();
});
test('a typed password leaves no trace', async () => {
  const page = await openChat();
  await page.type(BOX, '/ns id hunter2secret');
  await page.key('Enter');
  await page.until(() => server.sent.includes('PRIVMSG NickServ :id hunter2secret'));
  await page.key('ArrowUp');
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), '');
  assert.equal(await page.eval(() => document.body.innerText.includes('hunter2secret')), false);
  await page.close();
});
test('reading back is not interrupted by new messages', async () => {
  const page = await openChat();
  await fill(page, 60);
  await page.seeText('line 59');
  await page.until(atBottom);
  await page.eval(() => { document.querySelector('.scroller').scrollTop = 300; });
  await page.until(() => document.querySelector('.scroller').scrollTop === 300);
  await fill(page, 2, 'fresh');
  await page.seeText('New messages');
  assert.equal(await page.eval(() => document.querySelector('.scroller').scrollTop), 300);
  await page.press('New messages');
  await page.until(atBottom);
  await fill(page, 1, 'last');
  await page.seeText('last 0');
  await page.until(atBottom);
  await page.close();
});
test('scrolling up fetches older messages once and keeps the place', async () => {
  const page = await openChat();
  await page.eval(() => {
    server.say('Kat', '#help', 'x');
    server.history = words => {
      const older = words[1] === 'BEFORE';
      server.asked = (server.asked ?? 0) + older;
      if (older && server.asked > 1) return undefined;
      setTimeout(() => {
        server.receive(`:s BATCH +q chathistory ${words[2]}`);
        for (let i = 0; i < 50; i++) server.receive(`@batch=q;msgid=${older ? 'a' : 'b'}${i};time=2026-01-0${older ? 1 : 2}T10:${String(i).padStart(2, '0')}:00.000Z :n!u@h PRIVMSG ${words[2]} :${older ? 'older' : 'recent'} ${i}`);
        server.receive(':s BATCH -q');
      }, 30);
      return true;
    };
    server.join('#hist');
  });
  await page.click('[data-buffer="#hist"]');
  await page.seeText('recent 49');
  await page.until(atBottom);
  const before = await page.eval(() => { const s = document.querySelector('.scroller'); s.scrollTop = 0; const m = [...document.querySelectorAll('.message-text')].find(e => e.innerText === 'recent 0'); return m.getBoundingClientRect().top; });
  await page.seeText('older 49');
  const now = await page.eval(() => [...document.querySelectorAll('.message-text')].find(e => e.innerText === 'recent 0').getBoundingClientRect().top);
  assert.ok(Math.abs(now - before) < 60, `moved ${now - before}px`);
  assert.equal(await page.eval(() => server.asked), 1);
  await page.eval(() => { document.querySelector('.scroller').scrollTop = 0; });
  await page.seeText('This is as far back as it goes');
  await page.close();
});
test('replying', async () => {
  const page = await openChat();
  await page.eval(() => server.receive('@msgid=abc :Kat!u@h PRIVMSG #swiftirc :lunch?'));
  await page.seeText('lunch?');
  await page.eval(() => document.querySelector('.message:last-child .reply').focus());
  await page.press('Reply to Kat');
  await page.seeText('Replying to Kat');
  await page.type(BOX, 'yes');
  await page.key('Enter');
  await page.until(() => server.sent.includes('@+draft/reply=abc PRIVMSG #swiftirc :yes'));
  await page.until(() => document.querySelector('.quote')?.innerText.includes('lunch?'));
  assert.equal(await page.visible('.replying'), false);
  await page.close();
});
test('typing is shown', async () => {
  const page = await openChat();
  await page.eval(() => server.receive('@+typing=active :Kat!u@h TAGMSG #swiftirc', '@+typing=active :n!u@h TAGMSG #swiftirc'));
  await page.seeText('Kat and n are typing');
  await page.type(BOX, 'h');
  await page.until(() => server.sent.includes('@+typing=active TAGMSG #swiftirc'));
  await page.type(BOX, '/ns id x');
  await page.close();
});
test('a channel you were removed from offers to rejoin', async () => {
  const page = await openChat();
  await page.eval(() => server.receive(':Kat!u@h KICK #swiftirc Ryan :oops'));
  await page.seeText('was kicked by Kat (oops)');
  await page.press('Join');
  await page.until(() => document.querySelector('.composer textarea') && server.sent.filter(l => l === 'JOIN #swiftirc').length === 2);
  await page.close();
});
test('a large paste asks before flooding the channel', async () => {
  const page = await openChat();
  await page.eval(s => { const b = document.querySelector(s); b.value = Array.from({ length: 12 }, (_, i) => `l${i}`).join('\n'); b.dispatchEvent(new Event('input', { bubbles: true })); b.focus(); }, BOX);
  await page.key('Enter');
  await page.seeText('Send 12 messages?');
  assert.ok(!(await page.sent()).some(l => l.startsWith('PRIVMSG')));
  await page.press('Send all');
  await page.until(() => server.sent.includes('PRIVMSG #swiftirc :l6'));
  await page.close();
});
test('being moved into a channel while typing takes the text along', async () => {
  const page = await openChat();
  const value = () => page.eval(s => document.querySelector(s).value, BOX);
  await page.click('[data-buffer="*"]');
  await page.until(() => document.querySelector('.channel-header h1').innerText === 'Network log');
  await page.eval(() => { server.auto = false; });
  await page.type(BOX, '/join #late');
  await page.key('Enter');
  await page.type(BOX, '/ns id hunter');
  await page.eval(() => server.join('#late'));
  await page.until(() => document.querySelector('.channel-header h1').innerText === '#late');
  await page.key('2');
  assert.equal(await value(), '/ns id hunter2');
  await page.click('[data-buffer="*"]');
  await page.until(() => document.querySelector('.channel-header h1').innerText === 'Network log');
  assert.equal(await value(), '');
  // Choosing another place yourself leaves the draft where it was.
  await page.type(BOX, '/whois Kat');
  await page.click('[data-buffer="#swiftirc"]');
  await page.until(() => document.querySelector('.channel-header h1').innerText === '#swiftirc');
  assert.equal(await value(), '');
  await page.close();
});
test('one enormous line asks first too', async () => {
  const page = await openChat();
  await page.eval(s => { const b = document.querySelector(s); b.value = 'word '.repeat(4000); b.dispatchEvent(new Event('input', { bubbles: true })); b.focus(); }, BOX);
  await page.key('Enter');
  await page.seeText('Send 50 messages?');
  await page.close();
});
test('text that cannot be sent stays in the box', async () => {
  const page = await openChat();
  const value = () => page.eval(s => document.querySelector(s).value, BOX);
  await page.type(BOX, 'ns identify hunter2secret');
  await page.key('Enter');
  await page.seeText('looks like it has a password in it');
  assert.equal(await value(), 'ns identify hunter2secret');
  assert.ok(!(await page.sent()).some(l => l.includes('hunter2secret')));
  await page.eval(() => { server.auto = false; server.socket.drop(); });
  await page.seeText('Reconnecting');
  await page.type(BOX, 'are you there?');
  await page.key('Enter');
  await page.seeText('that wasn’t sent');
  assert.equal(await value(), 'are you there?');
  await page.close();
});
test('nothing typed is left for the next person', async () => {
  const page = await openChat();
  await page.type(BOX, 'sent by Ryan');
  await page.key('Enter');
  await page.type(BOX, 'a private draft');
  await page.press('Settings');
  await page.press('Leave SwiftIRC');
  await page.see('.welcome');
  await page.type('[name=name]', 'Alice');
  await page.press('Start chatting');
  await page.until(() => document.querySelector('.channel-header h1')?.innerText === '#swiftirc');
  await page.click(BOX);
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), '');
  await page.key('ArrowUp');
  assert.equal(await page.eval(s => document.querySelector(s).value, BOX), '');
  await page.close();
});
