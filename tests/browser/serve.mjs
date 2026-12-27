// Serves dist/ under /game/ with the headers of server/Caddyfile.example, without the server part.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

export function serve(dist, caddyfile, port = 0) {
  const policy = /Content-Security-Policy "([^"]+)"/.exec(fs.readFileSync(caddyfile, 'utf8'))[1];
  const requests = [];
  let delay = 0; // ms, for the page only
  const server = http.createServer((q, s) => {
    const url = new URL(q.url, 'http://x');
    requests.push(url.pathname);
    if (url.pathname === '/' || url.pathname === '/game') { s.writeHead(302, { Location: '/game/' }); return s.end(); }
    const name = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    const file = path.join(dist, path.normalize(name.replace(/^\/game\//, '/')));
    if (!name.startsWith('/game/') || name.startsWith('/game/api/') || !fs.existsSync(file)) { s.writeHead(404); return s.end('404'); }
    const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Security-Policy': policy, 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': name.startsWith('/game/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
    const br = /\bbr\b/.test(q.headers['accept-encoding'] || '') && fs.existsSync(file + '.br');
    if (br) headers['Content-Encoding'] = 'br';
    const body = fs.readFileSync(br ? file + '.br' : file);
    if (!delay || name !== '/game/index.html') s.writeHead(200, { ...headers, 'Content-Length': body.length });
    return delay && name === '/game/index.html' ? setTimeout(() => { s.writeHead(200, { ...headers, 'Content-Length': body.length }); s.end(body); }, delay) : s.end(body);
  });
  return new Promise(ok => { server.listen(port, () => ok({ port: server.address().port, requests, use: d => { dist = d; }, slow: ms => { delay = ms; }, close: () => server.close() })); });
}

if (process.argv[1] === import.meta.filename) {
  const root = path.join(import.meta.dirname, '../..');
  const { port } = await serve(path.join(root, 'dist'), path.join(root, 'server/Caddyfile.example'), Number(process.argv[2]) || 8080);
  console.log(`http://localhost:${port}/game/`);
}
