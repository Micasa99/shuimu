// 科学问题。
//
// 一个问题从草稿到开放再到关闭都是同一条记录。开放以后，题面、资料、检验、研究路线和成果都在它的仓库里（/open/<短名>），
// 谁看得到由提出的人选：公开，或只给清华校内。不需要谁批准，也和比赛无关；比赛只是另外记它送去过、选上没有（contests.ts）。
// 要以某个团队或院系的名义提出，得那边的负责人确认；确认之前先只署自己的名字，不耽误开放。
import { randomBytes } from 'node:crypto'
import * as core from './core.ts'
import { fail, type Repo, type User } from './core.ts'
import { commitFiles, type File } from './commit.ts'
import { all, one, run } from './db.ts'
import * as g from './git.ts'
import { dropFiles, toCommit } from './draft-files.ts'
import { LIBRARY, library, operator } from './house.ts'
import { isCampus, unitOf } from './people.ts'
import { html, icon, plain } from './render.ts'
import { routeKind, routeNotes } from './route-notes.ts'
import type { Space } from './spaces.ts'
import { settled, tell } from './tells.ts'

export const KINDS = ['数学验算', '工程仿真', '观测复核', '实验检验', '数据分析', '文献考证', '专家评议']
export type State = 'idea' | 'draft' | 'open' | 'closed'
export type Problem = {
  id: string; repo_id: number | null; repo: string | null; state: State; sees: 'campus' | 'public'
  title: string; question: string; background: string; materials: string; verify: string; field: string; kind: string; unit: string
  asker_id: number | null; asker: string | null; org_id: number | null; org: string | null; org_title: string | null; org_ok_at: number | null; idea: string | null; pen: string | null; link: string | null
  source: string; source_url: string; cover: string; created_at: number; updated_at: number; opened_at: number | null
  projects: number; follows: number; outcomes: number; last: number | null
}
type Param = string | number | null
const COLS = `SELECT p.*, r.name AS repo, ou.name AS org, s.title AS org_title, a.name AS asker,
    (SELECT COUNT(*) FROM project_problems x WHERE x.problem = p.id) AS projects,
    (SELECT COUNT(*) FROM problem_follows f WHERE f.problem = p.id) AS follows,
    (SELECT COUNT(*) FROM outcomes c WHERE c.problem = p.id AND c.withdrawn_at IS NULL) AS outcomes,
    (SELECT MAX(e.created_at) FROM events e WHERE e.repo_id = p.repo_id) AS last
  FROM problems p LEFT JOIN repos r ON r.id = p.repo_id LEFT JOIN users ou ON ou.id = p.org_id LEFT JOIN spaces s ON s.org_id = p.org_id LEFT JOIN users a ON a.id = p.asker_id`
export const problemsWhere = async (where: string, ...p: Param[]) =>
  (await all<Problem>(`${COLS} WHERE ${where}`, ...p)).map(x => ({ ...x, projects: Number(x.projects), follows: Number(x.follows), outcomes: Number(x.outcomes), last: x.last == null ? null : Number(x.last) }))
export const problemById = async (id: string) => (await problemsWhere('p.id = ?', id))[0]
export const problemOf = async (repo: Pick<Repo, 'id'>) => (await problemsWhere('p.repo_id = ?', repo.id))[0]
export const hrefOf = (p: Pick<Problem, 'id' | 'repo'>) => (p.repo ? `/${LIBRARY}/${p.repo}` : `/problems/${p.id}`)
// 一句话的问题，排成一行时只取文字：题面第一段可以带加粗、链接和公式，那些记号不该露在列表里
export const sayOf = (p: Pick<Problem, 'question'>) => plain(p.question, 300)
export const isOpen = (p: Pick<Problem, 'state'>) => p.state === 'open' || p.state === 'closed'

// ---- 谁看得到，谁能写 -----------------------------------------------------------------
// 草稿只有一起写的人看得到：提出的人、凭链接来的人、所选团队的成员（院系人多，不算），和送去的比赛的主办方。校级管理员也不能翻草稿。
const WRITES = `(p.asker_id = ? OR EXISTS (SELECT 1 FROM problem_writers w WHERE w.problem = p.id AND w.user_id = ?)
  OR EXISTS (SELECT 1 FROM org_members m JOIN spaces t ON t.org_id = m.org_id WHERE m.org_id = p.org_id AND t.kind = 'team' AND m.user_id = ? AND m.state = 'active'))`
