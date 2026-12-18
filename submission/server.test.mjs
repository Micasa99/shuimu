import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtemp, writeFile, symlink, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

process.env.SHUIMU_AUTH_MODE = 'local';
const { createSubmissionServer } = await import('./server.mjs');
const user = { id: 'session-user', name: '示例', email: 'private@example.invalid',
  department: '院系', lab: '课题组', domain: '大气', provider: 'feishu' };

// Every test has an ephemeral loopback port, isolated files and an in-memory adapter.
async function start(t, { configured = () => true, submit, handleAuth,
  currentUser = () => user, cloudMode = () => 'none' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'submission-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'public');
  await mkdir(root);
  await writeFile(join(root, 'index.html'), '<title>征题</title>');
  await writeFile(join(dir, 'private.json'), 'SECRET');
  await symlink(join(dir, 'private.json'), join(root, 'link.json'));
  const calls = [];
  const server = createSubmissionServer({ configured, handleAuth, currentUser, cloudMode,
    submit: async (payload, files, who) => {
      calls.push({ payload, files, user:who });
      return submit ? submit(payload, files, who) : { receipt: 'SM-123', privateInfo: 'SECRET' };
    },
  }, root);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const url = origin + '/api/submissions';
  const post = (body, headers = { origin }) => fetch(url, { method: 'POST', headers, body, duplex: 'half' });
  return { origin, url, post, calls };
}

function form(payload = { title: '一天后的气压' }) {
  const data = new FormData();
  data.set('payload', JSON.stringify({ userId: user.id, ...payload }));
  return data;
}

test('only public assets are served and health never returns credentials', async t => {
  const { origin, url } = await start(t);
  const page = await fetch(origin + '/?theme=light');
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(await page.text(), '<title>征题</title>');
  assert.deepEqual(await (await fetch(origin + '/api/health')).json(), { ok: true, configured: true });
  for (const path of ['/private.json', '/link.json', '/..%2fprivate.json', '/%00.html', '/%xx.html', '/.env']) {
    const res = await fetch(origin + path);
    assert.equal(res.status, 404, path);
    assert.doesNotMatch(await res.text(), /SECRET/);
  }
  assert.equal((await fetch(url)).status, 405);
});

test('rejects cross-site submissions and rebinding hosts before calling the adapter', async t => {
  const { origin, post, calls, url } = await start(t);
  for (const headers of [{}, { origin: 'null' }, { origin: 'http://localhost:80' }, { origin: 'https://example.org' },
    { origin, forwarded: 'host=example.org' }, { origin, 'x-forwarded-host': 'example.org' }]) {
    assert.equal((await post(form(), headers)).status, 403);
  }
  const req = request(url, { method: 'POST', headers: { host: 'example.org', origin: 'http://example.org' } });
  req.end();
  const [res] = await once(req, 'response');
  assert.equal(res.statusCode, 403);
  res.resume();
  assert.equal(calls.length, 0);
});

test('auth routes run only after the origin guard, anonymous callers cannot access status or submit', async t => {
  const routed = [];
  const { origin, post, calls } = await start(t, {
    currentUser: () => null,
    handleAuth: async (req, res, path) => {
      if (!['/api/session', '/api/login', '/api/logout'].includes(path)) return false;
      routed.push(path);
      res.writeHead(200).end();
      return true;
    },
  });
  assert.equal((await fetch(origin + '/api/login', { method: 'POST' })).status, 403);
  assert.equal((await fetch(origin + '/api/session')).status, 200);
  for (const path of ['/api/login', '/api/logout']) {
    assert.equal((await fetch(origin + path, { method: 'POST', headers: { origin } })).status, 200);
  }
  assert.deepEqual(routed, ['/api/session', '/api/login', '/api/logout']);
  assert.equal((await fetch(origin + '/api/status')).status, 401);
  assert.equal((await post(form())).status, 401);
  assert.equal(calls.length, 0);
});

test('authenticated status is read-only, only approved storage modes appear on receipts', async t => {
  const { origin, post } = await start(t, {
    cloudMode: () => 'folder', submit: ({ mode }) => ({ receipt: 'test', storage: mode, internal: 'SECRET' }),
  });
  assert.deepEqual(await (await fetch(origin + '/api/status')).json(), { ok: true, configured: true, cloud: 'folder' });
  assert.equal((await fetch(origin + '/api/status', { method: 'POST', headers: { origin } })).status, 405);
  for (const mode of ['none', 'folder', 'seafile']) {
    assert.deepEqual(await (await post(form({ mode }))).json(), { ok: true, receipt: 'test', storage: mode });
  }
  assert.deepEqual(await (await post(form({ mode: 'SECRET' }))).json(), { ok: true, receipt: 'test' });
});

test('rejects stale drafts, missing user IDs and sign-out during an upload', async t => {
  const { post, calls } = await start(t);
  for (const userId of [undefined, 'another-account', null, [user.id]]) {
    const res = await post(form({ userId }));
    assert.equal(res.status, 409);
    assert.equal((await res.json()).field, 'userId');
  }
  assert.equal(calls.length, 0);
  let valid = true;
  const expired = await start(t, { currentUser: () => valid ? user : null, configured: () => { valid = false; return true; } });
  assert.equal((await expired.post(form())).status, 401);
  assert.equal(expired.calls.length, 0);
});

test('keeps UTF-8 fields, file names and binary data, returns just the receipt', async t => {
  const { post, calls } = await start(t);
  const data = form({ title: '一天后的气压', user: { id: 'forged' } });
  const bytes = new Uint8Array([255, 0, 10, 13, 32, 127]);
  data.set('baselineFile', new File([bytes], '原始 数据.zip'));
  data.append('baselineFile', new File(['notes'], 'notes.md'));
  data.append('contextFile', new File(['setup'], '条件.txt'));
  data.set('checksFile', new File(['1\n0'], '结果.txt'));
  const res = await post(data);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, receipt: 'SM-123' });
  assert.equal(calls[0].payload.title, '一天后的气压');
  assert.equal(calls[0].user, user);
  assert.deepEqual(calls[0].files.baselineFile.map(file => file.name), ['原始 数据.zip', 'notes.md']);
  assert.deepEqual(new Uint8Array(await calls[0].files.baselineFile[0].arrayBuffer()), bytes);
  assert.equal(await calls[0].files.contextFile[0].text(), 'setup');
  assert.equal(await calls[0].files.checksFile[0].text(), '1\n0');
  assert.equal((await post(form())).status, 200);
  const noFiles = { baselineFile: [], contextFile: [], checksFile: [] };
  assert.deepEqual(calls[1].files, noFiles);
  const emptyInput = form();
  emptyInput.set('baselineFile', new File([], ''));
  assert.equal((await post(emptyInput)).status, 200);
  assert.deepEqual(calls[2].files, noFiles);
});

