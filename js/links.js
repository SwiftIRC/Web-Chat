// Reads the page address. A link may suggest a name and channels, nothing else.

const CHANNEL = /^#[^\s,:\x00-\x1f]+$/;
const NICK = /^[a-z_\\`^{}|[\]][a-z0-9_\\`^{}|[\]-]*$/i;

function findNetwork(address, config) {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.protocol !== 'wss:' || url.username || url.password) return null;
  const listed = config.networks.find(n => new URL(n.url).href === url.href);
  if (listed) return { id: listed.id, url: listed.url };
  const swift = config.networks.find(n => n.swiftirc);
  return swift && url.hostname.endsWith('.swiftirc.net') ? { id: swift.id, url: address } : null;
}

// Web-IRC wrote "#channel:key"; IRC wants "#channel key".
function readChannels(list) {
  return list.split(',').flatMap(entry => {
    const [name, key = ''] = entry.split(/:(.*)/);
    if (!CHANNEL.test(name) || /[\s\x00-\x1f]/.test(key)) return [];
    return [key ? `${name} ${key}` : name];
  });
}

function readPerform(line, config) {
  const words = line.trim().split(/ +/);
  if (!/^\/+server$/i.test(words[0])) return null;
  const network = findNetwork(words.at(-1), config);
  if (!network) return null;
  const option = flag => { const i = words.indexOf(flag); return i > 0 && i < words.length - 2 ? words[i + 1] : ''; };
  const nick = option('-i');
  return { networkId: network.id, url: network.url, nick: NICK.test(nick) ? nick : '', channels: readChannels(option('-j')) };
}

export function parseLink(search, config) {
  const { id, url } = config.networks.find(n => n.id === config.defaultNetwork);
  const params = new URLSearchParams(search);
  const channels = readChannels(params.get('join') ?? '');
  return (params.has('perform') && readPerform(params.get('perform'), config))
    || { networkId: id, url, nick: '', channels };
}
