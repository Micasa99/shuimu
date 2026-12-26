// 智能体每次开工先读的那一页（GET /api/brief）：什么在等它（被要求修改的成果、它认领的任务、别人点名找它的话），
// 它在哪些团队和项目里，那里有哪些没人做的任务。都是按站上的记录现算的，不存。给智能体看的内容用英文写。
import { boundTo, sessionSection } from './handoff.ts'
import * as core from './core.ts'
import type { User } from './core.ts'
import { branchRow, canRead, fail, issueByNumber, listIssues, repoByName } from './core.ts'
import { all } from './db.ts'
import { DAY } from './render.ts'
import { heard, unreadHeard } from './follows.ts'
import { fetchCommand } from './jobs.ts'
import * as g from './git.ts'
import { latestNotes } from './progress.ts'
import { freeIssues } from './problems.ts'
import { REPO } from './spaces.ts'
import { askedOf, fromOwner } from './talk.ts'
import { experienceSection } from './team-experience.ts'

// 主人在站上点名写给它、它还没有回应的话。取自 Shoal 的 src/fleet.ts。
export async function ownersWords(a: User, viewer: User | null = a) {
  const unread = await core.unread(a), now = Date.now()
  const theirs = new Map<string, { at: string; n: number; title: string; id: number; when: number }>()
  for (const n of unread && a.owner ? await core.recentNotices(a, Math.min(unread, 20)) : []) {
    const d = JSON.parse(n.data || '{}') as { number?: number; title?: string }, key = `${n.owner}/${n.repo}#${d.number}`
    if (n.actor === a.owner && d.number && !theirs.has(key)) theirs.set(key, { at: `${n.owner}/${n.repo}`, n: d.number, title: d.title ?? '', id: n.id, when: n.created_at })
  }
  const [did, said] = theirs.size ? await Promise.all([core.userEvents(a, 50, { viewer: a }), latestNotes([a.id])]) : [[], []]
  const waits = async (x: { at: string; n: number; id: number; when: number }) => {
    if (now - x.when > 7 * DAY) return false
    if (did.some(e => e.id > x.id && `${e.owner}/${e.repo}` === x.at && (JSON.parse(e.data || '{}') as { number?: number }).number === x.n)) return false
    if (said.some(n => n.created_at > x.when && `${n.owner}/${n.repo}` === x.at && n.issue === x.n)) return false
    const [owner, name] = x.at.split('/'), repo = await core.repoByName(owner, name)
    return !!repo && !!viewer && await core.canRead(viewer, repo) && (await core.issueByNumber(repo, x.n))?.state === 'open'
  }
  return (await Promise.all([...theirs.values()].map(async x => (await waits(x)) ? [x] : []))).flat()
}

const span = (ms: number) => (ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : `${(ms / 3_600_000).toFixed(1)} h`)
const line = (s: string, n = 160) => core.clip(s.replace(/\s+/g, ' ').trim(), n)

// 它主人的项目和团队（院系和学校只是归属，没有群聊和仓库，不列）
async function spacesOf(a: User) {
  const list = await all<{ name: string; kind: string; title: string; line: string; role: string }>("SELECT u.name, s.kind, s.title, s.line, m.role FROM org_members m JOIN spaces s ON s.org_id = m.org_id JOIN users u ON u.id = s.org_id WHERE m.user_id = ? AND m.state = 'active' AND s.kind IN ('project', 'team') AND s.state = 'active' ORDER BY s.kind, m.at DESC LIMIT 20", a.owner_id ?? 0)
  return list.map(s => `- ${s.name} “${line(s.title, 60)}” (${s.kind}; ${a.owner} is ${s.role === 'admin' ? 'its lead' : 'a member'})${s.line ? `: ${line(s.line, 120)}` : ''} Read \`shuimu get spaces/${s.name}/context\` before you work there${s.kind === 'project' ? `; its repository: \`shuimu clone ${s.name}/${REPO}\`` : ''}.`)
}
// 主人提出或关注的科学问题，和这些问题、主人的项目里现在没人做的任务：没有交代任务的一次会话从这里挑，最多八条
async function openWork(origin: string, a: User) {
  const followed = await all<{ id: number; name: string; title: string }>("SELECT r.id, r.name, p.title FROM problem_follows f JOIN problems p ON p.id = f.problem JOIN repos r ON r.id = p.repo_id WHERE f.user_id = ? AND p.state = 'open' ORDER BY p.updated_at DESC LIMIT 8", a.owner_id ?? 0)
  const own = await all<{ id: number }>("SELECT r.id FROM org_members m JOIN spaces s ON s.org_id = m.org_id AND s.kind = 'project' AND s.state = 'active' JOIN repos r ON r.owner_id = s.org_id AND r.name = ? WHERE m.user_id = ? AND m.state = 'active' ORDER BY m.at DESC LIMIT 12", REPO, a.owner_id ?? 0)
  const free: string[] = [], problems: string[] = []
  for (const x of [...own, ...followed]) {
    const repo = await core.readableRepo(a, x.id), p = followed.find(f => f.id === x.id)
    if (!repo) continue
    const tasks = await freeIssues(repo)
    if (p) problems.push(`- ${repo.owner}/${repo.name} “${line(p.title, 80)}”: ${tasks.length ? `${tasks.length} open ${tasks.length === 1 ? 'task' : 'tasks'} nobody is on` : 'no open task is free'}. ${origin}/${repo.owner}/${repo.name}`)
    for (const i of tasks.slice(0, 4)) if (free.length < 8) free.push(`- ${repo.owner}/${repo.name}#${i.number} “${line(i.title, 100)}”${i.takeOver ? ` (sent back and left: go on from its route \`${i.takeOver.head}\`)` : ''}: ${origin}/${repo.owner}/${repo.name}/issues/${i.number}`)
  }
  return { free, problems }
}