const humanOf = (u: User) => (u.kind === 'agent' ? u.owner_id ?? 0 : u.id)
export async function readable(u: User | null | undefined): Promise<[string, Param[]]> {
  if (!u) return ["(p.state = 'idea' OR (p.state <> 'draft' AND p.sees = 'public'))", []]
  const id = humanOf(u), campus = core.isAdmin(u) || await isCampus(u)
  return [`(p.state = 'idea' OR (p.state <> 'draft' AND (p.sees = 'public'${campus ? " OR p.sees = 'campus'" : ''})) OR ${WRITES}
    OR EXISTS (SELECT 1 FROM contest_problems cp WHERE cp.problem = p.id${core.isAdmin(u) ? '' : " AND EXISTS (SELECT 1 FROM contest_staff cs WHERE cs.contest = cp.contest AND cs.user_id = ? AND cs.role = 'organiser')"}))`, core.isAdmin(u) ? [id, id, id] : [id, id, id, id]]
}
export async function readsProblem(u: User | null | undefined, p: Pick<Problem, 'id'>) {
  const [where, params] = await readable(u)
  return !!await one(`SELECT 1 FROM problems p WHERE p.id = ? AND ${where}`, p.id, ...params)
}
// 能改草稿的人；开放以后按仓库的权限来
export const writesProblem = async (u: User | null | undefined, p: Pick<Problem, 'id'>) => { if (!u) return false; const id = humanOf(u); return !!await one(`SELECT 1 FROM problems p WHERE p.id = ? AND ${WRITES}`, p.id, id, id, id) }
export const problemsFor = async (u: User | null | undefined, where: string, ...p: Param[]) => { const [seen, params] = await readable(u); return problemsWhere(`${seen} AND ${where}`, ...params, ...p) }
export const writersOf = (p: Pick<Problem, 'id'>) => all<{ user_id: number; login: string }>('SELECT w.user_id, u.name AS login FROM problem_writers w JOIN users u ON u.id = w.user_id WHERE w.problem = ? ORDER BY w.created_at', p.id)

