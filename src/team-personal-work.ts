// Resolve evidence against the same team, calendar and authenticated pushers as the workspace.
// Never accept a repository directory, revision expression or command from a question.
import { clip, labelsOf, listRepos, userById, type Repo, type User } from './core.ts'
import { all, jsonIds, one } from './db.ts'
import { branches, git, text } from './git.ts'
import { inLang, t } from './lang.ts'
import { dueDate, validDay } from './milestone.ts'
import { words } from './research-next.ts'
import { WORKING_WINDOW } from './shifts.ts'
import { commitsOf, teamActivity } from './team-activity.ts'
import { mentionedNames } from './team-chat.ts'
import { sessionText } from './team-session-platform.ts'
import { matchTeamMemory, projectMemory } from './team-memory.ts'

const day = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10)
const status = /(?:在|最近|今天|现在|这会儿|此刻|正)(?:正?在)?(?:忙|干|做)(?:什么|啥|嘛)|(?:^|你|我)(?:忙|干|做)(?:什么|啥|嘛)|(?:忙|干|做)(?:了|过)(?:什么|啥|哪些)|任务|进展|进度|在忙|忙吗|工作|安排|计划|日历|日程|里程碑|截止|\b(?:doing|did|done|up to|working on|worked on|progress|tasks?|updates?|plans?|calendar|schedule|milestones?|due)\b/i
export const workQuestion = (question: string) => status.test(question.normalize('NFKC'))
  || /提交|代码|仓库|分支|文件|文档|合并|评审|记忆|经验|昨天|今天|明天|#\d+|\.\w+|\b(?:git|commits?|branches|branch|pull|pr|issue|files?|today|yesterday|tomorrow)\b/i.test(question)

type Commit = Awaited<ReturnType<typeof commitsOf>>[number]
type Fact = { at: number; body: string; rank: number }
const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
const dateIn = (q: string, now: number) => {
  const explicit = q.match(/\d{4}-\d\d-\d\d/)?.[0]
  if (explicit && validDay(explicit)) return explicit
  return day(now + (/昨天|昨日|yesterday/i.test(q) ? -86400000 : /明天|明日|tomorrow/i.test(q) ? 86400000 : 0))
}

