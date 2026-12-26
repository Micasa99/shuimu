// 发布成果：从项目里挑出能公开的，钉在一个版本上。
//
// 项目本身可以一直不公开。公开的只有这一条里写的结论、证据、复现方法、署名，和一个一个选中的文件；
// 别的文件、历史和讨论都看不到。撤回以后这一页就没有了（已经提交到问题仓库的那份除外，那是公开记录）。
import * as core from './core.ts'
import { fail, type Repo, type User } from './core.ts'
import { commitFiles } from './commit.ts'
import { all, one, run } from './db.ts'
import * as g from './git.ts'
import { hrefOf, problemById, type Problem } from './library.ts'
import { shownNames, unitName } from './people.ts'
import { ago, html } from './render.ts'
import { leads, repoOf, type Space } from './spaces.ts'
import { tell } from './tells.ts'

export type Credit = { name: string; role: string }
export type Outcome = { id: number; org_id: number; repo_id: number; sha: string; title: string; claim: string; evidence: string; reproduce: string; credits: Credit[]; files: string[]
  problem: string | null; pull: number | null; created_by: number | null; created_at: number; withdrawn_at: number | null; space: string; space_title: string; unit: string }
const COLS = `SELECT o.*, u.name AS space, s.title AS space_title, s.unit FROM outcomes o JOIN spaces s ON s.org_id = o.org_id JOIN users u ON u.id = s.org_id`
export const outcomesWhere = async (where: string, ...p: (string | number)[]) => (await all<Outcome & { credits: string; files: string }>(`${COLS} WHERE o.withdrawn_at IS NULL AND ${where}`, ...p))
  .map((o): Outcome => ({ ...o, credits: JSON.parse(o.credits), files: JSON.parse(o.files) }))
export const outcomeById = async (id: number) => (Number.isSafeInteger(id) ? (await outcomesWhere('o.id = ?', id))[0] : undefined)
// 团队的成果包括它名下项目的
export const outcomesOf = (s: Pick<Space, 'org_id'>, limit = 20) => outcomesWhere('(o.org_id = ? OR s.parent_id = ?) ORDER BY o.created_at DESC LIMIT ?', s.org_id, s.org_id, limit)
// 某个人发布的，或署了名的
export const outcomesBy = (u: Pick<User, 'id' | 'name'>) => outcomesWhere(`(o.created_by = ? OR lower(o.credits) LIKE ?) ORDER BY o.created_at DESC LIMIT 20`, u.id, `%"name":"${u.name.toLowerCase()}"%`)

export async function outcomeRows(list: Outcome[], o: { from?: boolean } = {}) {
  const shown = await shownNames(list.flatMap(x => x.credits.map(c => c.name)))
  return list.map(x => html`<article class="row top"><div class="grow"><a class="t" href="/outcomes/${x.id}">${x.title}</a><p class="clip2" style="color:var(--text-2)">${x.claim}</p>
    <p class="metas" style="margin-top:4px"><span>${x.credits.slice(0, 4).map(c => shown(c.name)).join('、')}${x.credits.length > 4 ? '等' : ''}</span>${o.from === false ? '' : html`<span>${x.space_title}</span>`}${x.unit ? html`<span>${unitName(x.unit)}</span>` : ''}</p></div><span class="end">${ago(x.created_at)}</span></article>`)
}