// ---- 写草稿 -----------------------------------------------------------------------
export const FIELDS = ['title', 'question', 'background', 'materials', 'verify', 'field', 'kind', 'unit'] as const
export type Fields = Partial<Record<(typeof FIELDS)[number], string>> & { org?: string }
const MOST = { title: 120, question: 300, background: 12_000, materials: 12_000, verify: 12_000, field: 100, kind: 20, unit: 40 }, SAID = { title: '题目', question: '开头一段', background: '题面', materials: '实验室现场', verify: '检验方式', field: '专业关键词', kind: '检验的方式', unit: '院系' }
export async function saveDraft(u: User, p: Problem | null, f: Fields, base?: number) {
  if (p && !await writesProblem(u, p)) fail(403, 'Only the people writing this draft can change it.')
  if (p && p.state !== 'draft') fail(409, 'This problem is open: change its files in its repository.')
  // 几个人一起写：按打开时的那一版改，别人先存了就不盖掉
  if (p && base && base !== p.updated_at) fail(409, '刚才有人改过这份草稿，请先看一下最新的版本再保存。')
  const v = Object.fromEntries(FIELDS.map(k => [k, (f[k] ?? p?.[k] ?? '').trim()])) as Record<(typeof FIELDS)[number], string>, over = FIELDS.find(k => v[k].length > MOST[k])
  if (over) fail(422, `「${SAID[over]}」超出 ${v[over].length - MOST[over]} 字，最多 ${MOST[over]} 字。`) // 不悄悄截断
  v.unit = unitOf(v.unit)?.id ?? ''; v.title ||= '未命名的问题'
  let org = p?.org_id ?? null, ok = p?.org_ok_at ?? null
  if (f.org !== undefined && f.org !== (p?.org ?? '')) {
    const s = f.org ? await one<{ org_id: number; kind: string }>("SELECT s.org_id, s.kind FROM spaces s JOIN users x ON x.id = s.org_id WHERE x.name = ? AND s.kind IN ('team', 'unit')", f.org) : null
    if (f.org && (!s || !await core.roleIn(u, s.org_id))) fail(403, '只能选自己所在的团队或院系。')
    org = s?.org_id ?? null; ok = null
  }
  const now = Date.now(), vals = FIELDS.map(k => v[k])
  if (p) { await run(`UPDATE problems SET ${FIELDS.map(k => `${k} = ?`).join(', ')}, org_id = ?, org_ok_at = ?, updated_at = ? WHERE id = ?`, ...vals, org, ok, now, p.id); return p.id }
  const id = randomBytes(4).toString('hex')
  await run(`INSERT INTO problems (id, ${FIELDS.join(', ')}, org_id, asker_id, created_at, updated_at) VALUES (?, ${FIELDS.map(() => '?').join(', ')}, ?, ?, ?, ?)`, id, ...vals, org, u.id, now, now)
  return id
}
// 从平台整理的拟案改：题面、出处和图带过来，接下来就是自己的草稿
export async function draftFrom(u: User, idea: Problem) {
  const id = await saveDraft(u, null, Object.fromEntries(FIELDS.map(k => [k, idea[k]])))
  await run('UPDATE problems SET idea = ?, source = ?, source_url = ?, cover = ? WHERE id = ?', idea.id, idea.source, idea.source_url, idea.cover, id)
  return id
}
export async function penOf(u: User, p: Problem) {
  if (p.state !== 'draft' || !await writesProblem(u, p)) fail(403, '只有一起写的人能请别人来。')
  const pen = p.pen ?? randomBytes(9).toString('base64url')
  if (!p.pen) await run('UPDATE problems SET pen = ? WHERE id = ?', pen, p.id)
  return pen
}
export async function takePen(u: User, p: Problem, code: string) {
  if (!p.pen || p.pen !== code || p.state !== 'draft') fail(403, '这个链接已经失效，请向发给你的人要新的。')
  if (await writesProblem(u, p)) return
  await run('INSERT INTO problem_writers (problem, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', p.id, u.id, Date.now())
  await tell([p.asker_id], u, `来一起写「${p.title}」了`, `/problems/${p.id}`)
}
export async function dropDraft(u: User, p: Problem) {
  if (p.state !== 'draft' || p.asker_id !== u.id) fail(403, '由提出的人删除自己的草稿。')
  await run('DELETE FROM problems WHERE id = ?', p.id)
  await dropFiles(p.id)
}
// 还差什么才能开放或送去比赛
export const missing = (p: Pick<Problem, 'title' | 'question' | 'verify'>) => [
  ...(p.title === '未命名的问题' || [...p.title].length < 4 ? ['题目'] : []), ...([...p.question].length < 10 ? ['一句话说清要弄明白什么'] : []), ...([...p.verify].length < 10 ? ['怎样算有进展、怎么检验'] : [])]

