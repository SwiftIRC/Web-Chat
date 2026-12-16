// Browsers don't tell a page why a WebSocket failed. A plain request to the same
// address narrows it down: a server that is up answers, even if only to refuse.
const PATIENCE = 5000;

// Addresses the site's own Content-Security-Policy stopped the page from using.
const blockedHere = new Set();
const originOf = address => { const { protocol, host } = new URL(address); return `${protocol}//${host}`; };
globalThis.document?.addEventListener('securitypolicyviolation', event => {
  if (event.effectiveDirective === 'connect-src' && URL.canParse(event.blockedURI)) blockedHere.add(originOf(event.blockedURI));
});

export async function whyUnreachable(address, { fetch = globalThis.fetch.bind(globalThis), online = navigator.onLine, site = location.hostname, blocked = blockedHere } = {}) {
  if (!online) return 'You seem to be offline. Check your connection and try again.';
  const url = new URL(address);
  const host = url.hostname;
  const plain = url.href.replace(/^ws/, 'http');
  await new Promise(resolve => setTimeout(resolve, 50)); // the browser reports a blocked address a moment later
  if (blocked.has(originOf(address))) return `${site} isn’t set up to connect to ${host}. Whoever runs this site needs to allow it.`;
  try {
    // The answer can't be read, only that there was one.
    await fetch(plain, { mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(PATIENCE) });
    return `${host} is running, but it refused the connection. It may not accept visitors from ${site}, or you may have tried too many times in a row.`;
  } catch {
    await new Promise(resolve => setTimeout(resolve, 50));
    if (blocked.has(originOf(plain))) return `Couldn’t connect to ${host}. It may be down, or it may not accept visitors from ${site}.`;
    return `Couldn’t reach ${host}. The server may be down, or its address may have changed.`;
  }
}
