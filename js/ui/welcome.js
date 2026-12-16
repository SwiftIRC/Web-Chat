// The first thing a visitor sees: pick a name and go.
import { el } from './dom.js';
import { stripFormat } from '../format.js';
import { typedChannels } from '../links.js';
import { accountField, field } from './dialog.js';

export function nameProblem(name) {
  if (!name) return 'Pick a name first.';
  if (/\s/.test(name)) return 'Names can’t contain spaces. Try an underscore.';
  if (/^[\d-]/.test(name)) return 'Names start with a letter.';
  if (!/^[a-z_\\`^{}|[\]][a-z0-9_\\`^{}|[\]-]*$/i.test(name)) return 'Names can use letters, numbers, _ and -.';
  return null;
}
const PROBLEMS = {
  'bad-password': 'That password didn’t work. Check it and your account name, then try again.',
  'login-unavailable': 'Logging in isn’t available right now. Try again soon, or join as a guest.',
  'name-in-use': 'Someone is using that name. Try another, or log in if it’s yours.',
  'bad-name': 'The server won’t accept that name. Try another.',
  banned: 'This network has banned your connection.',
};
/** What to tell someone whose connection failed, with the server's own words where they help. */
export function problemText({ reason, text }) {
  if (!PROBLEMS[reason]) return text;
  return ['banned', 'bad-name'].includes(reason) && text ? `${PROBLEMS[reason]} The server said: ${stripFormat(text)}` : PROBLEMS[reason];
}

export function mount(root, app) {
  const { link, config } = app;
  const network = config.networks.find(n => n.id === link.networkId);
  const settings = app.settings.get();
  const saved = settings.networks.find(n => n.id === network.id);
  // The first channel joined is the one that opens, so the order matters.
  const order = network.swiftirc ? config.suggestedChannels.map(c => c.toLowerCase()) : [];
  const place = entry => { const at = order.indexOf(entry.split(' ')[0].toLowerCase()); return at < 0 ? order.length : at; };
  const inOrder = list => [...list].sort((a, b) => place(a) - place(b));
  const channels = inOrder([...new Set([...link.channels, ...(saved?.channels ?? [])])]);
  // Kept for trying again after a failed automatic login; never put in the page.
  let savedPassword = settings.staySignedIn ? saved?.password ?? '' : '';

  const name = field('Name', { name: 'name', value: link.nick || settings.lastName, maxlength: 30, autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false' });
  const password = field('Password', { name: 'password', type: 'password', autocomplete: 'current-password' });
  const check = (id, label, hint) => el('label', { class: 'check' }, el('input', { type: 'checkbox', name: id }), el('span', {}, label, hint ? el('small', {}, hint) : null));
  const account = el('div', { class: 'account-fields', hidden: true }, accountField('account'), password,
    network.swiftirc ? check('staySignedIn', 'Stay signed in', 'Saves your password in this browser. Leave it off on a shared computer.') : null,
    network.swiftirc ? el('button', { type: 'button', class: 'link-button', onclick: () => app.forgotPassword(elements.account.value.trim() || elements.name.value.trim()) }, 'Forgot your password?') : null);
  // Folded away for newcomers, open for anyone who arrives with channels of their own.
  const start = channels.length ? channels : network.swiftirc ? [config.defaultChannel] : [];
  const summary = el('summary', {});
  const suggested = (network.swiftirc ? config.suggestedChannels : []).map(chan =>
    el('button', { type: 'button', class: 'chip', onclick: () => toggle(chan) }, chan));
  const picker = el('details', { class: 'channel-picker', open: channels.length > 0 }, summary,
    suggested.length ? el('div', { class: 'suggested', role: 'group', 'aria-label': 'Suggested channels' }, suggested) : null,
    field('Channels to join', { name: 'channels', value: start.join(', '), autocapitalize: 'off', spellcheck: 'false' }, 'Separate them with commas. You can join more later.'));
  const channelInput = picker.querySelector('input');
  const nameOf = entry => entry.split(' ')[0].toLowerCase();
  function toggle(chan) {
    const picked = typedChannels(channelInput.value);
    const without = picked.filter(c => nameOf(c) !== chan.toLowerCase());
    channelInput.value = (without.length < picked.length ? without : inOrder([...picked, chan])).join(', ');
    showPicked();
  }
  function showPicked() {
    const picked = typedChannels(channelInput.value);
    const names = picked.map(c => c.split(' ')[0]);
    summary.replaceChildren(names.length ? `Joining ${names.join(', ')}` : 'Not joining any channels yet', ' ', el('span', { class: 'change' }, 'Change'));
    for (const chip of suggested) chip.setAttribute('aria-pressed', String(picked.some(c => nameOf(c) === chip.textContent.toLowerCase())));
  }
  channelInput.addEventListener('input', showPicked);
  showPicked();
  const problem = el('p', { class: 'form-status', role: 'alert' });
  const button = el('button', { class: 'button primary', type: 'submit' }, 'Start chatting');

  const form = el('form', { class: 'welcome-form', novalidate: true, onsubmit: submit },
    el('h1', {}, `Welcome to ${network.name}`),
    el('p', { class: 'lede' }, 'Pick a name and you’re in. No account needed.'),
    name, check('hasAccount', 'I have an account'), account, picker, problem, button,
    network.swiftirc && config.classicClient ? el('a', { class: 'classic', href: config.classicClient }, 'Looking for a classic theme?') : null);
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
    await go({ name: nick, account: usePassword ? accountName : '', password: usePassword ? password : '', staySignedIn: usePassword && Boolean(elements.staySignedIn?.checked), channels: typedChannels(channelInput.value), url: link.url });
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
    say(problemText(result));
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
    go({ name: saved.nick || saved.account, account: saved.account, password: saved.password, staySignedIn: true, channels: saved.channels.length ? inOrder(saved.channels) : undefined, url: saved.url });
  } else elements.name.focus();
  return () => { stop(); root.replaceChildren(); };
}
