// Asks NickServ and ChanServ to do things and works out what they answered.
// Wording follows Anope 2.1, which is what SwiftIRC runs.
import { stripFormat } from './format.js';

const QUIET_FOR = 500; // ms without another notice means the reply is complete

const REFUSALS = [
  ['video-off', /video chat isn't enabled/i],
  ['not-logged-in', /need to be identified|password authentication required/i],
  ['unconfirmed', /must confirm your account/i],
  ['not-operator', /must be a channel operator/i],
  ['wait', /please wait \d+|must have been using this nick for at least|cannot send mail now/i],
  ['weak-password', /more obscure password/i],
  ['weak-password', /password is too (?:long|short)/i],
  ['bad-email', /not a valid e-?mail address/i],
  ['wrong-email', /incorrect email address/i],
  ['bad-code', /code you specified .* is incorrect|invalid passcode/i],
  ['nothing-pending', /there is no .* confirmation pending|has expired/i],
  ['taken', /is already registered/i],
  ['not-registered', /isn't registered|isn't currently in use|unregistered users may not/i],
  ['not-allowed', /may not be registered|cannot be registered|is suspended/i],
  ['limit', /reached your limit|exceeded your limit|can only have \d+ access entries/i],
  ['not-found', /not found on .* access list|no matching entries/i],
  ['disabled', /registration is (?:currently|temporarily) disabled|list modification is temporarily disabled/i],
  ['denied', /access denied/i],
];
const ROLES = { operator: 'AUTOOP', 'half-operator': 'AUTOHALFOP', voice: 'AUTOVOICE' };

const oneWord = text => String(text).replace(/[\s\x00-\x1f]+/g, '');
const oneLine = text => String(text).replace(/[\x00-\x1f]+/g, '');

export function checkPassword(password, nick) {
  if (/\s/.test(password)) return 'Passwords can’t contain spaces.';
  if (password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 50) return 'Use 50 characters or fewer.';
  if (password.toLowerCase() === nick.toLowerCase()) return 'Your password can’t be your name.';
  return null;
}

function readAccess(lines) {
  return lines.flatMap(line => {
    const flexible = /^\d+: (\S+) = (-?\d+)/.exec(line);
    if (flexible) return [{ name: flexible[1], level: Number(flexible[2]) }];
    const table = /^\s*\d+\s+(-?\d+)\s+(\S+)/.exec(line);
    return table ? [{ name: table[2], level: Number(table[1]) }] : [];
  });
}

// The personal link works like a key to the room, so it is kept out of `text`.
function readVideo(lines) {
  const links = lines.flatMap(line => line.match(/https:\/\/\S+/g) ?? []);
  return { link: links.find(l => !l.includes('#')) ?? null, personal: links.find(l => l.includes('#')) ?? null };
}

export function createServices(session, { timeout }) {
  const waiting = Object.create(null); // service -> the request being answered
  const queues = {};  // service -> promise for the request before

  session.on('notice', (nick, text) => {
    const request = waiting[nick];
    request?.hear(stripFormat(text));
    return Boolean(request);
  });

  function exchange(service, command) {
    const lines = [];
    return new Promise(resolve => {
      const finish = () => { delete waiting[service]; resolve(lines); };
      let timer = setTimeout(finish, timeout);
      waiting[service] = {
        hear(line) {
          lines.push(line);
          clearTimeout(timer);
          timer = setTimeout(finish, QUIET_FOR);
        },
      };
      session.raw(`PRIVMSG ${service} :${command}`);
    });
  }

  // `success` is the wording that means it worked; `read` picks out extra data.
  async function ask(service, command, success, read = () => ({})) {
    const turn = (queues[service] ?? Promise.resolve()).then(() => exchange(service, command));
    queues[service] = turn;
    const lines = await turn;
    const text = lines.join('\n');
    if (!lines.length) return { ok: false, code: 'timeout', text: `${service} didn’t answer.`, data: {} };
    if (success.test(text)) return { ok: true, code: 'ok', text, data: read(lines) };
    const refusal = REFUSALS.find(([, wording]) => wording.test(text));
    return { ok: false, code: refusal?.[0] ?? 'unknown', text, data: {} };
  }

  async function videoChat(chan) {
    const result = await ask('ChanServ', `VC ${oneWord(chan)}`, /^Video chat for \S+ https:\/\//im, readVideo);
    return { ...result, text: result.text.replace(/(https:\/\/[^\s#]+)#\S+/g, '$1') };
  }

  return {
    videoChat,
    /** Asks again afterwards, so the answer is the room's real state. */
    async setVideoChat(chan, on) {
      await ask('ChanServ', `VC ${oneWord(chan)} SET ENABLED ${on ? 'ON' : 'OFF'}`, /./);
      return videoChat(chan);
    },

    registerName: (password, email) => ask('NickServ', `REGISTER ${oneWord(password)} ${oneWord(email)}`,
      /^Nickname \S+ registered\b/m, lines => ({ code: /CONFIRM REGISTER ([A-Za-z0-9]+)/.exec(lines.join('\n'))?.[1] ?? null })),

    confirmName: code => ask('NickServ', `CONFIRM REGISTER ${oneWord(code)}`, /has been confirmed|is already confirmed/i),

    requestReset: (name, email) => ask('NickServ', `RESETPASS ${oneWord(name)} ${oneWord(email)}`, /reset email for .* has been sent/i),

    /** Uses up the code and logs in, after which setPassword() works. */
    confirmReset: (name, code) => ask('NickServ', `CONFIRM RESETPASS ${oneWord(name)} ${oneWord(code)}`, /you are now identified/i),

    setPassword: password => ask('NickServ', `SET PASSWORD ${oneWord(password)}`, /password for .* changed/i),

    recoverName: name => ask('NickServ', `RECOVER ${oneWord(name)}`,
      /regained control|ghost with your nick|hold on .* released|has been removed|no one is using your nick/i),

    registerChannel: (chan, description) => ask('ChanServ', `REGISTER ${oneWord(chan)} ${oneLine(description)}`.trimEnd(), /registered under your account/i),

    accessList: chan => ask('ChanServ', `ACCESS ${oneWord(chan)} LIST`, /^Access list for|access list is empty/im, lines => ({ entries: readAccess(lines) })),

    accessAdd: (chan, name, role) => ask('ChanServ', `ACCESS ${oneWord(chan)} ADD ${oneWord(name)} ${ROLES[role]}`, /added to .* access list/i),

    accessRemove: (chan, name) => ask('ChanServ', `ACCESS ${oneWord(chan)} DEL ${oneWord(name)}`, /deleted from .* access list|^Deleted /im),
  };
}
