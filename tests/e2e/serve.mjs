// Tiny static server for dist/ with the same /order/<token> rewrite as Cloudflare Pages (_redirects).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

let root = path.resolve('dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.txt': 'text/plain', '.svg': 'image/svg+xml' };

export function serve(port = 4399, dir = 'dist') {
  root = path.resolve(dir);
  const server = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (/^\/order\/.+/.test(p)) p = '/order/';
    if (/^\/my\/.+/.test(p)) p = '/my/';
    if (p.endsWith('/')) p += 'index.html';
    try {
      const file = path.join(root, p);
      if (!file.startsWith(root)) throw new Error('bad path');
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
      res.end(await readFile(file));
    } catch { res.writeHead(404); res.end('not found'); }
  });
  return new Promise((ok) => server.listen(port, () => ok(server)));
}