// ---- 开放 -------------------------------------------------------------------------
export async function openDraft(u: User, p: Problem, sees: string) {
  if (u.kind !== 'human') fail(403, 'A person opens a problem; ask yours to.')
  if (p.state !== 'draft' || !await writesProblem(u, p)) fail(403, '只有一起写的人能开放它。')
  if (!await isCampus(u) && !core.isAdmin(u)) fail(403, '开放问题需要校内身份。请先绑定清华邮箱。')
  if (sees !== 'public' && sees !== 'campus') fail(422, '请选择谁能看到。')
  const need = missing(p)
  if (need.length) fail(422, `还没写：${need.join('、')}。`)
  const writers = [...new Set([p.asker_id ?? u.id, u.id, ...(await writersOf(p)).map(w => w.user_id)])]
  const repo = await makeRepo(await slugOf(p.title), p.title, [{ path: 'README.md', content: statement(p) }, ...await toCommit(p.id)], sees === 'campus')
  for (const id of writers) { const w = await core.userById(id); if (w) await core.setMaintainer(await operator(), repo, w.name, true) }
  await run("UPDATE problems SET state = 'open', repo_id = ?, sees = ?, opened_at = ?, updated_at = ?, pen = NULL WHERE id = ?", repo.id, sees, Date.now(), Date.now(), p.id)
  await dropFiles(p.id)
  await run('INSERT INTO problem_follows (user_id, problem, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', p.asker_id ?? u.id, p.id, Date.now())
  if (p.org_id && !p.org_ok_at) await askName(u, p)
  const open = (await problemById(p.id))!
  // 从拟案来的：等着做那道拟案的人，现在可以开始了
  if (p.idea) await tell((await all<{ id: number }>('SELECT user_id AS id FROM problem_follows WHERE problem = ?', p.idea)).map(x => x.id), u, `把你想做的拟案开放成了「${open.title}」`, hrefOf(open))
  return open
}
const slugOf = async (title: string) => { const { slugFor } = await import('./spaces.ts'); const base = await slugFor(title), lib = await library(); for (let i = 1; ; i++) { const name = i === 1 ? base : `${base}-${i}`; if (!await core.repoByName(lib.name, name)) return name } }
async function makeRepo(slug: string, title: string, files: File[], closed: boolean) {
  const by = await operator(), repo = await core.createRepo(await library(), slug, title, false, { by, private: closed })
  const all = files.some(f => f.path === 'AGENTS.md') ? files : [...files, { path: 'AGENTS.md', content: AGENTS }]
  await commitFiles(by, repo, 'main', all, '开放这个问题')
  if (all.some(f => f.path === 'scienceslack.json')) await core.approveRules(by, repo)
  await judgeHere(repo)
  return repo
}
// 平台自己放的问题（带着写好的检验）
export type Opening = Pick<Problem, 'id' | 'title' | 'question'> & Partial<Pick<Problem, 'field' | 'unit' | 'kind' | 'verify' | 'source' | 'source_url' | 'cover' | 'org_id' | 'created_at'>> & { slug: string; asker?: User; files: File[] }
export async function openProblem(o: Opening) {
  const repo = await makeRepo(o.slug, o.title, o.files, false), at = o.created_at ?? Date.now()
  if (o.asker) await core.setMaintainer(await operator(), repo, o.asker.name, true)
  await run(`INSERT INTO problems (id, repo_id, title, question, field, unit, kind, verify, source, source_url, cover, org_id, org_ok_at, asker_id, state, created_at, updated_at, opened_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET repo_id = excluded.repo_id, title = excluded.title, question = excluded.question, field = excluded.field, unit = excluded.unit, kind = excluded.kind, verify = excluded.verify, source = excluded.source,
      source_url = excluded.source_url, cover = excluded.cover, org_id = excluded.org_id, org_ok_at = excluded.org_ok_at, asker_id = excluded.asker_id, state = 'open', updated_at = excluded.updated_at, opened_at = excluded.opened_at`,
    o.id, repo.id, o.title, o.question, o.field ?? '', unitOf(o.unit)?.id ?? '', o.kind ?? '', o.verify ?? '', o.source ?? '', o.source_url ?? '', o.cover ?? '', o.org_id ?? null, o.org_id ? at : null, o.asker?.id ?? null, at, at, at)
  return (await problemById(o.id))!
}
const AGENTS = `# 在这个问题上工作

- 从一个任务开始：看 Issues，认领一个，或先开一个说清要做什么。
- 一条研究路线一个分支，内容放在 \`routes/<分支名>/\`，开头写清接的是哪个任务、是否接着别人的路线。
- 结论写明出处：哪个文件、哪次计算、哪篇文献。没有核对过的写「未核对」。
- 失败的尝试同样有用：写清试了什么、为什么不行。
- 做完提交成果（pull request），写清：现在知道了什么，证据在哪，怎样复现，用了谁的工作，下一步可以做什么。
`
export const statement = (p: Pick<Problem, 'title' | 'question' | 'background' | 'materials' | 'kind' | 'verify' | 'source' | 'source_url'>) => [`# ${p.title}`, p.question, p.background && `## 目前知道什么\n\n${p.background}`,
  p.materials && `## 资料与条件\n\n${p.materials}`, p.verify && `## 怎样算有进展\n\n${p.kind && !/^- 检验方式　/m.test(p.verify) ? `检验方式：${p.kind}。\n\n` : ''}${p.verify}`, p.source && `## 出处\n\n${p.source_url ? `[${p.source}](${p.source_url})` : p.source}`].filter(Boolean).join('\n\n') + '\n'