test('fails closed when unconfigured, or on a missing receipt or private upstream error', async t => {
  const missing = await start(t, { configured: () => false });
  assert.equal((await missing.post(form())).status, 503);
  assert.equal(missing.calls.length, 0);
  const { post } = await start(t, { submit: ({ kind }) => {
    if (kind === 'missing') return {};
    if (kind === 'public') throw Object.assign(new Error('SECRET'), {
      status: 422, field: 'title', publicMessage: '请补充题目。',
    });
    throw new Error('SECRET');
  } });
  for (const kind of ['missing', 'private']) {
    const res = await post(form({ kind }));
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text(), /SECRET/);
  }
  const res = await post(form({ kind: 'public' }));
  assert.equal(res.status, 422);
  assert.deepEqual(await res.json(), { ok: false, message: '请补充题目。', field: 'title' });
});

test('malformed multipart data, JSON, duplicate payloads and oversized fields never reach Feishu', async t => {
  const { origin, calls, post } = await start(t);
  assert.equal((await post('not a form')).status, 415);
  assert.equal((await post('bad', { origin, 'Content-Type': 'multipart/form-data; boundary=test' })).status, 400);
  for (const value of ['{', 'null', '[]', '{"__proto__":{}}']) {
    const data = form();
    data.set('payload', value);
    assert.equal((await post(data)).status, 400);
  }
  for (const [key, value] of [['payload', '{}'], ['unknown', 'x'], ['checksFile', 'x'], ['baselineFile', new File([], 'empty.zip')]]) {
    const data = form();
    data.append(key, value);
    assert.equal((await post(data)).status, 400);
  }
  assert.equal((await post(form({ title: '题'.repeat(90_000) }))).status, 413);
  const data = form();
  data.set('checksFile', new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'large.zip'));
  const res = await post(data);
  assert.equal(res.status, 413);
  assert.equal((await res.json()).field, 'checksFile');
  assert.equal(calls.length, 0);
});

