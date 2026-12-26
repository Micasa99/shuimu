// A group's public repository can be a GitHub or GitLab repository instead of one hosted by Shuimu.
// Room tokens travel only in provider API headers, never in URLs, tree results or shared caches.


export type RemoteProvider = 'github' | 'gitlab'
export type RemoteRepo = {
  provider: RemoteProvider
  host: string
  path: string
  owner: string
  name: string
  hostLabel: string
  webBase: string
  apiBase: string
}

export function parseRemoteRepo(raw: string): RemoteRepo | null {
  let value = String(raw || '').trim()
  if (!value) return null
  const ssh = /^git@([^:]+):(.+)$/.exec(value)
  if (ssh) value = `https://${ssh[1]}/${ssh[2]}`
  else if (!/^[a-z][a-z\d+.-]*:\/\//i.test(value)) value = `https://${value}`
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  // Only the official providers: never send a server token to an address someone typed into a room setting.
  const provider: RemoteProvider | null = host === 'github.com' ? 'github' : host === 'gitlab.com' ? 'gitlab' : null
  if (!provider) return null
  let decoded: string
  try { decoded = decodeURIComponent(url.pathname) } catch { return null }
  let path = decoded.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  if (provider === 'github') path = path.split('/').slice(0, 2).join('/')
  else path = path.split('/-/')[0]
  const parts = path.split('/').filter(Boolean)
  if (parts.length < 2 || parts.some(part => part === '.' || part === '..' || !/^[\p{L}\p{N}_.-]+$/u.test(part))) return null
  path = parts.join('/')
  const hostLabel = provider === 'github' ? 'GitHub' : 'GitLab'
  const apiBase = provider === 'github' ? 'https://api.github.com' : 'https://gitlab.com/api/v4'
  return { provider, host, path, owner: parts[0], name: parts.at(-1)!, hostLabel, webBase: `https://${host}/${path}`, apiBase }
}
