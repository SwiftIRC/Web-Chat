// Drives the real page in headless Firefox over WebDriver BiDi, with the IRC
// server replaced by test/fake-server.js. No packages needed.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon' };

async function serve() {
  const http = createServer(async (req, res) => {
    const path = normalize(new URL(req.url, 'http://x').pathname);
    try {
      const body = await readFile(join(ROOT, path === '/' ? 'index.html' : path));
      res.writeHead(200, { 'content-type': TYPES[extname(path === '/' ? '.html' : path)] ?? 'text/html', 'cache-control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  return http;
}

async function launch() {
  const profile = await mkdtemp(join(tmpdir(), 'web-chat-test-'));
  const firefox = spawn('firefox', ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', '0'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((resolve, reject) => {
    let log = '';
    firefox.stderr.on('data', chunk => {
      log += chunk;
      const m = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(log);
      if (m) resolve(m[1]);
    });
    firefox.on('exit', () => reject(new Error(`Firefox stopped:\n${log}`)));
    setTimeout(() => reject(new Error(`Firefox did not start:\n${log}`)), 60_000).unref();
  });
  const ws = new WebSocket(`${address}/session`);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let next = 1;
  const waiting = new Map(), handlers = new Set();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id === undefined || m.id === null) return handlers.forEach(fn => fn(m));
    const { resolve, reject } = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.type === 'error') reject(new Error(`${m.error}: ${m.message}`)); else resolve(m.result);
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await call('session.new', { capabilities: {} });
  await call('session.subscribe', { events: ['log.entryAdded'] });
  return {
    call, handlers,
    async close() {
      ws.close();
      const gone = new Promise(resolve => firefox.once('exit', resolve));
      firefox.removeAllListeners('exit');
      firefox.once('exit', () => {});
      firefox.kill();
      await Promise.race([gone, new Promise(r => setTimeout(r, 2000))]);
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

// Shared by the tests in one file; call closeBrowser() in an `after` hook.
let shared;
const start = () => (shared ??= Promise.all([serve(), launch()]).then(([http, firefox]) => ({ http, firefox })));
export async function closeBrowser() {
  if (!shared) return;
  const { http, firefox } = await shared;
  await firefox.close();
  http.close();
  http.closeAllConnections();
}

const asValue = v => (v?.type === 'undefined' ? undefined : v?.value === undefined ? null : v.value);
const KEYS = { Enter: '\uE007', Tab: '\uE004', Escape: '\uE00C', Shift: '\uE008', ArrowDown: '\uE015', ArrowUp: '\uE013' };

/** Opens the page in a clean profile. Pass `server: null` to use the real network. `server` configures the fake server; `stored` pre-fills localStorage. */
export async function openPage(query = '', { server = {}, stored = null, size = [1280, 800], wait = true } = {}) {
  const { http, firefox: { call, handlers } } = await start();
  const { userContext } = await call('browser.createUserContext');
  const { context } = await call('browsingContext.create', { type: 'tab', userContext });
  const errors = [];
  const onEvent = m => { if (m.method === 'log.entryAdded' && m.params.source?.context === context && m.params.level === 'error') errors.push(m.params.text); };
  handlers.add(onEvent);
  const strip = source => source.replace(/^export /gm, '');
  const fakes = strip(await readFile(join(ROOT, 'test/fake-socket.js'), 'utf8')) + strip(await readFile(join(ROOT, 'test/fake-server.js'), 'utf8'));
  if (server) await call('script.addPreloadScript', {
    contexts: [context],
    functionDeclaration: `() => { ${fakes}
      if (!location.protocol.startsWith('http')) return;
      window.FakeSocket = FakeSocket;
      const stored = ${JSON.stringify(stored && JSON.stringify(stored))};
      if (stored && !sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem('Web-Chat.settings', stored); }
      installServer(${JSON.stringify(server)}); }`,
  });

  // Finds the element and its position in one go, since the page may redraw at any time.
  async function clickOn(find, arg) {
    const at = await page.until(`arg => {
      const e = (${find})(arg);
      if (!e?.checkVisibility({ visibilityProperty: true })) return null;
      e.scrollIntoView({ block: 'nearest' });
      const r = e.getBoundingClientRect(), x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
      const top = document.elementFromPoint(x, y);
      return e.contains(top) ? { x, y } : null;
    }`, arg);
    await call('input.performActions', { context, actions: [{ type: 'pointer', id: 'mouse', actions: [
      { type: 'pointerMove', x: at.x, y: at.y }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  }

  const page = {
    errors,
    async eval(fn, ...args) {
      const r = await call('script.evaluate', {
        target: { context }, awaitPromise: true, resultOwnership: 'none',
        expression: `(async () => JSON.stringify(await (${fn})(...${JSON.stringify(args)})) ?? null)()`,
      });
      if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
      const value = asValue(r.result);
      return value === null || value === undefined ? value : JSON.parse(value);
    },
    /** Waits until fn returns something truthy in the page, and returns it. */
    async until(fn, ...args) {
      const end = Date.now() + 5000;
      for (;;) {
        const value = await page.eval(fn, ...args);
        if (value) return value;
        if (Date.now() > end) throw new Error(`Timed out waiting for ${fn} ${JSON.stringify(args)}\nPage errors: ${errors.join('\n')}`);
        await new Promise(r => setTimeout(r, 20));
      }
    },
    see: selector => page.until(s => { const e = document.querySelector(s); return Boolean(e?.checkVisibility({ visibilityProperty: true })); }, selector),
    seeText: text => page.until(t => document.body.innerText.includes(t), text),
    text: selector => page.eval(s => document.querySelector(s)?.innerText ?? null, selector),
    texts: selector => page.eval(s => [...document.querySelectorAll(s)].map(e => e.innerText), selector),
    visible: selector => page.eval(s => Boolean(document.querySelector(s)?.checkVisibility({ visibilityProperty: true })), selector),
    click: selector => clickOn(s => document.querySelector(s), selector),
    /** Clicks the first visible button or link with this exact name. */
    press: name => clickOn(n => {
      const scope = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document;
      return [...scope.querySelectorAll('button, a, summary, [role=option], [role=menuitem]')]
        .find(e => (e.getAttribute('aria-label') ?? e.innerText).trim() === n && e.checkVisibility({ visibilityProperty: true }));
    }, name),
    async key(name, { shift = false } = {}) {
      const value = KEYS[name] ?? name, actions = [{ type: 'keyDown', value }, { type: 'keyUp', value }];
      if (shift) { actions.unshift({ type: 'keyDown', value: KEYS.Shift }); actions.push({ type: 'keyUp', value: KEYS.Shift }); }
      await call('input.performActions', { context, actions: [{ type: 'key', id: 'keys', actions }] });
    },
    async type(selector, text) {
      await page.click(selector);
      await page.eval(s => document.querySelector(s).select?.(), selector);
      await call('input.performActions', { context, actions: [{ type: 'key', id: 'keys',
        actions: [...text].flatMap(value => [{ type: 'keyDown', value }, { type: 'keyUp', value }]) }] });
    },
    sent: () => page.eval(() => server.sent),
    resize: (width, height) => call('browsingContext.setViewport', { context, viewport: { width, height } }),
    async reload() { await call('browsingContext.reload', { context, wait: 'complete' }); },
    async screenshot(path) {
      const { data } = await call('browsingContext.captureScreenshot', { context });
      await writeFile(path, Buffer.from(data, 'base64'));
    },
    async close() {
      handlers.delete(onEvent);
      await call('browsingContext.close', { context });
      await call('browser.removeUserContext', { userContext });
    },
  };
  await page.resize(...size);
  await call('browsingContext.navigate', { context, url: `http://127.0.0.1:${http.address().port}/${query}`, wait: 'complete' });
  if (wait) await page.until(() => document.documentElement.dataset.ready);
  return page;
}

/** Opens the page and gets past the welcome screen as a guest called Ryan. */
export async function openChat(options = {}) {
  const page = await openPage(options.query ?? '', options);
  await page.type('[name=name]', options.name ?? 'Ryan');
  await page.press('Start chatting');
  await page.see('.shell');
  await page.until(() => document.querySelector('.channel-header h1')?.innerText);
  return page;
}
