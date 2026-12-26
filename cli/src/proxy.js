// One route for the CLI, hooks and listeners. A proxy's credentials belong only on the tunnel request.
// Keep this local to Shuimu's fetches: no mutation of process.env or Node's global dispatcher.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { DIR, gone, keep, readJson, site, slug } from './home.js'
import http from 'node:http'
import https from 'node:https'
import net, { isIP } from 'node:net'
import { connect as secure } from 'node:tls'

const bare = host => host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
const local = host => host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host) && isIP(host) === 4
function excepted(host, port, list) {
  return (list || '').split(/[\s,]+/).some(part => {
    if (!part) return false
    if (part === '*') return true
    const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(part)
    if (m?.[2] && port !== m[2]) return false
    const name = bare(m?.[1] || part).replace(/^\*?\./, '')
    return host === name || host.endsWith('.' + name)
  })
}

// A Mac's login services do not inherit the terminal's environment. Follow explicit system HTTP(S)
// settings too, refreshing them while a listener stays up. Never run a proxy auto-configuration script.
export function macSettings(text) {
  const fields = Object.fromEntries([...text.matchAll(/^\s*(\w+) : (.+)$/gm)].map(m => [m[1], m[2].trim()]))
  const address = type => {
    const host = fields[type + 'Proxy'], port = fields[type + 'Port']
    return fields[type + 'Enable'] === '1' && host && /^\d+$/.test(port) ? (type === 'SOCKS' ? 'socks5://' : 'http://') + (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port : ''
  }
  const exceptions = /ExceptionsList : <array> \{([^}]*)\}/.exec(text)?.[1] || ''
  return { http: address('HTTP'), https: address('HTTPS'), socks: address('SOCKS'), no: [...exceptions.matchAll(/\d+ : (\S+)/g)].map(m => m[1]).join(','), simple: fields.ExcludeSimpleHostnames === '1' }
}
let system, checked = 0
function settings() {
  if (process.platform !== 'darwin') return {}
  if (Date.now() - checked > 30_000) {
    checked = Date.now()
    try { system = macSettings(execFileSync('/usr/sbin/scutil', ['--proxy'], { encoding: 'utf8', timeout: 500, stdio: ['ignore', 'pipe', 'ignore'] })) } catch { system = {} }
  }
  return system
}

// Existing launchd/systemd services have neither the terminal's environment nor its future changes.
// Share only a credential-free loopback endpoint for this exact site, never the shell environment.
// A new terminal session with the proxy turned off removes it. Ordinary CLI calls never read it.
const listenerFile = () => join(DIR, 'proxy.' + slug() + '.json')
const protocols = ['http:', 'https:', 'socks5:', 'socks5h:']
export const proxyAddress = p => p.protocol + '//' + p.host
const shareable = p => p && local(bare(p.hostname)) && !p.username && !p.password && !p.search && !p.hash && (!p.pathname || p.pathname === '/')
export function syncListenerProxy(env = process.env) {
  try {
    const proxy = proxyFor(site(), env, {}, false)
    if (!shareable(proxy)) return gone(listenerFile())
    keep(listenerFile(), { site: new URL(site()).origin, proxy: proxyAddress(proxy) })
  } catch { gone(listenerFile()) }
}
function listenerProxy(dest) {
  const saved = readJson(listenerFile())
  if (saved?.site !== dest.origin) return null
  try {
    const proxy = new URL(saved.proxy)
    if (protocols.includes(proxy.protocol) && proxy.hostname && shareable(proxy)) return proxy
  } catch {}
  return null
}

export function proxyFor(url, env = process.env, mac, listener = !!env.SHUIMU_STANDBY || (process.argv[2] === 'devices' && process.argv[3] === 'run')) {
  const dest = new URL(url), host = bare(dest.hostname), tls = dest.protocol === 'https:'
  const port = dest.port || (tls ? '443' : '80')
  if (local(host) || excepted(host, port, env.no_proxy ?? env.NO_PROXY)) return null
  const http = env.http_proxy || env.HTTP_PROXY
  let address = (tls && (env.https_proxy || env.HTTPS_PROXY)) || http || env.all_proxy || env.ALL_PROXY
  if (!address) {
    mac ??= settings()
    if ((mac.simple && !host.includes('.')) || excepted(host, port, mac.no)) return null
    address = (tls ? mac.https : mac.http) || mac.socks
  }
  if (!address) return listener ? listenerProxy(dest) : null
  try {
    const proxy = new URL(address.includes('://') ? address : 'http://' + address)
    // Reject bad escapes here, before constructing the pool or opening any sockets.
    decodeURIComponent(proxy.username)
    decodeURIComponent(proxy.password)
    if (protocols.includes(proxy.protocol) && proxy.hostname) return proxy
  } catch {}
  // Never log the raw setting, and never silently go direct through a broken proxy configuration.
  throw Object.assign(new Error('Invalid proxy settings'), { code: 'ERR_PROXY_CONFIG' })
}