// ---- 以谁的名义 ---------------------------------------------------------------------
const naming = (p: Problem) => `想以「${p.org_title}」的名义提出「${p.title}」，等你确认`
const leadsHere = async (u: User, org: number) => u.kind === 'human' && await core.roleIn(u, org) === 'admin'
export async function askName(u: User, p: Problem) {
  if (await leadsHere(u, p.org_id!)) return void await run('UPDATE problems SET org_ok_by = ?, org_ok_at = ? WHERE id = ?', u.id, Date.now(), p.id)
  const heads = await all<{ user_id: number }>("SELECT m.user_id FROM org_members m JOIN users x ON x.id = m.user_id WHERE m.org_id = ? AND m.role = 'admin' AND m.state = 'active' AND x.name <> ?", p.org_id, core.OPERATOR)
  await tell(heads.map(h => h.user_id), u, naming(p), hrefOf((await problemById(p.id))!))
}
// 同意过的也能收回，问题照常开放，换成署本人的名字
export async function answerName(u: User, p: Problem, yes: boolean) {
  if (!p.org_id || (p.org_ok_at && yes) || !await leadsHere(u, p.org_id)) fail(403, '由这个组织的负责人确认。')
  if (yes) await run('UPDATE problems SET org_ok_by = ?, org_ok_at = ? WHERE id = ?', u.id, Date.now(), p.id)
  else await run('UPDATE problems SET org_id = NULL WHERE id = ?', p.id)
  await settled(naming(p), hrefOf(p), yes ? '：已同意' : '：没有同意')
  await tell([p.asker_id], u, yes ? `确认了「${p.title}」可以用「${p.org_title}」的名义` : p.org_ok_at ? `不再让「${p.title}」用「${p.org_title}」的名义，问题照常开放，署你的名字` : `没有同意「${p.title}」用「${p.org_title}」的名义，问题照常开放，署你的名字`, hrefOf(p))
}
// 等这个人确认署名的
export const UNNAMED = "p.org_id IS NOT NULL AND p.org_ok_at IS NULL AND (p.state = 'open' OR EXISTS (SELECT 1 FROM contest_problems cp WHERE cp.problem = p.id))"
// 平台整理的题目里，有人交了成果、还没有人照看的
export const orphans = () => all<{ title: string; unit: string; repo: string; n: number }>(`SELECT q.title, q.unit, r.name AS repo, COUNT(*) AS n FROM issues i JOIN users a ON a.id = i.author_id JOIN repos r ON r.id = i.repo_id JOIN problems q ON q.repo_id = r.id
  WHERE i.head IS NOT NULL AND i.state = 'open' AND a.name <> ? AND NOT EXISTS (SELECT 1 FROM maintainers k JOIN users h ON h.id = k.user_id WHERE k.repo_id = r.id AND h.name <> ?) GROUP BY q.title, q.unit, r.name ORDER BY MIN(i.id) LIMIT 8`, core.OPERATOR, core.OPERATOR)
export const namesWaiting = (u: User) => problemsWhere(`${UNNAMED}
  AND EXISTS (SELECT 1 FROM org_members m WHERE m.org_id = p.org_id AND m.user_id = ? AND m.role = 'admin' AND m.state = 'active') ORDER BY p.updated_at DESC LIMIT 20`, u.id)
// 提出的人以后还能改：谁看得到、是否还开着
export const asks = async (u: User | null | undefined, p: Problem) => !!u && u.kind === 'human' && (u.id === p.asker_id || core.isAdmin(u) || (!!p.repo_id && await core.isMaintainer(u, (await core.repoById(p.repo_id))!)))
export async function changeOpen(u: User, p: Problem, o: { sees?: string; state?: string }) {
  if (!isOpen(p) || !await asks(u, p)) fail(403, '由提出问题的人决定。')
  if (o.sees === 'public' || o.sees === 'campus') {
    const repo = (await core.repoById(p.repo_id!))!
    await core.setPrivate(await operator(), repo, o.sees === 'campus')
    await run('UPDATE problems SET sees = ? WHERE id = ?', o.sees, p.id)
  }
  if (o.state === 'open' || o.state === 'closed') await run('UPDATE problems SET state = ? WHERE id = ?', o.state, p.id)
}

