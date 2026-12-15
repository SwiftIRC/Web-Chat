// Turns IRC text into plain data segments. Never produces markup.

const PALETTE = `
  FFFFFF 000000 00009D 009300 FF0000 7F0000 9C009C FC7F00 FFFF00 00FC00 009393 00FFFF
  0000FC FF00FF 7F7F7F D2D2D2 470000 472100 474700 324700 004700 00472C 004747 002747
  000047 2E0047 470047 47002A 740000 743A00 747400 517400 007400 007449 007474 004074
  000074 4B0074 740074 740045 B50000 B56300 B5B500 7DB500 00B500 00B571 00B5B5 0063B5
  0000B5 7500B5 B500B5 B5006B FF0000 FF8C00 FFFF00 B2FF00 00FF00 00FFA0 00FFFF 008CFF
  0000FF A500FF FF00FF FF0098 FF5959 FFB459 FFFF71 CFFF60 6FFF6F 65FFC9 6DFFFF 59B4FF
  5959FF C459FF FF66FF FF59BC FF9C9C FFD39C FFFF9C E2FF9C 9CFF9C 9CFFDB 9CFFFF 9CD3FF
  9C9CFF DC9CFF FF9CFF FF94D3 000000 131313 282828 363636 4D4D4D 656565 818181 9F9F9F
  BCBCBC E2E2E2 FFFFFF
`.trim().split(/\s+/).map(hex => '#' + hex);

const TOGGLES = {
  '\x02': 'bold', '\x1d': 'italic', '\x1f': 'underline',
  '\x1e': 'strike', '\x11': 'mono', '\x16': 'reverse',
};
const CODES = /[\x02\x0f\x11\x16\x1d\x1e\x1f]|\x03(?:(\d{1,2})(?:,(\d{1,2}))?)?|\x04(?:([0-9a-f]{6})(?:,([0-9a-f]{6}))?)?/gi;
const LINKS = /(?<url>\bhttps?:\/\/[^\s<>"\x00-\x1f]+)|(?<=^|[\s(])(?<channel>#[^\s,:\x00-\x1f]+)/gi;
const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;

function styledRuns(text) {
  const runs = [];
  let style = {}, last = 0;
  const push = end => { if (end > last) runs.push({ start: last, text: text.slice(last, end), style: { ...style } }); };
  const colour = (key, value) => { if (value) style[key] = value; else delete style[key]; };
  for (const m of text.matchAll(CODES)) {
    push(m.index);
    last = m.index + m[0].length;
    const code = m[0][0];
    if (code === '\x0f') style = {};
    else if (TOGGLES[code]) {
      if (style[TOGGLES[code]]) delete style[TOGGLES[code]];
      else style[TOGGLES[code]] = true;
    } else {
      const named = code === '\x03';
      const fg = named ? m[1] : m[3], bg = named ? m[2] : m[4];
      if (fg === undefined) { delete style.fg; delete style.bg; continue; }
      colour('fg', named ? PALETTE[+fg] : '#' + fg);
      if (bg !== undefined) colour('bg', named ? PALETTE[+bg] : '#' + bg);
    }
  }
  push(text.length);
  return runs;
}

export function stripFormat(text) {
  return styledRuns(text).map(run => run.text).join('');
}

// Sentence punctuation and unmatched closing brackets are not part of a link.
function trimUrl(url) {
  for (;;) {
    const end = url.at(-1);
    const opener = { ')': '(', ']': '[', '}': '{' }[end];
    const unmatched = opener && url.split(end).length > url.split(opener).length;
    if (/[.,;:!?'*_]/.test(end) || unmatched) url = url.slice(0, -1);
    else return url;
  }
}

function findLinks(plain) {
  const links = [];
  for (const m of plain.matchAll(LINKS)) {
    const { url, channel } = m.groups;
    if (url) {
      const href = trimUrl(url);
      if (URL.canParse(href)) links.push({ start: m.index, end: m.index + href.length, key: 'href', value: href });
    } else {
      const name = channel.replace(/[.!?)'"]+$/, '');
      if (name.length > 1) links.push({ start: m.index, end: m.index + name.length, key: 'channel', value: name });
    }
  }
  return links;
}

export function parseFormat(text) {
  const runs = styledRuns(text);
  const links = findLinks(runs.map(run => run.text).join(''));
  const segments = [];
  let at = 0;
  for (const run of runs) {
    const end = at + run.text.length;
    let from = at;
    const push = (to, extra) => {
      if (to > from) segments.push({ text: run.text.slice(from - at, to - at), ...run.style, ...extra });
      from = Math.max(from, to);
    };
    for (const link of links) {
      if (link.end <= from || link.start >= end) continue;
      push(Math.max(from, link.start));
      push(Math.min(end, link.end), { [link.key]: link.value });
    }
    push(end);
    at = end;
  }
  return segments;
}

export function isImageUrl(url) {
  if (!URL.canParse(url)) return false;
  const { protocol, pathname } = new URL(url);
  return /^https?:$/.test(protocol) && IMAGE.test(pathname);
}
