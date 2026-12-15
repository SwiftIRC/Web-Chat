// Turns composer input into actions. Sends nothing itself.
import { secretPrefix } from './ircclient.js';

export const COMMANDS = [
  { name: 'join', args: '#channel', help: 'Join a channel' },
  { name: 'part', args: '[#channel] [reason]', help: 'Leave a channel' },
  { name: 'msg', args: 'name message', help: 'Send a private message' },
  { name: 'query', args: 'name [message]', help: 'Open a private chat' },
  { name: 'me', args: 'action', help: 'Say what you are doing' },
  { name: 'notice', args: 'name message', help: 'Send a notice' },
  { name: 'nick', args: 'name', help: 'Change your name' },
  { name: 'topic', args: '[#channel] [topic]', help: 'See or change the topic' },
  { name: 'kick', args: '[#channel] name [reason]', help: 'Remove someone from the channel' },
  { name: 'ban', args: '[#channel] name', help: 'Stop someone from joining' },
  { name: 'unban', args: '[#channel] mask', help: 'Lift a ban' },
  { name: 'op', args: '[#channel] name', help: 'Make someone an operator' },
  { name: 'deop', args: '[#channel] name', help: 'Remove operator' },
  { name: 'voice', args: '[#channel] name', help: 'Give voice' },
  { name: 'devoice', args: '[#channel] name', help: 'Remove voice' },
  { name: 'invite', args: 'name [#channel]', help: 'Invite someone' },
  { name: 'whois', args: 'name', help: 'Look someone up' },
  { name: 'away', args: '[message]', help: 'Set or clear your away message' },
  { name: 'list', args: '', help: 'Browse channels' },
  { name: 'ns', args: 'command', help: 'Talk to NickServ' },
  { name: 'cs', args: 'command', help: 'Talk to ChanServ' },
  { name: 'raw', args: 'line', help: 'Send a line to the server as typed' },
  { name: 'quit', args: '[message]', help: 'Disconnect' },
];

const SERVICES = { ns: 'NickServ', nickserv: 'NickServ', cs: 'ChanServ', chanserv: 'ChanServ' };
const MODES = { op: '+o', deop: '-o', voice: '+v', devoice: '-v' };
const isChannel = name => /^#/.test(name ?? '');
const trailing = text => (text ? ` :${text}` : '');

export const isSecret = line => secretPrefix(line) !== '';

const raw = line => ({ type: 'raw', line, secret: isSecret(line) });
const fail = text => ({ type: 'error', text });

function say(target, text) {
  if (!target) return fail('You can’t chat here. Join a channel first.');
  const line = `PRIVMSG ${target} :${text}`;
  return isSecret(line) ? raw(line) : { type: 'say', target, text };
}