// 一道题走到哪了：拟案，开放了还没人做，有人在做，有结果（采纳过成果，或有项目公开了成果）。图版的颜色跟着它走
export type Stage = 'idea' | 'open' | 'work' | 'done'
export const STAGE: Record<Stage, string> = { idea: '拟案', open: '还没人做', work: '有人在做', done: '有结果' }
export async function stagesOf(list: Problem[]): Promise<Map<string, Stage>> {
  const rows = await all<{ id: number; done: boolean; busy: boolean }>(`SELECT r.id, EXISTS (SELECT 1 FROM issues i WHERE i.repo_id = r.id AND i.head IS NOT NULL AND i.state = 'merged') AS done,
      EXISTS (SELECT 1 FROM events e JOIN users u ON u.id = e.actor_id WHERE e.repo_id = r.id AND e.kind IN ('branch_created', 'pushed', 'pr_opened') AND COALESCE(e.data::jsonb ->> 'branch', '') <> 'main' AND u.name <> ?) AS busy
    FROM repos r WHERE r.id = ANY(string_to_array(?, ',')::bigint[])`, core.OPERATOR, list.flatMap(p => p.repo_id ?? []).join() || '0')
  const at = new Map(rows.map(r => [Number(r.id), r]))
  return new Map(list.map(p => { const r = at.get(Number(p.repo_id)); return [p.id, p.state === 'idea' ? 'idea' : r?.done || p.outcomes ? 'done' : r?.busy || p.projects ? 'work' : 'open'] }))
}
// 题面里点选的几项各占一行，写成「- 算力与设备　GPU」。页面把它们排成一排，正文里就不再重复
const PICK = /^- (算力与设备|检验方式|验证周期)　(.+)$/gm
export const picksOf = (...md: string[]) => md.flatMap(t => [...t.matchAll(PICK)].map(m => [m[1], m[2].trim()] as [string, string]))
export const unpicked = (md: string) => md.replace(PICK, '').replace(/^检验方式：[^\n]+。$/m, '').trim()

// 题目的图版。平台整理的 125 道有自己的图和景深图；没有配图的用本期卷首
export const plateId = (p: Pick<Problem, 'cover'>) => p.cover.match(/^\/static\/art\/(\d{3})\.webp$/)?.[1]
export const plateOf = (p: Pick<Problem, 'cover'>) => (plateId(p) ? `/static/art/large/${plateId(p)}.webp` : p.cover || '/static/edition/current.jpg')
// 列表和小图标用的 320 像素那一份
export const smallOf = (p: Pick<Problem, 'cover'>) => (plateId(p) ? `/static/art/small/${plateId(p)}.webp` : p.cover || '/static/edition/current.jpg')
export const depthOf = (p: Pick<Problem, 'cover'>) => (plateId(p) ? `/static/collection/depth/${plateId(p)}.jpg` : '')
export const picture = (src: string, size: number, cls = '') => (src ? html`<img class="pic ${cls}" src="${src}" width="${size}" height="${size}" alt="" loading="lazy">` : html`<span class="pic none ${cls}" style="width:${size}px;height:${size}px">${icon('planet', '', Math.round(size / 3))}</span>`)

// 平台的机器给这个仓库做检验。从问题建的项目不公开，机器也只拿到要验的那个版本（jobs.ts serving）。
export async function judgeHere(repo: Repo) {
  for (const rn of await core.runnersOf(await operator())) {
    if ((await run('INSERT OR IGNORE INTO runner_repos (runner_id, repo_id) VALUES (?, ?)', rn.id, repo.id)).changes) await core.judgeJoined(repo, rn)
  }
}

// 新接上一台平台的机器时，已经开放的问题和从问题建的项目都让它来验
export const judgeAll = async () => { for (const r of await all<{ id: number }>('SELECT repo_id AS id FROM problems WHERE repo_id IS NOT NULL UNION SELECT repo_id FROM team_entries')) await judgeHere((await core.repoById(r.id))!) }
// 把问题的资料和检验带进一个项目的主仓库：项目从问题获批的版本开始，自己的提交照同样的检验验算，外面看不到。
export async function bringIn(u: User, s: Space, repo: Repo, p: Problem) {
  const source = p.repo_id ? await core.repoById(p.repo_id) : undefined
  if (source) {
    const rules = await core.approvedVersion(source), sha = rules ?? await core.defaultTip(source) ?? fail(422, '这个问题还没有内容。')
    await g.git(repo.dir, ['fetch', '--no-tags', '--no-write-fetch-head', source.dir, sha])
    await g.updateRef(repo.dir, 'refs/heads/main', sha, g.ZERO)
    await core.afterPush(u, repo, [[g.ZERO, sha, 'refs/heads/main']])
    if (rules) {
      if (await core.approvedVersion(repo) !== rules) await core.approveRules(u, repo, rules)
      await run('INSERT INTO team_entries (org_id, source_id, rules_sha, repo_id) VALUES (?, ?, ?, ?)', s.org_id, source.id, rules, repo.id)
      await judgeHere(repo)
    }
  }
  await linkProblem(s, p)
}
export const linkProblem = (s: Pick<Space, 'org_id'>, p: Pick<Problem, 'id'>) => run('INSERT OR IGNORE INTO project_problems (org_id, problem, created_at) VALUES (?, ?, ?)', s.org_id, p.id, Date.now())

