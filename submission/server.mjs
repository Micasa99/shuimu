import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, extname, join, sep } from 'node:path';
import { maxFile } from '../public/submit/form.js';
import * as auth from './auth.mjs';
import { cloudMode as getCloudMode } from './cloud.mjs';

const payloadLimit = 256 * 1024;
const totalFileLimit = 40 * 1024 * 1024;
const bodyLimit = totalFileLimit + payloadLimit + 32 * 1024;
const types = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
}));

function failure(status, publicMessage, field) {
  return Object.assign(new Error(publicMessage), { status, publicMessage, field });
}

function json(res, status, result) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(result));
}

const editorRoot = join(import.meta.dirname, '../public/submit');
// These are the only resources outside the editor served by this process.
const shared = new Set([
  'kit/tokens.css', 'kit/logo/favicon.svg', 'kit/logo/mark.svg',
  'kit/logo/lockup-tsinghua.svg', 'kit/logo/lockup-tsinghua-reverse.svg',
  'fonts/ui.css', 'fonts/ui-sans.woff2', 'fonts/ui-serif.woff2',
  'fonts/latin-600.woff2', 'fonts/code-400.woff2', 'digital/site/brand/relief.png',
]);

async function asset(res, root, path) {
  const missing = failure(404, '页面不存在。');
  let name;
  try {
    name = path === '/' ? 'index.html' : decodeURIComponent(path.slice(1));
  } catch { throw missing; }
  const type = types.get(extname(name));
  if (!type || /[\\\0]/.test(name) || name.split('/').some(part => !part || part.startsWith('.'))) throw missing;
  const dir = await realpath(root === editorRoot && shared.has(name) ? dirname(root) : root);
  const file = await realpath(join(dir, name)).catch(() => null);
  if (!file?.startsWith(dir + sep)) throw missing;
  let bytes = await readFile(file).catch(() => null);
  if (!bytes) throw missing;
  // The published HTML always blocks connections. Only this local server
  // may opt the shared editor into its API, under its own response CSP.
  if (root === editorRoot && name === 'index.html') {
    bytes = Buffer.from(bytes.toString('utf8')
      .replace('<html lang=', '<html data-service lang=')
      .replace(/<meta id="preview-policy" [^>]+>/, ''));
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length });
  res.end(bytes);
}

async function parseForm(req) {
  const type = req.headers['content-type'] ?? '';
  if (!/^multipart\/form-data\s*;/i.test(type) || req.headers['content-encoding']) {
    throw failure(415, '请通过征题表单提交。');
  }
  const tooLarge = failure(413, '提交内容过大。单个附件最多 20 MB，合计最多 40 MB。');
  if (Number(req.headers['content-length']) > bodyLimit) throw tooLarge;
  // Chunked requests may omit Content-Length. Bound the stream before decoding it.
  async function* boundedBody() {
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > bodyLimit) throw tooLarge;
      yield chunk;
    }
  }
  let form;
  try {
    form = await new Request('http://localhost/', {
      method: 'POST', headers: { 'Content-Type': type }, body: boundedBody(), duplex: 'half',
    }).formData();
  } catch (error) {
    if (error === tooLarge) throw error;
    throw failure(400, '未能读取表单，请重新提交。');
  }
  const invalid = failure(400, '表单格式错误，请检查后重试。');
  let payload;
  const files = { baselineFile: [], contextFile: [], checksFile: [] };
  let total = 0;
  for (const [key, value] of form) {
    if (key === 'payload' && payload === undefined && typeof value === 'string') {
      if (Buffer.byteLength(value) > payloadLimit) throw failure(413, '表单文字过长，请精简后重试。');
      try { payload = JSON.parse(value); } catch { throw invalid; }
    } else if (Object.hasOwn(files, key)) {
      // Undici may decode an unselected file input (filename="") as an empty string.
      if (value === '') continue;
      if (!(value instanceof File)) throw invalid;
      if (!value.size && !value.name) continue;
      if (!value.size) throw failure(400, '附件为空，请重新选择。', key);
      if (files[key].length >= 5) throw failure(413, '每一部分最多添加 5 个附件。', key);
      if (value.size > maxFile) throw failure(413, '单个附件最多 20 MB，请压缩或改填链接。', key);
      total += value.size;
      if (total > totalFileLimit) throw failure(413, '所有附件合计最多 40 MB，请压缩或改填链接。', key);
      files[key].push(value);
    } else throw invalid;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      ['__proto__', 'prototype', 'constructor'].some(key => Object.hasOwn(payload, key))) throw invalid;
  return { payload, files };
}