const failure = code => Object.assign(new Error('Could not establish proxy tunnel'), { code })

// SOCKS5, including proxies with username/password authentication. Resolve the site at the proxy.
// read(n) waits for exactly the required bytes even when a reply spans several packets.
function socks(socket, proxy, host, port, ready, fail) {
  const user = Buffer.from(decodeURIComponent(proxy.username)), pass = Buffer.from(decodeURIComponent(proxy.password))
  const name = Buffer.from(host), auth = !!(user.length || pass.length)
  if (Math.max(name.length, user.length, pass.length) > 255) return fail(failure('ERR_PROXY_CONFIG'))
  let size = 2, next = greeting
  function read() {
    let data
    while (next && (data = socket.read(size))) next(data)
  }
  function greeting([version, method]) {
    if (version !== 5 || method !== (auth ? 2 : 0)) return fail(failure('SOCKS_AUTH'))
    if (!auth) return connect()
    next = ([v, result]) => v === 1 && !result ? connect() : fail(failure('SOCKS_AUTH'))
    socket.write(Buffer.from([1, user.length, ...user, pass.length, ...pass]))
  }
  function connect() {
    size = 4
    next = ([version, status, , address]) => {
      if (version !== 5 || status || ![1, 3, 4].includes(address)) return fail(failure('SOCKS_REPLY_' + status))
      size = address === 1 ? 6 : address === 4 ? 18 : 1
      next = address === 3 ? ([length]) => { size = length + 2; next = complete } : complete
    }
    socket.write(Buffer.from([5, 1, 0, 3, name.length, ...name, port >> 8, port & 255]))
  }
  const ended = () => fail(failure('SOCKS_CLOSED'))
  function complete() {
    next = null
    socket.off('readable', read).off('end', ended).off('error', fail)
    ready(socket)
  }
  socket.on('readable', read).once('end', ended).once('error', fail)
  socket.write(Buffer.from([5, 1, auth ? 2 : 0]))
}

// Node 20 has fetch but no public ProxyAgent. Hand its connection pool a tunnel, keeping fetch's
// normal streaming, form data, abort and redirect handling on both older and newer Node releases.
export function tunnel(proxy, timeout) {
  return ({ hostname, port, protocol }, done) => {
    const host = bare(hostname), tls = protocol === 'https:'
    port = Number(port) || (tls ? 443 : 80)
    let req, socket, finished = false
    const finish = err => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      socket?.off('error', finish)
      if (err) { req?.destroy(); socket?.destroy() }
      done(err, err ? null : socket)
    }
    const timer = setTimeout(() => finish(failure('UND_ERR_CONNECT_TIMEOUT')), timeout)
    function ready(stream) {
      if (finished) return stream.destroy()
      socket = stream
      if (!tls) return finish(null)
      socket = secure({ socket: stream, host, servername: isIP(host) ? undefined : host, ALPNProtocols: ['http/1.1'] }, () => finish(null))
      socket.once('error', finish)
    }
    if (proxy.protocol.startsWith('socks')) {
      socket = net.connect({ host: bare(proxy.hostname), port: Number(proxy.port) || 1080 })
      return socks(socket, proxy, host, port, ready, finish)
    }
    const target = (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port
    const headers = { host: target }
    if (proxy.username || proxy.password) {
      const auth = decodeURIComponent(proxy.username) + ':' + decodeURIComponent(proxy.password)
      headers['proxy-authorization'] = 'Basic ' + Buffer.from(auth).toString('base64')
    }
    const transport = proxy.protocol === 'https:' ? https : http
    req = transport.request({ hostname: bare(proxy.hostname), port: proxy.port || undefined, agent: false, method: 'CONNECT', path: target, headers })
    req.on('error', finish)
    req.on('connect', (res, stream, head) => {
      if (res.statusCode !== 200) { stream.destroy(); return finish(failure('PROXY_HTTP_' + res.statusCode)) }
      if (head.length) stream.unshift(head)
      ready(stream)
    })
    req.end()
  }
}
