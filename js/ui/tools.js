// The SwiftIRC buttons: everything people used to type at NickServ and
// ChanServ. Only networks marked `swiftirc` in config.js get these.
import { checkPassword } from '../services.js';
import { el, icon, iconButton } from './dom.js';
import { accountField, field, openDialog } from './dialog.js';
import { PROBLEMS, nameProblem } from './welcome.js';

const ANSWERS = {
  taken: 'That’s already registered.',
  'not-allowed': 'That name can’t be registered.',
  'weak-password': 'NickServ wants a stronger password. Try a longer one.',
  'bad-email': 'That email address doesn’t look right.',
  'wrong-email': 'That isn’t the email address on this account.',
  'bad-code': 'That code isn’t right. Check it and try again.',
  'nothing-pending': 'That request has expired or was already used.',
  'not-registered': 'That name isn’t registered.',
  'not-logged-in': 'Log in first.',
  unconfirmed: 'Confirm your name first, then try again.',
  'not-operator': 'You need to be an operator in this channel.',
  denied: 'You don’t have permission to do that here.',
  'not-found': 'They weren’t on the list.',
  timeout: 'No answer from the network’s services. Try again.',
};
// Replies like "wait 30 seconds" already say it best, as does anything unfamiliar.
export const explain = result => ANSWERS[result.code] ?? result.text;

const ROLES = [['operator', 'Operator', 5], ['half-operator', 'Half-operator', 4], ['voice', 'Voice', 3]];
const value = (dialog, name) => dialog.dialog.querySelector(`[name="${name}"]`)?.value.trim() ?? '';
const passwordField = (label = 'Password') => field(label, { name: 'new-password', type: 'password', autocomplete: 'new-password' }, 'At least 10 characters, no spaces.');
const emailField = hint => field('Email', { name: 'email', type: 'email', autocomplete: 'email' }, hint);

