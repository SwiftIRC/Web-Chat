// Wires the pieces together and owns everything that spans networks.
import { config } from '../config.js';
import { parseLink } from './links.js';
import { whyUnreachable } from './reach.js';
import { createServices } from './services.js';
import { createSession, LOG } from './session.js';
import { createSettings } from './settings.js';
import { createStore } from './store.js';
import { el, scheduled } from './ui/dom.js';
import { openDialog } from './ui/dialog.js';
import { richText } from './ui/text.js';
import * as composer from './ui/composer.js';
import * as header from './ui/header.js';
import * as members from './ui/members.js';
import * as messages from './ui/messages.js';
import * as extras from './ui/settings.js';
import * as rail from './ui/rail.js';
import * as sidebar from './ui/sidebar.js';
import * as tools from './ui/tools.js';
import * as welcome from './ui/welcome.js';

const storage = (() => { try { return window.localStorage; } catch { return undefined; } })();
const settings = createSettings(storage);
const store = createStore({ maxMessages: config.maxMessages });
const listeners = {};
let stopWelcome;
const $ = selector => document.querySelector(selector);

const app = {
  config, settings, store,
  link: parseLink(location.search, config),
  sessions: new Map(),
  services: new Map(),
  remembered: new Map(), // network id -> last connect options, for this visit only
  failures: new Map(),   // network id -> why the last connection or login failed
  banners: [],
  chosen: false, // the open channel was picked by hand, not by a join finishing
  channelTools: [], // functions returning {label, run} or null
  headerTools: (network, channel) => members.channelToolsButton(app, network, channel),

  on(name, fn) { (listeners[name] ??= new Set()).add(fn); return () => listeners[name].delete(fn); },
  emit(name, ...args) { for (const fn of listeners[name] ?? []) fn(...args); },

  get session() { return app.sessions.get(store.active.networkId); },
  get buffer() { return store.networks.get(store.active.networkId)?.buffers.get(store.active.bufferKey); },
  networkInfo(id) { return app.sessions.get(id)?.network ?? config.networks.find(n => n.id === id) ?? settings.get().networks.find(n => n.id === id); },

  show(screen) {
    $('#shell').hidden = screen !== 'chat';
    app.emit('screen', screen);
  },

  /** `quiet` connects without leaving the welcome screen or remembering anything. */
  async connect(network, options, { quiet = false } = {}) {
    const { id } = network;
    store.addNetwork(id, network.name);
    if (!app.sessions.has(id)) {
      const session = createSession({ network, store, config });
      app.sessions.set(id, session);
      if (network.swiftirc) app.services.set(id, createServices(session, { timeout: config.servicesTimeout }));
      session.on('login-failed', result => { app.failures.set(id, result); app.emit('banners'); });
      app.emit('session', session);
    }
    app.failures.delete(id);
    const isNew = !app.remembered.has(id);
    const result = await app.sessions.get(id).connect(options);
    if (result.reason === 'unreachable') result.text = await whyUnreachable(options.url ?? network.url);
    if (result.ok && quiet) return result;
    if (result.ok) {
      app.remembered.set(id, options);
      save(network, options);
      if (store.active.networkId === null) store.setActive(id, LOG);
      for (const known of settings.get().networks) if (app.networkInfo(known.id)) store.addNetwork(known.id, known.name);
      app.show('chat');
    } else if (isNew && !app.saved(id)) app.forget(id);
    else if (isNew) { app.sessions.delete(id); app.services.delete(id); }
    return result;
  },
  saved: id => app.entered && settings.get().networks.some(n => n.id === id),
  get entered() { return app.remembered.size > 0; },

  forget(id) {
    app.sessions.get(id)?.disconnect();
    app.emit('forget', id);
    for (const map of [app.sessions, app.services, app.remembered, app.failures]) map.delete(id);
    store.removeNetwork(id);
  },
  async reconnect(id) {
    const options = app.remembered.get(id);
    if (!options) return app.addNetwork(id);
    const result = await app.connect(app.networkInfo(id), { ...options, channels: app.savedChannels(id) ?? [] });
    if (!result.ok && result.reason !== 'cancelled') { app.failures.set(id, result); app.emit('banners'); }
  },
  /** After logging in or registering part way through a visit. */
  rememberLogin(id, login) {
    const options = { ...app.remembered.get(id), ...login };
    app.remembered.set(id, options);
    app.failures.delete(id);
    app.sessions.get(id).setLogin(login.account || login.name, login.password);
    save(app.networkInfo(id), options);
  },
  savedChannels(id) {
    const channels = settings.get().networks.find(n => n.id === id)?.channels;
    return channels?.length ? channels : undefined;
  },

  choose(networkId, key) { app.chosen = store.active.networkId !== networkId || store.active.bufferKey !== key.toLowerCase(); },
  open(networkId, key) { app.choose(networkId, key); store.setActive(networkId, key); app.togglePanel(null); if (matchMedia('(pointer: fine)').matches) $('.composer textarea')?.focus(); },
  openNetwork(id) {
    const network = store.networks.get(id);
    if (!app.sessions.has(id)) return app.addNetwork(id);
    const last = lastOpen.get(id);
    const key = network.buffers.has(last) ? last : [...network.buffers.values()].find(b => b.type === 'channel')?.key ?? LOG;
    app.choose(id, key);
    store.setActive(id, key);
  },
  closeBuffer(networkId, key) {
    const buffer = store.networks.get(networkId).buffers.get(key);
    if (buffer.type === 'channel' && buffer.joined) app.sessions.get(networkId).part(key);
    else { app.sessions.get(networkId)?.forgetChannel(key); store.closeBuffer(networkId, key); }
  },
  togglePanel(name) {
    const shell = $('#shell');
    const opened = shell.dataset.panel ?? '';
    shell.dataset.panel = opened === name ? '' : name ?? '';
    if (shell.dataset.panel) $(`.${name} button`)?.focus();
    else if (opened) $(`.show-${opened}`)?.focus();
  },

  /** Tells the user something, in the channel they are looking at. */
  note(text) {
    const { networkId, bufferKey } = store.active;
    store.addMessage(networkId, bufferKey, { kind: 'error', time: Date.now(), text });
  },
  /** Carries out what parseInput() returned, once it has no errors. */
  perform(actions, { replyTo } = {}) {
    const { session } = app;
    for (const action of actions) {
      switch (action.type) {
        case 'say': case 'action':
          session.send(action.target, action.text, { action: action.type === 'action', replyTo });
          replyTo = undefined; // only the first line of a paste is the reply
          break;
        case 'raw': session.raw(action.line, { typed: true }); break;
        case 'open':
          if (action.target.startsWith('#')) session.join(action.target);
          else app.openChat(action.target);
          break;
        case 'browse': app.browse(); break;
        case 'quit': session.disconnect(action.text); break;
      }
    }
  },
  openChat(nick) {
    const { networkId } = store.active;
    store.openBuffer(networkId, nick, 'dm').atStart = true;
    app.open(networkId, nick);
  },

  addBanner(banner) { app.banners = [...app.banners.filter(b => b.id !== banner.id), banner]; app.emit('banners'); },
  removeBanner(id) { app.banners = app.banners.filter(b => b.id !== id); app.emit('banners'); },

  showTopic() {
    const { name, topic } = app.buffer;
    openDialog({ title: `Topic for ${name}`, body: el('p', { class: 'full-topic' }, topic ? richText(topic) : 'No topic is set.') });
  },

  /** The welcome screen, from scratch. */
  start() {
    stopWelcome?.();
    app.show('welcome');
    stopWelcome = welcome.mount($('#welcome'), app);
  },
};

