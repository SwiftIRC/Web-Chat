import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openPage, openChat, closeBrowser } from '../browser.js';

after(closeBrowser);
const LINK = '?perform=/server+-j+%23bullshit,%23discord,%23swiftirc+wss://irc.swiftirc.net:4443';
const saved = (extra = {}) => ({
  lastName: 'Ryan', notifications: false, staySignedIn: true,
  networks: [{ id: 'swiftirc', name: 'SwiftIRC', url: 'wss://fiery.swiftirc.net:4443', protocol: 'text.ircv3.net', account: 'Ryan', password: 'correct-horse', channels: ['#saved'] }], ...extra,
});

test('a newcomer picks a name and is in #swiftirc', async () => {
  const page = await openPage();
  await page.seeText('Welcome to SwiftIRC');
  assert.equal(await page.visible('[name=password]'), false);
  assert.equal((await page.sent()).length, 0);
  await page.type('[name=name]', 'Ryan');
  await page.press('Start chatting');
  await page.until(() => document.querySelector('.channel-header h1')?.innerText === '#swiftirc');
  assert.ok((await page.sent()).includes('JOIN #swiftirc'));
  assert.equal(await page.visible('.welcome'), false);
  assert.deepEqual(page.errors, []);
  await page.close();
});
test('an unusable name is explained before connecting', async () => {
  const page = await openPage();
  for (const [name, hint] of [['', 'Pick a name'], ['my name', 'spaces'], ['9lives', 'start with a letter']]) {
    if (name) await page.type('[name=name]', name);
    await page.press('Start chatting');
    await page.seeText(hint);
  }
  assert.equal(await page.eval(() => server.sockets.length), 0);
  await page.close();
});
test('the website link shows its channels and waits for the button', async () => {
  const page = await openPage(LINK);
  assert.equal(await page.eval(() => document.querySelector('[name=channels]').value), '#swiftirc, #discord, #bullshit');
  assert.equal(await page.eval(() => server.sockets.length), 0);
  await page.type('[name=name]', 'Ryan');
  await page.press('Start chatting');
  await page.until(() => server.sent.includes('JOIN #swiftirc,#discord,#bullshit'));
  await page.until(() => document.querySelector('.channel-header h1')?.innerText === '#swiftirc');
  assert.equal(await page.eval(() => server.socket.url), 'wss://irc.swiftirc.net:4443');
  await page.close();
});
test('logging in', async () => {
  const page = await openPage('', { server: { password: 'correct-horse' } });
  await page.type('[name=name]', 'Ryan');
  await page.click('[name=hasAccount]');
  await page.type('[name=password]', 'wrong-password');
  await page.press('Start chatting');
  await page.seeText('That password didn’t work');
  assert.equal(await page.eval(() => document.querySelector('[name=password]').value), '');
  assert.equal(await page.eval(() => document.activeElement.name), 'password');
  await page.type('[name=password]', 'correct-horse');
  await page.press('Start chatting');
  await page.see('.shell');
  assert.ok(!(await page.eval(() => JSON.stringify(localStorage))).includes('correct-horse'));
  await page.close();
});
test('a name in use asks for another', async () => {
  const page = await openPage('', { server: { taken: ['Ryan'] } });
  await page.type('[name=name]', 'Ryan');
  await page.press('Start chatting');
  await page.seeText('using that name');
  await page.type('[name=name]', 'Ryan2');
  await page.press('Start chatting');
  await page.see('.shell');
  await page.close();
});
test('staying signed in survives a reload', async () => {
  const page = await openPage('', { server: { password: 'correct-horse' } });
  await page.type('[name=name]', 'Ryan');
  await page.click('[name=hasAccount]');
  await page.type('[name=password]', 'correct-horse');
  await page.click('[name=staySignedIn]');
  await page.press('Start chatting');
  await page.see('.shell');
  await page.reload();
  await page.see('.shell');
  await page.until(() => document.querySelector('.channel-header h1')?.innerText === '#swiftirc');
  await page.close();
});
test('someone staying signed in is asked before a link adds channels', async () => {
  const page = await openPage('?join=%23fresh', { server: { password: 'correct-horse' }, stored: saved() });
  await page.seeText('This link opens #fresh');
  assert.ok(!(await page.sent()).some(l => l.includes('#fresh')));
  assert.ok((await page.sent()).includes('JOIN #saved'));
  await page.press('Join');
  await page.until(() => document.querySelector('.channel-header h1')?.innerText === '#fresh');
  await page.close();
});
test('a saved password that stopped working returns to the form', async () => {
  const page = await openPage('', { server: { password: 'changed' }, stored: saved() });
  await page.seeText('That password didn’t work');
  assert.equal(await page.eval(() => document.querySelector('[name=name]').value), 'Ryan');
  await page.close();
});
test('a returning guest finds their name and channels', async () => {
  const page = await openPage('', { stored: saved({ staySignedIn: false }) });
  assert.equal(await page.eval(() => document.querySelector('[name=name]').value), 'Ryan');
  assert.equal(await page.eval(() => document.querySelector('[name=channels]').value), '#saved');
  await page.close();
});
test('unread and mention badges', async () => {
  const page = await openChat();
  await page.eval(() => { server.join('#help'); });
  await page.eval(() => { server.say('n', '#help', 'hello'); server.say('n', '#help', 'Ryan: hi'); server.say('Kat', 'Ryan', 'psst'); });
  await page.until(() => document.querySelector('[data-buffer="#help"] .badge')?.innerText.startsWith('1'));
  assert.ok(await page.eval(() => document.querySelector('[data-buffer="#help"]').classList.contains('unread')));
  assert.match(await page.text('[data-buffer="kat"] .badge'), /^1/);
  assert.match(await page.text('.rail .badge'), /^2/);
  await page.click('[data-buffer="#help"]');
  await page.until(() => !document.querySelector('[data-buffer="#help"] .badge'));
  await page.close();
});
test('names from the network are only ever text', async () => {
  const page = await openChat();
  await page.eval(() => { server.topics['#<b>x'] = '<img src=x onerror="window.hacked=1">'; server.join('#<b>x'); });
  await page.click('[data-buffer="#<b>x"]');
  await page.seeText('<img src=x');
  assert.equal(await page.eval(() => document.querySelectorAll('.shell b, .shell img[src=x]').length), 0);
  assert.equal(await page.eval(() => window.hacked ?? null), null);
  await page.close();
});
test('leaving a channel', async () => {
  const page = await openChat();
  await page.eval(() => server.join('#help'));
  await page.click('[data-buffer="#help"]');
  await page.press('Leave #help');
  await page.until(() => !document.querySelector('[data-buffer="#help"]'));
  assert.ok((await page.sent()).includes('PART #help'));
  await page.close();
});
test('a lost connection is shown and comes back', async () => {
  const page = await openChat();
  await page.eval(() => { server.auto = false; server.socket.drop(); });
  await page.seeText('Reconnecting');
  await page.eval(() => { server.auto = true; });
  await page.until(() => server.sockets.length === 2 && !document.body.innerText.includes('Reconnecting'));
  await page.close();
});
test('a redraw never swallows a click', async () => {
  const page = await openChat();
  await page.eval(() => server.join('#help'));
  await page.see('[data-buffer="#help"]');
  const kept = await page.eval(async () => {
    const button = document.querySelector('[data-buffer="#help"]');
    document.querySelector('.composer textarea').focus();
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    button.focus();
    server.say('Kat', '#help', 'Ryan: hi');
    await new Promise(r => setTimeout(r, 100));
    const held = button.isConnected;
    button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    return held;
  });
  assert.ok(kept);
  await page.until(() => document.querySelector('[data-buffer="#help"] .badge'));
  await page.close();
});
const signedIn = channels => ({ lastName: 'Ryan', notifications: false, staySignedIn: true, networks: [{ id: 'swiftirc', name: 'SwiftIRC', url: 'wss://fiery.swiftirc.net:4443', protocol: 'text.ircv3.net', account: 'Ryan', password: 'correct-horse', channels }] });
test('a signed-in visitor who could not connect stays signed in', async () => {
  const page = await openPage('', { server: { password: 'correct-horse', auto: false }, stored: signedIn(['#ours']) });
  await page.until(() => server.sockets.length === 1);
  await page.eval(() => { server.socket.drop(); server.auto = true; });
  await page.seeText('Couldn’t reach fiery.swiftirc.net.');
  assert.equal(await page.eval(() => document.querySelector('[name=hasAccount]').checked), true);
  await page.press('Start chatting');
  await page.seeText('Logged in as Ryan');
  assert.ok((await page.eval(() => localStorage.getItem('Web-Chat.settings'))).includes('correct-horse'));
  await page.close();
});
test('a link adds to the channels a guest already had', async () => {
  const page = await openPage('?join=%23fresh', { stored: { ...signedIn(['#mine']), staySignedIn: false } });
  assert.equal(await page.eval(() => document.querySelector('[name=channels]').value), '#fresh, #mine');
  await page.close();
});
test('staying signed in is only offered where it works', async () => {
  const page = await openPage('?perform=/server+-j+%23libera+wss://web.libera.chat/webirc/websocket/');
  await page.click('[name=hasAccount]');
  await page.see('[name=password]');
  assert.equal(await page.visible('[name=staySignedIn]'), false);
  await page.close();
});
test('tapping a badge opens the channel instead of leaving it', async () => {
  const page = await openChat();
  await page.eval(() => { server.join('#help'); server.say('Kat', '#help', 'Ryan: hi'); });
  await page.see('[data-buffer="#help"] .badge');
  const under = await page.eval(() => { const r = document.querySelector('[data-buffer="#help"] .badge').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest('button').dataset.buffer ?? 'leave'; });
  assert.equal(under, '#help');
  await page.close();
});
test('the channel list keeps its place', async () => {
  const page = await openChat();
  await page.eval(() => { for (let i = 0; i < 40; i++) server.join(`#room${i}`); });
  await page.until(() => document.querySelectorAll('.buffer').length > 40);
  await page.eval(() => { document.querySelector('.buffers').scrollTop = 400; server.say('Kat', '#room3', 'Ryan: hi'); });
  await page.see('.rail .badge');
  assert.equal(await page.eval(() => document.querySelector('.buffers').scrollTop), 400);
  await page.close();
});
test('a right-click does not freeze the chat', async () => {
  const page = await openChat();
  await page.eval(() => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 })); server.say('Kat', '#swiftirc', 'after the menu'); });
  await page.seeText('after the menu');
  await page.eval(() => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); server.say('Kat', '#swiftirc', 'release never came'); });
  await page.seeText('release never came');
  await page.close();
});
test('a login that stops working says so and offers to log in', async () => {
  const page = await openPage('', { server: { password: 'correct-horse' }, stored: signedIn(['#ours']) });
  await page.until(() => document.querySelector('.channel-header h1')?.innerText === '#ours');
  await page.eval(() => { server.options.password = 'changed-it'; server.socket.drop(); });
  await page.seeText('That password didn’t work');
  await page.press('Log in');
  await page.type('[name=login-password]', 'changed-it');
  await page.press('Log in');
  await page.until(() => !document.querySelector('dialog') && document.body.innerText.includes('Logged in as Ryan'));
  await page.close();
});
test('chatting under another name with an account', async () => {
  const page = await openPage('', { server: { password: 'correct-horse' } });
  const sentLogin = () => page.eval(() => server.sent.filter(l => /^AUTHENTICATE ./.test(l) && l !== 'AUTHENTICATE PLAIN').map(l => atob(l.split(' ')[1]).split('\0')[1]).at(-1));
  await page.type('[name=name]', 'Ryan_phone');
  assert.equal(await page.visible('[name=account]'), false);
  await page.click('[name=hasAccount]');
  await page.type('[name=account]', 'Ryan');
  await page.type('[name=password]', 'correct-horse');
  await page.click('[name=staySignedIn]');
  await page.press('Start chatting');
  await page.seeText('Logged in as Ryan');
  assert.equal(await page.text('.me strong'), 'Ryan_phone');
  assert.equal(await sentLogin(), 'Ryan');
  await page.reload();
  await page.seeText('Logged in as Ryan');
  assert.equal(await page.text('.me strong'), 'Ryan_phone');
  assert.equal(await sentLogin(), 'Ryan');
  await page.close();
});
const joinedFirst = page => page.eval(() => server.sent.filter(l => l.startsWith('JOIN')));
const chosen = page => page.eval(() => document.querySelector('[name=channels]').value);
test('a newcomer can pick channels, or ignore the choice', async () => {
  const page = await openPage();
  assert.equal(await page.visible('[name=channels]'), false);
  await page.seeText('Joining #swiftirc');
  await page.click('.channel-picker summary');
  assert.equal(await chosen(page), '#swiftirc');
  await page.press('#programming');
  await page.press('#swiftirc');
  assert.equal(await chosen(page), '#programming');
  assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.suggested [aria-pressed=true]')].map(b => b.innerText)), ['#programming']);
  await page.type('[name=channels]', '#Programming, mine #other, #mine');
  await page.until(() => document.querySelector('.channel-picker summary').innerText.includes('#Programming, #mine, #other'));
  assert.equal(await page.eval(() => document.querySelectorAll('.suggested [aria-pressed=true]').length), 1);
  await page.type('[name=name]', 'Ryan');
  await page.press('Start chatting');
  await page.see('.shell');
  assert.deepEqual(await joinedFirst(page), ['JOIN #Programming,#mine,#other']);
  await page.close();
});
test('choosing no channels joins none', async () => {
  const page = await openPage();
  await page.type('[name=name]', 'Ryan');
  await page.click('.channel-picker summary');
  await page.press('#swiftirc');
  await page.seeText('Not joining any channels yet');
  await page.press('Start chatting');
  await page.until(() => document.querySelector('.channel-header h1')?.innerText === 'Network log');
  assert.deepEqual(await joinedFirst(page), []);
  await page.close();
});
test('suggestions are for SwiftIRC only, and channel keys survive', async () => {
  const other = await openPage('?perform=/server+-j+%23libera+wss://web.libera.chat/webirc/websocket/');
  await other.see('[name=channels]');
  assert.equal(await other.visible('.suggested'), false);
  await other.close();
  const page = await openPage('?perform=/server+-j+%23club:secret,%23b+wss://irc.swiftirc.net:4443');
  assert.equal(await chosen(page), '#club secret, #b');
  await page.type('[name=name]', 'Ryan');
  await page.press('Start chatting');
  await page.see('.shell');
  assert.deepEqual(await joinedFirst(page), ['JOIN #b', 'JOIN #club secret']);
  await page.close();
});
test('channels are joined in the order they are suggested, then any others', async () => {
  const page = await openPage('', { stored: { ...signedIn(['#mine', '#SwiftIRC']), staySignedIn: false } });
  assert.equal(await chosen(page), '#SwiftIRC, #mine');
  await page.press('#swiftirc');
  assert.equal(await chosen(page), '#mine');
  await page.press('#help');
  await page.press('#swiftirc');
  assert.equal(await chosen(page), '#swiftirc, #help, #mine');
  assert.deepEqual((await page.texts('.suggested button')).slice(0, 3), ['#swiftirc', '#discord', '#bullshit']);
  await page.close();
  const back = await openPage('', { server: { password: 'correct-horse' }, stored: signedIn(['#mine', '#swiftirc']) });
  await back.until(() => document.querySelector('.channel-header h1')?.innerText === '#swiftirc');
  assert.deepEqual(await joinedFirst(back), ['JOIN #swiftirc,#mine']);
  await back.close();
});
test('the landing page points to the classic client', async () => {
  const page = await openPage();
  assert.deepEqual(await page.eval(() => { const a = document.querySelector('.welcome a'); return a && [a.innerText, a.href]; }), ['Looking for a classic theme?', 'https://client.swiftirc.net/']);
  await page.close();
  const other = await openPage('?perform=/server+-j+%23libera+wss://web.libera.chat/webirc/websocket/');
  assert.equal(await other.eval(() => document.querySelectorAll('.welcome a').length), 0);
  await other.close();
});
