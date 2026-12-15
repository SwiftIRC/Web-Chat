// The first thing a visitor sees: pick a name and go.
import { el } from './dom.js';
import { accountField, field } from './dialog.js';

export function nameProblem(name) {
  if (!name) return 'Pick a name first.';
  if (/\s/.test(name)) return 'Names can’t contain spaces. Try an underscore.';
  if (/^[\d-]/.test(name)) return 'Names start with a letter.';
  if (!/^[a-z_\\`^{}|[\]][a-z0-9_\\`^{}|[\]-]*$/i.test(name)) return 'Names can use letters, numbers, _ and -.';
  return null;
}
export const PROBLEMS = {
  'bad-password': 'That password didn’t work. Check it and your account name, then try again.',
  'login-unavailable': 'Logging in isn’t available right now. Try again soon, or join as a guest.',
  'name-in-use': 'Someone is using that name. Try another, or log in if it’s yours.',
  'bad-name': 'The server won’t accept that name. Try another.',
  banned: 'This network has banned your connection.',
  unreachable: 'Couldn’t reach the server. Check your connection and try again.',
};

export function mount(root, app) {
  const { link, config } = app;
  const network = config.networks.find(n => n.id === link.networkId);
  const settings = app.settings.get();
  const saved = settings.networks.find(n => n.id === network.id);
  const channels = [...new Set([...link.channels, ...(saved?.channels ?? [])])];
  // Kept for trying again after a failed automatic login; never put in the page.
  let savedPassword = settings.staySignedIn ? saved?.password ?? '' : '';

  const name = field('Name', { name: 'name', value: link.nick || settings.lastName, maxlength: 30, autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false' });
  const password = field('Password', { name: 'password', type: 'password', autocomplete: 'current-password' });
  const check = (id, label, hint) => el('label', { class: 'check' }, el('input', { type: 'checkbox', name: id }), el('span', {}, label, hint ? el('small', {}, hint) : null));
  const account = el('div', { class: 'account-fields', hidden: true }, accountField('account'), password,
    network.swiftirc ? check('staySignedIn', 'Stay signed in', 'Saves your password in this browser. Leave it off on a shared computer.') : null,
    network.swiftirc ? el('button', { type: 'button', class: 'link-button', onclick: () => app.forgotPassword(elements.account.value.trim() || elements.name.value.trim()) }, 'Forgot your password?') : null);
  const channelField = channels.length ? field('Channels to join', { name: 'channels', value: channels.join(', ') }) : null;
  const problem = el('p', { class: 'form-status', role: 'alert' });
  const button = el('button', { class: 'button primary', type: 'submit' }, 'Start chatting');

  const form = el('form', { class: 'welcome-form', novalidate: true, onsubmit: submit },
    el('h1', {}, `Welcome to ${network.name}`),
    el('p', { class: 'lede' }, 'Pick a name and you’re in. No account needed.'),
    name, check('hasAccount', 'I have an account'), account, channelField, problem, button);
  const page = el('main', { class: 'welcome' }, el('div', { class: 'welcome-art', 'aria-hidden': 'true' }), form);
  const { elements } = form;
  elements.hasAccount.addEventListener('change', () => {
    account.hidden = !elements.hasAccount.checked;
    if (!account.hidden) elements.password.focus();
  });

  const say = text => { problem.textContent = text ?? ''; };
  const busy = on => { button.disabled = on; button.textContent = on ? 'Connecting…' : 'Start chatting'; };

  async function submit(event) {
    event.preventDefault();
    const nick = elements.name.value.trim();
    const bad = nameProblem(nick);
    say(bad);
    if (bad) return elements.name.focus();
    const usePassword = elements.hasAccount.checked;
    const accountName = elements.account.value.trim();
    const password = elements.password.value || ((accountName || nick) === saved?.account ? savedPassword : '');
    if (usePassword && !password) { say('Enter your password, or untick “I have an account”.'); return elements.password.focus(); }
    const typed = elements.channels?.value.split(',').map(c => c.trim()).filter(Boolean).map(c => (c.startsWith('#') ? c : `#${c}`));
    await go({ name: nick, account: usePassword ? accountName : '', password: usePassword ? password : '', staySignedIn: usePassword && Boolean(elements.staySignedIn?.checked), channels: typed?.length ? typed : undefined, url: link.url });
  }

  async function go(options) {
    busy(true);
    say('');
    const result = await app.connect(network, options);
    busy(false);
    elements.password.value = '';
    if (result.ok) { if (elements.staySignedIn) elements.staySignedIn.checked = false; return; }
    if (result.reason === 'cancelled') return;
    app.show('welcome');
    say(PROBLEMS[result.reason] ?? result.text);
    if (result.reason === 'bad-password') {
      savedPassword = '';
      elements.password.placeholder = '';
      elements.hasAccount.checked = true;
      account.hidden = false;
      elements.password.focus();
    } else elements.name.focus();
  }

  root.replaceChildren(page);
  const stop = app.on('screen', screen => {
    page.hidden = screen !== 'welcome';
    if (!page.hidden) elements.name.focus();
  });
  if (savedPassword) {
    elements.name.value = saved.nick || saved.account;
    if (elements.name.value !== saved.account) elements.account.value = saved.account;
    elements.hasAccount.checked = elements.staySignedIn.checked = true;
    elements.password.placeholder = 'Using your saved password';
    account.hidden = false;
    go({ name: saved.nick || saved.account, account: saved.account, password: saved.password, staySignedIn: true, channels: saved.channels.length ? saved.channels : undefined, url: saved.url });
  } else elements.name.focus();
  return () => { stop(); root.replaceChildren(); };
}
