// Serves this folder at http://localhost:8080 for trying things out:
//   npm run serve          or, on another port:  PORT=3000 npm run serve
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
};

export async function startServer(port) {
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(req.url.split(/[?#]/)[0]);
      if (path.split(/[\\/]/).some(part => part.startsWith('.'))) throw new Error('hidden');
      const file = path === '/' ? 'index.html' : path;
      const body = await readFile(join(ROOT, file));
      // Never cached, so a reload always shows the latest edit.
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080);
  try {
    await startServer(port);
    console.log(`Web-Chat is at http://localhost:${port}  (Ctrl+C to stop)`);
  } catch (error) {
    console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try: PORT=${port + 1} npm run serve` : error.message);
    process.exitCode = 1;
  }
}
