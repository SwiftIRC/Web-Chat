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
  assert.equal(await page.eval(() => document.querySelector('[name=channels]').value), '#bullshit, #discord, #swiftirc');
  assert.equal(await page.eval(() => server.sockets.length), 0);
  await page.type('[name=name]', 'Ryan');
  await page.press('Start chatting');
  await page.until(() => server.sent.includes('JOIN #bullshit,#discord,#swiftirc'));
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
