import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { startServer } from '../serve.js';

test('serves the app to this computer only, and nothing hidden', async () => {
  const server = await startServer(0);
  const { port, address } = server.address();
  // http.request sends the path untouched; fetch would tidy the dots away.
  const get = path => new Promise((resolve, reject) => {
    request({ port, host: '127.0.0.1', path }, res => { res.resume(); resolve([res.statusCode, res.headers['content-type']]); }).on('error', reject).end();
  });
  assert.equal(address, '127.0.0.1');
  assert.deepEqual(await get('/?join=%23a'), [200, 'text/html; charset=utf-8']);
  assert.deepEqual(await get('/js/app.js'), [200, 'text/javascript; charset=utf-8']);
  assert.deepEqual(await get('/css/tokens.css'), [200, 'text/css; charset=utf-8']);
  for (const bad of ['/nope.js', '/.git/config', '/js/../.git/config', '/../Web-IRC/README.md', '/%2e%2e/Web-IRC/README.md', '/..%2fWeb-IRC%2fREADME.md', '/%zz', '/js']) assert.equal((await get(bad))[0], 404, bad);
  server.close();
});
test('a busy port is explained', async () => {
  const server = await startServer(0);
  await assert.rejects(startServer(server.address().port), { code: 'EADDRINUSE' });
  server.close();
});
