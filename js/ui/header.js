// Name and topic of what is open, plus notices about the connection.
import { el, iconButton, render, scheduled } from './dom.js';
import { richText } from './text.js';
import { PROBLEMS } from './welcome.js';

export function mount({ header, banners }, app) {
  const { store } = app;
  function draw() {
    const network = store.networks.get(store.active.networkId);
    const buffer = network?.buffers.get(store.active.bufferKey);
    if (!network) return;
    const channel = buffer?.type === 'channel';
    const failure = app.failures.get(network.id);
    render(header,
      iconButton('menu', 'Show channels', { class: 'show-sidebar', data: { key: 'menu' }, onclick: () => app.togglePanel('sidebar') }),
      el('h1', {}, buffer ? (buffer.type === 'log' ? 'Network log' : buffer.name) : network.name),
      channel ? el('button', { type: 'button', class: 'topic', title: 'Show the whole topic', data: { key: 'topic' }, onclick: () => app.showTopic() }, richText(buffer.topic, { links: false })) : el('span', { class: 'topic' }),
      channel ? app.videoButton?.(network, buffer) : null,
      channel ? app.headerTools?.(network, buffer) : null,
      channel ? iconButton('people', 'Show members', { class: 'show-members', data: { key: 'people' }, onclick: () => app.togglePanel('members') }) : null);
    render(banners,
      network.status === 'reconnecting' ? el('div', { class: 'banner', role: 'status' }, 'Connection lost. Reconnecting…') : null,
      network.status === 'connecting' ? el('div', { class: 'banner', role: 'status' }, 'Connecting…') : null,
      network.status === 'offline' ? el('div', { class: 'banner', role: 'status' },
        el('span', {}, `You’re not connected to ${network.name}.${failure ? ` ${PROBLEMS[failure.reason] ?? failure.text}` : ''}`),
        failure?.reason === 'bad-password' && app.sessions.has(network.id)
          ? el('button', { type: 'button', class: 'button small primary', data: { key: 'login' }, onclick: () => app.logIn(network.id) }, 'Log in')
          : el('button', { type: 'button', class: 'button small', data: { key: 'connect' }, onclick: () => app.reconnect(network.id) }, 'Connect')) : null,
      app.banners.filter(b => !b.networkId || b.networkId === network.id).map(b => b.draw()));
  }
  draw();
  const queue = scheduled(draw);
  const offs = [store.on(queue), app.on('banners', queue)];
  return () => offs.forEach(off => off());
}