// ---- 能选的文件 ---------------------------------------------------------------------
const MOST = 60, WEIGHT = 20_000_000
export async function filesAt(repo: Repo, sha: string) {
  const out = await g.git(repo.dir, ['ls-tree', '-r', '-l', '-z', sha])
  return out.split('\0').filter(Boolean).map(l => { const [meta, path] = l.split('\t'); const [, type, , size] = meta.split(/\s+/); return { path, size: Number(size) || 0, blob: type === 'blob' } }).filter(f => f.blob)
}
type Draft = { title: string; claim: string; evidence: string; reproduce: string; credits: Credit[]; files: string[]; sha: string; problem?: string | null }
export async function publish(u: User, s: Space, d: Draft) {
  if (!await leads(u, s)) fail(403, '只有项目负责人能把成果公开。')
  const repo = await repoOf(s) ?? fail(404, '这个项目还没有仓库。'), text = (v: string, n: number) => v.trim().slice(0, n)
  const title = text(d.title, 100), claim = text(d.claim, 2000)
  if (title.length < 2 || claim.length < 2) fail(422, '写清成果的名称，和现在知道了什么。')
  const sha = await g.resolve(repo.dir, d.sha) ?? fail(422, '找不到要公开的版本。')
  const have = new Map((await filesAt(repo, sha)).map(f => [f.path, f.size])), files = [...new Set(d.files)]
  const missing = files.find(f => !have.has(f))
  if (missing) fail(422, `这个版本里没有文件「${missing}」。`)
  if (files.length > MOST) fail(422, `一次最多公开 ${MOST} 个文件。`)
  if (files.reduce((n, f) => n + have.get(f)!, 0) > WEIGHT) fail(422, '选中的文件合起来不能超过 20 MB。')
  const problem = d.problem ? await problemById(d.problem) : undefined
  const credits = d.credits.filter(c => c.name).slice(0, 40)
  const row = await one<{ id: number }>(`INSERT INTO outcomes (org_id, repo_id, sha, title, claim, evidence, reproduce, credits, files, problem, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    s.org_id, repo.id, sha, title, claim, text(d.evidence, 6000), text(d.reproduce, 6000), JSON.stringify(credits.length ? credits : [{ name: u.name, role: '' }]), JSON.stringify(files), problem?.id ?? null, u.id, Date.now())
  // 版本钉住：分支以后改写，这个提交也还在
  await g.git(repo.dir, ['update-ref', `refs/outcomes/${row!.id}`, sha])
  if (problem) await tell((await all<{ id: number }>('SELECT user_id AS id FROM problem_follows WHERE problem = ?', problem.id)).map(x => Number(x.id)), u, `公开了成果「${title}」，回答的是「${problem.title}」`, `/outcomes/${row!.id}`)
  return Number(row!.id)
}
export async function withdraw(u: User, o: Outcome, s: Space) {
  if (!await leads(u, s)) fail(403, '只有项目负责人能撤回。')
  await run('UPDATE outcomes SET withdrawn_at = ? WHERE id = ? AND withdrawn_at IS NULL', Date.now(), o.id)
  const repo = await core.repoById(o.repo_id)
  if (repo) await g.git(repo.dir, ['update-ref', '-d', `refs/outcomes/${o.id}`]).catch(() => {})
}
// 一个公开的文件：只认这条成果列出的路径，按钉住的版本读
export async function outcomeFile(o: Outcome, path: string) {
  if (!o.files.includes(path)) return null
  const repo = await core.repoById(o.repo_id)
  return repo ? await g.blob(repo.dir, o.sha, path, WEIGHT) : null
}

// 把这条成果交到问题的公开仓库：选中的文件放进一条新的研究路线，开一个成果提交，由问题自己的检验和负责人来验。
export async function handIn(u: User, o: Outcome, p: Problem) {
  if (o.pull) fail(409, '这条成果已经提交过了。')
  const target = p.repo_id ? await core.repoById(p.repo_id) : undefined
  if (!target) return fail(422, '这个问题还没有开放。')
  const tip = await core.defaultTip(target) ?? fail(422, '这个问题还没有内容。')
  const base = `${o.space}-${o.id}`, dir = `routes/${base}`
  // 项目里也按路线放文件：交出去时去掉它自己的 routes/<名字>/，检验在新路线的文件夹里找得到
  const root = commonRoute(o.files), seen = new Set<string>()
  const files = []
  for (const f of o.files) {
    const to = `${dir}/${root && f.startsWith(root) ? f.slice(root.length) : f}`, b = await outcomeFile(o, f)
    if (!b?.data) fail(422, `读不到文件「${f}」。`)
    if (seen.has(to) || to === `${dir}/README.md`) continue
    seen.add(to)
    files.push({ path: to, content: b!.data })
  }
  const notes = `---\nstatus: done\n---\n# ${o.title}\n\n${o.claim}\n\n## 证据\n\n${o.evidence || '见本文件夹。'}\n\n## 怎样复现\n\n${o.reproduce || '见本文件夹。'}\n\n## 署名\n\n${o.credits.map(c => `- @${c.name}${c.role ? `：${c.role}` : ''}`).join('\n')}\n`
  await commitFiles(u, target, base, [{ path: `${dir}/README.md`, content: notes }, ...files], o.title, tip)
  const pr = await core.createPull(u, target, { title: o.title, head: base, base: (await core.defaultBranch(target))!, body: `${o.claim}\n\n**证据**\n\n${o.evidence}\n\n**怎样复现**\n\n${o.reproduce}\n\n**署名** ${o.credits.map(c => `@${c.name}`).join('、')}` })
  await run('UPDATE outcomes SET pull = ?, problem = ? WHERE id = ?', pr.number, p.id, o.id)
  return `${hrefOf(p)}/pull/${pr.number}`
}
export const commonRoute = (files: string[]) => {
  const roots = new Set(files.map(f => /^routes\/[^/]+\//.exec(f)?.[0] ?? ''))
  return roots.size === 1 ? [...roots][0] : ''
}
