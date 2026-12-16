// Dialogs that span networks: adding one, browsing channels, and settings.
import { el } from './dom.js';
import { accountField, field, openDialog } from './dialog.js';
import { nameProblem, problemText } from './welcome.js';
import { addressProblem } from '../links.js';
import { stripFormat } from '../format.js';
import { richText } from './text.js';

const MOST = 200; // channels drawn at once

export function install(app) {
  const { store, settings, config } = app;
  const input = (dialog, name) => dialog.dialog.querySelector(`[name="${name}"]`);

  app.addNetwork = id => {
    const known = [...config.networks, ...settings.get().networks.filter(n => !config.networks.some(c => c.id === n.id))].filter(n => !app.sessions.has(n.id));
    const select = el('select', { id: 'network-select', name: 'network' }, known.map(n => el('option', { value: n.id }, n.name)), el('option', { value: 'custom' }, 'Another address…'));
    if (id) select.value = id;
    const address = field('Address', { name: 'address', placeholder: 'wss://irc.example.org', inputmode: 'url', spellcheck: 'false' });
    const sync = () => { address.hidden = select.value !== 'custom'; };
    select.addEventListener('change', sync);
    sync();
    const dialog = openDialog({
      title: 'Add a network',
      body: [el('div', { class: 'field' }, el('label', { for: 'network-select' }, 'Network'), select), address,
        field('Name', { name: 'network-nick', value: settings.get().lastName, maxlength: 30, autocapitalize: 'off', spellcheck: 'false' }),
        accountField('network-account'), field('Password (optional)', { name: 'network-password', type: 'password' }, 'Only if you have an account there. It isn’t saved.')],
      actions: [{
        label: 'Connect', kind: 'primary', async run() {
          const url = input(dialog, 'address').value.trim(), name = input(dialog, 'network-nick').value.trim();
          const custom = select.value === 'custom';
          const bad = (custom && addressProblem(url, location.protocol)) || nameProblem(name);
          if (bad) { dialog.say(bad); return false; }
          const network = custom ? { id: url, name: new URL(url).hostname, url, protocol: 'text.ircv3.net' } : known.find(n => n.id === select.value);
          if (app.sessions.has(network.id)) { store.setActive(network.id, '*'); return undefined; }
          dialog.say('Connecting…', 'info');
          const result = await app.connect(network, { name, account: input(dialog, 'network-account').value.trim(), password: input(dialog, 'network-password').value, channels: app.savedChannels(network.id) });
          if (!result.ok) { dialog.say(problemText(result)); return false; }
          app.openNetwork(network.id);
          return undefined;
        },
      }, { label: 'Cancel' }],
    });
  };

  app.browse = async () => {
    const { session } = app;
    const { networkId } = store.active;
    const list = el('div', {}, el('p', {}, 'Loading channels…'));
    const filter = field('Search', { name: 'filter', type: 'search' });
    const dialog = openDialog({ title: 'Browse channels', wide: true, body: [filter, list] });
    const channels = (await session.list()).map(c => ({ ...c, plain: stripFormat(c.topic).trim() }));
    const draw = () => {
      const wanted = filter.querySelector('input').value.trim().toLowerCase();
      const found = channels.filter(c => `${c.name} ${c.plain}`.toLowerCase().includes(wanted));
      const { buffers } = store.networks.get(networkId);
      list.replaceChildren(found.length ? el('ul', { class: 'rows channel-list' }, found.slice(0, MOST).map(c => {
        const joined = buffers.get(c.name.toLowerCase())?.joined;
        return el('li', {}, el('div', {}, el('strong', {}, c.name), el('span', { class: 'hint' }, ` ${c.users} ${c.users === 1 ? 'person' : 'people'}`), c.plain ? el('p', { class: 'hint' }, richText(c.topic)) : null),
          el('button', { type: 'button', class: 'button small', 'aria-label': `${joined ? 'Open' : 'Join'} ${c.name}`, onclick() { session.join(c.name); dialog.close(); app.togglePanel(null); } }, joined ? 'Open' : 'Join'));
      })) : el('p', {}, channels.length ? 'Nothing matches that.' : 'The network didn’t list any channels. Try again in a minute.'),
      found.length > MOST ? el('p', { class: 'hint' }, `Showing the ${MOST} busiest of ${found.length}. Search to narrow it down.`) : '');
    };
    filter.addEventListener('input', draw);
    draw();
  };

  app.openSettings = () => {
    const notifications = el('input', { type: 'checkbox', name: 'notifications' });
    notifications.checked = settings.get().notifications;
    notifications.addEventListener('change', async () => {
      const on = notifications.checked && 'Notification' in window && await Notification.requestPermission() === 'granted';
      dialog.say(notifications.checked && !on ? 'Your browser is blocking notifications for this page. Allow them in its site settings.' : '');
      notifications.checked = on;
      settings.update({ notifications: on });
    });
    const rows = [...store.networks.values()].map(({ id, name, account }) => {
      const [label, run] = app.networkInfo(id)?.swiftirc
        ? [account ? `Sign out of ${name}` : `Leave ${name}`, () => app.signOut(id)]
        : [`Remove ${name}`, () => app.removeNetwork(id)];
      return el('li', {}, el('div', {}, el('strong', {}, name), ' ', el('span', { class: 'hint' }, account ? `Logged in as ${account}` : '')),
        el('button', { type: 'button', class: 'button small', onclick() { dialog.close(); run(); } }, label));
    });
    const dialog = openDialog({
      title: 'Settings',
      body: [el('label', { class: 'check' }, notifications, el('span', {}, 'Desktop notifications', el('small', {}, 'For mentions and private messages while you’re looking at something else.'))),
        el('ul', { class: 'rows' }, rows)],
    });
  };

  app.signOut = id => { settings.signOut(id); leave(id); };
  app.removeNetwork = id => {
    settings.update({ networks: settings.get().networks.filter(n => n.id !== id) });
    leave(id);
  };
  function leave(id) {
    app.forget(id);
    // Networks from an earlier visit that were never opened do not count as being here.
    if (app.sessions.size) app.openNetwork(app.sessions.keys().next().value); else app.start();
  }

  store.on(({ what, networkId, bufferKey, message }) => {
    const buffer = store.networks.get(store.active.networkId)?.buffers.get(store.active.bufferKey);
    const { mentions } = store.totals();
    const name = buffer ? (buffer.type === 'log' ? store.networks.get(store.active.networkId).name : buffer.name) : 'SwiftIRC web chat';
    document.title = mentions ? `(${mentions}) ${name}` : name;

    if (what !== 'message' || store.focused || message.history || message.self || !settings.get().notifications) return;
    const source = store.networks.get(networkId).buffers.get(bufferKey);
    if (!message.mention && !(source.type === 'dm' && ['message', 'action', 'notice'].includes(message.kind))) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const notice = new Notification(source.type === 'dm' ? message.nick : `${message.nick} in ${source.name}`, { body: stripFormat(message.text), tag: `${networkId} ${bufferKey}`, icon: 'images/logo-64.png' });
    notice.onclick = () => { window.focus(); app.open(networkId, bufferKey); notice.close(); };
  });
}
