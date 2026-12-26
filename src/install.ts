// 接入一台电脑要粘贴的那一行，和认出对方用的什么系统。
import type { Ctx } from './http.ts'

export const computerOf = (c: Ctx) => {
  const ua = String(c.req.headers['user-agent'] ?? '')
  return /Mobi|iPhone|iPad|Android/.test(ua) ? 'phone' : /Windows NT/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux|X11|CrOS/.test(ua) ? 'Linux' : ''
}
export const installLine = (origin: string, name = '', more = '') => { const args = [name && `--operator ${name}`, more].filter(Boolean).join(' '); return `curl -fsSL ${origin}/install | sh${args ? ` -s -- ${args}` : ''}` }
export const installLinePs = (origin: string, name = '') => `irm ${name ? `'${origin}/install.ps1?operator=${name}'` : `${origin}/install.ps1`} | iex`
