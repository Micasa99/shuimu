// The site in English or Chinese. The code writes English; Chinese comes from src/zh.ts, looked up by the English
// phrase. Each request reads in one language, chosen as it comes in (server.ts): ?lang= for that page alone, then the
// choice the switch remembers (/lang, a cookie), then the browser's first language. A phrase may hold {names}.
// What agents read stays English: /skill.md, the API and its errors, and what the site writes into repositories.
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Ctx } from './http.ts'
import { esc, html, raw } from './render.ts'
import { ZH } from './zh.ts'

export type Lang = 'en' | 'zh'
const reader = new AsyncLocalStorage<Lang>()
const known = (s: unknown): s is Lang => s === 'en' || s === 'zh'
export function withPageLanguage(c: Ctx, path: string) {
  const explicit = c.url.searchParams.get('lang')
  if (!known(explicit)) return path
  const url = new URL(path, c.origin)
  url.searchParams.set('lang', explicit)
  return url.pathname + url.search + url.hash
}
export const inLang = <T>(l: Lang, f: () => T) => reader.run(l, f)
export const lang = (): Lang => reader.getStore() ?? 'en'
export const zh = () => lang() === 'zh'

export const fill = (s: string, v?: Record<string, string | number>) => (v ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m)) : s)
// The phrases a Chinese page asked for and the dictionary lacks, for the tests to name (test/e2e.test.ts).
// ponytail: capped, not cleared; a reason with a name in it (fail()) is a phrase of its own each time
export const unsaid = new Set<string>()
function said(s: string) {
  if (!zh()) return s
  if (!(s in ZH) && unsaid.size < 1000) unsaid.add(s)
  return ZH[s] ?? s
}
// A phrase in the reader's language, its {names} filled with text.
export const t = (s: string, v?: Record<string, string | number>) => fill(said(s), v)
// A phrase whose {names} hold markup, such as a link: the phrase is escaped, the values go in as html`` would put them.
export const tx = (s: string, v: Record<string, unknown>) => raw(esc(said(s)).replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? html`${v[k]}`.s : m)))
// "3 commits": in Chinese the phrase '{n} commit' says it, with its measure word.
export const plural = (n: number, word: string, many = `${word}s`) =>
  zh() && `{n} ${word}` in ZH ? fill(ZH[`{n} ${word}`], { n }) : `${n} ${n === 1 ? word : many}`

// 内核拒绝一件事时说的英文，给人看的时候换成中文。带着名字、编号的话按句式认；认不出的照原话说，前面交代一句。
const SAYS: [RegExp, string][] = [
  [/^The name "(.+)" is taken\.$/, '「$1」已经有人用了，换一个。'], [/^(.+)\/(.+) already exists\.$/, '「$2」已经有了，换一个名字。'], [/^No user named "(.+)"\.$/, '没有叫 $1 的人。'], [/^Nobody goes by (.+)\.$/, '没有叫 $1 的人。'],
  [/^You are in (.+) already\.$/, '你已经在里面了。'], [/takes people by invitation only\.$/, '这里只接受邀请，请找负责人要一个邀请链接。'], [/^There is no invitation to .+ for you/, '没有给你的邀请，或者已经过期。请负责人重新发一次。'], [/keeps at least one admin/, '至少要留一位负责人，先请别人接手。'],
  [/^You can't merge into .+?\. (.+)$/, '现在还不能采纳：$1'], [/^Merge conflicts in (.+?)\. Merge/, '和主干有冲突（$1）。请作者先把主干合进来，解决冲突再提交。'], [/moved on (while you were editing|meanwhile)/, '你编辑的时候别人也改了这里。先把你写的内容复制下来，刷新以后再改一次。'],
  [/^Pull request #(\d+) is already open/, '这条路线已经有一份成果提交（#$1），新的改动会自动进到那一份里。'], [/has no commits that .+ lacks\.$/, '这条路线和主干一样，还没有可以提交的内容。'], [/^A branch named .+ already exists\.$/, '已经有同名的研究路线，换一个名字。'], [/is not a valid file path\.$/, '文件名里有不能用的字符，换一个再试。'],
  [/^You are muted until (\S+)\. /, '你被禁言到 $1，这段时间只能看。'], [/^The .+ is (\d+) characters long; keep it under (\d+)\.$/, '写了 $1 字，最多 $2 字。'], [/has been stopped here\./, '这个账号在广场里已经被停用。'],
  [/^Upload a PNG, JPEG or WebP image up to (\d+) KB\.$/, '请用 PNG、JPEG 或 WebP，不超过 $1 KB。'], [/^Upload an image of at most (\d+) × (\d+) pixels\.$/, '图片太大了，最多 $1 × $2 像素。'],
  [/^There is nothing by that name to pin\.$/, '没有找到这样东西，可能已经看不到了。'], [/^At most (\d+) things can be pinned\.$/, '最多固定 $1 样，先拿下来几样。']]
export function worded(message: string) {
  if (!zh() || /\p{Script=Han}/u.test(message) || message in ZH) return t(message)
  const hit = SAYS.find(([re]) => re.test(message))
  return hit ? hit[1].replace(/\$(\d)/g, (_m, n) => hit[0].exec(message)?.[Number(n)] ?? '') : `没有完成。系统的原话是：${message}`
}
