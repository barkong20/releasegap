import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function serveFixture(build) {
  const server = createServer(async (request, response) => {
    const path = (request.url ?? '/').split('?', 1)[0];
    // Deliberate tiny allowlist; fixture only serves its own built artifacts.
    if (path === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.end(await readFile(join(build.root, 'index.html')));
      return;
    }
    if (path === '/assets/' + build.mainName || path === '/assets/' + build.lazyName) {
      response.writeHead(200, { 'content-type': 'application/javascript', 'cache-control': 'public, max-age=31536000, immutable' });
      response.end(await readFile(join(build.root, path.slice(1))));
      return;
    }
    if (path === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    response.writeHead(404, { 'cache-control': 'no-store' });
    response.end('Not found on this release');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    close: async () => {
      const closed = new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
}
