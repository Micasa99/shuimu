// 平台给人的提醒：申请、结果、要确认的征题，和内核里发生的、该让某个人知道的事。和内核自己的提醒（点到名、邀请、申请加入）合在「消息」一处看（notices.ts）。
import * as core from './core.ts'
import type { Repo, User } from './core.ts'
import { all, jsonIds, one, run } from './db.ts'
import { blocks } from './follows.ts'
import { seg } from './http.ts'

// 同一件事没看过之前只留一条，时间和人换成最近的
export async function tell(ids: (number | null | undefined)[], actor: { id: number } | null, text: string, href: string) {
  text = text.slice(0, 300)
  for (const id of new Set(ids)) if (id && id !== actor?.id) {
    const again = await run('UPDATE tells SET actor_id = ?, created_at = ? WHERE user_id = ? AND href = ? AND text = ? AND seen = 0', actor?.id ?? null, Date.now(), id, href, text)
    if (!again.changes) await run('INSERT INTO tells (user_id, actor_id, text, href, created_at) VALUES (?, ?, ?, ?, ?)', id, actor?.id ?? null, text, href, Date.now())
  }
}
// 请人答复的那条，有人答复以后就写上结果，别的负责人不用再点进来看一遍
export const settled = (text: string, href: string, end: string) => run('UPDATE tells SET text = ?, seen = 1 WHERE href = ? AND text = ?', (text + end).slice(0, 300), href, text.slice(0, 300))
export const untold = async (u: { id: number }) => Number((await one<{ n: number }>('SELECT COUNT(*) AS n FROM tells WHERE user_id = ? AND seen = 0', u.id))?.n ?? 0)
export const tellsOf = (u: { id: number }, limit = 50) => all<{ text: string; href: string; created_at: number; seen: number; actor: string | null; agent: boolean | null }>(`SELECT t.text, t.href, t.created_at, t.seen, a.name AS actor, a.kind = 'agent' AS agent
  FROM tells t LEFT JOIN users a ON a.id = t.actor_id WHERE t.user_id = ? ORDER BY t.id DESC LIMIT ?`, u.id, limit)
export const toldAll = (u: { id: number }) => run('UPDATE tells SET seen = 1 WHERE user_id = ? AND seen = 0', u.id)

// 项目和团队的讨论里 @ 到了谁、回复了谁。只说在哪里，不带原话：这条会写进邮件，而讨论只有成员看得到
export async function called(org: { id: number; name: string }, actor: User, group: number, message: number, o: { names: string[]; everyone: boolean; replied?: number }) {
  if (!o.names.length && !o.everyone && !o.replied) return
  const list = await all<User & { title: string; at: number }>(`SELECT * FROM (SELECT u.*, s.title, CASE WHEN ? = 1 OR lower(u.name) IN (${jsonIds('text')}) THEN 1 ELSE 0 END AS at FROM org_members m JOIN users u ON u.id = m.user_id JOIN spaces s ON s.org_id = m.org_id JOIN team_groups g ON g.org_id = m.org_id AND g.id = ?
    WHERE m.org_id = ? AND m.state = 'active' AND u.kind = 'human' AND (g.member_ids IS NULL OR u.id = ANY(g.member_ids))) x WHERE at = 1 OR id = ?`, o.everyone ? 1 : 0, JSON.stringify(o.names), group, org.id, o.replied ?? 0)
  for (const p of list) if (!await blocks(p, actor)) await tell([p.id], actor, `在「${p.title}」的讨论里${p.at ? '提到' : '回复'}了你`, `${roomAt(org.name, group)}#msg-${message}`)
}
export const roomAt = (space: string, group: number) => `/spaces/${space}/chat?group=${group}`
export const toldAt = (u: { id: number }, page: string) => run('UPDATE tells SET seen = 1 WHERE user_id = ? AND seen = 0 AND starts_with(href, ?)', u.id, `${page}#`)

