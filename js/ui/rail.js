// The strip of networks down the left edge.
import { badge, el, iconButton, render, scheduled } from './dom.js';

export function mount(root, app) {
  const { store } = app;
  function draw() {
    render(root, el('ul', {}, [...store.networks.values()].map(network => {
      const mentions = [...network.buffers.values()].reduce((n, b) => n + b.mentions, 0);
      const unread = [...network.buffers.values()].some(b => b.unread && b.type !== 'log');
      const active = store.active.networkId === network.id;
      const offline = network.status !== 'online';
      return el('li', {}, el('button', {
        type: 'button', class: `network ${active ? 'active' : ''} ${unread ? 'unread' : ''} ${offline ? 'offline' : ''}`, title: network.name,
        'aria-label': offline ? `${network.name}, not connected` : network.name, 'aria-current': active ? 'true' : null, data: { network: network.id, key: network.id }, onclick: () => app.openNetwork(network.id),
      }, app.networkInfo(network.id)?.swiftirc ? el('img', { src: 'images/logo-64.png', alt: '' }) : network.name.slice(0, 2), badge(mentions)));
    })), iconButton('plus', 'Add a network', { class: 'add-network', data: { key: 'add' }, onclick: () => app.addNetwork() }));
  }
  draw();
  return store.on(scheduled(draw));
}
