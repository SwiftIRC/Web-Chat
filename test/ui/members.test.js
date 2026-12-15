import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openChat as open, closeBrowser } from '../browser.js';

after(closeBrowser);
// Opens a channel where Ryan has the given prefix.
async function openChat(prefix = '') {
  const page = await open();
  await page.eval(p => { server.names.default = `~Dragon &Adm @Kat %Moss +Pip n ${p}{me}`; server.join('#ours'); }, prefix);
  await page.click('[data-buffer="#ours"]');
  await page.until(() => document.querySelectorAll('.member').length === 7);
  return page;
}
const card = (page, nick) => page.click(`.member[data-nick="${nick}"]`);
const last = page => page.sent().then(s => s.at(-1));

test('people are grouped by rank', async () => {
  const page = await openChat();
  assert.deepEqual(await page.texts('.members h2'), ['Owners 1', 'Admins 1', 'Operators 1', 'Half-operators 1', 'Voiced 1', 'Members 2']);
  await page.eval(() => server.receive(':Kat!u@h AWAY :lunch', ':new!u@h JOIN #ours * :r'));
  await page.until(() => document.querySelector('.member[data-nick=Kat]').classList.contains('is-away'));
  await page.until(() => [...document.querySelectorAll('.members h2')].at(-1).innerText === 'Members 3');
  await page.close();
});
test('the panel is only there for channels', async () => {
  const page = await openChat();
  await page.click('[data-buffer="*"]');
  await page.until(() => !document.querySelector('.members').childElementCount);
  await page.close();
});
test('a member sees who someone is and can message them', async () => {
  const page = await openChat();
  await page.eval(() => { server.other = words => { if (words[0] === 'WHOIS') server.receive(':s 311 Ryan Kat u host * :Katherine', ':s 330 Ryan Kat KatAcc :is', ':s 319 Ryan Kat :@#ours #x', ':s 318 Ryan Kat :End'); }; });
  await card(page, 'Kat');
  await page.seeText('Katherine');
  await page.seeText('KatAcc');
  assert.deepEqual(await page.texts('.person-actions button'), ['Message']);
  await page.press('Message');
  await page.until(() => document.querySelector('.channel-header h1').innerText === 'Kat');
  await page.close();
});
test('an operator can kick, with a reason', async () => {
  const page = await openChat('@');
  await card(page, 'n');
  await page.press('Remove from channel');
  await page.seeText('Remove n from #ours?');
  await page.type('[name=reason]', 'spam is bad');
  assert.ok(!(await page.sent()).some(l => l.startsWith('KICK')));
  await page.press('Remove');
  await page.until(() => server.sent.includes('KICK #ours n :spam is bad'));
  await page.close();
});
test('an operator can ban', async () => {
  const page = await openChat('@');
  await page.eval(() => server.say('n', '#ours', 'buy now'));
  await card(page, 'n');
  await page.press('Ban');
  await page.seeText('Ban n from #ours?');
  await page.press('Ban');
  await page.until(() => server.sent.includes('KICK #ours n'));
  assert.ok((await page.sent()).includes('MODE #ours +b *!*@host'));
  await page.close();
});
test('an operator can give and take rank', async () => {
  const page = await openChat('@');
  for (const [nick, button, line] of [['n', 'Make operator', 'MODE #ours +o n'], ['n', 'Give voice', 'MODE #ours +v n'], ['Pip', 'Remove voice', 'MODE #ours -v Pip'], ['Kat', 'Remove operator', 'MODE #ours -o Kat']]) {
    await card(page, nick);
    await page.press(button);
    await page.until(l => server.sent.at(-1) === l, line);
  }
  await page.close();
});
test('you cannot act on yourself', async () => {
  const page = await openChat('@');
  await card(page, 'Ryan');
  await page.seeText('This is you');
  assert.equal(await page.eval(() => document.querySelectorAll('.person-actions button').length), 0);
  await page.close();
});
test('channel tools: topic and bans', async () => {
  const page = await openChat('@');
  await page.press('Channel tools');
  await page.press('Edit topic');
  assert.equal(await page.eval(() => document.querySelector('[name=topic]').value), 'Welcome');
  await page.type('[name=topic]', 'New topic');
  await page.press('Save topic');
  await page.until(() => server.sent.includes('TOPIC #ours :New topic'));
  await page.eval(() => { server.other = words => { if (words.join(' ') === 'MODE #ours +b') server.receive(':s 367 Ryan #ours *!*@bad Kat 1700000000', ':s 368 Ryan #ours :End'); }; });
  await page.press('Channel tools');
  await page.press('Banned people');
  await page.seeText('*!*@bad');
  await page.press('Lift ban on *!*@bad');
  await page.until(() => server.sent.at(-1) === 'MODE #ours -b *!*@bad');
  await page.close();
});
test('ordinary members have no channel tools, unless the topic is open', async () => {
  const page = await openChat();
  assert.equal(await page.visible('[aria-label="Channel tools"]'), false);
  await page.eval(() => server.receive(':Kat!u@h MODE #ours -t'));
  await page.see('[aria-label="Channel tools"]');
  await page.close();
});
test('a refusal from the server is shown', async () => {
  const page = await openChat('@');
  await page.eval(() => server.receive(':s 482 Ryan #ours :You’re not a channel operator'));
  await page.seeText('You’re not a channel operator');
  await page.close();
});
test('five hundred people draw quickly', async () => {
  const page = await openChat();
  const ms = await page.eval(async () => {
    server.names['#big'] = `${Array.from({ length: 500 }, (_, i) => `user${i}`).join(' ')} {me}`;
    server.join('#big');
    document.querySelector('[data-buffer="#ours"]').click();
    await new Promise(r => setTimeout(r, 100));
    const start = performance.now();
    document.querySelector('[data-buffer="#big"]').click();
    while (document.querySelectorAll('.member').length < 501) await new Promise(r => setTimeout(r, 1));
    return performance.now() - start;
  });
  assert.ok(ms < 200, `${Math.round(ms)} ms`);
  await page.close();
});
