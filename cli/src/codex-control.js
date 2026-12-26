import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { VERSION } from './home.js'
import { controlSocket } from './project.js'

function frame(data, opcode = 1) {
  const body = Buffer.from(data), mask = randomBytes(4)
  const head = body.length < 126 ? Buffer.from([128 | opcode, 128 | body.length]) : Buffer.from([128 | opcode, 254, body.length >> 8, body.length & 255])
  for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4]
  return Buffer.concat([head, mask, body])
}

export function steerTurn(params, signal, socketPath = controlSocket()) {
  if (!socketPath || signal.aborted) return Promise.resolve('failed')
  return new Promise(resolve => {
    const id = randomUUID()
    const message = JSON.stringify({ id, method: 'turn/steer', params })
    if (Buffer.byteLength(message) > 65535) return resolve('failed')
    const key = randomBytes(16).toString('base64')
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    const req = request({ socketPath, path: '/', agent: false, headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': 13, 'Sec-WebSocket-Key': key,
    } })
    let socket, sent = false, done = false, buf = Buffer.alloc(0)
    function finish(state) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      socket?.destroy()
      req.destroy()
      resolve(state)
    }
    const stop = () => finish(sent ? 'unknown' : 'failed')
    const timer = setTimeout(stop, 8000)
    signal.addEventListener('abort', stop, { once: true })
    function read(chunk) {
      buf = Buffer.concat([buf, chunk])
      while (!done && buf.length >= 2) {
        const type = buf[0], length = buf[1]
        if (length > 126 || type === 136) return stop()
        const offset = length === 126 ? 4 : 2
        if (buf.length < offset) return
        const size = offset === 4 ? buf.readUInt16BE(2) : length
        if (buf.length < offset + size) return
        const payload = buf.subarray(offset, offset + size)
        buf = buf.subarray(offset + size)
        if (type === 137) { socket.write(frame(payload, 10)); continue }
        if (type !== 129) continue
        let m
        try { m = JSON.parse(payload.toString()) } catch { return stop() }
        if (m?.id === 1 && !sent) {
          if (!m.result || m.error) return stop()
          socket.write(frame('{"method":"initialized"}'))
          sent = true
          socket.write(frame(message))
        } else if (sent && m?.id === id) {
          finish(m.error ? 'failed' : m.result?.turnId === params.expectedTurnId ? 'waiting' : 'unknown')
        }
      }
    }
    req.on('error', stop).on('response', stop).on('upgrade', (res, stream, head) => {
      if (done) return stream.destroy()
      socket = stream
      socket.on('data', read).on('error', stop).on('close', stop)
      if (res.statusCode !== 101 || res.headers.upgrade?.toLowerCase() !== 'websocket' || res.headers['sec-websocket-accept'] !== accept) return stop()
      socket.write(frame(JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'shuimu', title: 'Shuimu', version: VERSION } } })))
      if (head.length) read(head)
    })
    req.end()
  })
}
