// Arranges a flat list of messages into the blocks people read.

const GAP = 7 * 60_000;
const TRAFFIC = new Set(['join', 'part', 'quit', 'nick', 'mode']);
const dayOf = time => new Date(time).toDateString();

function typeOf(message) {
  if (message.kind === 'event') return TRAFFIC.has(message.event) ? 'traffic' : 'line';
  return message.kind === 'message' || message.kind === 'notice' ? 'chat' : 'line';
}

/** @returns {{type: 'day'|'chat'|'traffic'|'line', key: string, time: number, messages?: object[]}[]} */
export function groupMessages(messages) {
  const groups = [];
  let day = null, last = null;
  for (const message of messages) {
    if (dayOf(message.time) !== day) {
      day = dayOf(message.time);
      groups.push({ type: 'day', key: `day ${day}`, time: message.time });
      last = null;
    }
    const type = typeOf(message);
    const previous = last?.messages.at(-1);
    const joins = last?.type === type && (type === 'traffic' || (type === 'chat' && previous.kind === message.kind
      && previous.nick === message.nick && !message.replyTo && message.time - previous.time < GAP));
    if (joins) last.messages.push(message);
    else groups.push(last = { type, key: `m${message.id}`, time: message.time, messages: [message] });
  }
  return groups;
}

const WORDS = { join: 'joined', part: 'left', quit: 'quit', nick: 'changed name', mode: 'mode change' };
export function summarise(events) {
  const counts = {};
  for (const { event } of events) counts[event] = (counts[event] ?? 0) + 1;
  return Object.entries(counts).map(([event, n]) => `${n} ${WORDS[event]}${event === 'mode' && n > 1 ? 's' : ''}`).join(', ');
}
