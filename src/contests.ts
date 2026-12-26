// 比赛与活动：征题、赛题、组队、交卷、评审、公示。
//
// 比赛只记它自己的事：谁办、哪几道题、哪些队、交了什么、怎么评。题目是科学问题，队伍是科研项目，比赛结束以后两样都照常在。
// 交卷钉在项目的一个版本上，只带队伍选中的文件；评审看得到的就是这些，项目里别的内容看不到。
import * as core from './core.ts'
import { fail, type User } from './core.ts'
import { all, one, run } from './db.ts'
import * as g from './git.ts'
import { asks, askName, hrefOf, isOpen as isOpenProblem, linkProblem, missing, openDraft, problemById, problemsWhere, writesProblem, type Problem } from './library.ts'
import { campusAmong, isCampus } from './people.ts'
import { filesAt, type Credit } from './outcomes.ts'
import { leads, orgOf, repoOf, spaceById, type Space } from './spaces.ts'
import { tell } from './tells.ts'

// key：call 征题、announce 公布赛题、solve 组队和交卷、review 评审和公示。日期没定的写在 when 里，到时候由主办方填上。
export type Stage = { key: string; name: string; from?: string; to?: string; when?: string; note?: string }
export type Contest = { id: string; title: string; line: string; about: string; rules: string; cover: string; organiser: string; stages: Stage[]; team_max: number; campus_only: number; notice: string; created_at: number }
const read = (c: Contest & { stages: string }): Contest => ({ ...c, stages: JSON.parse(c.stages as unknown as string) as Stage[] })
export const contests = async () => (await all<Contest & { stages: string }>('SELECT * FROM contests ORDER BY created_at DESC')).map(read)
export const contestById = async (id: string) => { const c = await one<Contest & { stages: string }>('SELECT * FROM contests WHERE id = ?', id); return c && read(c) }
const today = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)
export const stageIs = (s: Stage): 'past' | 'now' | 'next' => (s.to && s.to < today() ? 'past' : s.from && s.from <= today() ? 'now' : 'next')
// 这一阶段还有几天，最后一天是 0
export const daysLeft = (s: Stage | undefined) => (s?.to ? Math.round((Date.parse(s.to) - Date.parse(today())) / 864e5) : null)
export const callEnds = (left: number | null) => (left ? `征题还有 ${left} 天` : left === 0 ? '征题今天截止' : '正在征题')
export const isOpen = (c: Contest, key: string) => c.stages.some(s => s.key === key && stageIs(s) === 'now')
// 赛题还没公布：正在征题，或者离发榜还早。这时候来的人能做的是等提醒、先找队友
export const awaited = (c: Contest) => isOpen(c, 'call') || c.stages.some(s => s.key === 'announce' && stageIs(s) === 'next')
export const dates = (s: Stage) => s.when ?? (s.from && s.to ? `${day(s.from)}至 ${day(s.to)}` : s.from ? `${day(s.from)}起` : '时间待定')
const day = (d: string) => `${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日`
export const staffOf = (c: Pick<Contest, 'id'>) => all<{ user_id: number; login: string; role: 'organiser' | 'reviewer' }>('SELECT s.user_id, u.name AS login, s.role FROM contest_staff s JOIN users u ON u.id = s.user_id WHERE s.contest = ? ORDER BY s.role, u.name', c.id)
export const organises = async (u: User | null | undefined, id: string | null) => !!u && u.kind === 'human' && (core.isAdmin(u) || (!!id && !!await one("SELECT 1 FROM contest_staff WHERE contest = ? AND user_id = ? AND role = 'organiser'", id, u.id)))
export const reviews = async (u: User | null | undefined, id: string) => !!u && !!await one('SELECT 1 FROM contest_staff WHERE contest = ? AND user_id = ?', id, u.id)
export async function saveContest(u: User, c: Omit<Contest, 'created_at'>) {
  if (!core.isAdmin(u) && !await organises(u, c.id)) fail(403, '只有主办方能改动。')
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(c.id)) fail(422, '地址用小写字母、数字和连字符。')
  if (c.title.trim().length < 2) fail(422, '写上名称。')
  await run(`INSERT INTO contests (id, title, line, about, rules, cover, organiser, stages, team_max, campus_only, notice, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET title = excluded.title, line = excluded.line, about = excluded.about, rules = excluded.rules, cover = excluded.cover, organiser = excluded.organiser, stages = excluded.stages, team_max = excluded.team_max, campus_only = excluded.campus_only, notice = excluded.notice`,
    c.id, c.title.trim(), c.line, c.about, c.rules, c.cover, c.organiser, JSON.stringify(c.stages), c.team_max, c.campus_only, c.notice, Date.now())
}
export async function setStaff(u: User, c: Contest, login: string, role: string, on: boolean) {
  if (!await organises(u, c.id)) fail(403, '只有主办方能改动。')
  const p = await core.userByName(login.trim())
  if (p?.kind !== 'human') return fail(404, `没有用户「${login}」。`)
  if (role !== 'organiser' && role !== 'reviewer') fail(422, '请选择主办方或评审。')
  if (on) await run('INSERT OR IGNORE INTO contest_staff (contest, user_id, role) VALUES (?, ?, ?)', c.id, p.id, role)
  else await run('DELETE FROM contest_staff WHERE contest = ? AND user_id = ? AND role = ?', c.id, p.id, role)
  if (on) await tell([p.id], u, `请你担任「${c.title}」的${role === 'organiser' ? '主办方' : '评审'}`, `/activities/${c.id}`)
}
// ---- 赛题 -------------------------------------------------------------------------
// 任何问题都可以送来参加：草稿也行，那样只有主办方和一起写的人看得到。没选上的照样能开放、有人做。
export const SENT = { sent: '已送出', chosen: '选为赛题', returned: '请再改改', passed: '本次未选' } as const
export type Sent = Problem & { sent: keyof typeof SENT; sent_note: string; sent_at: number; decided_at: number | null }
export async function sentTo(c: Pick<Contest, 'id'>, where = 'TRUE'): Promise<Sent[]> {
  const rows = await all<{ problem: string; state: keyof typeof SENT; note: string; created_at: number; decided_at: number | null }>(`SELECT cp.* FROM contest_problems cp WHERE cp.contest = ? AND ${where} ORDER BY cp.created_at`, c.id)
  const list = new Map((rows.length ? await problemsWhere(`p.id IN (${rows.map(() => '?').join()})`, ...rows.map(r => r.problem)) : []).map(p => [p.id, p]))
  return rows.filter(r => list.has(r.problem)).map(r => ({ ...list.get(r.problem)!, sent: r.state, sent_note: r.note, sent_at: r.created_at, decided_at: r.decided_at }))
}
// 发榜以后才公开的赛题：选上并且已经开放的
export const problemsIn = async (c: Pick<Contest, 'id'>) => (await sentTo(c, "cp.state = 'chosen'")).filter(isOpenProblem)
export type Sending = { contest: string; title: string; state: keyof typeof SENT; note: string; at: number }
export const sendingsOf = (p: Pick<Problem, 'id'>) => all<Sending>('SELECT cp.contest, c.title, cp.state, cp.note, cp.created_at AS at FROM contest_problems cp JOIN contests c ON c.id = cp.contest WHERE cp.problem = ? ORDER BY cp.created_at', p.id)
const organisersOf = async (c: Pick<Contest, 'id'>) => { const own = (await staffOf(c)).filter(s => s.role === 'organiser').map(s => s.user_id); return own.length ? own : (await core.admins()).map(a => a.id) }
// 报名时填的署名、授权和联系方式，存成一段 JSON。只给写题的人和主办方，不跟着题目走，撤回时一起删掉
export type Signed = Record<string, string | string[] | undefined>
export const formOf = async (c: Pick<Contest, 'id'>, p: Pick<Problem, 'id'>) => { const r = await one<{ form: string }>('SELECT form FROM contest_problems WHERE contest = ? AND problem = ?', c.id, p.id); return r?.form ? JSON.parse(r.form) as Signed : null }
export const formsOf = async (c: Pick<Contest, 'id'>) => new Map((await all<{ problem: string; form: string }>("SELECT problem, form FROM contest_problems WHERE contest = ? AND form <> ''", c.id)).map(r => [r.problem, JSON.parse(r.form) as Signed]))
export async function sendProblem(u: User, c: Contest, p: Problem, form?: Signed) {
  if (u.kind !== 'human') fail(403, 'A person sends a problem to a contest; ask yours to.')
  if (!await writesProblem(u, p) && !await asks(u, p)) fail(403, '由提出问题的人送去参加。')
  if (!isOpen(c, 'call')) fail(422, '现在不在征题时间里。')
  if (c.campus_only && !await isCampus(u)) fail(403, '参加这次征题需要校内身份，请先绑定清华邮箱。')
  const need = missing(p)
  if (need.length) fail(422, `还没写：${need.join('、')}。`)
  await run("INSERT INTO contest_problems (contest, problem, state, sent_by, created_at) VALUES (?, ?, 'sent', ?, ?) ON CONFLICT (contest, problem) DO UPDATE SET state = 'sent', note = '', sent_by = excluded.sent_by, created_at = excluded.created_at, decided_at = NULL WHERE contest_problems.state = 'returned'", c.id, p.id, u.id, Date.now())
  if (form) await run('UPDATE contest_problems SET form = ? WHERE contest = ? AND problem = ?', JSON.stringify(form), c.id, p.id)
  await tell(await organisersOf(c), u, `送来一道题「${p.title}」参加「${c.title}」`, `/activities/${c.id}?tab=sent`)
  if (p.org_id && !p.org_ok_at) await askName(u, p)
}
export async function unsend(u: User, c: Contest, p: Problem) {
  if (!await writesProblem(u, p) && !await asks(u, p)) fail(403, '由提出问题的人撤回。')
  if (!(await run("DELETE FROM contest_problems WHERE contest = ? AND problem = ? AND state <> 'chosen'", c.id, p.id)).changes) fail(422, '已经选为赛题，请联系主办方。')
}
export async function decideSent(u: User, c: Contest, id: string, state: string, note = '') {
  if (!await organises(u, c.id)) fail(403, '由主办方决定。')
  if (state !== 'chosen' && state !== 'returned' && state !== 'passed') fail(422, '请选择结果。')
  if (state === 'returned' && clean(note).length < 2) fail(422, '写清需要改什么。')
  const p = await problemById(id)
  if (!p || !(await run('UPDATE contest_problems SET state = ?, note = ?, decided_at = ? WHERE contest = ? AND problem = ?', state, clean(note, 1000), Date.now(), c.id, id)).changes) return fail(404, '没有这道题。')
  await tell([p.asker_id], u, state === 'chosen' ? `把「${p.title}」选为「${c.title}」的赛题，发榜时公开` : state === 'returned' ? `请你再改改「${p.title}」：${clean(note, 120)}` : `「${p.title}」没有列入本次赛题，它可以照常开放`, hrefOf(p))
}
// 主办方直接列入一个已经开放的问题
export async function addProblem(u: User, c: Contest, typed: string) {
  if (!await organises(u, c.id)) fail(403, '由主办方决定。')
  const key = typed.trim().replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() ?? ''
  const p = (await problemsWhere('(p.id = ? OR r.name = ?)', key, key))[0]
  if (!p || !isOpenProblem(p)) return fail(404, '没有这个开放的问题。')
  await run("INSERT INTO contest_problems (contest, problem, state, sent_by, created_at, decided_at) VALUES (?, ?, 'chosen', ?, ?, ?) ON CONFLICT (contest, problem) DO UPDATE SET state = 'chosen', decided_at = excluded.decided_at", c.id, p.id, u.id, Date.now(), Date.now())
}
// 发榜：选上的草稿这时一起公开
export async function announce(u: User, c: Contest) {
  if (!await organises(u, c.id)) fail(403, '由主办方发榜。')
  const chosen = await sentTo(c, "cp.state = 'chosen'")
  if (!chosen.length) fail(422, '还没有选出赛题。')
  for (const p of chosen) if (p.state === 'draft') { const asker = await core.userById(p.asker_id!); if (asker) await openDraft(asker, p, 'public') }
  // 把这场比赛固定在左边的人，等的就是这一天
  await tell((await all<{ id: number }>('SELECT user_id AS id FROM pins WHERE item = ? AND kept = 1', `contest:${c.id}`)).map(x => x.id), u, `公布了「${c.title}」的赛题，共 ${chosen.length} 道`, `/activities/${c.id}?tab=problems`)
  return chosen.length
}

