// One connection to one network. Turns engine events into store changes and
// user actions into IRC lines.
import { IRCClient } from './ircclient.js';
import { isSecret, splitText } from './commands.js';
import { stripFormat } from './format.js';

export const LOG = '*';

export const MAX_LINE = 400;         // bytes of text, leaving room for the prefix others see
const CONNECT_TIMEOUT = 20_000;
const SILENCE_LIMIT = 150_000; // the engine pings every minute, so this means it is dead
const BURST = 5, PACE = 1000;  // messages sent at once, then one per PACE ms
const MAX_CATCH_UP = 9;       // pages of missed messages fetched after the first
const TYPING_EVERY = 3000, TYPING_FOR = 6000;
const RANKS = { q: 5, a: 4, o: 3, h: 2, v: 1 };

// Replies that update the store some other way, so the log does not need them.
const QUIET = new Set(['004', '005', '221', '315', '324', '329', '331', '332', '333', '346', '347', '348', '349', '352',
  '353', '366', '367', '368', '900', '901', '903', '904', '906']);
// What the server answers to commands people type. These are quiet otherwise.
const TYPED = { NAMES: ['353'], WHO: ['352'], TOPIC: ['331', '332', '333'], MODE: ['324', '329', '346', '348', '367'] };
const TYPED_END = new Set(['305', '306', '315', '318', '323', '331', '333', '347', '349', '366', '368', '369']);
const JOIN_ERRORS = new Set(['403', '405', '471', '473', '474', '475', '476', '477', '489', '520']);

const CHAT = new Set(['message', 'action', 'notice']);

const lower = text => text.toLowerCase();
const isChannel = name => name.startsWith('#');
const reason = text => (text ? ` (${stripFormat(text)})` : '');
const oneLine = text => text.replace(/[\r\n\0]/g, '');

