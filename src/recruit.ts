// 招募：项目招人、比赛组队、找导师和合作、求验证或数据、展示能力。在广场里浏览，也能从一条聊天消息发起。
import * as core from './core.ts'
import { fail, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { isCampus, shownNames, who } from './people.ts'
import { ago, html } from './render.ts'
import { leads, spaceByName } from './spaces.ts'
import { tell } from './tells.ts'

export const KINDS = { project: '项目招募', contest: '比赛组队', mentor: '找导师与合作', verify: '求验证或数据', skill: '能力展示' } as const
export type Kind = keyof typeof KINDS
export type Recruit = { id: number; author_id: number; author: string; kind: Kind; title: string; body: string; wants: string; org_id: number | null; space: string | null; space_title: string | null
  problem: string | null; problem_title: string | null; cover: string | null; contest: string | null; contest_title: string | null; message_id: number | null; state: 'open' | 'closed'; created_at: number; updated_at: number; applied: number }
const COLS = `SELECT r.*, a.name AS author, u.name AS space, s.title AS space_title, p.title AS problem_title, p.cover, c.title AS contest_title,
    (SELECT COUNT(*) FROM recruit_applications x WHERE x.recruit_id = r.id AND x.state <> 'withdrawn') AS applied
  FROM recruits r JOIN users a ON a.id = r.author_id LEFT JOIN users u ON u.id = r.org_id LEFT JOIN spaces s ON s.org_id = r.org_id LEFT JOIN problems p ON p.id = r.problem LEFT JOIN contests c ON c.id = r.contest`
export const recruitsWhere = async (where: string, ...p: (string | number)[]) => (await all<Recruit>(`${COLS} WHERE ${where}`, ...p)).map(r => ({ ...r, applied: Number(r.applied) }))
export const recruitById = async (id: number) => (Number.isSafeInteger(id) ? (await recruitsWhere('r.id = ?', id))[0] : undefined)
export const wantsOf = (r: Pick<Recruit, 'wants'>) => r.wants.split(/[,，、]/).map(x => x.trim()).filter(Boolean)

export async function recruitRows(list: Recruit[]) {
  const shown = await shownNames(list.map(r => r.author))
  return list.map(r => html`<article class="row top"><div class="grow"><p class="metas"><span class="tag brand">${KINDS[r.kind]}</span>${r.state === 'closed' ? html`<span class="tag">已结束</span>` : ''}${r.space_title ? html`<span>${r.space_title}</span>` : ''}${r.contest_title ? html`<span>${r.contest_title}</span>` : ''}</p>
    <a class="t" href="/recruits/${r.id}">${r.title}</a><p class="clip2 sub">${r.body.replace(/[#*`>\[\]]/g, '')}</p>
    <p class="metas" style="margin-top:4px">${who(r.author, shown, 20)}${wantsOf(r).length ? html`<span>需要 ${wantsOf(r).slice(0, 4).join('、')}</span>` : ''}${r.applied ? html`<span>${r.applied} 人申请</span>` : ''}</p></div><span class="end">${ago(r.created_at)}</span></article>`)
}

export type Draft = { kind: string; title: string; body: string; wants?: string; space?: string; problem?: string; contest?: string; message?: number }
export async function createRecruit(u: User, d: Draft) {
  if (!await isCampus(u) && !d.space) fail(403, '个人发布招募需要校内身份；校外合作者可以由所在项目的负责人发布。')
  if (!(d.kind in KINDS)) fail(422, '请选择招募的类型。')
  const title = d.title.trim().slice(0, 80), body = d.body.trim().slice(0, 8000)
  if (title.length < 4 || body.length < 10) fail(422, '写清标题，并用一两句话说明要做什么、需要什么样的人。')
  // 替团队或项目招人：通过申请就会加进去，所以只有负责人能发
  const s = d.space ? await spaceByName(d.space) : undefined
  if (d.space && (!s || !await leads(u, s))) fail(403, '只有团队或项目的负责人能替它招募。')
  const problem = d.problem && await one('SELECT 1 FROM problems WHERE id = ?', d.problem) ? d.problem : null
  const contest = d.contest && await one('SELECT 1 FROM contests WHERE id = ?', d.contest) ? d.contest : null
  const now = Date.now()
  return Number((await one<{ id: number }>('INSERT INTO recruits (author_id, kind, title, body, wants, org_id, problem, contest, message_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
    u.id, d.kind, title, body, (d.wants ?? '').trim().slice(0, 200), s?.org_id ?? null, problem, contest, d.message ?? null, now, now))!.id)
}
export const runs = async (u: User | null | undefined, r: Recruit) => !!u && u.kind === 'human' && (u.id === r.author_id || (!!r.org_id && await leads(u, { org_id: r.org_id })) || core.isAdmin(u))
export async function closeRecruit(u: User, r: Recruit, open = false) {
  if (!await runs(u, r)) fail(403, '只有发布的人能结束招募。')
  await run('UPDATE recruits SET state = ?, updated_at = ? WHERE id = ?', open ? 'open' : 'closed', Date.now(), r.id)
}

// ---- 申请 -------------------------------------------------------------------------
export type Application = { id: number; recruit_id: number; user_id: number; login: string; body: string; state: 'pending' | 'accepted' | 'declined' | 'withdrawn'; created_at: number; decided_at: number | null }
export const applicationsTo = (r: Pick<Recruit, 'id'>) => all<Application>(`SELECT x.*, u.name AS login FROM recruit_applications x JOIN users u ON u.id = x.user_id WHERE x.recruit_id = ? AND x.state <> 'withdrawn' ORDER BY x.state = 'pending' DESC, x.id`, r.id)
export const myApplication = (u: User, r: Pick<Recruit, 'id'>) => one<Application>('SELECT x.*, u.name AS login FROM recruit_applications x JOIN users u ON u.id = x.user_id WHERE x.recruit_id = ? AND x.user_id = ?', r.id, u.id)
export async function apply(u: User, r: Recruit, text: string) {
  const body = text.trim().slice(0, 2000)
  if (r.state !== 'open') fail(422, '这条招募已经结束。')
  if (u.id === r.author_id) fail(422, '这是你自己发布的招募。')
  if (body.length < 4) fail(422, '简单介绍一下自己，和想做哪部分。')
  if (r.org_id && await core.roleIn(u, r.org_id)) fail(422, '你已经在这个项目里了。')
  const old = await myApplication(u, r)
  if (old?.state === 'accepted') fail(422, '申请已经通过。')
  await run(`INSERT INTO recruit_applications (recruit_id, user_id, body, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (recruit_id, user_id) DO UPDATE SET body = excluded.body, state = 'pending', created_at = excluded.created_at, decided_at = NULL, decided_by = NULL`, r.id, u.id, body, Date.now())
  await tell([r.author_id], u, `申请了「${r.title}」`, `/recruits/${r.id}`)
}
export const withdrawApplication = (u: User, r: Recruit) => run("UPDATE recruit_applications SET state = 'withdrawn' WHERE recruit_id = ? AND user_id = ? AND state = 'pending'", r.id, u.id)
// 通过申请：替团队或项目招的，直接成为成员（申请本身就是同意加入）；其余的两个人自己联系。
export async function decide(u: User, r: Recruit, id: number, yes: boolean) {
  if (!await runs(u, r)) fail(403, '只有发布的人能处理申请。')
  const x = await one<Application>("SELECT x.*, u.name AS login FROM recruit_applications x JOIN users u ON u.id = x.user_id WHERE x.id = ? AND x.recruit_id = ? AND x.state = 'pending'", id, r.id) ?? fail(409, '这条申请已经处理过了。')
  await transaction(async () => {
    await run('UPDATE recruit_applications SET state = ?, decided_by = ?, decided_at = ? WHERE id = ?', yes ? 'accepted' : 'declined', u.id, Date.now(), x.id)
    if (yes && r.org_id) {
      const org = (await core.userById(r.org_id))!, p = (await core.userById(x.user_id))!
      if (!await core.membership(org, p)) await run("INSERT INTO org_members (org_id, user_id, role, state, note, by_id, at) VALUES (?, ?, 'member', 'asked', '', ?, ?)", org.id, p.id, p.id, Date.now())
      await core.setMembership(u, org, p.name, 'member')
    }
  })
  await tell([x.user_id], u, yes ? `通过了你对「${r.title}」的申请` : `没有通过你对「${r.title}」的申请`, yes && r.space ? `/${r.space}` : `/recruits/${r.id}`)
}
// 有多少申请在等我处理
export const waitingOnMe = (u: User) => all<{ id: number; title: string; n: number }>(`SELECT r.id, r.title, COUNT(*) AS n FROM recruits r JOIN recruit_applications x ON x.recruit_id = r.id AND x.state = 'pending'
  WHERE r.author_id = ? OR r.org_id IN (SELECT org_id FROM org_members WHERE user_id = ? AND role = 'admin' AND state = 'active') GROUP BY r.id, r.title ORDER BY r.id DESC`, u.id, u.id)