function save(network, { name, account, password = '', staySignedIn, url }) {
  const { networks, ...current } = settings.get();
  const entry = { id: network.id, name: network.name, url: url ?? network.url, protocol: network.protocol, nick: name, account: password ? account || name : '', password, channels: networks.find(n => n.id === network.id)?.channels ?? [] };
  settings.update({
    lastName: name, staySignedIn: network.swiftirc ? Boolean(staySignedIn) : current.staySignedIn,
    networks: [...networks.filter(n => n.id !== network.id), entry],
  });
}

// Keep the list of channels to come back to up to date.
const saveChannels = scheduled(() => {
  const { networks } = settings.get();
  let changed = false;
  for (const entry of networks) {
    if (store.networks.get(entry.id)?.status !== 'online') continue;
    const channels = app.sessions.get(entry.id)?.channels() ?? entry.channels;
    if (channels.join() !== entry.channels.join()) { entry.channels = channels; changed = true; }
  }
  if (changed) settings.update({ networks });
});
const lastOpen = new Map();
store.on(change => {
  if (change.what === 'buffer') saveChannels();
  if (change.what === 'active') lastOpen.set(change.networkId, change.bufferKey);
});

// A link never joins by itself for someone who is signed in automatically.
function offerLink() {
  const { channels } = app.link;
  const known = settings.get();
  const saved = known.networks.find(n => n.id === app.link.networkId);
  if (!channels.length || !known.staySignedIn || !saved?.password) return;
  const missing = channels.filter(c => !saved.channels.includes(c));
  if (!missing.length) return;
  app.addBanner({
    id: 'link', networkId: app.link.networkId,
    draw: () => el('div', { class: 'banner' }, `This link opens ${missing.map(c => c.split(' ')[0]).join(', ')}.`,
      el('button', { type: 'button', class: 'button small', onclick: () => { missing.forEach(c => app.sessions.get(app.link.networkId).join(c)); app.removeBanner('link'); } }, 'Join'),
      el('button', { type: 'button', class: 'button small quiet', onclick: () => app.removeBanner('link') }, 'Not now')),
  });
}

store.focused = document.hasFocus();
window.addEventListener('focus', () => store.setFocused(true));
window.addEventListener('blur', () => store.setFocused(false));
for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => { if (!store.focused) store.setFocused(true); }, true);
// The browser supplies the wording, and only asks people who have used the page.
window.addEventListener('beforeunload', event => {
  if ([...store.networks.values()].some(network => network.status === 'online')) event.preventDefault();
});
$('.scrim').addEventListener('click', () => app.togglePanel(null));
window.addEventListener('keydown', event => { if (event.key === 'Escape' && $('#shell').dataset.panel) app.togglePanel(null); });

offerLink();
tools.install(app);
extras.install(app);
rail.mount($('.rail'), app);
sidebar.mount($('.sidebar'), app);
header.mount({ header: $('.channel-header'), banners: $('.banners') }, app);
members.mount($('.members'), app);
messages.mount($('.messages'), app);
composer.mount($('.composer'), app);
app.start();
document.documentElement.dataset.ready = 'yes';
