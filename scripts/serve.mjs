// Loopback server for development and for checking the exact files in dist/.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.xml': 'application/xml', '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp4': 'video/mp4',
};
const isFile = file => file && existsSync(file) && statSync(file).isFile();

function send(req, res, file) {
  const ext = extname(file), size = statSync(file).size;
  const headers = { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': 'no-store' };
  let slice;
  // WebKit probes the first bytes of MP4s before it plays or seeks.
  if (ext === '.mp4') {
    headers['accept-ranges'] = 'bytes';
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && (range[1] || range[2])) {
      const start = range[1] ? +range[1] : Math.max(0, size - +range[2]);
      const end = range[1] && range[2] ? Math.min(+range[2], size - 1) : size - 1;
      if (start > end) return res.writeHead(416, { 'content-range': 'bytes */' + size }).end();
      headers['content-range'] = `bytes ${start}-${end}/${size}`;
      slice = { start, end };
    }
  }
  headers['content-length'] = slice ? slice.end - slice.start + 1 : size;
  res.writeHead(slice ? 206 : 200, headers);
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(file, slice);
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.destroy()).pipe(res);
}

export function siteServer(root, base = '/', generate) {
  return createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.writeHead(405, { allow: 'GET, HEAD' }).end();
    }
    let url, path;
    try {
      url = new URL(req.url, 'http://localhost');
      path = decodeURIComponent(url.pathname);
    } catch { return res.writeHead(400).end(); }
    if (base !== '/' && path === base.slice(0, -1)) {
      return res.writeHead(302, { location: base + url.search }).end();
    }
    if (!path.startsWith(base) || /[\\\0]/.test(path) || path.split('/').includes('..')) {
      return res.writeHead(404).end();
    }
    const relative = path.slice(base.length);
    const target = relative && !relative.endsWith('/') && extname(relative)
      ? relative : join(relative, 'index.html');
    try {
      let file = join(root, target);
      if (!isFile(file)) file = generate?.(target);
      if (!isFile(file)) return res.writeHead(404).end();
      if (!path.endsWith('/') && !extname(relative)) {
        // Relative asset paths must resolve inside the directory, e.g. /submit/?demo=1.
        return res.writeHead(302, { location: url.pathname + '/' + url.search }).end();
      }
      send(req, res, file);
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(String(error.stderr || error.message));
    }
  });
}