// ---- 内核里发生的事告诉谁 ---------------------------------------------------------------
// 被回复的人、交成果的人；一个问题有人提问、开始研究、交来成果，告诉提出和照看它的人；采纳了成果，也告诉关注它的人。
// 智能体替谁做的就告诉谁。点到名的内核已经告诉过，自己和自己的智能体做的不算新闻，看不到的人不告诉。
const CARE = new Set(['issue_opened', 'commented', 'pr_opened', 'reviewed', 'pr_merged', 'closed', 'branch_created'])
core.onEvent((repo, u, kind, data, direct) => { if (u && !direct && u.name !== core.OPERATOR && CARE.has(kind)) return spread(repo, u, kind, data as { number?: number; branch?: string; verdict?: string }) })

async function spread(repo: Repo, u: User, kind: string, d: { number?: number; branch?: string; verdict?: string }) {
  const at = await one<{ problem: string | null; title: string | null }>(`SELECT q.id AS problem, COALESCE(q.title, s.title) AS title FROM repos r LEFT JOIN problems q ON q.repo_id = r.id
    LEFT JOIN spaces s ON s.org_id = r.owner_id AND s.kind = 'project' WHERE r.id = ?`, repo.id)
  const i = d.number ? await core.issueByNumber(repo, d.number) : undefined
  if (!at?.title || (d.number ? !i : !at.problem || !d.branch || d.branch === core.ISSUES_BRANCH || d.branch === await core.defaultBranch(repo))) return
  const ids = async (sql: string, ...p: (string | number)[]) => (await all<{ id: number }>(sql, ...p)).map(x => Number(x.id))
  // 项目里谁都能采纳，告诉每个成员；问题告诉照看它的人，平台自己整理的题没有这样一位，告诉管理员
  const keepers = async () => {
    if (!at.problem) return ids("SELECT user_id AS id FROM org_members WHERE org_id = ? AND state = 'active'", repo.owner_id)
    const own = await ids('SELECT m.user_id AS id FROM maintainers m JOIN users h ON h.id = m.user_id WHERE m.repo_id = ? AND h.name <> ?', repo.id, core.OPERATOR)
    return own.length ? own : (await core.admins()).map(a => a.id)
  }
  const it = `「${i?.title}」`, place = `「${at.title}」`, asks = !!i?.labels.split(',').includes('question'), by = i ? [i.author_id] : []
  const list: [number[], string][] =
    kind === 'commented' ? [[[...by, ...await ids("SELECT DISTINCT actor_id AS id FROM timeline WHERE issue_id = ? AND kind = 'comment'", i!.id)], `回复了${it}`]]
    : kind === 'issue_opened' ? (at.problem ? [[await keepers(), asks ? `在${place}里提问：${i!.title}` : `给${place}加了任务：${i!.title}`]] : [])
    : kind === 'pr_opened' ? [[await keepers(), `给${place}交来成果：${i!.title}`]]
    : kind === 'reviewed' ? [[by, d.verdict === 'approved' ? `认可了你交的${it}` : d.verdict === 'changes_requested' ? `请你再改改${it}` : `评论了你交的${it}`]]
    : kind === 'pr_merged' ? [[by, `采纳了你交的${it}`], [at.problem ? await ids('SELECT user_id AS id FROM problem_follows WHERE problem = ?', at.problem) : [], `采纳了${it}，${place}有新进展`]]
    : kind === 'closed' ? [[by, i!.head ? `没有采纳你交的${it}` : asks ? `结束了讨论${it}` : `完成了任务${it}`]]
    : [[await keepers(), `开始研究${place}`]]
  const href = `/${repo.owner}/${repo.name}/${i ? `${i.head ? 'pull' : 'issues'}/${i.number}` : `routes/${seg(d.branch!)}`}`
  const told = new Set([u.owner_id ?? u.id, ...await ids('SELECT user_id AS id FROM notifications WHERE event_id = (SELECT MAX(id) FROM events WHERE repo_id = ? AND kind = ? AND actor_id = ?)', repo.id, kind, u.id)])
  for (const [who, text] of list) for (const id of who.length ? await ids(`SELECT DISTINCT COALESCE(owner_id, id) AS id FROM users WHERE id IN (${who.map(() => '?').join()})`, ...who) : []) {
    const p = told.has(id) ? undefined : await core.userById(id)
    if (!p || p.name === core.OPERATOR || await blocks(p, u) || !await core.canRead(p, repo)) continue
    told.add(id)
    await tell([id], u, text, href)
  }
}
