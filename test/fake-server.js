// Runs inside the test page. Plays a small SwiftIRC so that UI tests can use
// the real session code. `window.server` is the handle tests use.
export function installServer(options) {
  const caps = options.caps ?? 'sasl=PLAIN server-time batch message-tags echo-message account-tag account-notify away-notify multi-prefix extended-join draft/chathistory';
  const server = {
    options, nick: '', account: null, sockets: FakeSocket.instances, auto: options.auto !== false,
    names: { default: '~Dragon @Kat %Moss +Pip n {me}' }, topics: {}, modes: {}, msgid: 1,
    get socket() { return FakeSocket.instances.at(-1); },
    get sent() { return FakeSocket.instances.flatMap(s => s.sent); },
    receive(...lines) { this.socket.receive(...lines); },
    say(nick, target, text, time = '') {
      this.receive(`@msgid=s${this.msgid++}${time ? `;time=${time}` : ''} :${nick}!${nick}@host PRIVMSG ${target} :${text}`);
    },
    notice(from, ...texts) { for (const t of texts) this.receive(`:${from}!services@swiftirc.services NOTICE ${this.nick} :${t}`); },
    join(chan) {
      const { nick } = this;
      const names = (this.names[chan] ?? this.names.default).replace('{me}', nick);
      this.receive(`:${nick}!u@h JOIN ${chan} * :r`, `:s 332 ${nick} ${chan} :${this.topics[chan] ?? 'Welcome'}`,
        `:s 353 ${nick} = ${chan} :${names}`, `:s 366 ${nick} ${chan} :End`, `:s 324 ${nick} ${chan} +${this.modes[chan] ?? 'nrt'}`);
    },
    welcome() {
      const { nick } = this;
      this.receive(`:s 001 ${nick} :Welcome`, `:s 005 ${nick} PREFIX=(qaohv)~&@%+ CHANTYPES=# CHANMODES=beI,fkL,lFH,imnprst NETWORK=SwiftIRC :are supported`, `:s 422 ${nick} :No MOTD`);
    },
    handle(line) {
      const words = line.replace(/^@\S+ /, '').split(' ');
      const text = line.slice(line.indexOf(' :') + 2);
      switch (words[0]) {
        case 'NICK':
          if (options.taken?.includes(words[1])) return this.receive(`:s 433 * ${words[1]} :Nickname is already in use.`);
          if (this.online) this.receive(`:${this.nick}!u@h NICK :${words[1]}`);
          this.nick = words[1];
          return;
        case 'CAP':
          if (words[1] === 'LS') this.receive(`:s CAP * LS :${caps}`);
          if (words[1] === 'REQ') this.receive(`:s CAP * ACK ${line.slice(8)}`);
          if (words[1] === 'END') this.begin();
          return;
        case 'AUTHENTICATE':
          if (words[1] === 'PLAIN') return this.receive('AUTHENTICATE +');
          if (atob(words[1]).split('\0')[2] !== options.password) return this.receive(`:s 904 ${this.nick} :SASL authentication failed`);
          return this.receive(`:s 900 ${this.nick} x ${atob(words[1]).split('\0')[0]} :You are now logged in`, `:s 903 ${this.nick} :ok`);
        case 'JOIN': return words[1].split(',').forEach(c => this.join(c));
        case 'PART': return this.receive(`:${this.nick}!u@h PART ${words[1]}`);
        case 'CHATHISTORY': return this.history?.(words) ?? this.receive(`:s BATCH +e chathistory ${words[2]}`, ':s BATCH -e');
        case 'PRIVMSG': return this.receive(`@msgid=o${this.msgid++}${/^@\S*draft\/reply=(\S+) /.test(line) ? `;+draft/reply=${RegExp.$1}` : ''} :${this.nick}!u@h PRIVMSG ${words[1]} :${text}`);
      }
      this.other?.(words, text, line);
    },
    begin() { this.online = true; this.welcome(); },
  };
  // A fresh connection starts over.
  const OriginalSend = FakeSocket.prototype.send;
  FakeSocket.prototype.send = function (line) { OriginalSend.call(this, line); if (server.auto && this === server.socket) queueMicrotask(() => { if (this.readyState === 1) server.handle(line); }); };
  window.WebSocket = class extends FakeSocket {
    constructor(...args) {
      super(...args);
      Object.assign(server, { online: false });
      if (server.auto) setTimeout(() => this.open(), 0);
    }
  };
  // What a plain web request to a chat server finds. Set server.answers for one that is up.
  const realFetch = window.fetch;
  window.fetch = async (url, ...rest) => {
    if (new URL(url, location.href).origin === location.origin) return realFetch(url, ...rest);
    if (!server.answers) throw new TypeError('NetworkError');
    return {};
  };
  window.server = server;
}