// ---- 参赛 -------------------------------------------------------------------------
export type Answers = { known: string; evidence: string; reproduce: string; next: string; credits: Credit[]; files: string[] }
export type Entry = { id: number; contest: string; org_id: number; problem: string; created_at: number; sha: string | null; answers: Answers | null; submitted_by: string | null; submitted_at: number | null; public: number; award: string; space: string; space_title: string; problem_title: string; people: number }
const ENTRY = `SELECT e.*, su.name AS submitted_by, u.name AS space, s.title AS space_title, p.title AS problem_title, (SELECT COUNT(*) FROM org_members m WHERE m.org_id = e.org_id AND m.state = 'active') AS people
  FROM contest_entries e JOIN spaces s ON s.org_id = e.org_id JOIN users u ON u.id = e.org_id JOIN problems p ON p.id = e.problem LEFT JOIN users su ON su.id = e.submitted_by`
export const entriesWhere = async (where: string, ...p: (string | number)[]) => (await all<Entry & { answers: string }>(`${ENTRY} WHERE ${where}`, ...p)).map((e): Entry => ({ ...e, people: Number(e.people), answers: e.sha ? JSON.parse(e.answers as unknown as string) as Answers : null }))
export const entryById = async (c: Pick<Contest, 'id'>, id: number) => (Number.isSafeInteger(id) ? (await entriesWhere('e.contest = ? AND e.id = ?', c.id, id))[0] : undefined)
export const entriesOf = (s: Pick<Space, 'org_id'>) => entriesWhere('e.org_id = ? ORDER BY e.id', s.org_id)
async function eligible(c: Contest, s: Space) {
  const people = await core.membersOf(await orgOf(s))
  if (people.length > c.team_max) fail(422, `这项比赛每队最多 ${c.team_max} 人，这个项目现在有 ${people.length} 人。`)
  if (c.campus_only) {
    const campus = await campusAmong(people.map(p => p.user_id)), out = people.filter(p => !campus.has(p.user_id))
    if (out.length) fail(422, `这项比赛只限校内成员，${out.map(p => `@${p.login}`).join('、')} 还没有校内身份。`)
  }
}
export async function enter(u: User, c: Contest, s: Space, problem: string) {
  if (s.kind !== 'project' || !await leads(u, s)) fail(403, '由项目负责人报名。')
  if (!isOpen(c, 'solve')) fail(422, '现在不在组队和交卷的时间里。')
  if (!(await problemsIn(c)).some(p => p.id === problem)) fail(422, '请从本次赛题里选一道。')
  await eligible(c, s)
  if ((await entriesWhere('e.contest = ? AND e.org_id = ?', c.id, s.org_id)).length) fail(409, '这个项目已经报名了。')
  await run('INSERT INTO contest_entries (contest, org_id, problem, created_by, created_at) VALUES (?, ?, ?, ?, ?)', c.id, s.org_id, problem, u.id, Date.now())
  await linkProblem(s, { id: problem })
}
const clean = (v: string, n = 6000) => v.trim().slice(0, n)
export async function submit(u: User, c: Contest, e: Entry, a: Answers, sha: string) {
  const s = (await spaceById(e.org_id))!, repo = await repoOf(s) ?? fail(422, '这个项目还没有仓库。')
  if (!await leads(u, s)) fail(403, '由项目负责人交卷。')
  if (!isOpen(c, 'solve')) fail(422, '交卷时间已过。')
  await eligible(c, s)
  if (clean(a.known).length < 10 || clean(a.evidence).length < 4) fail(422, '至少写清现在知道了什么、证据是什么。')
  const at = await g.resolve(repo.dir, sha) ?? fail(422, '找不到要交的版本。'), have = new Set((await filesAt(repo, at)).map(f => f.path)), gone = a.files.find(f => !have.has(f))
  if (gone) fail(422, `这个版本里没有文件「${gone}」。`)
  const answers: Answers = { known: clean(a.known), evidence: clean(a.evidence), reproduce: clean(a.reproduce), next: clean(a.next), credits: a.credits.slice(0, 40), files: [...new Set(a.files)].slice(0, 60) }
  await g.git(repo.dir, ['update-ref', `refs/entries/${e.id}`, at])
  await run('UPDATE contest_entries SET sha = ?, answers = ?, submitted_by = ?, submitted_at = ? WHERE id = ?', at, JSON.stringify(answers), u.id, Date.now(), e.id)
  // 换了一份卷子，之前的评语说的不是它
  await run('DELETE FROM contest_reviews WHERE entry_id = ?', e.id)
}
// 谁看得到交上来的内容：队伍自己、主办方、评审；公开以后所有人。
export const entrySeen = async (u: User | null | undefined, e: Entry) => !!e.public || (!!u && (!!await core.roleIn(u, e.org_id) || await reviews(u, e.contest) || core.isAdmin(u)))
export async function entryFile(e: Entry, path: string) {
  if (!e.sha || !e.answers?.files.includes(path)) return null
  const repo = await repoOf((await spaceById(e.org_id))!)
  return repo ? await g.blob(repo.dir, e.sha, path, 20_000_000) : null
}
export async function setPublic(u: User, e: Entry, on: boolean) {
  if (!await leads(u, e)) fail(403, '由项目负责人决定是否公开。')
  await run('UPDATE contest_entries SET public = ? WHERE id = ?', on ? 1 : 0, e.id)
}
export async function leave(u: User, e: Entry) {
  if (!await leads(u, e)) fail(403, '由项目负责人退出。')
  if (e.submitted_at) fail(422, '已经交过卷，不能退出。')
  await run('DELETE FROM contest_entries WHERE id = ?', e.id)
}

