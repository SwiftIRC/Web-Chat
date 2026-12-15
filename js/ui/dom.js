// Small helpers for building the page. Strings always become text.

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name === 'data') Object.assign(node.dataset, value);
    else if (name === 'style') for (const [k, v] of Object.entries(value)) node.style.setProperty(k, v);
    else if (name === 'value') node.value = value;
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  return node;
}

const ICONS = {
  plus: 'M8 2v12M2 8h12', close: 'M3.5 3.5l9 9M12.5 3.5l-9 9', menu: 'M2 4h12M2 8h12M2 12h12',
  people: 'M6 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1.5 13.5c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4M11 3.3a2.3 2.3 0 0 1 0 4.4M12 9.7c1.6.5 2.5 1.8 2.5 3.8',
  settings: 'M2 4.5h6M12 4.5h2M2 11.5h2M8 11.5h6M10 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 13.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.5 10.5L14 14', reply: 'M6 3L2 7l4 4M2 7h7a5 5 0 0 1 5 5v1',
  log: 'M3 3h10v10H3zM5.5 6l2 2-2 2M8.5 10h2', wrench: 'M13.5 4.5a3.5 3.5 0 0 1-4.7 3.3L4 12.6A1.2 1.2 0 1 1 2.3 11L7.2 6.2A3.5 3.5 0 0 1 10.5 1.5L9 4l1.5 1.5L13.5 4.5z',
  down: 'M3.5 6L8 10.5 12.5 6', video: 'M1.5 4h8.5v8H1.5zM10 7l4.5-2.5v7L10 9z',
};
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
export const iconButton = (name, label, props = {}) =>
  el('button', { type: 'button', 'aria-label': label, title: label, ...props, class: `icon-button ${props.class ?? ''}` }, icon(name));

// Replaces a region's contents. Anything focused keeps focus if its data-key
// survives, and the region and any [data-scroll] part of it stay scrolled.
export function render(root, ...children) {
  const key = root.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
  const scrolled = () => [root, ...root.querySelectorAll('[data-scroll]')];
  const tops = scrolled().map(part => part.scrollTop);
  root.replaceChildren(...children.flat(Infinity).filter(Boolean));
  scrolled().forEach((part, i) => { part.scrollTop = tops[i] ?? 0; });
  if (key) [...root.querySelectorAll('[data-key]')].find(n => n.dataset.key === key)?.focus({ preventScroll: true });
}

// Replacing a button between press and release would lose the click, so
// redraws wait while a pointer is down.
// A release can go missing (a menu or a drag may take it), so never wait long.
const LONGEST_PRESS = 1000;
let pressed = false, pressTimer;
const held = new Set();
function release() {
  clearTimeout(pressTimer);
  pressed = false;
  setTimeout(() => { for (const run of held) { held.delete(run); run(); } });
}
window.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  pressed = true;
  clearTimeout(pressTimer);
  pressTimer = setTimeout(release, LONGEST_PRESS);
}, true);
for (const type of ['pointerup', 'pointercancel', 'contextmenu', 'dragend', 'blur']) {
  window.addEventListener(type, event => {
    if (type === 'blur' && event.target !== window) return; // focus moving within the page
    release();
  }, true);
}

// Runs fn at most once per frame, and still runs in a background tab.
export function scheduled(fn) {
  let timer = 0;
  const run = () => {
    if (pressed) { held.add(run); return; }
    timer = 0;
    fn();
  };
  return () => { timer ||= setTimeout(run, 16); };
}

const hash = text => [...text.toLowerCase()].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7);
export const nickColour = nick => `hsl(${(hash(nick) * 137) % 360} 70% 76%)`;
export function avatar(nick, size = '') {
  const letters = nick.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2) || nick.slice(0, 1);
  return el('span', { class: `avatar ${size}`, 'aria-hidden': 'true', style: { '--who': nickColour(nick) } }, letters);
}
export const badge = count => (count ? el('span', { class: 'badge' }, count > 99 ? '99+' : String(count), el('span', { class: 'sr-only' }, ' mentions')) : null);
