// What is remembered between visits. Storage may be missing, blocked or full,
// so every access is allowed to fail.
const KEY = 'Web-Chat.settings';
const PASSWORD_NETWORK = 'swiftirc';

const string = value => (typeof value === 'string' ? value : '');

function clean(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const staySignedIn = s.staySignedIn === true;
  const networks = (Array.isArray(s.networks) ? s.networks : [])
    .filter(n => n && typeof n.id === 'string' && typeof n.url === 'string')
    .map(n => ({
      id: n.id, name: string(n.name) || n.id, url: n.url, protocol: string(n.protocol), nick: string(n.nick), account: string(n.account),
      password: staySignedIn && n.id === PASSWORD_NETWORK ? string(n.password) : '',
      channels: (Array.isArray(n.channels) ? n.channels : []).filter(c => typeof c === 'string'),
    }));
  return { lastName: string(s.lastName), networks, notifications: s.notifications === true, staySignedIn };
}

export function createSettings(storage) {
  let state;
  try { state = clean(JSON.parse(storage.getItem(KEY))); } catch { state = clean(null); }

  const update = patch => {
    state = clean({ ...state, ...patch });
    try { storage.setItem(KEY, JSON.stringify(state)); } catch { /* remembered for this visit only */ }
  };
  return {
    get: () => structuredClone(state),
    update,
    signOut: networkId => update({
      staySignedIn: false,
      networks: state.networks.map(n => (n.id === networkId ? { ...n, account: '', password: '' } : n)),
    }),
  };
}
