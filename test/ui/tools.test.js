import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openPage, openChat, closeBrowser } from '../browser.js';

after(closeBrowser);
const SAVED = { lastName: 'Ryan', notifications: false, staySignedIn: true, networks: [{ id: 'swiftirc', name: 'SwiftIRC', url: 'wss://fiery.swiftirc.net:4443', protocol: 'text.ircv3.net', account: 'Ryan', password: 'correct-horse', channels: ['#ours'] }] };
// Answers service commands from a table of pattern -> notices.
const answer = (page, table) => page.eval(rows => {
  const { handle } = server;
  server.handle = function (line) {
    const m = /^PRIVMSG (NickServ|ChanServ) :(.*)$/.exec(line);
    if (!m) return handle.call(this, line);
    (server.asked ??= []).push(m[2]);
    for (const [pattern, ...notices] of rows) {
      if (!new RegExp(pattern).test(m[2])) continue;
      for (const n of notices) if (n.startsWith(':')) this.receive(n); else this.notice(m[1], n);
      return;
    }
  };
}, table);
const asked = page => page.eval(() => server.asked ?? []);
const loggedIn = () => openPage('', { server: { password: 'correct-horse' }, stored: SAVED }).then(async page => { await page.until(() => document.querySelector('.channel-header h1')?.innerText === '#ours'); return page; });