// ---- 评审：科学进展和人机协作创新分开打分，不合成一个数 ------------------------------------
export const SIDES = { science: '科学进展', method: '人机协作创新' } as const
export type Review = { reviewer: string; kind: keyof typeof SIDES; score: number; body: string; created_at: number }
export const reviewsOf = (e: Pick<Entry, 'id'>) => all<Review>('SELECT r.kind, r.score, r.body, r.created_at, u.name AS reviewer FROM contest_reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.entry_id = ? ORDER BY r.created_at', e.id)
export async function review(u: User, c: Contest, e: Entry, kind: string, score: number, body: string) {
  if (!await reviews(u, c.id)) fail(403, '只有本次比赛的评审能评。')
  if (!e.sha) fail(422, '这支队伍还没有交卷。')
  if (await core.roleIn(u, e.org_id)) fail(403, '不能评自己所在的队伍。')
  if (!(kind in SIDES) || !Number.isInteger(score) || score < 1 || score > 5) fail(422, '请给 1 到 5 分。')
  if (clean(body).length < 4) fail(422, '写清理由。')
  await run('INSERT INTO contest_reviews (entry_id, reviewer_id, kind, score, body, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (entry_id, reviewer_id, kind) DO UPDATE SET score = excluded.score, body = excluded.body, created_at = excluded.created_at', e.id, u.id, kind, score, clean(body), Date.now())
}
export async function award(u: User, c: Contest, e: Entry, text: string) {
  if (!await organises(u, c.id)) fail(403, '只有主办方能公布结果。')
  const said = clean(text, 60)
  await run('UPDATE contest_entries SET award = ? WHERE id = ?', said, e.id)
  if (said && said !== e.award) await tell((await all<{ id: number }>("SELECT user_id AS id FROM org_members WHERE org_id = ? AND state = 'active'", e.org_id)).map(x => Number(x.id)), u, `公布了「${c.title}」的结果，「${e.space_title}」：${said}`, `/activities/${c.id}?tab=results`)
}