function command(name, rest, ctx) {
  const usage = () => {
    const { args } = COMMANDS.find(c => c.name === name);
    return [fail(`Usage: /${name} ${args}`)];
  };
  const words = rest.split(/ +/).filter(Boolean);
  const after = count => rest.replace(new RegExp(`^(?:\\S+ *){${count}}`), '');
  // Most channel commands take an optional channel before their arguments.
  const named = isChannel(words[0]);
  const chan = named ? words[0] : ctx.isChannel ? ctx.target : null;
  const args = named ? words.slice(1) : words;
  const text = skip => after(skip + (named ? 1 : 0));
  const inChannel = (ready, make) => {
    if (!chan) return [fail(`Use /${name} in a channel, or name one: /${name} #channel`)];
    return ready ? [make()] : usage();
  };

  if (SERVICES[name]) return rest ? [raw(`PRIVMSG ${SERVICES[name]} :${rest}`)] : usage();
  if (MODES[name]) {
    const [sign, letter] = MODES[name];
    return inChannel(args.length, () => raw(`MODE ${chan} ${sign}${letter.repeat(args.length)} ${args.join(' ')}`));
  }
  switch (name) {
    case 'join': {
      if (!words.length) return usage();
      const channels = words[0].split(',').filter(Boolean).map(c => (isChannel(c) ? c : `#${c}`));
      return [raw(['JOIN', channels.join(','), ...words.slice(1)].join(' '))];
    }
    case 'part': return inChannel(true, () => raw(`PART ${chan}${trailing(text(0))}`));
    case 'topic': return inChannel(true, () => raw(`TOPIC ${chan}${trailing(text(0))}`));
    case 'kick': return inChannel(args.length, () => raw(`KICK ${chan} ${args[0]}${trailing(text(1))}`));
    case 'ban': return inChannel(args.length, () => raw(`MODE ${chan} +b ${/[!@]/.test(args[0]) ? args[0] : `${args[0]}!*@*`}`));
    case 'unban': return inChannel(args.length, () => raw(`MODE ${chan} -b ${args[0]}`));
    case 'msg': return words.length > 1 ? [say(words[0], after(1))] : usage();
    case 'query': {
      if (!words.length) return usage();
      const open = { type: 'open', target: words[0] };
      return words.length > 1 ? [open, say(words[0], after(1))] : [open];
    }
    case 'me': {
      if (!rest) return usage();
      return [ctx.target ? { type: 'action', target: ctx.target, text: rest } : say(null)];
    }
    case 'notice': return words.length > 1 ? [raw(`NOTICE ${words[0]} :${after(1)}`)] : usage();
    case 'nick': return words.length ? [raw(`NICK ${words[0]}`)] : usage();
    case 'invite': {
      const where = words[1] ?? (ctx.isChannel ? ctx.target : null);
      return words.length && where ? [raw(`INVITE ${words[0]} ${where}`)] : usage();
    }
    case 'whois': return words.length ? [raw(`WHOIS ${words[0]}`)] : usage();
    case 'away': return [raw(`AWAY${trailing(rest)}`)];
    case 'list': return [{ type: 'browse' }];
    case 'raw': case 'quote': return rest ? [raw(rest)] : [fail('Usage: /raw line')];
    case 'quit': return [{ type: 'quit', text: rest }];
    default: return [raw([name, rest].filter(Boolean).join(' '))];
  }
}

// A password command that would go out as ordinary chat: pasted below another
// line, typed after a space, or missing its slash.
const STRAY_PASSWORD = /^\s*\/*\s*(?:(?:msg|query|raw\s+privmsg)\s+)?(?:nickserv|ns)\s+:?(?:identify|id|register|confirm|recover|group|ghost|set\s+password)\s+\S|^\s*\/+\s*identify\s+\S/i;

export function parseInput(input, ctx) {
  const lines = input.split(/[\r\n]+/).map(l => l.replace(/\0/g, '')).filter(l => l.trim());
  const isCommand = (line, index) => index === 0 && /^\/[^/\s]/.test(line);
  if (lines.some((line, index) => !isCommand(line, index) && STRAY_PASSWORD.test(line))) {
    return [fail('That looks like it has a password in it, so nothing was sent. Type the command on its own, starting with /.')];
  }
  return lines.flatMap((line, index) => {
    if (line.startsWith('//')) return [say(ctx.target, line.slice(1))];
    const m = index === 0 && /^\/(\S+) *(.*)$/.exec(line);
    return m ? command(m[1].toLowerCase(), m[2].trimEnd(), ctx) : [say(ctx.target, line)];
  });
}

const encoder = new TextEncoder();
const bytes = text => encoder.encode(text).length;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function splitText(text, maxBytes) {
  const parts = [];
  let part = '';
  const add = piece => {
    if (bytes(part + piece) <= maxBytes) { part += piece; return; }
    const space = part.lastIndexOf(' ');
    if (piece === ' ') { parts.push(part); part = ''; return; }
    const cut = space > 0 ? space : part.length;
    parts.push(part.slice(0, cut));
    part = part.slice(cut + (space > 0 ? 1 : 0));
    add(piece);
  };
  for (const { segment } of graphemes.segment(text)) {
    // A single cluster can be longer than the limit, so fall back to code points.
    if (bytes(segment) > maxBytes) for (const point of segment) add(point);
    else add(segment);
  }
  if (part) parts.push(part);
  return parts;
}
