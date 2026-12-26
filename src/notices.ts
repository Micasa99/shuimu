// 收件箱里的「消息」：内核的提醒（点到名、邀请、申请加入），平台的提醒（tells.ts），谁关注了我。合成一条线，最新的在前。
import * as core from './core.ts'
import type { User } from './core.ts'
import { all } from './db.ts'
import { followersOf, heard, markFollowsSeen, unreadFollows, unreadHeard } from './follows.ts'
import { seg } from './http.ts'
import { tellsOf, toldAll, untold } from './tells.ts'

export const unseenOf = async (u: User) => (await Promise.all([unreadHeard(u), unreadFollows(u), untold(u)])).reduce((a, b) => a + b, 0)

export type Happened = { at: number; who: string | null; agent: boolean; text: string; place: string; href: string; fresh: boolean }
type Data = { number?: number; title?: string; path?: string; sha?: string; branch?: string; login?: string; name?: string; job?: number; verdict?: string; said?: string; on?: string }
// 内核的提醒只送给被点到名、被邀请、要放行的人，话也对着这个人说
const SAYS: Record<string, (d: Data) => string> = {
  issue_opened: d => `在「${d.title}」里提到了你`, pr_opened: d => `在成果「${d.title}」里提到了你`, commented: d => `在「${d.title}」下面提到了你`, reviewed: d => `评审「${d.title}」时提到了你`,
  edited: d => `改了「${d.title}」，里面提到了你`, comment_edited: d => `改了「${d.title}」下面的一条回复，里面提到了你`, mentioned: d => `在「${d.path}」里提到了你`,
  writer_added: d => `请你一起写路线「${d.branch}」`, assigned: d => `把任务「${d.title}」交给了你`, pr_accepted: d => `采纳了你交的「${d.title}」`, job_submitted: d => `想运行「${d.name}」，等你放行`,
  member_invited: () => '邀请你加入', join_requested: () => '申请加入', member_added: () => '把你加进来了', wait_held: d => `你等的事有了结果：${d.said}`,
}
// mark：看到了，从现在起算已读
export async function happened(u: User, mark: boolean): Promise<{ fresh: number; rows: Happened[] }> {
  const list = await heard(u, await core.recentNotices(u, Math.max(50, await core.unread(u)))), until = Date.now(), seen = (await core.userById(u.id))?.seen_notification ?? u.seen_notification
  const repos = [...new Set(list.map(n => n.repo_id))], titles = new Map((repos.length ? await all<{ id: number; title: string | null }>(`SELECT r.id, COALESCE(q.title, s.title) AS title FROM repos r LEFT JOIN problems q ON q.repo_id = r.id
    LEFT JOIN spaces s ON s.org_id = r.owner_id WHERE r.id IN (${repos.map(() => '?').join()})`, ...repos) : []).map(r => [Number(r.id), r.title]))
  const rows: Happened[] = list.map(n => {
    const d = JSON.parse(n.data) as Data, base = `/${n.owner}/${n.repo}`
    return { at: Number(n.created_at), who: n.actor, agent: !!n.actor_agent, fresh: n.nid > seen, text: SAYS[n.kind]?.(d) ?? '有新进展', place: titles.get(Number(n.repo_id)) ?? n.owner,
      // 组织和项目自己的事记在它的主仓库上，去它的主页；其余去那个任务、成果、检验或文件
      href: n.kind.startsWith('member_') || n.kind === 'join_requested' ? `/${n.owner}${n.kind === 'join_requested' ? '?tab=people' : ''}` : d.number ? `${base}/${n.kind.startsWith('pr_') || n.kind === 'reviewed' ? 'pull' : 'issues'}/${d.number}` : d.job ? `${base}/jobs/${d.job}`
        : d.path && (d.sha || d.branch) ? `${base}/blob/${d.sha ?? seg(d.branch!)}/${seg(d.path)}` : d.branch ? `${base}/routes/${seg(d.branch)}` : base }
  })
  for (const p of await followersOf(u, { limit: 50 })) rows.push({ at: Number(p.followed_at), who: p.name, agent: p.kind === 'agent', fresh: !p.seen, text: '关注了你', place: '', href: `/${p.name}` })
  for (const x of await tellsOf(u, 100)) rows.push({ at: Number(x.created_at), who: x.actor, agent: !!x.agent, fresh: !x.seen, text: x.text, place: '', href: x.href })
  const fresh = await unseenOf(u)
  if (mark) { await toldAll(u); await markFollowsSeen(u, until); await core.markSeenUntil(u, until) }
  return { fresh, rows: rows.sort((a, b) => b.at - a.at) }
}
