// Draws formatted IRC text as page elements.
import { el } from './dom.js';
import { parseFormat } from '../format.js';

// Colours chosen for a white background can vanish on a dark one, so colours
// with no background of their own are lightened until they can be read.
export function readable(hex) {
  let rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const light = () => { const [r, g, b] = rgb.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  while (light() < 0.3) rgb = rgb.map(c => c + (1 - c) * 0.1);
  return `#${rgb.map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`;
}

export function richText(text, { links = true, onChannel } = {}) {
  return parseFormat(text).map(s => {
    const classes = ['bold', 'italic', 'underline', 'strike', 'mono', 'reverse'].filter(k => s[k]).map(k => `f-${k}`).join(' ');
    const style = {};
    if (s.fg) style.color = s.bg ? s.fg : readable(s.fg);
    if (s.bg) style['background-color'] = s.bg;
    const props = { class: classes || null, style };
    if (links && s.href) return el('a', { ...props, href: s.href, target: '_blank', rel: 'noopener noreferrer' }, s.text);
    if (links && s.channel && onChannel) return el('button', { ...props, type: 'button', class: `channel-link ${classes}`, onclick: () => onChannel(s.channel) }, s.text);
    return classes || s.fg || s.bg ? el('span', props, s.text) : s.text;
  });
}