export function install(app) {
  const { store } = app;
  // network id -> {unconfirmed: {name, password, code, stay}, owned: {name, seconds}, lost: name, dismissed}
  const states = new Map();
  const stateOf = id => { if (!states.has(id)) states.set(id, {}); return states.get(id); };
  const change = (id, patch) => { Object.assign(stateOf(id), patch); app.emit('banners'); };

  app.on('session', session => {
    const { id } = session.network;
    if (!session.network.swiftirc) return;
    states.delete(id);
    session.on('name-owned', (name, seconds) => change(id, { owned: { name, seconds } }));
    session.on('name-lost', name => change(id, { lost: name }));
    session.on('registration', account => { if (account) change(id, { owned: null }); });
    // Services remind people about unconfirmed names when they log in.
    session.on('notice', (nick, text) => {
      if (nick !== 'NickServ' || stateOf(id).unconfirmed || !/CONFIRM REGISTER|is not confirmed|must be confirmed/i.test(text)) return;
      const code = /CONFIRM REGISTER ([A-Za-z0-9]+)/.exec(text)?.[1] ?? null;
      change(id, { unconfirmed: { name: store.networks.get(id).account ?? store.networks.get(id).me, code } });
    });
  });
  store.on(({ what, networkId }) => {
    const state = states.get(networkId), me = store.networks.get(networkId)?.me;
    if (what !== 'network' || !state) return;
    if (state.owned && state.owned.name !== me) change(networkId, { owned: null });
    if (state.lost && state.lost.toLowerCase() === me?.toLowerCase()) change(networkId, { lost: null });
  });

  // ---- banners ----------------------------------------------------------

  const bar = (text, ...buttons) => el('div', { class: 'banner' }, el('span', {}, text), buttons.map(([label, onclick, kind = '']) =>
    el('button', { type: 'button', class: `button small ${kind}`, data: { key: `banner ${label}` }, onclick }, label)));

  app.banners.push({
    id: 'account',
    draw() {
      const network = store.networks.get(store.active.networkId);
      if (!app.services.has(network.id) || network.status !== 'online') return null;
      const { unconfirmed, owned, lost, dismissed } = stateOf(network.id);
      if (lost) return bar(`Someone else is using ${lost}.`, ['Take my name back', () => takeBack(network.id, lost), 'primary']);
      if (unconfirmed) return bar('Confirm within 1 day to keep this name.', ['Confirm my name', () => confirmName(network.id), 'primary']);
      if (owned) {
        const loggedIn = Boolean(network.account);
        const when = owned.seconds === null ? 'soon' : owned.seconds >= 60 ? `in ${Math.round(owned.seconds / 60)} minute${owned.seconds >= 120 ? 's' : ''}` : `in ${owned.seconds} seconds`;
        return bar(`${owned.name} belongs to someone else. ${loggedIn ? 'Your' : 'Unless you log in, your'} name will be changed ${when}.`,
          ...(loggedIn ? [] : [['Log in', () => logIn(network.id), 'primary']]), ['Pick another name', () => rename(network.id)]);
      }
      if (network.account || dismissed) return null;
      return bar(`Keep the name ${network.me}?`, ['Register', () => registerName(network.id), 'primary'], ['Log in', () => logIn(network.id)], ['Not now', () => change(network.id, { dismissed: true }), 'quiet']);
    },
  });

  async function takeBack(id, name) {
    const result = await app.services.get(id).recoverName(name);
    if (!result.ok) return openDialog({ title: `Couldn’t get ${name} back`, body: el('p', {}, explain(result)), actions: [{ label: 'OK' }] });
    if (store.networks.get(id).me.toLowerCase() !== name.toLowerCase()) app.sessions.get(id).raw(`NICK ${name}`);
  }

  // ---- names ------------------------------------------------------------

  function rename(id) {
    const dialog = openDialog({
      title: 'Pick another name', body: field('Name', { name: 'new-name', maxlength: 30, autocapitalize: 'off', spellcheck: 'false' }),
      actions: [{
        label: 'Change name', kind: 'primary', run() {
          const name = value(dialog, 'new-name'), bad = nameProblem(name);
          if (bad) { dialog.say(bad); return false; }
          app.sessions.get(id).raw(`NICK ${name}`);
        },
      }, { label: 'Cancel' }],
    });
  }

  function logIn(id) {
    const dialog = openDialog({
      title: 'Log in',
      body: [field('Name', { name: 'login-name', value: store.networks.get(id).me, autocomplete: 'username' }), accountField('login-account'),
        field('Password', { name: 'login-password', type: 'password', autocomplete: 'current-password' }), staySignedIn()],
      actions: [{
        label: 'Log in', kind: 'primary', async run() {
          const name = value(dialog, 'login-name'), account = value(dialog, 'login-account'), password = dialog.dialog.querySelector('[name=login-password]').value;
          if (!name || !password) { dialog.say('Enter your name and password.'); return false; }
          dialog.say('Logging in…', 'info');
          const result = await app.sessions.get(id).login(name, password, account);
          if (result.ok) return app.rememberLogin(id, { name, account, password, staySignedIn: dialog.dialog.querySelector('[name=stay]').checked });
          dialog.say(PROBLEMS[result.reason] ?? result.text);
          dialog.dialog.querySelector('[name=login-password]').value = '';
          return false;
        },
      }, { label: 'Cancel' }],
    });
  }
  app.logIn = logIn;
  const staySignedIn = () => el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'stay' }),
    el('span', {}, 'Stay signed in', el('small', {}, 'Saves your password in this browser. Leave it off on a shared computer.')));

  function registerName(id) {
    const name = store.networks.get(id).me;
    const dialog = openDialog({
      title: `Register ${name}`,
      body: [el('p', {}, 'Registering means nobody else can use your name, and lets you own channels.'), passwordField(), emailField('Used if you forget your password.'), staySignedIn()],
      actions: [{
        label: 'Register name', kind: 'primary', async run() {
          const password = dialog.dialog.querySelector('[name=new-password]').value, email = value(dialog, 'email');
          const bad = checkPassword(password, name) ?? (/^\S+@\S+\.\S+$/.test(email) ? null : 'Enter your email address.');
          if (bad) { dialog.say(bad); return false; }
          const stay = dialog.dialog.querySelector('[name=stay]').checked;
          dialog.say('Registering…', 'info');
          const result = await app.services.get(id).registerName(password, email);
          if (!result.ok) { dialog.say(result.code === 'taken' ? `${name} is already registered. If it’s yours, log in instead.` : explain(result)); return false; }
          change(id, { unconfirmed: { name, password, stay, code: result.data.code } });
          if (!result.data.code) confirmName(id);
        },
      }, { label: 'Cancel' }],
    });
  }

  async function confirmName(id) {
    const pending = stateOf(id).unconfirmed;
    const { name } = pending;
    const done = () => {
      if (pending.password) app.rememberLogin(id, { name, account: name, password: pending.password, staySignedIn: pending.stay });
      change(id, { unconfirmed: null });
      openDialog({ title: `${name} is yours`, body: el('p', {}, 'Use your name and password to log in from now on.'), actions: [{ label: 'Done', kind: 'primary' }] });
    };
    if (pending.code) {
      const result = await app.services.get(id).confirmName(pending.code);
      if (result.ok) return done();
      pending.code = null;
    }
    const dialog = openDialog({
      title: `Confirm ${name}`, body: [el('p', {}, 'Enter the code from the email NickServ sent you.'), field('Code', { name: 'code', spellcheck: 'false' })],
      actions: [{
        label: 'Confirm my name', kind: 'primary', async run() {
          const code = value(dialog, 'code');
          if (!code) { dialog.say('Enter the code first.'); return false; }
          const result = await app.services.get(id).confirmName(code);
          if (!result.ok) { dialog.say(explain(result)); return false; }
          done();
        },
      }, { label: 'Later' }],
    });
  }

  app.forgotPassword = name => {
    const network = app.config.networks.find(n => n.swiftirc);
    const { id } = network;
    let finished = false, account = '', confirmed = false, changed = false;
    const dialog = openDialog({
      title: 'Forgot your password?',
      body: [el('p', {}, 'We’ll have NickServ email you a code.'), field('Account name', { name: 'reset-name', value: name, autocomplete: 'username' }), emailField('The one you registered with.')],
      onClose() { if (!finished) app.forget(id); },
      actions: [{ label: 'Email me a code', kind: 'primary', run: async () => (account ? finish() : request()) }, { label: 'Cancel' }],
    });
    async function request() {
      const wantedName = value(dialog, 'reset-name'), email = value(dialog, 'email');
      if (nameProblem(wantedName) || !email) { dialog.say('Enter your name and email address.'); return false; }
      dialog.say('Asking NickServ…', 'info');
      if (store.networks.get(id)?.status !== 'online') {
        const guest = `WebGuest${Math.floor(1000 + Math.random() * 9000)}`;
        const result = await app.connect(network, { name: guest, joinNothing: true }, { quiet: true });
        if (!result.ok) { if (result.reason !== 'cancelled') dialog.say(PROBLEMS[result.reason] ?? result.text); return false; }
      }
      const result = await app.services.get(id).requestReset(wantedName, email);
      if (!dialog.dialog.isConnected) return undefined;
      if (!result.ok) { dialog.say(explain(result)); return false; }
      account = wantedName;
      dialog.setBody(el('p', {}, `Check your email for a code for ${account}. It works for 1 day.`), field('Code', { name: 'code', spellcheck: 'false' }), passwordField('New password'));
      dialog.dialog.querySelector('[data-action="0"]').textContent = 'Change password';
      dialog.say('');
      dialog.dialog.querySelector('[name=code]').focus();
      return false;
    }
    async function finish() {
      const code = value(dialog, 'code'), password = dialog.dialog.querySelector('[name=new-password]').value;
      const bad = code ? checkPassword(password, account) : 'Enter the code from the email.';
      if (bad) { dialog.say(bad); return false; }
      dialog.say('Changing your password…', 'info');
      // The code works once, so after a setback carry on from the step that failed.
      const services = app.services.get(id);
      if (!changed && store.networks.get(id)?.status !== 'online') { dialog.say('The connection was lost. Close this and ask for a new code.'); return false; }
      if (!confirmed) {
        const result = await services.confirmReset(account, code);
        if (!result.ok) { dialog.say(explain(result)); return false; }
        confirmed = true;
      }
      if (!changed) {
        const result = await services.setPassword(password);
        if (!result.ok) { dialog.say(explain(result)); return false; }
        changed = true;
      }
      const connected = await app.connect(network, { name: account, password, url: app.link.url, channels: app.link.channels.length ? app.link.channels : app.savedChannels(id) });
      if (!connected.ok) { dialog.say(PROBLEMS[connected.reason] ?? connected.text); return false; }
      finished = true;
      return undefined;
    }
  };

  // ---- channels ---------------------------------------------------------

  const registered = channel => channel.modes.split(' ')[0].includes('r');

  function registerChannel(network, channel) {
    if (!network.account) {
      return openDialog({ title: 'Register your name first', body: el('p', {}, 'A channel belongs to a registered name, so register yours before the channel.'),
        actions: [{ label: 'Register my name', kind: 'primary', run: () => { registerName(network.id); } }, { label: 'Cancel' }] });
    }
    const dialog = openDialog({
      title: `Register ${channel.name}`,
      body: [el('p', {}, 'You’ll own the channel, and get operator whenever you join. Channels nobody uses for 30 days are dropped.'), field('What’s it for? (optional)', { name: 'description', maxlength: 200 })],
      actions: [{
        label: `Register ${channel.name}`, kind: 'primary', async run() {
          const result = await app.services.get(network.id).registerChannel(channel.name, value(dialog, 'description'));
          if (!result.ok) { dialog.say(result.code === 'taken' ? `${channel.name} is already registered.` : explain(result)); return false; }
          openDialog({ title: `${channel.name} is registered to you`, body: el('p', {}, 'Use “Who has access” to share the work.'), actions: [{ label: 'Done', kind: 'primary' }] });
        },
      }, { label: 'Cancel' }],
    });
  }

  function showAccess(network, channel) {
    const services = app.services.get(network.id);
    const rows = el('div', {}, el('p', {}, 'Loading…'));
    const name = field('Add someone', { name: 'access-name', placeholder: 'Registered name' });
    const role = el('select', { name: 'role', 'aria-label': 'Role' }, ROLES.map(([v, label]) => el('option', { value: v }, label)));
    const adder = el('div', { class: 'adder' }, name, role, el('button', { type: 'button', class: 'button primary', onclick: add }, 'Add'));
    const dialog = openDialog({ title: `Who has access to ${channel.name}`, wide: true, body: [el('p', { class: 'hint' }, 'These people get their role each time they join, as long as they’re logged in.'), rows, adder], actions: [] });
    dialog.dialog.querySelector('form').addEventListener('submit', event => { event.stopImmediatePropagation(); event.preventDefault(); add(); }, true);
    load();

    async function load() {
      const result = await services.accessList(channel.name);
      if (!result.ok) {
        rows.replaceChildren(el('p', {}, explain(result)));
        adder.hidden = result.code === 'denied';
        return;
      }
      const { entries } = result.data;
      rows.replaceChildren(entries.length ? el('ul', { class: 'rows' }, entries.map(entry => {
        const known = ROLES.find(([, , level]) => level === entry.level);
        return el('li', { data: { access: entry.name } }, el('div', {}, el('strong', {}, entry.name), ' ', el('span', { class: 'hint' }, known ? `${known[1]} (level ${entry.level})` : `Level ${entry.level}`)),
          el('button', { type: 'button', class: 'button small', 'aria-label': `Remove ${entry.name}`, onclick: () => update(services.accessRemove(channel.name, entry.name)) }, 'Remove'));
      })) : el('p', {}, 'Nobody has been added yet.'));
    }
    async function update(request) {
      const result = await request;
      dialog.say(result.ok ? '' : explain(result));
      if (result.ok) await load();
      return result.ok;
    }
    async function add() {
      const input = name.querySelector('input');
      if (!input.value.trim()) return dialog.say('Enter a registered name.');
      if (await update(services.accessAdd(channel.name, input.value.trim(), role.value))) { input.value = ''; input.focus(); }
    }
  }

  function showVideo(network, channel) {
    const services = app.services.get(network.id);
    const dialog = openDialog({ title: `Voice and video in ${channel.name}`, body: el('p', {}, 'Getting your link…') });
    const mayChange = app.session.myRank(channel.key) >= 3;
    const toggle = (label, on) => (mayChange ? el('button', { type: 'button', class: 'button', onclick: async () => {
      dialog.setBody(el('p', {}, on ? 'Turning it on…' : 'Turning it off…'));
      draw(await services.setVideoChat(channel.name, on));
    } }, label) : null);
    function draw(result) {
      if (result.code === 'video-off') {
        return dialog.setBody(el('p', {}, `Voice and video is turned off in ${channel.name}.${mayChange ? '' : ' An operator can turn it on.'}`), toggle('Turn it on', true));
      }
      if (!result.ok) return dialog.setBody(el('p', {}, explain(result)));
      const { link, personal } = result.data;
      dialog.setBody(
        el('p', {}, personal ? 'Opens in a new tab, with your role in this channel.' : 'Opens in a new tab. Log in first if you want your role in this channel.'),
        el('a', { class: 'button primary', href: personal ?? link, target: '_blank', rel: 'noopener noreferrer', onclick: () => dialog.close() }, 'Join voice and video'),
        link ? el('p', { class: 'hint' }, 'To invite others, share ', el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, link)) : null,
        toggle('Turn it off', false));
    }
    services.videoChat(channel.name).then(draw);
  }
  app.videoButton = (network, channel) => (app.services.has(network.id) && channel.joined && registered(channel)
    ? iconButton('video', 'Voice and video', { data: { key: 'video' }, onclick: () => showVideo(network, channel) }) : null);

  app.channelTools.push(
    (network, channel, rank) => (app.services.has(network.id) && rank >= 3 && !registered(channel) ? { label: 'Register channel', run: () => registerChannel(network, channel) } : null),
    (network, channel) => (app.services.has(network.id) && network.account && registered(channel) ? { label: 'Who has access', run: () => showAccess(network, channel) } : null));

  app.sidebarTools = network => {
    const { helpChannel } = app.config;
    if (!app.services.has(network.id) || network.status !== 'online' || network.buffers.get(helpChannel)?.joined) return null;
    return el('button', { type: 'button', class: 'buffer help', data: { key: 'help' }, onclick: () => app.sessions.get(network.id).join(helpChannel) },
      el('span', { class: 'mark', 'aria-hidden': 'true' }, icon('plus')), 'Get help');
  };
}
