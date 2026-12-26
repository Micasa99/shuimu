import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import net from 'node:net'
import { Duplex } from 'node:stream'

const home = mkdtempSync(join(tmpdir(), 'shuimu-network-'))
after(() => rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.SHUIMU_HOME = home
process.env.SHUIMU_SITE = 'https://shuimu.example'
process.env.https_proxy = process.env.http_proxy = 'http://reader:p%40ss@127.0.0.1:7890'
process.env.no_proxy = ''
const { macSettings, proxyFor, tunnel, syncListenerProxy } = await import('../src/proxy.js')
const { call } = await import('../src/site.js')
const { doctor } = await import('../src/tools.js')
const { checkPlugin } = await import('../src/clients.js')

test('routes respect proxy priority, bypass rules, and a computer with no configured proxy', () => {
  const url = 'https://dev.shuimu.example'
  const env = { HTTPS_PROXY: 'https://proxy:7891', http_proxy: 'proxy:7890', ALL_PROXY: 'http://proxy:7892' }
  assert.equal(proxyFor(url, {}, {}), null)
  assert.equal(proxyFor(url, env).origin, 'https://proxy:7891')
  assert.equal(proxyFor('http://shuimu.example', env).port, '7890')
  assert.equal(proxyFor(url, { HTTP_PROXY: 'proxy:7893' }).port, '7893')
  assert.equal(proxyFor(url, { all_proxy: 'proxy:7894' }).port, '7894')
  for (const no of ['*', 'localhost, .shuimu.example', '*.shuimu.example:443', 'DEV.shuimu.example'])
    assert.equal(proxyFor(url, { ...env, NO_PROXY: no }), null)
  assert.ok(proxyFor(url, { ...env, no_proxy: 'shuimu.example:80,hoal.example' }))
  for (const host of ['localhost', 'dev.localhost', '[::1]', '127.0.0.1', '127.1.2.3'])
    assert.equal(proxyFor('http://' + host + ':8777', env), null)
  for (const https_proxy of ['http://secret%:pass@proxy', 'http://proxy:99999', 'ftp://secret@proxy'])
    assert.throws(() => proxyFor(url, { https_proxy }), { code: 'ERR_PROXY_CONFIG', message: 'Invalid proxy settings' })
})

test('a Mac listener with no shell environment follows enabled system proxies and exceptions', () => {
  const mac = macSettings('  HTTPEnable : 0\n  HTTPProxy : off\n  HTTPPort : 1\n  HTTPSEnable : 1\n  HTTPSProxy : 127.0.0.1\n  HTTPSPort : 7890\n  ExcludeSimpleHostnames : 1\n  ExceptionsList : <array> {\n    0 : *.internal.org\n  }')
  assert.equal(proxyFor('https://shuimu.example', {}, mac).origin, 'http://127.0.0.1:7890')
  assert.equal(proxyFor('https://intranet', {}, mac), null)
  assert.equal(proxyFor('https://host.internal.org', {}, mac), null)
  assert.equal(proxyFor('http://shuimu.example', {}, mac), null)
})

test('listeners pick up a local proxy change without saving credentials, crossing sites or affecting direct CLI calls', () => {
  const url = process.env.SHUIMU_SITE, service = { SHUIMU_STANDBY: 'example' }
  syncListenerProxy({ HTTPS_PROXY: 'http://127.0.0.1:7890' })
  assert.equal(proxyFor(url, service, {}).port, '7890')
  assert.equal(proxyFor(url, {}, {}), null)
  assert.equal(proxyFor('https://other.example', service, {}), null)
  assert.equal(proxyFor(url, { ...service, NO_PROXY: '*' }, {}), null)
  for (const env of [{}, { HTTPS_PROXY: 'http://user:secret@127.0.0.1:7891' }, { HTTPS_PROXY: 'http://proxy.example' }]) {
    syncListenerProxy(env)
    assert.equal(proxyFor(url, service, {}), null)
  }
})

function proxyRequest(t, answer) {
  t.mock.method(http, 'request', options => {
    const req = new EventEmitter()
    req.end = () => queueMicrotask(() => answer(options, req))
    req.destroy = () => {}
    return req
  })
}

test('native fetch tunnels to the site and never sends the site key to the proxy or proxy credentials to the site', async t => {
  let connect, sent = ''
  proxyRequest(t, (options, req) => {
    connect = options
    const socket = new Duplex({
      read() {},
      write(chunk, enc, cb) {
        sent += chunk.toString()
        if (sent.includes('\r\n\r\n')) this.push('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}')
        cb()
      },
    })
    socket.setNoDelay = socket.setKeepAlive = socket.ref = socket.unref = () => socket
    req.emit('connect', { statusCode: 200 }, socket, Buffer.alloc(0))
  })
  process.env.SHUIMU_SITE = 'http://shuimu.example:8123'
  try {
    assert.equal((await call('GET', '/api', { token: 'test-key', retry: false, timeout: 1000 })).status, 200)
    assert.equal(connect.method, 'CONNECT')
    assert.equal(connect.path, 'shuimu.example:8123')
    assert.equal(connect.hostname, '127.0.0.1')
    assert.equal(connect.headers.authorization, undefined)
    assert.equal(connect.headers['proxy-authorization'], 'Basic ' + Buffer.from('reader:p@ss').toString('base64'))
    assert.match(sent, /authorization: Bearer test-key/i)
    assert.doesNotMatch(sent, /proxy-authorization|reader/i)
  } finally { process.env.SHUIMU_SITE = 'https://shuimu.example' }
})

test('proxy refusal is reported without retrying direct, and a stuck tunnel times out', async t => {
  let tries = 0, dest
  proxyRequest(t, (options, req) => {
    dest = options.path
    if (++tries === 1) req.emit('connect', { statusCode: 407 }, new Duplex(), Buffer.alloc(0))
  })
  await assert.rejects(call('POST', '/api', { body: { value: 1 } }), { unreached: true, code: 'PROXY_HTTP_407' })
  assert.equal(dest, 'shuimu.example:443')
  assert.equal(tries, 1)
  const open = tunnel(new URL('http://proxy'), 25)
  const err = await new Promise(resolve => open({ hostname: 'site.example', protocol: 'https:' }, resolve))
  assert.equal(err.code, 'UND_ERR_CONNECT_TIMEOUT')
})

test('doctor prints local status before the site answers, masks the proxy, bounds retries and keeps JSON clean', async t => {
  let release, probes = 0
  const lines = [], waiting = new Promise(resolve => { release = resolve })
  t.mock.method(console, 'log', line => lines.push(line))
  t.mock.method(globalThis, 'fetch', async () => {
    probes++
    await waiting
    throw new TypeError('offline', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } })
  })
  const done = doctor([])
  for (let i = 0; !probes && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.match(lines.join('\n'), /Node.js/)
  assert.match(lines.join('\n'), /Checking .*shuimu.example/)
  assert.match(lines.join('\n'), /127.0.0.1:7890/)
  release()
  assert.equal(await done, 1)
  assert.equal(probes, 1)
  assert.match(lines.join('\n'), /UND_ERR_CONNECT_TIMEOUT/)
  assert.doesNotMatch(lines.join('\n'), /reader|p%40ss|p@ss/)
  lines.length = 0
  assert.equal(await doctor(['--json']), 1)
  assert.equal(lines.length, 1)
  assert.ok(JSON.parse(lines[0]).checks.some(c => !c.ok && c.fix.includes('UND_ERR_CONNECT_TIMEOUT')))
  assert.doesNotMatch(lines[0], /reader|p%40ss|p@ss/)
})