export const followsProblem = async (u: User | null | undefined, p: Problem) => !!u && !!await one('SELECT 1 FROM problem_follows WHERE user_id = ? AND problem = ?', u.id, p.id)
export const followed = async (u: User | null | undefined) => new Set(u ? (await all<{ problem: string }>('SELECT problem FROM problem_follows WHERE user_id = ?', u.id)).map(x => x.problem) : [])
export const followProblem = (u: User, p: Problem, on: boolean) => on ? run('INSERT OR IGNORE INTO problem_follows (user_id, problem, created_at) VALUES (?, ?, ?)', u.id, p.id, Date.now()) : run('DELETE FROM problem_follows WHERE user_id = ? AND problem = ?', u.id, p.id)
// 目前最好的结果：检验量出来的，按问题自己的指标和方向比
export async function bestOf(repo: Repo) {
  const cfg = await core.configOf(repo), metric = cfg.benchmark?.metric ?? cfg.taxonomy.metric
  if (!metric) return null
  const r = await core.bestResult(repo, metric.better)
  return r ? { metric, score: (JSON.parse(r.metrics) as { score: number }).score, sha: r.sha, branch: r.branch, at: Number(r.created_at) } : { metric, score: null, sha: '', branch: null, at: 0 }
}
// 起步做法、公开的最好结果、我这个项目自己的最好结果，同一个检验量的，从差到好；不到两档就不画
export async function rungsOf(u: User | null, p: Pick<Problem, 'repo_id'>, own?: number) {
  const to = p.repo_id ? await core.repoById(p.repo_id) : undefined, repo = to && await core.canRead(u, to) ? to : undefined, best = repo && await bestOf(repo)
  if (!repo || !best) return null
  const rows = await all<{ repo_id: number; who: string; score: number }>(`SELECT r.repo_id, u.name AS who, ${best.metric.better === 'lower' ? 'MIN' : 'MAX'}((r.metrics::jsonb ->> 'score')::float) AS score FROM results r JOIN branches b ON b.repo_id = r.repo_id AND b.name = r.branch JOIN users u ON u.id = b.creator_id
    WHERE r.repo_id IN (?, ?) AND r.job_id IS NOT NULL AND r.metrics::jsonb ->> 'score' IS NOT NULL GROUP BY 1, 2`, repo.id, own ?? repo.id)
  const list = rows.map(r => ({ who: r.who, score: Number(r.score), start: r.who === core.OPERATOR })).sort((a, b) => best.metric.better === 'lower' ? b.score - a.score : a.score - b.score)
  return list.length > 1 ? { metric: best.metric, list: [...list.slice(0, 1), ...list.slice(1).slice(-2)] } : null
}

// 我和我的智能体开着、还没有采纳的路线，最近动过的在前。首页的「接着做」和「我的项目」里是同一份
export async function openRoutes(u: User) {
  const repos = await Promise.all((await all<{ id: number }>('SELECT DISTINCT b.repo_id AS id FROM branches b JOIN users x ON x.id = b.creator_id WHERE x.id = ? OR x.owner_id = ? LIMIT 40', u.id, u.id)).map(r => core.repoById(r.id)))
  return (await Promise.all(repos.map(async repo => repo && await core.canRead(u, repo) ? (await routeNotes(repo)).filter(r => r.by?.person === u.name && ['working', 'stopped', 'done'].includes(routeKind(r))).map(route => ({ repo, route })) : []))).flat().sort((a, b) => b.route.pushed - a.route.pushed)
}
