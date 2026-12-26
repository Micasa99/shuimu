// 征题模块在平台进程中按需启动。单独运行 server.ts 时仍可沿用原来的环境变量。
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'

export let env = process.env

// 保留已有的邀请、比赛导览、海报二维码和它们的静态素材。
export function isCollection(path: string) {
  if (!path.startsWith('/challenge/')) return false
  const name = path.slice('/challenge/'.length)
  if (name === 'share.jpg' || name === 'qr.svg') return true
  return !/^(?:invite|tracks|atlas|entry\.svg)\/?$/.test(name) &&
    !/^(?:(?:assets|fonts)\/)?[\w-]+\.(?:js|css|jpg|png|svg|woff2)$/.test(name)
}

let collection: Promise<typeof import('./server.ts')> | undefined
function load(root: string, port: number) {
  const origin = process.env.PUBLIC_URL || `http://127.0.0.1:${port}`
  // 平台的 TRUST_PROXY 是网段，征题站的是层数。模型、登录和管理员凭据也只用征题专属配置。
  const opts = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => k.startsWith('CHALLENGE_')).map(([k, v]) => [k.slice(10), v]))
  env = {
    SHOW: '1', CLOSE_AT: '2027-01-01T00:00:00+08:00', ALSO: process.env.PUBLIC_URL ? '' : `http://localhost:${port}`, ...opts,
    BASE: '/challenge', ORIGIN: origin, DATA_DIR: join(root, 'challenge'),
    DEV: process.env.DEMO
  }
  return import('./server.ts')
}

export async function collect(req: IncomingMessage, res: ServerResponse, root: string) {
  const site = await (collection ??= load(root, req.socket.localPort!))
  await site.handle(req, res)
}
