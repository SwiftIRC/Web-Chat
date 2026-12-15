// The message list. Blocks that have not changed are left alone, so reading,
// selecting text and loaded images survive new messages.
import { avatar, el, iconButton, nickColour, scheduled } from './dom.js';
import { groupMessages, summarise } from './grouping.js';
import { richText } from './text.js';
import { isImageUrl, parseFormat, stripFormat } from '../format.js';

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const fullDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
const NEAR_TOP = 200;

export function mount(root, app) {
  const { store } = app;
  const top = el('div', { class: 'list-top' });
  const list = el('div', { class: 'list' });
  const scroller = el('div', { class: 'scroller', role: 'log', tabindex: '0', 'aria-label': 'Messages' }, top, list);
  const jump = el('button', { type: 'button', class: 'button primary small jump', hidden: true, onclick: () => toBottom() }, 'New messages');
  root.replaceChildren(scroller, jump);

  let shown = null;         // the buffer on screen
  let blocks = new Map();   // group key -> {signature, node}
  let stuck = true;         // following the newest message
  let behind = false;       // something has arrived that is not drawn yet

  const distance = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  function toBottom() {
    scroller.scrollTop = scroller.scrollHeight;
    stuck = true;
    jump.hidden = true;
  }

  const time = t => el('time', { datetime: new Date(t).toISOString(), title: new Date(t).toLocaleString() }, clock.format(t));
  const person = (nick, extra = {}) => el('button', { type: 'button', class: 'author', style: { color: nickColour(nick) }, onclick: () => app.showPerson?.(nick), ...extra }, nick);
  const body = message => richText(message.text, { onChannel: name => app.session.join(name) });

  function images(message) {
    const links = [...new Set(parseFormat(message.text).map(s => s.href).filter(h => h && isImageUrl(h)))];
    return links.map(src => {
      const button = el('button', {
        type: 'button', class: 'button small show-image', title: 'Loading an image shows your IP address to the site hosting it.',
        onclick() {
          const img = el('img', { class: 'preview', referrerpolicy: 'no-referrer', alt: `Image from ${new URL(src).hostname}`, src });
          img.addEventListener('load', () => { if (stuck) toBottom(); });
          img.addEventListener('error', () => img.replaceWith(el('span', { class: 'image-failed' }, 'That image couldn’t be loaded.')));
          button.replaceWith(img);
        },
      }, 'Show image');
      return button;
    });
  }

  function quote(message) {
    if (!message.replyTo) return null;
    const original = shown.messages.find(m => m.msgid === message.replyTo);
    if (!original) return el('div', { class: 'quote' }, 'Reply to an earlier message');
    return el('button', {
      type: 'button', class: 'quote', onclick() {
        const row = list.querySelector(`[data-id="${original.id}"]`);
        row?.scrollIntoView({ block: 'center' });
        row?.classList.add('flash');
        setTimeout(() => row?.classList.remove('flash'), 1500);
      },
    }, el('strong', { style: { color: nickColour(original.nick) } }, original.nick), ' ', stripFormat(original.text));
  }

  function chatRow(message) {
    return el('div', { class: `message ${message.mention ? 'mention' : ''}`, data: { id: message.id } },
      time(message.time), el('div', { class: 'message-text' }, body(message)), images(message),
      message.msgid && shown.type !== 'log' ? iconButton('reply', `Reply to ${message.nick}`, { class: 'reply', onclick: () => app.emit('reply', message) }) : null);
  }

  function line(message) {
    const row = (...content) => el('div', { class: `line ${message.kind} ${message.mention ? 'mention' : ''}`, data: { id: message.id } }, ...content);
    if (message.kind === 'action') return row(person(message.nick), ' ', el('span', { class: 'message-text' }, body(message)), ' ', time(message.time));
    return row(message.nick ? [person(message.nick), ' '] : null, el('span', {}, body(message)), ' ', time(message.time));
  }

  function build(group) {
    const { messages, type } = group;
    if (type === 'day') return el('div', { class: 'day', role: 'separator' }, el('span', {}, fullDate.format(group.time)));
    if (type === 'line') return line(messages[0]);
    if (type === 'traffic') {
      return el('details', { class: 'traffic', data: { id: messages[0].id } }, el('summary', {}, summarise(messages)),
        messages.map(m => el('div', {}, el('strong', {}, m.nick), ` ${m.text} `, time(m.time))));
    }
    const [first] = messages;
    return el('article', { class: 'chat-group' }, quote(first), el('div', { class: 'chat' }, avatar(first.nick),
      el('div', { class: 'chat-body' },
        el('div', { class: 'byline' }, person(first.nick), first.kind === 'notice' ? el('span', { class: 'tag' }, 'notice') : null, time(first.time)),
        messages.map(chatRow))));
  }

  // Remembers a row and where it was, so the view can be put back after changes above it.
  function anchor() {
    const edge = scroller.getBoundingClientRect().top;
    const row = [...list.querySelectorAll('[data-id]')].find(r => r.getBoundingClientRect().bottom > edge);
    if (!row) return () => {};
    const { id } = row.dataset, before = row.getBoundingClientRect().top;
    return () => {
      const now = list.querySelector(`[data-id="${id}"]`);
      if (now) scroller.scrollTop += now.getBoundingClientRect().top - before;
    };
  }

  function draw() {
    behind = false;
    const buffer = app.buffer;
    const switched = buffer !== shown;
    if (switched) { shown = buffer; blocks = new Map(); list.replaceChildren(); jump.hidden = true; }
    if (!buffer) return;
    const follow = switched || distance() < 4;
    const restore = follow ? null : anchor();
    const newest = list.lastElementChild;

    const next = new Map();
    for (const group of groupMessages(buffer.messages)) {
      const replied = group.messages?.[0].replyTo && buffer.messages.some(m => m.msgid === group.messages[0].replyTo);
      const signature = `${group.messages?.map(m => m.id).join() ?? ''}${replied ? 'q' : ''}`;
      const old = blocks.get(group.key);
      if (old?.signature === signature) next.set(group.key, old);
      else {
        const node = build(group);
        if (old?.node.open) node.open = true;
        next.set(group.key, { signature, node });
      }
    }
    for (const [key, { node }] of blocks) if (next.get(key)?.node !== node) node.remove();
    let at = list.firstChild;
    for (const { node } of next.values()) {
      if (node === at) at = at.nextSibling; else list.insertBefore(node, at);
    }
    blocks = next;

    const start = { dm: `This is the start of your chat with ${buffer.name}.`, log: 'Messages from the network appear here.' }[buffer.type];
    top.textContent = buffer.loadingOlder ? 'Loading older messages…' : buffer.atStart ? start ?? 'This is as far back as it goes.' : '';
    if (follow) toBottom();
    else {
      restore();
      if (newest && list.lastElementChild !== newest) jump.hidden = false;
    }
    fetchOlder();
  }

  function fetchOlder() {
    if (!behind && shown?.type === 'channel' && scroller.scrollTop < NEAR_TOP && shown.messages.length) app.session?.loadOlder(shown.key);
  }

  scroller.addEventListener('scroll', () => {
    stuck = distance() < 4;
    if (stuck) jump.hidden = true;
    fetchOlder();
  }, { passive: true });
  new ResizeObserver(() => { if (stuck) toBottom(); }).observe(scroller);

  const queue = scheduled(draw);
  draw();
  return store.on(change => {
    const { networkId, bufferKey } = store.active;
    if (change.what === 'active' || (change.networkId === networkId && change.bufferKey === bufferKey)) { behind = true; queue(); }
  });
}