// Choose a reachable commit first. A missing or ambiguous prefix never falls through to HEAD.
async function fileEvidence(repo: Repo, commits: Commit[], q: string, prefix?: string) {
  if (!/文件|文档|代码|\.\w+|\b(?:files?|code|readme)\b/i.test(q)) return []
  const target = prefix ? commits.filter(c => c.sha.startsWith(prefix)) : []
  const branch = !prefix && (await branches(repo.dir)).find(b => q.split(/[\s`"'，。？]+/).includes(b.name) && commits.some(c => c.sha === b.sha))
  const sha = prefix ? target.length === 1 ? target[0].sha : null : branch ? branch.sha : repo.head_sha
  if (!sha) return []
  const paths = (await git(repo.dir, ['ls-tree', '-rz', '--name-only', sha])).split('\0')
    .filter(p => p && !/(?:^|\/)\.|(?:^|\/)(?:credentials|secrets?|id_rsa)(?:\.|$)|\.(?:key|pem|p12)$|\p{Cc}/iu.test(p))
  const named = paths.filter(p => q.includes(p))
  const matches = named.length ? named : paths.filter(p => q.includes(p.split('/').at(-1)!))
  const result: Fact[] = []
  for (const path of matches.slice(0, 3)) {
    const body = await text(repo.dir, sha, path, 256000)
    if (!body || body.includes('\0')) continue
    const terms = words(q.replace(path, ''))
    const start = Math.max(0, body.split('\n').findIndex(line => [...terms].some(w => line.toLowerCase().includes(w))) - 3)
    result.push({ at: 0, rank: 12, body: repo.name + ' ' + sha.slice(0, 8) + ' ' + path + '\n' + clip(body.split('\n').slice(start).join('\n'), 2400) })
  }
  if (!matches.length && !/\.\w+/.test(q)) result.push({ at: 0, rank: 4, body: repo.name + ' ' + sha.slice(0, 8) + ' files ' + clip(paths.join(', '), 1200) })
  return result
}

const hhmm = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(11, 16)
const RECENT = 2 * 3600_000

// What the owner's agents are doing right now, as their running sessions show it. A teammate's question stands on what
// the team already sees of a session: which client, in which state and since when, the task it named, its title and
// branch where it sits in a group open to the space, and what it reported. What was said inside a session is its
// owner's alone (team-agent-map.ts serves it to nobody else): it is added only when the owner asks (`own`).
async function liveFacts(org: User, mine: Map<number, string>, ownerId: number, now: number, own: boolean) {
  const agents = [...mine.keys()].filter(id => id !== ownerId)
  if (!agents.length) return { sessions: [] as Fact[], reports: [] as Fact[], said: [] as Fact[] }
  const ids = JSON.stringify(agents), name = (id: number) => mine.get(id)!
  const [running, mapped, notes] = await Promise.all([
    all<{ user_id: number; client: string; state: string; task: string | null; started_at: number; at: number }>(
      `SELECT user_id, client, state, task, started_at, at FROM agent_sessions
        WHERE user_id IN (${jsonIds()}) AND state IN ('working', 'waiting') AND at > ? ORDER BY at DESC LIMIT 6`, ids, now - WORKING_WINDOW),
    all<{ id: number; agent_id: number; client: string; label: string; branch: string | null; state: string; last_active_at: number; group_name: string }>(
      `SELECT s.id, s.agent_id, s.client, s.label, s.branch, s.state, s.last_active_at, g.name AS group_name FROM team_agent_sessions s
        JOIN team_groups g ON g.id = s.group_id AND g.org_id = s.org_id AND g.member_ids IS NULL
        WHERE s.org_id = ? AND s.agent_id IN (${jsonIds()}) AND s.last_active_at > ? ORDER BY s.last_active_at DESC LIMIT 4`, org.id, ids, now - RECENT),
    all<{ user_id: number; text: string; created_at: number; issue: number; repo: string; files: string | string[] | null }>(
      `SELECT n.user_id, left(n.text, 600) AS text, n.created_at, n.issue, r.name AS repo, d.files::text AS files FROM task_notes n
        JOIN repos r ON r.id = n.repo_id AND r.owner_id = ? LEFT JOIN task_note_details d ON d.note_id = n.id
        WHERE n.user_id IN (${jsonIds()}) AND n.created_at > ? ORDER BY n.id DESC LIMIT 5`, org.id, ids, now - 24 * 3600_000),
  ])
  const sessions: Fact[] = [
    ...running.map(s => ({ at: s.at, rank: 20, body: ['running session', name(s.user_id), s.client || 'a client', s.state + ' since ' + hhmm(s.started_at),
      s.task?.startsWith(org.name + '/') ? 'task ' + s.task : '', 'last heard ' + hhmm(s.at)].filter(Boolean).join(' · ') })),
    ...mapped.map(s => ({ at: s.last_active_at, rank: 19, body: ['session in #' + s.group_name, name(s.agent_id), s.client, s.state,
      s.label ? 'titled "' + clean(s.label) + '"' : '', s.branch ? 'branch ' + s.branch : '', 'active ' + day(s.last_active_at) + ' ' + hhmm(s.last_active_at)].filter(Boolean).join(' · ') })),
  ]
  const reports: Fact[] = notes.map(n => {
    let files: string[] = []
    try { files = typeof n.files === 'string' ? JSON.parse(n.files) : n.files ?? [] } catch { /* a report without a file list */ }
    return { at: n.created_at, rank: 18, body: ['session report', day(n.created_at) + ' ' + hhmm(n.created_at), name(n.user_id), n.repo + ' #' + n.issue, clean(n.text),
      files.length ? 'files: ' + files.slice(0, 8).map(String).join(', ') : ''].filter(Boolean).join(' · ') }
  })
  const said: Fact[] = []
  if (own && mapped.length) {
    const lines = await all<{ kind: string; text: string; at: number }>(`SELECT kind, left(text, 400) AS text, at FROM team_session_events
      WHERE session_id = ? AND kind IN ('user', 'assistant') AND text <> '' ORDER BY seq DESC LIMIT 8`, mapped[0].id)
    for (const e of lines.reverse()) said.push({ at: e.at, rank: 17, body: ['in the session', day(e.at) + ' ' + hhmm(e.at),
      e.kind === 'user' ? 'you' : name(mapped[0].agent_id), clean(sessionText(e.kind, e.text))].join(' · ') })
  }
  return { sessions, reports, said }
}

export async function personalWork(org: User, agent: User, question: string, now: number, own = false) {
  const owner = (await userById(agent.owner_id!))!
  const display = (await one<{ display_name: string }>('SELECT display_name FROM profiles WHERE user_id = ?', owner.id))?.display_name
  const q = question.normalize('NFKC'), today = day(now), selected = dateIn(q, now)
  const prefix = q.match(/\b[a-f\d]{7,40}\b/i)?.[0].toLowerCase()
  const mine = new Map((await all<{ id: number; name: string }>(
    "SELECT id, name FROM users WHERE id = ? OR (kind = 'agent' AND owner_id = ?)", owner.id, owner.id)).map(u => [u.id, u.name]))
  const team = (await listRepos({ owner: org, viewer: agent, limit: -1 })).filter(r => r.name !== org.name)
  const named = team.filter(r => q.split(/[^\w.-]+/).includes(r.name))
  const projects = named.length ? named : team
  const facts: Fact[] = [], current: Fact[] = [], changes: Fact[] = [], calendar: Fact[] = [], requests: Fact[] = []
  const live = await liveFacts(org, mine, owner.id, now, own)
  const fromSessions = [...live.sessions, ...live.reports, ...live.said]
  const zh = /\p{Script=Han}/u.test(q)
  const language = zh ? 'zh' : 'en'
  const related = (s: string) => matchTeamMemory(q, s)
  const names = new Set(mine.values())
  const addressed = (s: string) => mentionedNames(s).includes(owner.name.toLowerCase())
    || !!display && display.length >= 2 && s.includes(display)
  const messages = await all<{ id: number; body: string; created_at: number; name: string; decision: boolean }>(
    `SELECT m.id, left(m.body, 500) AS body, m.created_at, u.name, m.decision FROM team_messages m
      JOIN users u ON u.id = m.author_id JOIN team_groups g ON g.id = m.group_id
      WHERE g.org_id = ? AND g.member_ids IS NULL AND m.personal_owner_id IS NULL AND m.forwarded_from IS NULL
        AND (m.author_id = ? OR m.decision OR m.body ILIKE ?)
      ORDER BY m.id DESC LIMIT 50`, org.id, owner.id, '%@' + owner.name + '%')
  for (const m of messages) {
    if (/\/ai\b/i.test(m.body) || !related(m.body) && !(status.test(q) && (m.name === owner.name || addressed(m.body)))) continue
    facts.push({ rank: related(m.body) ? 7 : 4, at: m.created_at,
      body: [day(m.created_at), m.decision ? 'decision' : 'team chat', m.name, clean(m.body)].join(' · ') })
  }
  await inLang(language, () => Promise.all(projects.map(async repo => {
    const [issues, active, commits, activity, memory] = await Promise.all([
      all<{ number: number; title: string; body: string; state: string; head: string | null; author_id: number; labels: string; updated_at: number }>(
        `SELECT number, title, left(body, 1200) AS body, state, head, author_id, labels, updated_at FROM issues
          WHERE repo_id = ? AND NOT EXISTS (SELECT 1 FROM post_threads WHERE repo_id = issues.repo_id AND number = issues.number)
          AND (head IS NULL OR head NOT LIKE 'post/%') ORDER BY updated_at DESC`, repo.id),
      all<{ issue: number; user_id: number; renewed_at: number }>(
        "SELECT issue, user_id, renewed_at FROM claims WHERE repo_id = ? AND state IN ('live','pending') AND expires_at > ?", repo.id, now),
      commitsOf(repo), teamActivity(repo, selected), projectMemory(repo),
    ])
    const byNumber = new Map(issues.map(i => [i.number, i]))
    const issueLabel = (n: number) => repo.name + ' #' + n + ' ' + (byNumber.get(n)?.title ?? '')
    for (const c of active) {
      if (!mine.has(c.user_id) || byNumber.get(c.issue)?.state !== 'open') continue
      current.push({ rank: 8, at: c.renewed_at, body: t('{person} is assigned to {task}', { person: mine.get(c.user_id)!, task: issueLabel(c.issue) }) })
    }
    for (const i of issues) {
      const due = dueDate(i)
      if (due && labelsOf(i).includes('milestone')) calendar.push({ at: Date.parse(due), rank: due === selected ? 8 : 2,
        body: t('Team milestone due {date} · {task} ({state})', { date: due, task: issueLabel(i.number), state: i.state === 'closed' ? t('Closed') : t('Open') }) })
      if (i.head && i.state === 'open' && mine.has(i.author_id)) current.push({ rank: 7, at: i.updated_at,
        body: t('{person} has an open PR · {task}', { person: mine.get(i.author_id)!, task: issueLabel(i.number) }) })
      if (i.state === 'open' && !i.head && addressed(i.title + ' ' + i.body)) {
        const body = t('Open issue mentioning {person} · {task}', { person: display || owner.name, task: issueLabel(i.number) })
        requests.push({ at: i.updated_at, rank: 9, body })
        facts.push({ at: i.updated_at, rank: 9, body: body + ' · ' + clean(i.body) })
      } else if (q.match(/#\d+/g)?.includes('#' + i.number) || related(i.title))
        facts.push({ rank: 6, at: i.updated_at, body: issueLabel(i.number) + ' · ' + i.state + (i.head ? ' PR ' + i.head : '') + ' · ' + clean(i.body) })
    }
    for (const c of commits) {
      const author = c.user && mine.get(c.user)
      const exact = prefix && c.sha.startsWith(prefix)
      if (!author && !exact && !related(c.subject + ' ' + c.branch) && !/仓库|项目提交|\brepository\b/i.test(q)) continue
      const body = [day(c.at), author || 'team', repo.name, c.branch, c.sha.slice(0, 8), c.subject].filter(Boolean).join(' · ')
      const item = { at: c.at, body, rank: exact ? 12 : related(c.subject) ? 8 : day(c.at) === selected ? 6 : 3 }
      if (author) changes.push(item)
      else facts.push(item)
    }
    for (const e of activity.events) {
      if ((e.person?.owner ?? e.person?.login) !== owner.name || ['commit', 'usage', 'claim'].includes(e.kind)) continue
      facts.push({ at: e.at, rank: 6, body: [selected, e.person!.login, repo.name, e.kind, e.pull ? 'PR #' + e.pull : '',
        ...e.issues.map(n => issueLabel(n) + ' (' + byNumber.get(n)?.state + ')'), e.text].filter(Boolean).join(' · ') })
    }
    for (const m of memory) {
      const body = [repo.name, m.issue ? '#' + m.issue : '', m.by, m.kind, day(m.at), m.text, m.next].filter(Boolean).join(' · ')
      const match = related(body)
      if (match || m.by && names.has(m.by)) facts.push({ at: m.at, body: clip(body, 600), rank: match ? 8 : 5 })
    }
    facts.push(...await fileEvidence(repo, commits, q, prefix))
  })))
  const recentFirst = (a: Fact, b: Fact) => b.at - a.at || a.body.localeCompare(b.body)
  // Only a general status check can use the deterministic reply if the model is unavailable.
  const fallback = inLang(language, () => {
    if (q.length > 100 || !/^(?:(?:你好[, ]*)?你?(?:的|今天|最近|现在|这会儿|此刻|在|正|有){0,5}(?:忙|干|做|任务|工作|进度|进展|安排|计划)(?:是|有)?(?:什么|啥|嘛|哪些|怎么样|如何)?[呀啊呢吗]?|what(?: are you|['’]re you) (?:doing|up to|working on)(?: today| right now)?|what(?: are|['’]s) your tasks?(?: today)?)[?!。 ]*$/i.test(q)) return ''
    const active = [...live.sessions.slice(0, 2), ...current.sort(recentFirst).slice(0, 3)].map(c => c.body)
    const request = requests.sort(recentFirst)[0]
    if (request) active.push(request.body)
    const latest = changes.sort(recentFirst)[0]
    const due = calendar.find(c => c.rank === 8)
    if (!active.length && !latest && !due) return ''
    if (!active.length) active.push(t('No active assignment for {name} is recorded in this team.', { name: display || owner.name }))
    if (latest) active.push(t('Latest Git update · {change}', { change: latest.body }))
    if (due) active.push(due.body)
    return clip(active.map(clean).join('\n'), 800)
  })
  // what the running sessions show comes first (ranks 17 to 20): `live` says how many of the records that is
  const records = [...fromSessions, ...facts, ...current, ...calendar, ...changes].sort((a, b) => b.rank - a.rank || recentFirst(a, b))
    .slice(0, 32).map(f => clip(f.body, 2400))
  // What happened, newest first, each with its time: what the owner's own question about a stretch of days is answered from.
  const seen = new Set<string>()
  const timeline = [...fromSessions, ...changes, ...current, ...facts].filter(f => f.at <= now && !seen.has(f.body) && !!seen.add(f.body)).sort(recentFirst)
    .map(f => ({ at: f.at, body: clip(f.body, 240) }))
  return { owner: owner.name, display, agents: [...names].filter(n => n !== owner.name), today, selected, records, fallback, timeline, live: Math.min(32, fromSessions.length) }
}