test('limits each section to five files and all attachments together to 40 MiB', async t => {
  const { post, calls } = await start(t);
  const data = form();
  for (const group of ['baselineFile', 'contextFile', 'checksFile']) {
    for (let i = 0; i < 5; i++) data.append(group, new File(['x'], i + '.txt'));
  }
  assert.equal((await post(data)).status, 200);
  data.append('contextFile', new File(['six'], 'six.txt'));
  const excess = await post(data);
  assert.equal(excess.status, 413);
  assert.equal((await excess.json()).field, 'contextFile');
  const large = form();
  const max = new File([new Uint8Array(20 * 1024 * 1024)], 'data.zip');
  large.set('baselineFile', max);
  large.set('contextFile', max);
  large.set('checksFile', new File(['x'], 'excess.txt'));
  const combined = await post(large);
  assert.equal(combined.status, 413);
  assert.equal((await combined.json()).field, 'checksFile');
  assert.equal(calls.length, 1);
});

test('caps the streamed body when a client omits Content-Length', async t => {
  const { origin, calls, post } = await start(t);
  async function* chunks() {
    const bytes = Buffer.alloc(1024 * 1024);
    for (let i = 0; i < 41; i++) yield bytes;
  }
  const res = await post(chunks(), { origin, 'Content-Type': 'multipart/form-data; boundary=test' });
  assert.equal(res.status, 413);
  assert.equal(calls.length, 0);
});

test('throttles excessive submissions', async t => {
  const { post, calls } = await start(t);
  for (let i = 0; i < 20; i++) assert.equal((await post(form())).status, 200);
  assert.equal((await post(form())).status, 429);
  assert.equal(calls.length, 20);
});

test('limits simultaneous submissions and releases the slots on completion', { timeout: 5000 }, async t => {
  const ready = Promise.withResolvers();
  const release = Promise.withResolvers();
  let inProgress = 0;
  const { post } = await start(t, { submit: async () => {
    if (++inProgress === 2) ready.resolve();
    await release.promise;
    return { receipt: 'SM-123' };
  } });
  const jobs = Promise.all([post(form()), post(form())]);
  await ready.promise;
  try {
    assert.equal((await post(form())).status, 429);
  } finally {
    release.resolve();
  }
  assert.deepEqual((await jobs).map(r => r.status), [200, 200]);
  assert.equal((await post(form())).status, 200);
});

test('only the standalone server enables the editor API and exposes selected shared assets', async t => {
  const server = createSubmissionServer({ configured: () => false, cloudMode: () => 'none' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const path of ['/', '/index.html']) {
    const res = await fetch(base + path);
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    const html = await res.text();
    assert.match(html, /<html data-service /);
    assert.doesNotMatch(html, /preview-policy/);
  }
  for (const path of ['/kit/logo/mark.svg', '/fonts/ui.css', '/vendor/markdown-it.mjs']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  for (const path of ['/server.mjs', '/kit/README.md', '/digital/site/login.html', '/campus/portal.js']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
});
