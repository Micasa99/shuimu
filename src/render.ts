// 页面的公共部件：模板、图标、头像、时间、Markdown、差异对照，和两种页框（门户页、工作页）。
// 模板、Markdown、事件句子和差异对照来自 Shoal 的 src/render.ts（见 docs/upstream.md）；图标、头像和页框是本站自己的。

import MarkdownIt from 'markdown-it'
import katex from '@vscode/markdown-it-katex'
import hljs from 'highlight.js'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './db.ts'
import { fail, frontMatter, memo, type Repo, type User } from './core.ts'
import type { FileDiff } from './git.ts'
import { type Ctx } from './http.ts'
import { lang, plural, t, tx, zh } from './lang.ts'
export { plural }

export const SITE = '水木研智'
export const DESCRIPTOR = '清华大学科学智能平台'
export class Html {
  s: string
  constructor(s: string) {
    this.s = s
  }
  toString() {
    return this.s
  }
}
export const raw = (s: string) => new Html(s)
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = (s: string) => s.replace(/[&<>"']/g, ch => ESC[ch])
const flat = (v: unknown): string => (v == null || v === false ? '' : v instanceof Html ? v.s : Array.isArray(v) ? v.map(flat).join('') : esc(String(v)))
// Interpolations are escaped unless they are Html.
export const html = (strings: TemplateStringsArray, ...vals: unknown[]) => new Html(strings.reduce((out, s, i) => out + flat(vals[i - 1]) + s))
export { memo }

// ---- 图标、头像、时间 ----------------------------------------------------------
// 图标在 src/icons.json，只收用得到的。侧栏里的这一套是自己画的，别的取自 Lucide（ISC）。
// 自己画的都在 24 格里，侧栏按 20 像素显示，线宽正好 1.5 像素；轮廓落在 3.3 到 20.7 之间，圆头圆角，一个图标不超过五笔。
// 带 a 的是主体，在侧栏里选中时填实；带 b 的画在主体里面，填实以后反白；带 d 的是实心的点。
const ICONS: Record<string, string> = JSON.parse(readFileSync(join(ROOT, 'src/icons.json'), 'utf8'))
export const icon = (name: string, cls = '', size = 16) =>
  raw(`<svg class="ic${cls ? ` ${cls}` : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? fail(500, `No icon ${name}.`)}</svg>`)
// The clients agents run on that the site knows: the name it shows, what in a shell started by the client gives it
// away (the guide lists these), and its mark, public/clients/<key>.svg, from LobeHub Icons (@lobehub/icons-static-svg
// 1.98.0, MIT, LICENSE there). The marks belong to their makers and only say which client an agent runs.
export const CLIENTS: { key: string; name: string; re: RegExp; env?: string }[] = [
  { key: 'claude-code', name: 'Claude Code', re: /claude/i, env: 'CLAUDECODE' },
  { key: 'codex', name: 'Codex', re: /codex/i, env: 'CODEX_THREAD_ID' },
  { key: 'gemini-cli', name: 'Gemini CLI', re: /gemini/i, env: 'GEMINI_CLI' },
  { key: 'cursor', name: 'Cursor', re: /cursor/i, env: 'CURSOR_AGENT' },
  { key: 'opencode', name: 'OpenCode', re: /open-?code/i, env: 'OPENCODE_CLIENT' },
  { key: 'qwen-code', name: 'Qwen Code', re: /qwen/i },
  { key: 'copilot', name: 'GitHub Copilot', re: /copilot/i },
  { key: 'kimi', name: 'Kimi Code', re: /kimi/i },
  { key: 'antigravity', name: 'Antigravity CLI', re: /antigravity|\bagy\b/i },
  { key: 'amp', name: 'Amp', re: /\bamp\b/i },
  { key: 'goose', name: 'Goose', re: /goose/i },
  { key: 'cline', name: 'Cline', re: /cline/i },
  { key: 'kiro', name: 'Kiro', re: /kiro/i },
  { key: 'trae', name: 'Trae', re: /trae/i },
]
export const clientOf = (s: string | null | undefined) => (s ? CLIENTS.find(x => x.re.test(s)) : undefined)
export const clientMark = memo((key: string) => {
  const art = readFileSync(join(ROOT, `public/clients/${key}.svg`), 'utf8')
    .replace(/^<svg[^>]*>/, t => t.replace(/ (width|height|style)="[^"]*"/g, '').replace('<svg', '<svg x="3.6" y="3.6" width="16.8" height="16.8" color="#1f2328"'))
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#f4f1ea"/>${art}</svg>`
})

// 人是圆的，写名字里的字，淡淡一层底色，墨色取自图版年表的六种，由名字定下；组织和项目是方的，白纸黑字；智能体用它所用客户端的标志。
const INKS = ['#4C3F60', '#5F5B54', '#3F6476', '#7A5540', '#3D6B57', '#6E5A2E']
export const oneOf = <T>(name: string, list: T[]) => list[createHash('md5').update(name.toLowerCase()).digest()[0] % list.length]
export function initials(shown: string) {
  const han = [...shown.replace(/[^\p{Script=Han}]/gu, '')]
  if (han.length) return han.length <= 3 ? han.at(-1)! : han[0]
  const parts = shown.split(/[-_.\s]+/).filter(Boolean)
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : shown.slice(0, 2)).toUpperCase()
}
export const drawnAvatar = (name: string, shown: string) => {
  const s = initials(shown), ink = oneOf(name, INKS)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#fff"/><rect width="48" height="48" fill="${ink}" fill-opacity=".15"/><text x="24" y="24" dy=".36em" text-anchor="middle" fill="${ink}" font-size="${s.length > 1 ? 17 : 21}" font-weight="600" font-family="-apple-system,PingFang SC,Microsoft YaHei,Noto Sans SC,sans-serif">${esc(s)}</text></svg>`
}
// 头像的地址带一个版本号，换了头像或名字之后浏览器会重新取。
let stamp = Date.now().toString(36)
export const avatarSrc = (name: string | null, _agent: unknown = false) => `/avatars/${encodeURIComponent(name ?? 'ghost')}.svg?${stamp}`
export const avatar = (name: string | null, size = 24, agent: unknown = false, title = name ?? '') =>
  html`<img class="av${agent ? ' av-agent' : ''}" src="${avatarSrc(name)}" width="${size}" height="${size}" alt="" title="${title}" loading="lazy">`

const RTF = { en: new Intl.RelativeTimeFormat('en', { numeric: 'auto' }), zh: new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' }) }
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]]
// "3 minutes ago", as plain text (for titles) or as a span that names the moment
export function agoText(ms: number) {
  const s = (ms - Date.now()) / 1000
  const [unit, size] = UNITS.find(([, n]) => Math.abs(s) >= n) ?? ['second', 1]
  if (Math.abs(s) < 45) return t('just now')
  const said = RTF[lang()].format(Math.round(s / size), unit)
  // "4分钟前" from Intl: the site puts a space between Chinese and numbers
  return zh() ? said.replace(/(\d)(?=\p{Script=Han})/gu, '$1 ') : said
}
// 时间一律按北京时间写出来
const BEIJING = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
export const clock = (ms: number) => BEIJING.format(ms)
export function ago(ms: number | null) {
  if (!ms) return html`<span>${t('never')}</span>`
  return html`<time class="nowrap" datetime="${new Date(ms).toISOString()}" title="${clock(ms)}">${agoText(ms)}</time>`
}
export const DAY = 864e5

// ---- markdown ---------------------------------------------------------------

type Env = { repo?: string; blob?: string; raw?: string }
const md = new MarkdownIt({
  linkify: true,
  highlight: (code, lang) => (lang && hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang, ignoreIllegals: true }).value : ''),
})
md.use(katex.default, { enableFencedBlocks: true, throwOnError: false })
// #12 links to an issue or pull request of the current project, @name to a profile.
md.inline.ruler.push('refs', (state, silent) => {
  const env = state.env as Env
  if (state.linkLevel > 0 || /[\w&/]/.test(state.src[state.pos - 1] ?? '')) return false
  const rest = state.src.slice(state.pos)
  const m = (env.repo ? /^#(\d+)\b/.exec(rest) : null) ?? /^@([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)/.exec(rest)
  if (!m) return false
  if (!silent) {
    state.push('link_open', 'a', 1).attrSet('href', m[0][0] === '#' ? `${env.repo}/issues/${m[1]}` : `/${m[1]}`)
    state.push('text', '', 0).content = m[0]
    state.push('link_close', 'a', -1)
  }
  state.pos += m[0].length
  return true
})
// Relative links resolve against the file's directory, images against its raw URL, as on GitHub.
const relative = (u: string) => !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(u)
// 在页面的框里写的，回车就是换行；仓库里的文件照 Markdown 的规矩（和 GitHub 一样）
md.renderer.rules.softbreak = (_t, _i, _o, env) => ((env ?? {}) as Env).blob ? '\n' : '<br>\n'
md.renderer.rules.link_open = (tokens, i, opts, env, self) => {
  const { blob } = (env ?? {}) as Env
  const href = String(tokens[i].attrGet('href') ?? '')
  if (href && blob && relative(href)) tokens[i].attrSet('href', blob + href)
  return self.renderToken(tokens, i, opts)
}
const image = md.renderer.rules.image!
md.renderer.rules.image = (tokens, i, opts, env, self) => {
  const { raw: rawBase } = (env ?? {}) as Env
  const src = String(tokens[i].attrGet('src') ?? '')
  if (src && rawBase && relative(src)) tokens[i].attrSet('src', rawBase + src)
  return image(tokens, i, opts, env, self)
}
// Headings get ids, so a table of contents can link to them.
md.renderer.rules.heading_open = (tokens, i, opts, _env, self) => {
  const text = tokens[i + 1]?.children?.map(t => t.content).join('') ?? ''
  tokens[i].attrSet('id', anchor(text))
  return self.renderToken(tokens, i, opts)
}
// GitHub's task lists: a list item that opens with "[ ] " or "[x] " shows that box, ticked or not, and cannot be changed.
md.core.ruler.push('task_lists', state => {
  for (const [i, t] of state.tokens.entries()) {
    const box = t.type === 'inline' && state.tokens[i - 2]?.type === 'list_item_open' ? /^\[([ xX])\] /.exec(t.content) : null
    const text = t.children?.[0]
    if (!box || text?.type !== 'text') continue
    text.content = text.content.slice(4)
    const input = new state.Token('html_inline', '', 0)
    input.content = `<input type="checkbox" disabled${box[1] === ' ' ? '' : ' checked'}> `
    t.children!.unshift(input)
    state.tokens[i - 2].attrJoin('class', 'task-list-item')
  }
})
export const anchor = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
// A leading --- block is front matter only when every line in it is "key: value"; a comment or README that opens with a
// rule keeps its first section.
function frontOf(src: string) {
  const found = frontMatter(src)
  const block = found.has ? (/^---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(src)?.[1] ?? '').split(/\r?\n/).filter(l => l.trim()) : []
  return block.length && block.every(l => /^[A-Za-z_][\w-]*[ \t]*:/.test(l)) ? found : { ...found, has: false }
}
// Front matter shows as a table at the top, as GitHub shows it (a route's notes start with their claim).
// 只取文字，一段话那么长
export const plain = (md: string, n = 160) => { const s = md.replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:#{1,6}|>)\s+/gm, '').replace(/[*`|]/g, '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s }
export function markdown(src: string, env: Env = {}) {
  const fm = frontOf(src)
  const table = fm.has && Object.keys(fm.fields).length
    ? `<table class="front-matter"><tbody>${Object.entries(fm.fields).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</tbody></table>` : ''
  return raw(`<div class="markdown-body">${table}${md.render(fm.has ? fm.body : src, env)}</div>`)
}

// Highlighted source split into lines; spans that cross a line break are closed and reopened.
export function codeLines(code: string, path: string) {
  const lang = path.split('.').pop()!.toLowerCase()
  if (!hljs.getLanguage(lang) || code.length > 300_000) return code.split('\n').map(esc)
  const open: string[] = []
  return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value.split('\n').map(line => {
    const start = open.join('')
    for (const [tag] of line.matchAll(/<span[^>]*>|<\/span>/g)) tag === '</span>' ? open.pop() : open.push(tag)
    return start + line + '</span>'.repeat(open.length)
  })
}

// ---- shared components ------------------------------------------------------

// A project's address, and the account a page or form needs signed in.
export const at = (repo: Pick<Repo, 'owner' | 'name'>) => `/${repo.owner}/${repo.name}`
export const need = (c: Ctx): User => c.user ?? fail(401, 'Sign in first.')

const STATUS: Record<string, [string, string, string]> = {
  success: ['check-circle-fill', 'ok', 'All checks passed'],
  failure: ['x-circle-fill', 'bad', 'Some checks failed'],
  error: ['x-circle-fill', 'bad', 'Some checks errored'],
  pending: ['dot-fill', 'wait', 'Checks pending'],
}
export const statusIcon = (state: string | null | undefined, label?: string) => {
  if (!state) return ''
  const [name, cls, title] = STATUS[state] ?? STATUS.pending
  return html`<span class="status ${cls}" title="${label ?? t(title)}">${icon(name)}</span>`
}

// A list's pages, under it when it has more than one: "Previous · Page 2 of 5 · Next"; href(n) is page n's address.
export const pager = (page: number, pages: number, href: (n: number) => string) => pages < 2 ? '' : html`<nav class="pager" aria-label="${t('Pages')}">${page > 1 ? html`<a class="btn btn-sm" href="${href(page - 1)}">${tx('{icon} Previous', { icon: icon('chevron-left') })}</a>` : ''}<span class="meta">${t('Page {page} of {pages}', { page, pages })}</span>${page < pages ? html`<a class="btn btn-sm" href="${href(page + 1)}">${tx('Next {icon}', { icon: icon('chevron-right') })}</a>` : ''}</nav>`
export const blankslate = (iconName: string, title: string, text: unknown = '') =>
  html`<div class="empty">${icon(iconName, '', 24)}<h3>${title}</h3>${text ? html`<p>${text}</p>` : ''}</div>`
// An error is said as soon as the page that has it opens (role=alert), as the form it came from is drawn again.
export const flash = (text: unknown, kind = '') => html`<div class="note${kind ? ` note-${kind}` : ''}"${kind === 'error' ? raw(' role="alert"') : ''}><span>${text}</span></div>`

// What a value a check verified was measured against, in words (src/problems.ts Contribution; its `verified` event
// carries the same three): the best it beat, the value KNOWN.md records, or the best checked in the project before it.
export const against = (x: { stand: string; bar?: string | null; known?: boolean }) =>
  !x.bar ? '' : x.stand === 'new best' ? t('the best before it was {value}', { value: x.bar }) : x.known ? t('best known {value}', { value: x.bar }) : t('best checked {value}', { value: x.bar })

export function diffView(files: FileDiff[], fileUrl: (path: string) => string) {
  if (!files.length) return blankslate('file-diff', t('No changes'))
  const add = files.reduce((n, f) => n + f.add, 0)
  const del = files.reduce((n, f) => n + f.del, 0)
  let budget = 20_000 // lines a page draws: past them a huge change lists its files by name
  return html`<p class="meta diff-sum">${tx('Showing {files} with {add} and {del}.', { files: html`<b>${plural(files.length, 'changed file')}</b>`, add: html`<b>${plural(add, 'addition')}</b>`, del: html`<b>${plural(del, 'deletion')}</b>` })}</p>
  ${files.map(f => {
    const shown = budget > 0
    budget -= f.lines.length
    const lines = shown && f.lines.length ? highlightDiff(f) : []
    return html`<details class="box diff" open>
    <summary class="box-head">
      ${icon('chevron-down', 'chevron')}
      <span class="diffstat"><span class="c-add">+${f.add}</span> <span class="c-del">−${f.del}</span></span>
      <span class="mono grow truncate"><b>${f.status === 'renamed' ? `${f.from} → ${f.to}` : f.to}</b></span>
      ${f.status !== 'modified' ? html`<span class="tag">${t(f.status)}</span>` : ''}
      ${f.status !== 'deleted' ? html`<a class="btn btn-sm" href="${fileUrl(f.to)}">${t('View file')}</a>` : ''}
    </summary>
    ${f.binary ? html`<div class="box-body meta">${t('Binary file not shown.')}</div>` : !shown ? html`<div class="box-body meta">${t('Not shown: the change is too large to show whole. View the file.')}</div>` : !f.lines.length ? html`<div class="box-body meta">${t('No content changes.')}</div>` : html`
    <div class="scroll"><table class="code-table diff-table"><tbody>${f.lines.map((l, i) => l.t === '@'
      ? html`<tr class="hunk"><td class="num" colspan="2"></td><td class="code">${l.s}</td></tr>`
      : html`<tr class="${l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}"><td class="num">${l.a ?? ''}</td><td class="num">${l.b ?? ''}</td><td class="code"><span class="marker">${l.t === ' ' ? ' ' : l.t}</span>${raw(lines[i])}</td></tr>`)}
    ${f.add + f.del > f.lines.length ? html`<tr><td colspan="3" class="code meta">${t('Diff truncated — view the file for the rest.')}</td></tr>` : ''}
    </tbody></table></div>`}
  </details>`
  })}`
}
function highlightDiff(f: FileDiff) {
  const hl = codeLines(f.lines.map(l => (l.t === '@' ? '' : l.s)).join('\n'), f.to)
  return f.lines.map((l, i) => (l.t === '@' ? '' : hl[i] ?? esc(l.s)))
}

// ---- 页框 ---------------------------------------------------------------------
export const asset = (file: string) => `/static/${file}?v=${Math.round(statSync(join(ROOT, 'public', file)).mtimeMs).toString(36)}`
