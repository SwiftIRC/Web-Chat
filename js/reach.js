// Browsers don't tell a page why a WebSocket failed. A plain request to the same
// address narrows it down: a server that is up answers, even if only to refuse.
const PATIENCE = 5000;

export async function whyUnreachable(address, { fetch = globalThis.fetch.bind(globalThis), online = navigator.onLine, site = location.hostname } = {}) {
  if (!online) return 'You seem to be offline. Check your connection and try again.';
  const url = new URL(address);
  const host = url.hostname;
  try {
    // The answer can't be read, only that there was one.
    await fetch(url.href.replace(/^ws/, 'http'), { mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(PATIENCE) });
    return `${host} is running, but it refused the connection. It may not accept visitors from ${site}, or you may have tried too many times in a row.`;
  } catch {
    return `Couldn’t reach ${host}. The server may be down, or its address may have changed.`;
  }
}
