// Who is in the channel, and what you can do for or about them.
import { allowedActions } from './actions.js';
import { avatar, el, iconButton, nickColour, render, scheduled } from './dom.js';
import { confirmDialog, field, openDialog } from './dialog.js';

const GROUPS = [[5, 'Owners'], [4, 'Admins'], [3, 'Operators'], [2, 'Half-operators'], [1, 'Voiced'], [0, 'Members']];
const RANK = { 5: 'Owner', 4: 'Admin', 3: 'Operator', 2: 'Half-operator', 1: 'Voiced', 0: 'Member' };

const ago = seconds => {
  const [n, unit] = seconds < 60 ? [seconds, 'second'] : seconds < 3600 ? [Math.floor(seconds / 60), 'minute'] : seconds < 86400 ? [Math.floor(seconds / 3600), 'hour'] : [Math.floor(seconds / 86400), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
};

export function mount(root, app) {
  const { store } = app;
  function draw() {
    const buffer = app.buffer;
    if (buffer?.type !== 'channel' || !buffer.joined) return root.replaceChildren();
    const people = app.session.members(buffer.key);
    render(root, iconButton('close', 'Close members', { class: 'close-members', data: { key: 'close' }, onclick: () => app.togglePanel(null) }),
      GROUPS.map(([rank, title]) => {
        const group = people.filter(p => p.rank === rank);
        return group.length ? el('section', {}, el('h2', {}, `${title} ${group.length}`), el('ul', {}, group.map(p => el('li', {},
          el('button', { type: 'button', class: `member ${p.away ? 'is-away' : ''}`, title: p.away ? `${p.nick} is away` : null, data: { nick: p.nick, key: p.nick }, onclick: () => showPerson(p.nick) },
            avatar(p.nick, 'small'), el('span', { class: 'name', style: { color: nickColour(p.nick) } }, p.nick), p.away ? el('span', { class: 'sr-only' }, ' (away)') : null))))) : null;
      }));
  }

  function showPerson(nick) {
    const { session, buffer } = app;
    const channel = buffer?.type === 'channel' ? buffer : null;
    const member = channel && session.members(channel.key).find(m => m.nick.toLowerCase() === nick.toLowerCase());
    const self = nick.toLowerCase() === store.networks.get(store.active.networkId).me.toLowerCase();
    const allowed = self ? [] : member ? allowedActions(session.myRank(channel.key), member.rank) : ['message', 'whois'];
    const details = el('dl', { class: 'person-details' }, el('dd', {}, 'Looking them up…'));
    const mode = change => () => { session.raw(`MODE ${channel.name} ${change} ${nick}`); dialog.close(); };
    const buttons = {
      message: ['Message', () => { dialog.close(); app.openChat(nick); }],
      op: ['Make operator', mode('+o')], deop: ['Remove operator', mode('-o')],
      voice: ['Give voice', mode('+v')], devoice: ['Remove voice', mode('-v')],
      kick: ['Remove from channel', () => { dialog.close(); kick(channel, nick); }, 'danger'],
      ban: ['Ban', () => { dialog.close(); ban(channel, nick, member); }, 'danger'],
    };
    const dialog = openDialog({
      title: nick,
      body: [
        el('div', { class: 'person' }, avatar(nick), el('div', {}, el('strong', { style: { color: nickColour(nick) } }, nick),
          el('div', { class: 'hint' }, self ? 'This is you' : member ? `${RANK[member.rank]} in ${channel.name}` : 'Not in this channel'))),
        details,
        el('div', { class: 'person-actions' }, allowed.filter(a => buttons[a]).map(a => {
          const [label, run, kind = ''] = buttons[a];
          return el('button', { type: 'button', class: `button ${kind}`, onclick: run }, label);
        })),
      ],
    });
    session.whois(nick).then(who => {
      const rows = who ? [['Name', who.realName], ['Account', who.account ?? 'Not logged in'], ['Address', `${who.user}@${who.host}`],
        ['Channels', who.channels?.join(', ')], ['Idle', who.idle === undefined ? null : ago(who.idle)]] : [];
      details.replaceChildren(...(rows.length ? rows.filter(([, v]) => v).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]) : [el('dd', {}, 'They aren’t online right now.')]));
    });
  }

  function kick(channel, nick) {
    const { session } = app;
    const reason = field('Reason (optional)', { name: 'reason', maxlength: 200 });
    openDialog({
      title: `Remove ${nick} from ${channel.name}?`, body: [el('p', {}, 'They can come straight back unless you ban them.'), reason],
      actions: [{ label: 'Remove', kind: 'danger', run() { const why = reason.querySelector('input').value.trim(); session.raw(`KICK ${channel.name} ${nick}${why ? ` :${why}` : ''}`); } }, { label: 'Cancel' }],
    });
  }
  function ban(channel, nick, member) {
    const { session } = app;
    const mask = member?.host ? `*!*@${member.host}` : `${nick}!*@*`;
    confirmDialog({
      title: `Ban ${nick} from ${channel.name}?`, text: `They’ll be removed now and can’t come back until the ban is lifted. This bans ${mask}.`, label: 'Ban',
      run() { session.raw(`MODE ${channel.name} +b ${mask}`); session.raw(`KICK ${channel.name} ${nick}`); },
    });
  }

  function editTopic(channel) {
    const { session } = app;
    const topic = field('Topic', { name: 'topic', value: channel.topic, maxlength: 360 });
    openDialog({ title: `Topic for ${channel.name}`, body: topic, wide: true,
      actions: [{ label: 'Save topic', kind: 'primary', run() { session.raw(`TOPIC ${channel.name} :${topic.querySelector('input').value.trim()}`); } }, { label: 'Cancel' }] });
  }

  async function showBans(channel) {
    const { session } = app;
    const dialog = openDialog({ title: `Banned from ${channel.name}`, body: el('p', {}, 'Loading…'), wide: true });
    const bans = await session.bans(channel.name);
    if (!bans.length) return dialog.setBody(el('p', {}, 'Nobody is banned.'));
    dialog.setBody(el('ul', { class: 'rows' }, bans.map(b => {
      const row = el('li', {}, el('div', {}, el('code', {}, b.mask), el('small', { class: 'hint' }, ` by ${b.by.split('!')[0] || 'the network'}${b.time ? `, ${new Date(b.time).toLocaleDateString()}` : ''}`)),
        session.myRank(channel.key) >= 2 ? el('button', { type: 'button', class: 'button small', 'aria-label': `Lift ban on ${b.mask}`, onclick() { session.raw(`MODE ${channel.name} -b ${b.mask}`); row.remove(); } }, 'Lift ban') : null);
      return row;
    })));
  }

  // Each tool decides for itself whether it applies; see also tools.js.
  app.channelTools.push(
    (_network, channel, rank) => (rank >= 2 || (channel.joined && !channel.modes.split(' ')[0].includes('t')) ? { label: 'Edit topic', run: () => editTopic(channel) } : null),
    (_network, channel, rank) => (rank >= 2 ? { label: 'Banned people', run: () => showBans(channel) } : null));
  app.showPerson = showPerson;

  draw();
  return store.on(scheduled(draw));
}

/** The wrench in the header. Absent when nothing applies. */
export function channelToolsButton(app, network, channel) {
  const tools = () => app.channelTools.map(make => make(network, channel, app.session.myRank(channel.key))).filter(Boolean);
  if (!channel.joined || !tools().length) return null;
  return iconButton('wrench', 'Channel tools', {
    data: { key: 'tools' }, onclick() {
      const dialog = openDialog({ title: `${channel.name} tools`, body: el('div', { class: 'tool-list' }, tools().map(tool =>
        el('button', { type: 'button', class: 'button', onclick() { dialog.close(); tool.run(); } }, tool.label))) });
    },
  });
}