test('a stalled plugin check is distinguished from a missing plugin', { skip: process.platform === 'win32' }, async () => {
  const old = process.env.PATH
  process.env.PATH = home
  try {
    const bin = join(home, 'codex')
    writeFileSync(bin, '#!/bin/sh\nexec /bin/sleep 3\n', { mode: 0o755 })
    assert.deepEqual(await checkPlugin('codex', 80), { ok: false, error: 'timeout' })
    writeFileSync(bin, '#!/bin/sh\necho \'[{"id":"shuimu@shuimu","enabled":true}]\'\n')
    assert.deepEqual(await checkPlugin('codex'), { ok: true })
  } finally { process.env.PATH = old }
})

test('a SOCKS5-only environment can authenticate, accept a fragmented reply and hand the tunnel to fetch', async t => {
  const writes = []
  const socket = new Duplex({
    read() {},
    write(chunk, enc, cb) {
      writes.push(chunk)
      const reply = [[5, 2], [1, 0], [5, 0, 0, 1, 0, 0, 0, 0, 0, 0]][writes.length - 1]
      this.push(Buffer.from(reply.slice(0, 1)))
      setImmediate(() => this.push(Buffer.from(reply.slice(1))))
      cb()
    },
  })
  t.mock.method(net, 'connect', () => socket)
  const proxy = proxyFor('http://shuimu.example', { ALL_PROXY: 'socks5://u:p@localhost:1080' })
  const open = tunnel(proxy, 1000)
  const result = await new Promise((resolve, reject) => open({ hostname: 'shuimu.example', protocol: 'http:' }, (e, s) => e ? reject(e) : resolve(s)))
  assert.equal(result, socket)
  assert.deepEqual([...writes[0]], [5, 1, 2])
  assert.deepEqual([...writes[1]], [1, 1, 117, 1, 112])
  assert.equal(writes[2].subarray(5, -2).toString(), 'shuimu.example')
  assert.equal(writes[2].readUInt16BE(writes[2].length - 2), 80)
  socket.destroy()
})