export function createSubmissionServer({
  configured, submit, currentUser = auth.currentUser, handleAuth = auth.handleAuth, cloudMode = getCloudMode,
}, root = editorRoot) {
  let inFlight = 0;
  let recent = [];
  const server = createServer({ requestTimeout: 90_000, headersTimeout: 12_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:");
    try {
      if (!auth.matchesOrigin(req)) throw failure(403, '请从征题页面提交。');
      const path = req.url.split('?')[0];
      if (!path.startsWith('/')) throw failure(400, '无效的请求地址。');
      if (await handleAuth(req, res, path)) return;
      if (path === '/api/status' || path === '/api/submissions') {
        const user = currentUser(req);
        if (!user?.id) throw failure(401, '请先登录，再继续提交。');
        if (path === '/api/status') {
          if (req.method !== 'GET') {
            res.setHeader('Allow', 'GET');
            throw failure(405, '请使用 GET 查询收题状态。');
          }
          return json(res, 200, { ok: true, configured: Boolean(await configured()), cloud: cloudMode() });
        }
        if (req.method !== 'POST') {
          res.setHeader('Allow', 'POST');
          throw failure(405, '请使用 POST 提交。');
        }
        const now = Date.now();
        recent = recent.filter(time => time > now - 60_000);
        if (recent.length >= 20 || inFlight >= 2) {
          const delay = recent.length >= 20 ? Math.ceil((recent[0] + 60_000 - now) / 1000) : 10;
          res.setHeader('Retry-After', String(delay));
          throw failure(429, '提交较频繁，请稍后重试。');
        }
        recent.push(now);
        inFlight++;
        try {
          if (!await configured()) throw failure(503, '飞书收题表尚未配置，请联系筹备组。');
          const { payload, files } = await parseForm(req);
          // A large upload may outlive the session, or another tab may sign out.
          if (currentUser(req)?.id !== user.id) throw failure(401, '登录已失效，请重新登录后提交。');
          if (payload.userId !== user.id) {
            throw failure(409, '当前账号与草稿不一致。请切回原账号并刷新页面。', 'userId');
          }
          const result = await submit(payload, files, user);
          if (typeof result?.receipt !== 'string' || !result.receipt) throw new Error();
          const storage = ['none', 'folder', 'seafile'].includes(result.storage) ? result.storage : undefined;
          return json(res, 200, { ok: true, receipt: result.receipt, storage });
        } finally { inFlight--; }
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        throw failure(405, '不支持此请求方式。');
      }
      if (path === '/api/health') return json(res, 200, { ok: true, configured: Boolean(await configured()) });
      await asset(res, root, path);
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.end();
      if (!req.complete) res.setHeader('Connection', 'close');
      if (error instanceof Error && Number.isInteger(error.status) && error.status >= 400 &&
          error.status <= 599 && typeof error.publicMessage === 'string' && error.publicMessage) {
        return json(res, error.status, { ok: false, message: error.publicMessage,
          field: typeof error.field === 'string' ? error.field : undefined });
      }
      json(res, 500, { ok: false, message: '暂时无法完成请求，请稍后重试。' });
    }
  });
  return server;
}

if (import.meta.main) {
  const port = Number(process.env.PORT || 4391);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须是 1 到 65535 的整数。');
  const { configured, submit } = await import('./feishu.mjs');
  createSubmissionServer({ configured, submit }).listen(port, '127.0.0.1', () => {
    console.log(`水木研智 · 科学问题征集   http://127.0.0.1:${port}/`);
  });
}