export function createSession({ network, store, config }) {
  const listeners = {};
  const id = network.id;

  let client = null;
  let wanted = null;       // {name, account, password, channels}
  let settle = null;       // resolves connect()
  let wasOnline = false;   // a drop should be retried
  let loggedIn = false;
  let wantsOldName = false;
  let attempts = 0;
  let retryTimer, connectTimer, watchdog;
  let lastHeard = 0;
  let lastError = '';
  let lastCtcp = 0;

  const rejoin = new Map();   // channel key -> "#Channel key" for JOIN
  const toOpen = new Set();   // channels the user asked for
  const keys = new Map();     // channel -> key typed with the join
  const typingOut = new Map(); // buffer key -> time last sent
  const typingIn = new Map();  // "buffer nick" -> timer
  const catchingUp = new Map(); // channel key -> {since, pages}
  let batchStart = null;        // first line of the history batch being read
  let typed = null;             // {command, place, until}: the last command typed by hand
  let outgoing = [], allowance = BURST, pacer;
  let spares = 0;
  const pending = new Set();  // multi-line replies being collected

  const emit = (name, ...args) => [...(listeners[name] ?? [])].map(fn => fn(...args)).includes(true);
  const has = cap => client?.IrcV3Cap.includes(cap);
  const buffer = name => store.networks.get(id)?.buffers.get(lower(name));
  const isMe = nick => client && lower(nick) === lower(client.Me);
  const send = line => client?.WSSend(oneLine(line));
  const online = () => store.networks.get(id)?.status === 'online';

  function add(name, kind, message = {}, tags = {}) {
    const time = Date.parse(tags.time) || Date.now();
    return store.addMessage(id, name, { kind, time, msgid: tags.msgid ?? null, history: tags.history === true, ...message });
  }
  const log = (kind, text, nick = '') => add(LOG, kind, { text, nick });
  // Somewhere the user will see it: the open channel, or else the log.
  const here = () => (store.active.networkId === id && buffer(store.active.bufferKey ?? '') ? store.active.bufferKey : LOG);

  // ---- connecting -------------------------------------------------------

  function finish(result) {
    const resolve = settle;
    settle = null;
    clearTimeout(connectTimer);
    resolve?.(result);
  }

  function drop() {
    const old = client;
    client = null;
    clearInterval(watchdog);
    clearTimeout(connectTimer);
    clearTimeout(ownedTimer);
    typingOut.clear();
    catchingUp.clear();
    typed = null;
    dropOutgoing();
    for (const request of [...pending]) request.finish();
    for (const b of store.networks.get(id)?.buffers.values() ?? []) {
      if (b.joined || b.typing.length || b.loadingOlder) store.patchBuffer(id, b.key, { joined: false, typing: [], loadingOlder: false });
    }
    old?.WSClose();
  }

  function giveUp(why, text) {
    const retrying = wasOnline;
    wasOnline = false;
    drop();
    store.patchNetwork(id, { status: 'offline', account: null });
    if (retrying) {
      log('error', text);
      emit('login-failed', { ok: false, reason: why, text });
    }
    finish({ ok: false, reason: why, text });
  }

  function lost() {
    if (!wasOnline) {
      const why = /\((.*)\)\s*$/.exec(lastError)?.[1] ?? lastError;
      return why ? giveUp('refused', `The server closed the connection: ${why}`) : giveUp('unreachable', 'Couldn’t reach the server. Check your connection and try again.');
    }
    drop();
    const delay = Math.min(30, 2 ** attempts++);
    store.patchNetwork(id, { status: 'reconnecting', account: null });
    retryTimer = setTimeout(open, delay * 1000);
  }

  function open() {
    loggedIn = wantsOldName = false;
    spares = 0;
    lastHeard = Date.now();
    client = new IRCClient(id, wanted.name, '');
    if (wanted.password) Object.assign(client, { SaslNick: wanted.account, SaslPass: wanted.password });
    listen(client);
    connectTimer = setTimeout(() => lost(), CONNECT_TIMEOUT);
    watchdog = setInterval(() => { if (Date.now() - lastHeard > SILENCE_LIMIT) lost(); }, 30_000);
    try {
      client.WSConnect(wanted.name, wanted.url ?? network.url, network.protocol || 'text.ircv3.net');
    } catch {
      giveUp('bad-address', 'That server address doesn’t work.');
    }
  }

  function begin(options, status = 'connecting') {
    clearTimeout(retryTimer);
    finish({ ok: false, reason: 'cancelled', text: '' });
    drop();
    wasOnline = false;
    attempts = 0;
    lastError = '';
    wanted = options;
    store.openBuffer(id, LOG, 'log').atStart = true;
    store.patchNetwork(id, { status, account: null });
    const result = new Promise(resolve => { settle = resolve; });
    open();
    return result;
  }

  /** `account` is who to log in as, when that differs from the name shown in chat. */
  function connect({ name, account, password = '', channels, joinNothing = false, url }) {
    rejoin.clear();
    const list = joinNothing ? [] : channels ?? (network.swiftirc ? [config.defaultChannel] : []);
    for (const entry of list) {
      const [chan, key] = entry.split(' ');
      rejoin.set(lower(chan), entry);
      if (key) keys.set(lower(chan), key);
    }
    return begin({ name, account: account || name, password, url });
  }

  async function login(name, password, account) {
    const before = wanted;
    send('QUIT :Logging in');
    const result = await begin({ ...before, name, account: account || name, password });
    if (!result.ok && result.reason !== 'cancelled') await begin({ ...before, password: before.password });
    return result;
  }

  function disconnect(message = '') {
    clearTimeout(retryTimer);
    if (online()) send(`QUIT${message ? ` :${message}` : ''}`);
    wasOnline = false;
    drop();
    store.patchNetwork(id, { status: 'offline', account: null });
    finish({ ok: false, reason: 'cancelled', text: '' });
  }

  function welcomed() {
    if (!settle && wasOnline && online()) return; // the user asked for the MOTD again
    if (wanted.password && !loggedIn) {
      // Services may just be restarting, so only a first attempt gives up.
      if (wasOnline) return lost();
      return giveUp('login-unavailable', 'Logging in isn’t available on this network right now.');
    }
    clearTimeout(connectTimer);
    wasOnline = true;
    attempts = 0;
    store.patchNetwork(id, { status: 'online', me: client.Me });
    const entries = [...rejoin.values()];
    const plain = entries.filter(e => !e.includes(' '));
    // Ten at a time keeps each line within what a server accepts.
    for (let i = 0; i < plain.length; i += 10) send(`JOIN ${plain.slice(i, i + 10).join(',')}`);
    for (const entry of entries) if (entry.includes(' ')) send(`JOIN ${entry}`);
    if (wantsOldName) emit('name-lost', wanted.name);
    finish({ ok: true });
  }

  // Also covers names services are holding for their owner, which are refused
  // in the same words as names that can never work.
  function nameTaken(nick, text, problem = 'name-in-use') {
    if (online()) return add(here(), 'error', { text: `${nick}: ${text}` });
    if ((!wanted.password && !wasOnline) || ++spares > 5) return giveUp(problem, text);
    wantsOldName = Boolean(wanted.password);
    const spare = `${wanted.name.slice(0, 26)}_${String(10 + Math.floor(Math.random() * 90))}`;
    client.Me = spare;
    send(`NICK ${spare}`);
  }

  // ---- reading ----------------------------------------------------------

  // Waits for a run of replies. `read` sees every line and returns true on the last.
  function collect(line, timeout, read, result) {
    return new Promise(resolve => {
      const request = { read, finish() { clearTimeout(timer); pending.delete(request); resolve(result()); } };
      const timer = setTimeout(request.finish, timeout);
      pending.add(request);
      if (online()) send(line); else request.finish();
    });
  }

  // Returns true if a waiting request used the line.
  function offer(command, params) {
    for (const request of pending) {
      const answer = request.read(command, params);
      if (answer === 'done') request.finish();
      if (answer) return true;
    }
    return false;
  }

  function numeric(code, params) {
    const used = offer(code, params);
    if (code === '432' && !online()) return nameTaken(params[1], params.at(-1), 'bad-name');
    if (code === '465') return giveUp('banned', params.at(-1));
    if (used || code === '433') return;
    if (answerTyped(code, params)) return;
    if (QUIET.has(code)) return;
    const rest = params.slice(1);
    if (/^[45]/.test(code) && code !== '422') {
      const text = rest.at(-1) ?? '';
      const about = rest.length > 1 ? rest[0] : '';
      if (JOIN_ERRORS.has(code)) rejoin.delete(lower(about));
      if (about && buffer(about)) return add(about, 'error', { text });
      return add(here(), 'error', { text: about ? `${about}: ${text}` : text });
    }
    if (code !== '422') log('info', rest.join(' '));
  }

  /** Shows the answer to a typed command where it was typed. */
  function answerTyped(code, params) {
    if (!typed || Date.now() > typed.until || /^[45]/.test(code) || code === '422') return false;
    const wantedHere = !QUIET.has(code) || TYPED[typed.command]?.includes(code);
    const { place } = typed;
    if (TYPED_END.has(code)) typed = null;
    if (/^(?:315|318|347|349|366|368|369)$/.test(code)) return true;
    if (!wantedHere) return false;
    const [, about, ...rest] = params;
    const text = { 305: params.at(-1), 306: params.at(-1), 331: `${about} has no topic.`, 332: `Topic for ${about}: ${rest[0]}`, 333: null,
      353: `In ${params.at(-2)}: ${params.at(-1)}` }[code];
    if (text !== null) add(buffer(place) ? place : LOG, 'info', { text: text ?? params.slice(1).join(' ') });
    return true;
  }

  let ownedTimer;
  function readNickServ(text) {
    const owned = () => { clearTimeout(ownedTimer); ownedTimer = undefined; };
    const deadline = /(\d+) (second|minute)s?\b/i.exec(text);
    if (/nick(?:name)? is (?:registered|owned)/i.test(text)) {
      owned();
      ownedTimer = setTimeout(() => { owned(); emit('name-owned', client?.Me, null); }, 500);
    } else if (ownedTimer !== undefined && deadline && /chang/i.test(text)) {
      owned();
      emit('name-owned', client.Me, deadline[1] * (deadline[2].toLowerCase() === 'minute' ? 60 : 1));
    }
  }

  function stopTyping(key, nick) {
    const b = buffer(key);
    clearTimeout(typingIn.get(`${b?.key} ${nick}`));
    typingIn.delete(`${b?.key} ${nick}`);
    if (b?.typing.includes(nick)) store.patchBuffer(id, b.key, { typing: b.typing.filter(n => n !== nick) });
  }

  const plainTarget = target => target.replace(/^[^#\w]+(?=#)/, '');

  function chat(kind, nick, target, text, tags) {
    const self = isMe(nick);
    if (self && isSecret(`PRIVMSG ${target} :${text}`)) return;
    target = plainTarget(target);
    let name = target;
    if (!isChannel(target)) {
      name = self ? target : nick;
      const service = /^(?:NickServ|ChanServ)$/i.test(name);
      if (service && !buffer(name)) return log('info', `→ ${name}: ${text}`);
      store.openBuffer(id, name, 'dm').atStart = true;
    }
    if (!buffer(name)) return;
    stopTyping(name, nick);
    const clientTags = tags.clientonly ?? {};
    add(name, kind, {
      nick, text, self, account: tags.account ?? null, mention: !self && mentions(text),
      replyTo: clientTags['draft/reply'] ?? clientTags.reply ?? null,
    }, tags);
  }

  function mentions(text) {
    const nick = client.Me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\w-])${nick}(?![\\w-])`, 'i').test(stripFormat(text));
  }

  const event = (chan, name, nick, text, tags) => add(chan, 'event', { event: name, nick, text }, tags);
  const refresh = key => store.patchBuffer(id, key, {});

  function listen(c) {
    // Ignore anything that arrives from a connection we have moved on from.
    const on = (name, fn) => c.addListener(name, null, (_cid, ...args) => { if (c === client) fn(...args); });

    on('line', (command, params, tags, nick) => {
      lastHeard = Date.now();
      if (/^\d{3}$/.test(command)) numeric(command, params);
      else if (command === 'FAIL') {
        if (params[0] === 'CHATHISTORY') historyRefused();
        else add(here(), 'error', { text: params.at(-1) });
      } else if (command === 'AWAY' && client) {
        queueMicrotask(() => { for (const key of sharedWith(nick)) refresh(key); });
      }
    });
    on('disconnect', () => lost());
    on('error', text => { lastError = text; log('error', text); });
    on('nickinuse', nameTaken);
    on('sasl', (ok, _code, text) => {
      if (ok) loggedIn = true;
      else giveUp('bad-password', text);
    });
    on('account', (nick, account) => {
      if (isMe(nick)) {
        loggedIn = Boolean(account);
        if (store.networks.get(id)?.account === account) return;
        store.patchNetwork(id, { account });
        emit('registration', account);
      } else for (const key of sharedWith(nick)) refresh(key);
    });

    on('privmsg', (nick, _addr, target, text, tags) => chat('message', nick, target, text, tags));
    on('action', (nick, _addr, target, text, tags) => chat('action', nick, target, text, tags));
    on('notice', (nick, addr, target, text, tags) => {
      if (isChannel(plainTarget(target))) return chat('notice', nick, target, text, tags);
      if (isMe(nick)) return;
      if (addr && lower(nick) === 'nickserv') readNickServ(text);
      if (addr && emit('notice', nick, text)) return;
      add(buffer(nick) ? nick : LOG, 'notice', { nick, text }, tags);
    });
    on('ctcp', (nick, _addr, target, text, tags) => {
      if (tags.history || isMe(nick) || Date.now() - lastCtcp < 2000) return;
      const [, verb, rest] = /^(\S+) ?(.*)$/.exec(text) ?? [];
      const reply = { VERSION: 'VERSION Web-Chat', PING: `PING ${rest}` }[verb?.toUpperCase()];
      if (!reply) return;
      lastCtcp = Date.now();
      send(`NOTICE ${nick} :\x01${reply}\x01`);
    });
    on('tagmsg', (nick, _addr, target, tags) => {
      const state = tags.clientonly.typing ?? tags.clientonly['draft/typing'];
      const name = isChannel(target) ? target : nick;
      const b = buffer(name);
      if (!state || !b || isMe(nick) || tags.history) return;
      stopTyping(name, nick);
      if (state !== 'active') return;
      store.patchBuffer(id, b.key, { typing: [...b.typing, nick] });
      typingIn.set(`${b.key} ${nick}`, setTimeout(() => stopTyping(name, nick), TYPING_FOR));
    });

    on('join', (nick, _addr, chan, tags) => {
      if (!isMe(nick)) return event(chan, 'join', nick, 'joined', tags);
      const key = lower(chan);
      const first = !buffer(chan);
      const newest = buffer(chan)?.messages.findLast(m => CHAT.has(m.kind));
      if (newest) catchingUp.set(key, { since: newest.time, pages: 0 }); else catchingUp.delete(key);
      store.openBuffer(id, chan, 'channel');
      rejoin.set(key, keys.has(key) ? `${chan} ${keys.get(key)}` : chan);
      const canAsk = has('draft/chathistory');
      store.patchBuffer(id, chan, { joined: true, ...(canAsk ? {} : { atStart: true }) });
      if (canAsk) send(`CHATHISTORY LATEST ${chan} * ${config.historyPage}`);
      const { networkId, bufferKey } = store.active;
      const idle = networkId === null || (networkId === id && (bufferKey === null || bufferKey === LOG));
      if (toOpen.delete(key) || (first && idle)) store.setActive(id, chan);
    });
    on('part', (nick, _addr, chan, text, tags) => {
      if (!isMe(nick)) return event(chan, 'part', nick, `left${reason(text)}`, tags);
      rejoin.delete(lower(chan));
      store.closeBuffer(id, chan);
    });
    on('kick', (nick, _addr, chan, victim, text, tags) => {
      if (isMe(victim)) { rejoin.delete(lower(chan)); store.patchBuffer(id, chan, { joined: false }); }
      event(chan, 'kick', victim, `was kicked by ${nick}${reason(text)}`, tags);
    });
    on('quit', (nick, _addr, text, tags) => {
      for (const key of sharedWith(nick)) event(key, 'quit', nick, `quit${reason(text)}`, tags);
    });
    on('nick', (nick, _addr, newNick, tags) => {
      if (isMe(newNick)) {
        wanted.name = newNick;
        store.patchNetwork(id, { me: newNick });
        add(here(), 'info', { text: `You’re now ${newNick}.` });
      }
      store.renameDm(id, nick, newNick);
      for (const key of sharedWith(newNick)) event(key, 'nick', nick, `is now known as ${newNick}`, tags);
    });
    on('mode', (nick, _addr, chan, modes, tags) => {
      event(chan, 'mode', nick, `set mode ${modes}`, tags);
      syncModes(chan);
    });
    on('topic', (nick, _addr, chan, topic, tags) => {
      event(chan, 'topic', nick, topic ? `changed the topic to: ${stripFormat(topic)}` : 'cleared the topic', tags);
      store.patchBuffer(id, chan, { topic });
    });
    on('invite', (nick, _addr, chan) => add(here(), 'info', { nick, text: `invited you to ${chan}` }));
    on('raw', (code, text) => {
      const chan = text.split(' ')[1] ?? '';
      if (code === '376' || code === '422') welcomed();
      else if (code === '332') store.patchBuffer(id, chan, { topic: client.GetICL(chan)?.topic ?? '' });
      else if (code === '324') syncModes(chan);
      else if (code === '366') refresh(chan);
      else if (code === '352') refreshSoon(chan);
    });
    on('batch', (_name, { type, lines }) => {
      if (type !== 'chathistory') return;
      const tag = name => new RegExp(`^@(?:[^ ]*;)?${name}=([^; ]+)`).exec(lines[0] ?? '')?.[1];
      batchStart = { msgid: tag('msgid'), time: Date.parse(tag('time')) };
    });
    on('batchend', ({ type, params, count }) => {
      if (type !== 'chathistory' || !buffer(params[0] ?? '')) return;
      if (catchUp(params[0], count)) return;
      store.patchBuffer(id, params[0], { loadingOlder: false, ...(count < config.historyPage ? { atStart: true } : {}) });
    });
  }

  // After a reconnect, keeps asking until the newest message we already had.
  // Returns true while there is more to come.
  function catchUp(chan, count) {
    const key = lower(chan), gap = catchingUp.get(key);
    if (!gap) return false;
    const start = batchStart;
    if (count < config.historyPage || !start?.msgid || !(start.time > gap.since)) { catchingUp.delete(key); return false; }
    if (gap.pages++ < MAX_CATCH_UP) {
      send(`CHATHISTORY BEFORE ${buffer(chan).name} msgid=${start.msgid} ${config.historyPage}`);
      return true;
    }
    catchingUp.delete(key);
    store.addMessage(id, chan, { kind: 'info', time: gap.since + 1, history: true, text: 'Some messages from while you were away are missing here.' });
    return false;
  }

  let refreshing;
  function refreshSoon(chan) {
    clearTimeout(refreshing);
    refreshing = setTimeout(() => refresh(chan), 100);
  }
  function syncModes(chan) {
    store.patchBuffer(id, chan, { modes: client.GetICL(chan)?.mode ?? '' });
  }
  function sharedWith(nick) {
    return Object.keys(client?.GetIAL(nick)?.channels ?? {}).filter(key => buffer(key));
  }
  function historyRefused() {
    for (const b of store.networks.get(id).buffers.values()) {
      if (b.loadingOlder || !b.messages.length) store.patchBuffer(id, b.key, { loadingOlder: false, atStart: true });
    }
  }

  // ---- acting -----------------------------------------------------------

  function join(entry) {
    const [chan, key] = entry.split(' ');
    const b = buffer(chan);
    if (b?.joined) return store.setActive(id, chan);
    if (key) keys.set(lower(chan), key);
    toOpen.add(lower(chan));
    send(`JOIN ${entry}`);
  }

  function raw(line, { typed: byHand = false } = {}) {
    line = oneLine(line);
    if (byHand) typed = { command: line.split(' ')[0].toUpperCase(), place: here(), until: Date.now() + 10_000 };
    const m = /^JOIN (\S+)(?: (\S+))?/i.exec(line);
    if (m) {
      const given = m[2]?.split(',') ?? [];
      m[1].split(',').forEach((chan, i) => {
        toOpen.add(lower(chan));
        if (given[i]) keys.set(lower(chan), given[i]);
      });
    }
    if (!online()) return add(here(), 'error', { text: 'You’re not connected right now.' });
    send(line);
  }

  // Sending too much at once gets people disconnected, so after a short burst
  // messages go out one at a time.
  function pace(deliver, place) {
    outgoing.push({ deliver, place });
    pump();
  }
  function pump() {
    while (allowance > 0 && outgoing.length) { allowance--; outgoing.shift().deliver(); }
    pacer ??= setInterval(() => {
      allowance = Math.min(BURST, allowance + 1);
      if (allowance === BURST && !outgoing.length) { clearInterval(pacer); pacer = undefined; } else pump();
    }, PACE);
  }
  function dropOutgoing() {
    const { length } = outgoing, place = outgoing[0]?.place;
    outgoing = [];
    allowance = BURST;
    clearInterval(pacer);
    pacer = undefined;
    if (length) add(buffer(place) ? place : LOG, 'error', { text: `${length} message${length === 1 ? ' wasn’t' : 's weren’t'} sent because the connection was lost.` });
  }

  function say(name, text, { replyTo = null, action = false } = {}) {
    const target = buffer(name)?.name ?? name;
    if (isSecret(`PRIVMSG ${target} :${text}`)) return raw(`PRIVMSG ${target} :${text}`);
    if (!online()) return add(buffer(name) ? name : here(), 'error', { text: 'You’re not connected, so that wasn’t sent.' });
    for (const part of splitText(oneLine(text), MAX_LINE)) {
      pace(() => {
        const tags = replyTo && has('message-tags') ? `@+draft/reply=${replyTo} ` : '';
        send(`${tags}PRIVMSG ${target} :${action ? `\x01ACTION ${part}\x01` : part}`);
        if (has('echo-message')) return;
        if (!isChannel(target)) store.openBuffer(id, target, 'dm').atStart = true;
        add(target, action ? 'action' : 'message', { nick: client.Me, text: part, self: true, replyTo });
      }, target);
    }
    typingOut.delete(lower(name));
  }

  function typing(name, state) {
    const b = buffer(name);
    if (!b || !online() || !has('message-tags')) return;
    const last = typingOut.get(b.key);
    if (state === 'active' ? last !== undefined && Date.now() - last < TYPING_EVERY : last === undefined) return;
    if (state === 'done') typingOut.delete(b.key); else typingOut.set(b.key, Date.now());
    send(`@+typing=${state} TAGMSG ${b.name}`);
  }

  function loadOlder(name) {
    const b = buffer(name);
    if (!b || !b.joined || b.atStart || b.loadingOlder || !has('draft/chathistory')) return;
    const oldest = b.messages.find(m => CHAT.has(m.kind));
    if (!oldest) return;
    store.patchBuffer(id, b.key, { loadingOlder: true });
    const from = oldest.msgid ? `msgid=${oldest.msgid}` : `timestamp=${new Date(oldest.time).toISOString()}`;
    send(`CHATHISTORY BEFORE ${b.name} ${from} ${config.historyPage}`);
  }

  function rankOf(nick, chan) {
    const prefix = client?.GetIAL(nick)?.getPrefix(chan) ?? '';
    return Math.max(0, ...[...prefix].map(p => RANKS[client.NickMode[client.Prefix.indexOf(p)]] ?? 0));
  }

  function members(name) {
    if (!client) return [];
    return (client.GetICL(name)?.Nicks ?? []).map(nick => {
      const person = client.GetIAL(nick);
      const account = person?.account;
      return {
        nick, rank: rankOf(nick, name), prefix: person?.getPrefix(name)[0] ?? '',
        host: person?.address?.split('@')[1] ?? '', away: /^G/.test(person?.away ?? ''), account: account && !/^[*0]$/.test(account) ? account : null,
      };
    });
  }

  function whois(nick) {
    const person = { nick };
    let found = false;
    const readers = {
      311: p => { found = true; Object.assign(person, { nick: p[1], user: p[2], host: p[3], realName: p[5] ?? '' }); },
      312: p => { person.server = p[2]; },
      317: p => { person.idle = Number(p[2]); person.signedOn = Number(p[3]); },
      319: p => { person.channels = [...(person.channels ?? []), ...p[2].trim().split(/ +/)]; },
      330: p => { person.account = p[2]; },
    };
    return collect(`WHOIS ${nick}`, 15_000, (code, params) => {
      if (lower(params[1] ?? '') !== lower(nick)) return false;
      if (code === '318') return 'done';
      if (readers[code]) { readers[code](params); return true; }
      return /^(?:301|307|313|320|335|338|378|379|401|671|276)$/.test(code);
    }, () => (found ? person : null));
  }

  function list() {
    const channels = [];
    return collect('LIST', 30_000, (code, params) => {
      if (code === '323') return 'done';
      if (code === '322') {
        channels.push({ name: params[1], users: Number(params[2]), topic: stripFormat(params[3] ?? '').replace(/^:?\[\+[^\]]*\] ?/, '').trim() });
        return true;
      }
      return code === '321';
    }, () => channels.filter(c => isChannel(c.name)).sort((a, b) => b.users - a.users));
  }

  function bans(name) {
    const found = [];
    return collect(`MODE ${name} +b`, 15_000, (code, params) => {
      if (lower(params[1] ?? '') !== lower(name)) return false;
      if (code === '368') return 'done';
      if (code !== '367') return false;
      found.push({ mask: params[2], by: params[3] ?? '', time: Number(params[4] ?? 0) * 1000 });
      return true;
    }, () => found);
  }

  return {
    network, connect, login, disconnect, join, raw, typing, loadOlder, members, whois, list, bans,
    send: say,
    part: name => send(`PART ${buffer(name)?.name ?? name}`),
    /** Log in as this account on the next reconnect. */
    setLogin(account, password) { Object.assign(wanted, { account, password }); },
    channels: () => [...rejoin.values()],
    forgetChannel: name => rejoin.delete(lower(name)),
    myRank: name => (client ? rankOf(client.Me, name) : 0),
    on(name, fn) {
      (listeners[name] ??= new Set()).add(fn);
      return () => listeners[name].delete(fn);
    },
  };
}
