// Minimal zero-dependency static file server for SUNSET CITY.
// Usage: node tools/serve.mjs [port]
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.argv[2] || process.env.PORT || 5173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.glsl': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let rel = normalize(urlPath).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
    if (!rel) rel = 'index.html';
    const abs = resolve(join(ROOT, rel));
    if (abs !== ROOT && !abs.startsWith(ROOT + sep)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    let st;
    try { st = await stat(abs); } catch { res.writeHead(404).end('Not found'); return; }
    if (st.isDirectory()) {
      const idx = join(abs, 'index.html');
      try { await stat(idx); return send(res, idx, 200); } catch { res.writeHead(404).end('Not found'); return; }
    }
    return send(res, abs, 200, st);
  } catch (err) {
    console.error(err);
    res.writeHead(500).end('Server error');
  }
});

async function send(res, abs, code, st) {
  const body = await readFile(abs);
  const etag = `W/"${body.length}-${st ? Math.floor(st.mtimeMs) : 0}"`;
  if (res.req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return; }
  res.writeHead(code, {
    'Content-Type': MIME[extname(abs).toLowerCase()] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'ETag': etag,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  });
  res.end(body);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`SUNSET CITY server listening on all interfaces at port ${PORT}`);
});