test('a guest keeps their name: register, then confirm with one click', async () => {
  const page = await openChat();
  await answer(page, [
    ['^REGISTER', 'Nickname \x02Ryan\x02 registered.', 'All new accounts must be confirmed. To confirm your account, type', '/msg NickServ CONFIRM REGISTER AbC123.', ':s 900 Ryan x Ryan :You are now logged in as Ryan.'],
    ['^CONFIRM REGISTER AbC123$', 'Nick \x02Ryan\x02 has been confirmed.'],
  ]);
  await page.seeText('Keep the name Ryan?');
  await page.press('Register');
  await page.type('[name=new-password]', 'short');
  await page.type('[name=email]', 'a@b.c');
  await page.press('Register name');
  await page.seeText('Use at least 10 characters');
  assert.deepEqual(await asked(page), []);
  await page.type('[name=new-password]', 'correct-horse');
  await page.press('Register name');
  await page.seeText('Confirm within 1 day to keep this name');
  assert.deepEqual(await asked(page), ['REGISTER correct-horse a@b.c']);
  await page.press('Confirm my name');
  await page.seeText('Ryan is yours');
  await page.press('Done');
  await page.until(() => !document.querySelector('.banner'));
  await page.seeText('Logged in as Ryan');
  assert.equal(await page.eval(() => document.documentElement.outerHTML.includes('correct-horse')), false);
  await page.close();
});
test('when the code is emailed, it can be typed in', async () => {
  const page = await openChat();
  await answer(page, [
    ['^REGISTER', 'Nickname \x02Ryan\x02 registered.', 'Your account is not confirmed. To confirm it, follow the instructions that were emailed to you.'],
    ['^CONFIRM REGISTER wrong', 'The registration confirmation code you specified for Ryan is incorrect.'],
    ['^CONFIRM REGISTER right', 'Nick \x02Ryan\x02 has been confirmed.'],
  ]);
  await page.press('Register');
  await page.type('[name=new-password]', 'correct-horse');
  await page.type('[name=email]', 'a@b.c');
  await page.press('Register name');
  await page.type('[name=code]', 'wrong');
  await page.press('Confirm my name');
  await page.seeText('That code isn’t right');
  await page.type('[name=code]', 'right');
  await page.press('Confirm my name');
  await page.seeText('Ryan is yours');
  await page.close();
});
test('the banner can be dismissed, and unknown replies are shown as they are', async () => {
  const page = await openChat();
  await answer(page, [['^REGISTER', 'The moon is full.']]);
  await page.press('Register');
  await page.type('[name=new-password]', 'correct-horse');
  await page.type('[name=email]', 'a@b.c');
  await page.press('Register name');
  await page.seeText('The moon is full.');
  await page.press('Close');
  await page.press('Not now');
  await page.until(() => !document.querySelector('.banner'));
  await page.close();
});
test('registering a channel', async () => {
  const page = await loggedIn();
  await answer(page, [['^REGISTER #new', 'Channel \x02#new\x02 registered under your account: Ryan', ':ChanServ!s@s MODE #new +r']]);
  await page.eval(() => { server.names['#new'] = '@{me}'; server.modes['#new'] = 'nt'; server.join('#new'); });
  await page.click('[data-buffer="#new"]');
  await page.until(() => document.querySelector('.channel-header h1').innerText === '#new');
  await page.press('Channel tools');
  await page.press('Register channel');
  await page.seeText('30 days');
  await page.type('[name=description]', 'A quiet place');
  await page.press('Register #new');
  await page.seeText('#new is registered to you');
  assert.deepEqual(await asked(page), ['REGISTER #new A quiet place']);
  await page.press('Done');
  await page.press('Channel tools');
  assert.ok(!(await page.texts('.tool-list button')).includes('Register channel'));
  await page.close();
});
test('a guest operator is told to register their name first', async () => {
  const page = await openChat();
  await page.eval(() => { server.names['#new'] = '@{me}'; server.modes['#new'] = 'nt'; server.join('#new'); });
  await page.click('[data-buffer="#new"]');
  await page.until(() => document.querySelector('.channel-header h1').innerText === '#new');
  await page.press('Channel tools');
  await page.press('Register channel');
  await page.seeText('Register your name first');
  assert.equal(await page.visible('[name=description]'), false);
  await page.close();
});
test('who has access: list, add, remove', async () => {
  const page = await loggedIn();
  await answer(page, [
    ['LIST$', 'Access list for #ours:', '1: \x02Kat\x02 = 5', '2: \x02Old\x02 = 9 (founder’s friend)', 'End of access list'],
    ['ADD ghost', 'Nick \x02ghost\x02 isn\'t registered.'],
    ['ADD bob AUTOVOICE', '\x02bob\x02 added to #ours access list at privilege AUTOVOICE (level 3)'],
    ['DEL Kat', '\x02Kat\x02 deleted from #ours access list.'],
  ]);
  await page.press('Channel tools');
  await page.press('Who has access');
  await page.seeText('Kat');
  await page.see('[data-access=Kat]');
  assert.match(await page.text('[data-access=Kat]'), /Operator/);
  assert.match(await page.text('[data-access=Old]'), /Level 9/);
  await page.type('[name=access-name]', 'ghost');
  await page.press('Add');
  await page.seeText('That name isn’t registered');
  await page.type('[name=access-name]', 'bob');
  await page.eval(() => { document.querySelector('[name=role]').value = 'voice'; });
  await page.press('Add');
  await page.until(() => server.asked.includes('ACCESS #ours ADD bob AUTOVOICE'));
  await page.until(() => server.asked.filter(a => a.endsWith('LIST')).length === 2);
  await page.press('Remove Kat');
  await page.until(() => server.asked.includes('ACCESS #ours DEL Kat'));
  await page.close();
});
test('forgotten password, start to finish', async () => {
  const page = await openPage('', { server: { password: 'brand-new-pass' } });
  await answer(page, [
    ['^RESETPASS Ryan wrong', 'Incorrect email address.'],
    ['^RESETPASS Ryan a@b.c', 'Password reset email for \x02Ryan\x02 has been sent.'],
    ['^CONFIRM RESETPASS Ryan c0de', 'You are now identified as \x02Ryan\x02. Change your password now using /msg NickServ SET PASSWORD.'],
    ['^SET PASSWORD', 'Password for \x02Ryan\x02 changed.'],
  ]);
  await page.type('[name=name]', 'Ryan');
  await page.click('[name=hasAccount]');
  await page.press('Forgot your password?');
  await page.type('[name=email]', 'wrong@x');
  await page.press('Email me a code');
  await page.seeText('That isn’t the email address');
  await page.type('[name=email]', 'a@b.c');
  await page.press('Email me a code');
  await page.type('[name=code]', 'c0de');
  await page.type('[name=new-password]', 'brand-new-pass');
  assert.ok(!(await page.sent()).some(l => l.startsWith('JOIN')));
  assert.equal(await page.visible('.shell'), false);
  await page.press('Change password');
  await page.see('.shell');
  await page.seeText('Logged in as Ryan');
  assert.ok((await page.sent()).includes('JOIN #swiftirc'));
  await page.close();
});
test('giving up on a reset disconnects', async () => {
  const page = await openPage();
  await answer(page, [['^RESETPASS', 'Password reset email for \x02Ryan\x02 has been sent.']]);
  await page.click('[name=hasAccount]');
  await page.press('Forgot your password?');
  await page.type('[name=reset-name]', 'Ryan');
  await page.type('[name=email]', 'a@b.c');
  await page.press('Email me a code');
  await page.see('[name=code]');
  await page.press('Close');
  await page.until(() => server.socket.readyState === 3);
  assert.equal(await page.visible('.welcome'), true);
  await page.close();
});
test('a guest using someone’s name can log in or change it', async () => {
  const page = await openChat({ server: { password: 'correct-horse' } });
  const warn = () => page.eval(() => server.notice('NickServ', 'This nickname is registered and has protection enabled. If it belongs to you, type', '/msg NickServ IDENTIFY Ryan password to identify to your account.', 'Your nickname will be changed in 1 minute if you do not identify.'));
  await warn();
  await page.seeText('Ryan belongs to someone else');
  await page.seeText('in 1 minute');
  assert.equal(await page.eval(() => document.body.innerText.includes('Keep the name')), false);
  await page.press('Pick another name');
  await page.type('[name=new-name]', 'Ryan2');
  await page.press('Change name');
  await page.until(() => server.sent.includes('NICK Ryan2'));
  await page.until(() => !document.body.innerText.includes('belongs to someone else'));
  await warn();
  await page.press('Log in');
  await page.type('[name=login-name]', 'Ryan');
  await page.type('[name=login-password]', 'nope-nope-nope');
  await page.press('Log in');
  await page.seeText('That password didn’t work');
  await page.type('[name=login-password]', 'correct-horse');
  await page.press('Log in');
  await page.seeText('Logged in as Ryan');
  await page.until(() => !document.querySelector('dialog'));
  await page.close();
});
test('an account holder can take their name back', async () => {
  const page = await openPage('', { server: { password: 'correct-horse', taken: ['Ryan'] }, stored: SAVED });
  await answer(page, [['^RECOVER Ryan', 'The user with your nick has been removed.']]);
  await page.seeText('Someone else is using Ryan');
  await page.eval(() => { server.options.taken = []; });
  await page.press('Take my name back');
  await page.until(() => server.sent.at(-1) === 'NICK Ryan');
  await page.until(() => !document.body.innerText.includes('Someone else is using'));
  await page.close();
});
test('asking for help joins the help channel', async () => {
  const page = await openChat();
  await page.press('Get help');
  await page.until(() => document.querySelector('.channel-header h1').innerText === '#help');
  await page.close();
});
const VC_ON = ['Video chat for #ours: https://vc.swiftirc.net/ours', 'Your personal video chat link (opens with your channel role):', 'https://vc.swiftirc.net/ours#i=SeCrEt'];
test('joining voice and video', async () => {
  const page = await loggedIn();
  await answer(page, [['^VC #ours$', ...VC_ON]]);
  await page.press('Voice and video');
  await page.see('dialog a.primary');
  assert.deepEqual(await page.eval(() => { const a = document.querySelector('dialog a.primary'); return [a.innerText, a.href, a.target, a.rel]; }),
    ['Join voice and video', 'https://vc.swiftirc.net/ours#i=SeCrEt', '_blank', 'noopener noreferrer']);
  await page.seeText('https://vc.swiftirc.net/ours');
  assert.equal(await page.eval(() => document.body.innerText.includes('SeCrEt')), false);
  await page.press('Close');
  await page.click('[data-buffer="*"]');
  await page.until(() => document.querySelector('.channel-header h1').innerText === 'Network log');
  assert.equal(await page.eval(() => document.body.innerText.includes('SeCrEt')), false);
  assert.equal(await page.visible('[aria-label="Voice and video"]'), false);
  await page.close();
});
test('turning voice and video on and off is for operators', async () => {
  const page = await loggedIn();
  await answer(page, [['^VC #ours$', 'Video chat isn\'t enabled here — an op can run /msg ChanServ VC #ours SET ENABLED ON.'], ['SET ENABLED ON', 'Done.']]);
  await page.press('Voice and video');
  await page.seeText('Voice and video is turned off in #ours');
  assert.equal(await page.eval(() => [...document.querySelectorAll('dialog button')].some(b => b.innerText === 'Turn it on')), false);
  await page.press('Close');
  await page.eval(() => server.receive(':ChanServ!s@s MODE #ours +o Ryan'));
  await page.until(() => [...document.querySelectorAll('.members h2')].some(h => h.innerText === 'Operators 2'));
  await page.press('Voice and video');
  await page.press('Turn it on');
  await page.until(() => server.asked.includes('VC #ours SET ENABLED ON'));
  await page.close();
});
test('voice and video needs a registered channel', async () => {
  const page = await openChat();
  await page.eval(() => { server.modes['#new'] = 'nt'; server.join('#new'); });
  await page.click('[data-buffer="#new"]');
  await page.until(() => document.querySelector('.channel-header h1').innerText === '#new');
  assert.equal(await page.visible('[aria-label="Voice and video"]'), false);
  await page.close();
});
test('a password reset can be picked up after something goes wrong', async () => {
  const page = await openPage('', { server: { password: 'brand-new-pass' } });
  await answer(page, [
    ['^RESETPASS', 'Password reset email for \x02Ryan\x02 has been sent.'],
    ['^CONFIRM RESETPASS', 'You are now identified as \x02Ryan\x02.'],
    ['^SET PASSWORD first-choice-pw', 'Please try again with a more obscure password.'],
    ['^SET PASSWORD brand-new-pass', 'Password for \x02Ryan\x02 changed.'],
  ]);
  await page.type('[name=name]', 'Ryan');
  await page.click('[name=hasAccount]');
  await page.press('Forgot your password?');
  await page.type('[name=email]', 'a@b.c');
  await page.press('Email me a code');
  await page.type('[name=code]', 'c0de');
  await page.type('[name=new-password]', 'first-choice-pw');
  await page.press('Change password');
  await page.seeText('stronger password');
  await page.eval(() => { server.options.password = 'not-yet-synced'; });
  await page.type('[name=new-password]', 'brand-new-pass');
  await page.press('Change password');
  await page.seeText('That password didn’t work');
  await page.eval(() => { server.options.password = 'brand-new-pass'; });
  await page.press('Change password');
  await page.seeText('Logged in as Ryan');
  assert.deepEqual(await asked(page), ['RESETPASS Ryan a@b.c', 'CONFIRM RESETPASS Ryan c0de', 'SET PASSWORD first-choice-pw', 'SET PASSWORD brand-new-pass']);
  await page.close();
});
test('logging in part way through can keep the name you have', async () => {
  const page = await openChat({ name: 'Ryan_phone', server: { password: 'correct-horse' } });
  await page.press('Log in');
  assert.equal(await page.eval(() => document.querySelector('[name=login-name]').value), 'Ryan_phone');
  await page.type('[name=login-account]', 'Ryan');
  await page.type('[name=login-password]', 'correct-horse');
  await page.press('Log in');
  await page.seeText('Logged in as Ryan');
  assert.equal(await page.text('.me strong'), 'Ryan_phone');
  await page.until(() => !document.querySelector('dialog'));
  await page.eval(() => server.notice('NickServ', 'This nickname is registered and has protection enabled.', 'Your nickname will be changed in 1 minute if you do not identify.'));
  await page.seeText('Ryan_phone belongs to someone else. Your name will be changed in 1 minute.');
  await page.press('Pick another name');
  await page.close();
});
