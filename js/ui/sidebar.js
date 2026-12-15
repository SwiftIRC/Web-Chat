// Channels and private chats on the open network, and who you are there.
import { avatar, badge, el, icon, iconButton, nickColour, render, scheduled } from './dom.js';

export function mount(root, app) {
  const { store } = app;

  function row(network, buffer) {
    const { key, name, type } = buffer;
    const active = store.active.bufferKey === key;
    const unread = buffer.unread > 0 && type !== 'log';
    const label = type === 'log' ? 'Network log' : name;
    const mark = type === 'channel' ? '#' : type === 'log' ? icon('log') : el('span', { class: 'dot', style: { '--who': nickColour(name) } });
    const remove = type === 'log' ? null : iconButton('close', type === 'channel' ? `Leave ${name}` : `Close chat with ${name}`, {
      class: 'leave', data: { key: `close ${key}` }, onclick: () => app.closeBuffer(network.id, key) });
    return el('li', { class: 'buffer-row' },
      el('button', {
        type: 'button', class: `buffer ${active ? 'active' : ''} ${unread ? 'unread' : ''} ${type === 'channel' && !buffer.joined ? 'away' : ''}`,
        'aria-current': active ? 'page' : null, data: { buffer: key, key }, onclick: () => app.open(network.id, key),
      }, el('span', { class: 'mark', 'aria-hidden': 'true' }, mark), el('span', { class: 'name' }, type === 'channel' ? name.slice(1) : label), badge(buffer.mentions)), remove);
  }
  const group = (title, rows, action) => el('section', {}, el('h2', {}, title, action), el('ul', {}, rows));

  function draw() {
    const network = store.networks.get(store.active.networkId);
    if (!network) return render(root);
    const buffers = [...network.buffers.values()];
    const of = type => buffers.filter(b => b.type === type).sort((a, b) => a.key.localeCompare(b.key)).map(b => row(network, b));
    const dms = of('dm');
    const status = { online: network.account ? `Logged in as ${network.account}` : 'Guest', connecting: 'Connecting…', reconnecting: 'Reconnecting…', offline: 'Not connected' }[network.status];
    render(root,
      el('header', { class: 'network-name' }, el('strong', {}, network.name)),
      el('div', { class: 'buffers', data: { scroll: '' } },
        el('ul', {}, of('log')),
        group('Channels', of('channel'), iconButton('search', 'Browse channels', { data: { key: 'browse' }, onclick: () => app.browse() })),
        dms.length ? group('Private messages', dms) : null,
        app.sidebarTools?.(network)),
      el('footer', { class: 'me' }, avatar(network.me || '?'), el('div', { class: 'me-text' }, el('strong', {}, network.me), el('small', {}, status)),
        iconButton('settings', 'Settings', { data: { key: 'settings' }, onclick: () => app.openSettings() })));
  }
  draw();
  return store.on(scheduled(draw));
}