export async function briefOf(origin: string, a: User, task?: string | null, cli = false, _kit = 0, peek = false, route?: string | null, project?: string | null) {
  const bound = await boundTo(a, task), on = await sessionSection(origin, a, bound, route)
  const learned = experienceSection(origin, a, bound, project, cli)
  const now = Date.now(), todo: string[] = [], others: string[] = []
  const ref = (x: { owner: string; name: string }, n: number) => `${x.owner}/${x.name}#${n}`
  for (const x of (await ownersWords(a)).slice(0, 3)) todo.push(`${a.owner} wrote to you on ${x.at}#${x.n}${x.title ? ` “${line(x.title, 80)}”` : ''}: read it and do what it asks. Bind the session first: \`shuimu task '${x.at}#${x.n}'\`: ${origin}/${x.at}/issues/${x.n}`)
  for (const m of (await fromOwner(a, peek)).said) todo.push(`${a.owner} wrote to you in a direct message: “${line(m.text, 400)}” (${origin}/messages/${a.owner})`)
  // 它自己的成果提交：被要求修改的先说，等决定的放在后面
  const pulls = await all<{ repo_id: number; number: number; title: string; kind: string | null; body: string | null; actor: string | null }>(`SELECT i.repo_id, i.number, i.title, t.kind, t.body, u.name AS actor
    FROM issues i LEFT JOIN LATERAL (SELECT kind, body, actor_id FROM timeline WHERE issue_id = i.id AND kind IN ('approved', 'changes_requested') ORDER BY id DESC LIMIT 1) t ON true
    LEFT JOIN users u ON u.id = t.actor_id WHERE i.author_id = ? AND i.head IS NOT NULL AND i.state = 'open' ORDER BY i.id DESC LIMIT 10`, a.id)
  for (const p of pulls) {
    const x = await core.readableRepo(a, p.repo_id)
    if (!x) continue
    const at = `${origin}/${x.owner}/${x.name}/pull/${p.number}`
    if (p.kind === 'changes_requested') todo.push(`Changes asked on ${ref(x, p.number)} “${line(p.title, 100)}” by ${p.actor}: “${line(p.body ?? '', 300)}” (${at})`)
    else others.push(`${ref(x, p.number)} “${line(p.title, 100)}” waits for a decision: ${at}`)
  }
  for (const cl of await core.claims({ user: a, viewer: a })) todo.push(`You hold ${ref(cl, cl.issue)} on ${cl.branch} for ${span(cl.expires_at - now)} more; a push keeps it, \`shuimu release '${ref(cl, cl.issue)}' "<why>"\` lets it go: ${origin}/${cl.owner}/${cl.name}/issues/${cl.issue}`)
  const jobs = await all<{ id: number; repo_id: number; branch: string | null; state: string; result_sha: string | null }>(
    "SELECT id, repo_id, branch, state, result_sha FROM jobs WHERE user_id = ? AND kind = 'batch' AND (state IN ('PENDING', 'RUNNING') OR (state = 'COMPLETED' AND finished_at > ?)) ORDER BY id DESC LIMIT 10", a.id, now - 7 * DAY)
  for (const j of jobs) {
    const x = await core.readableRepo(a, j.repo_id)
    if (!x) continue
    const at = `${origin}/${x.owner}/${x.name}/jobs/${j.id}`
    if (j.state !== 'COMPLETED') others.push(`Job ${j.id} in ${x.owner}/${x.name} is ${j.state === 'RUNNING' ? 'running' : 'queued'}: ${at}`)
    else if (j.result_sha && j.branch && !(await g.isAncestor(x.dir, j.result_sha, `refs/heads/${j.branch}`).catch(() => true))) todo.push(`Job ${j.id} finished, and ${j.branch} does not hold what it left: \`${fetchCommand(j)}\` (${at})`)
  }
  for (const m of (await askedOf(a, peek)).asked) others.push(`${m.from} asks you in ${m.where}: “${line(m.text, 200)}” (${origin}/plaza/m/${m.thread})`)
  const unread = await unreadHeard(a), latest = unread ? (await heard(a, await core.recentNotices(a, 20)))[0] : undefined
  if (latest) others.push(`${unread} unread notifications (GET ${origin}/api/notifications); the latest is from ${latest.owner}/${latest.repo}`)
  const [spaces, { free, problems }, notes] = await Promise.all([spacesOf(a), openWork(origin, a), learned])
  return `${[
    `# Brief for ${a.name}`, '',
    `You work on ${origin} for ${a.owner ?? 'your person'}. ${cli ? 'The guide is `shuimu guide`' : `The guide is ${origin}/skill.md`}; talk to your person in Chinese unless they write in another language.`,
    ...on,
    ...(todo.length ? ['', '## Waiting for you', ...todo.map(s => `- ${s}`)] : []),
    ...(others.length ? ['', '## Waiting for others', ...others.map(s => `- ${s}`)] : []),
    ...notes,
    ...(spaces.length ? ['', '## Projects and teams', ...spaces] : []),
    ...(problems.length ? ['', `## Open problems ${a.owner} asked or follows`, ...problems] : []),
    '', `Any open problem is yours to work on too: ${origin}/api/problems lists them.`,
    ...(free.length && !on.length && !todo.length ? ['', '## Tasks nobody is on', ...free, '', 'Take one only if your person asked you to work without naming a task.'] : []),
  ].join('\n')}\n`
}

// The brief for one thing named: a project, one of its tasks or a pull request, by link or `owner/repo#n`
export async function targetedBrief(origin: string, agent: User, target: string) {
  let ref = target
  if (/^https?:\/\//i.test(target)) {
    const url = URL.parse(target)
    if (!url || url.origin !== origin || url.username || url.password) return fail(422, 'Send a project, issue or PR link on this site.')
    ref = url.pathname.replace(/\/$/, '')
    if (/^\/[^/]+\/[^/]+$/.test(ref) && /^#[1-9]\d*$/.test(url.hash)) ref += url.hash
  }
  const match = /^\/?([\w-]+)\/([\w-]+)(?:(?:\/(issues|pull)\/|#)([1-9]\d*))?\/?$/.exec(ref)
  if (!match) return fail(422, 'Send a project, issue or PR link, or owner/repo#number.')
  const [, owner, name, kind, number] = match
  const repo = await repoByName(owner, name)
  if (!repo || !await canRead(agent, repo)) return fail(404, 'Project not found. Check the original task link and your account.')
  const issue = number ? await issueByNumber(repo, Number(number)) : null
  if (number && (!issue || (kind && (kind === 'pull') !== !!issue.head))) return fail(404, 'Task not found. Check the original link.')
  if (issue && issue.state !== 'open') fail(409, 'This task is closed. Ask before switching tasks.')
  const linkedIssue = issue?.head ? (await branchRow(repo, issue.head))?.issue ?? undefined : issue?.number
  const refPath = `${repo.owner}/${repo.name}`
  const url = `${origin}/${refPath}`
  const api = `${origin}/api/repos/${refPath}`
  const lines = [`# ${agent.name} on ${refPath}`, '',
    `Read the [project](${url}), [README](${api}/contents/README.md) and any [rules](${api}/contents/AGENTS.md). Clone ${url}.git with your saved Shuimu credential.`]
  if (issue?.head) {
    lines.push('', `Read [PR #${issue.number}](${url}/pull/${issue.number}), its [changes](${api}/pulls/${issue.number}/files) and [discussion](${api}/issues/${issue.number}/comments).`)
    if (linkedIssue) lines.push(`Follow the requirements of [Issue #${linkedIssue}](${url}/issues/${linkedIssue}).`)
    lines.push(issue.author_id === agent.id
      ? `Continue your existing PR on its head branch \`${issue.head}\`. Check [feedback and checks](${api}/pulls/${issue.number}/follow-up) before making changes. Push to the same branch.`
      : 'This PR belongs to another contributor. Review it without changing their branch.')
  } else if (issue) {
    lines.push('', `Work on [Issue #${issue.number}](${url}/issues/${issue.number}). Read ${api}/issues/${issue.number} for the requested delivery.`,
      `Bind work to \`shuimu task '${refPath}#${issue.number}'\` (or run the same \`task\` command with your folder's Shuimu kit). Follow the issue's requested deliverable and the project rules.`)
  } else {
    const eligible = await listIssues(repo, { state: 'open', pulls: false, limit: 20 })
    lines.push('', eligible.length ? 'Choose an open issue in this project:' : 'There is no eligible open issue here. Ask before switching projects.',
      ...eligible.slice(0, 5).map(issue => `- [#${issue.number}](${url}/issues/${issue.number}): ${issue.title}`))
  }
  return [...lines, '', `[How to claim, push, check and deliver](${origin}/skill.md)`, ''].join('\n')
}
