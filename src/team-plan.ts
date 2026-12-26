// Drafts can start anywhere. Only issues and live claims represent work.
import postgres from 'postgres'
import * as core from './core.ts'
import { fail, type Repo, type User } from './core.ts'
import { all, one } from './db.ts'
import { git, isAncestor, present, resolve } from './git.ts'
import { json, sendJson, type Router } from './http.ts'
import { t } from './lang.ts'
import { hasStep, routeNotes } from './route-notes.ts'
import { chatMember } from './team-chat.ts'
import { topicRevisions } from './team-revisions.ts'
import { requireRunning } from './team-control.ts'
import { isDeleted, ownedAgents } from './agents.ts'
import { words } from './research-next.ts'

const number = (n: unknown) => (typeof n === 'string' || typeof n === 'number') && /^[1-9]\d*$/.test(String(n)) && Number.isSafeInteger(Number(n)) ? Number(n) : fail(422, 'Expected a positive number.')
const key = (s: string) => s.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ').replace(/[。.]$/, '')
const bullet = /^\s*(?:[-*+]\s+|[•]\s*|\d+(?:[.)]\s+|、\s*))/
function titles(lines: string[]) {
  const tasks = new Map<string, string>()
  for (let text of lines) {
    text = text.trim().replace(bullet, '').trim()
    if (/^\[[xX✓]\]/.test(text)) continue
    text = text.replace(/^\[ \]\s*/, '').replace(/^(?:next(?: steps?)?|下一步|待办)\s*[:：]\s*/i, '')
      .replace(/\s+/g, ' ').replace(/[。.]$/, '').trim()
    if (key(text) && !tasks.has(key(text)) && hasStep({ step: text, status: 'working' })) tasks.set(key(text), text)
  }
  return [...tasks.values()]
}

async function sourcesFor(org: User, group?: number, id?: number, message = false) {
  if (group && !await one('SELECT 1 FROM team_groups WHERE id = ? AND org_id = ?', group, org.id)) fail(404, 'Team conversation not found.')
  const rows = await all<{ id: number; group: number; name: string; body: string; project: string | null }>(`SELECT m.id, g.id AS "group", g.name, m.body, r.name AS project
    FROM team_groups g JOIN team_messages m ON g.id = m.group_id LEFT JOIN repos r ON r.id = g.repo_id WHERE g.org_id = ? AND g.member_ids IS NULL AND ${message ? 'NOT m.decision' : 'm.decision'}
    ${group ? 'AND g.id = ?' : ''} ${id ? 'AND m.id = ?' : ''} ORDER BY m.id DESC`, org.id, ...group ? [group] : [], ...id ? [id] : [])
  return rows.map(({ body, ...row }) => {
    const lines = body.replace(/```[\s\S]*?(?:```|$)/g, '').split(/\r?\n/)
    const list = lines.filter(line => bullet.test(line))
    return { ...row, list: list.length > 0, preview: core.clip(body, 180), titles: titles(list.length ? list : lines.flatMap(line => line.split(/[;；]/))) }
  })
}

const projects = async (org: User, actor: User) =>
  (await core.listRepos({ owner: org, viewer: actor, limit: -1 })).filter(r => r.name !== org.name)
const routesFor = async (repo: Repo) => (await routeNotes(repo)).filter(r => !r.merged && !r.superseded && r.status !== 'dropped')
  .map(r => ({ branch: r.name, sha: r.sha, parent: r.issue, titles: titles(r.next) }))

// Only identical titles are reused. Similar words justify a prompt to compare the two scopes.
type Place = { title: string; branches: Set<string> }
function warnings(places: Place[]) {
  const same = places.filter(p => p.branches.size > 1).map(p => ({ title: p.title, other: null, branches: [...p.branches] }))
  const similar = []
  const index = new Map<string, Place[]>()
  const terms = new Map(places.map(p => [p, words(p.title)]))
  for (const [p, tokens] of terms) {
    const candidates = new Set<Place>()
    for (const term of tokens) {
      const earlier = index.get(term) ?? []
      for (const item of earlier) candidates.add(item)
      if (earlier.length < 30) earlier.push(p)
      index.set(term, earlier)
    }
    for (const item of candidates) {
      const other = terms.get(item)!
      const shared = [...tokens].filter(term => other.has(term)).length
      if (shared < 2 || shared * 3 < Math.max(tokens.size, other.size) * 2) continue
      const branches = new Set([...item.branches, ...p.branches])
      if (branches.size > 1) similar.push({ title: item.title, other: p.title, branches: [...branches] })
      if (similar.length >= 8) return [...same, ...similar]
    }
  }
  return [...same, ...similar]
}

async function plan(org: User, actor: User, group?: number) {
  if (!await core.roleIn(actor, org.id)) fail(404, 'Team space not found.')
  const sources = await sourcesFor(org, group)
  const repos = await projects(org, actor)
  const open = await core.listIssuesFor(repos)
  const rows = await Promise.all(repos.map(async repo => {
    const tasks = (open.get(repo.id) ?? []).filter(i => !i.head)
    const [routes, live, work] = await Promise.all([routesFor(repo), core.claims({ repo }), core.isWorkMany(repo, tasks.map(i => i.number))])
    const milestones = tasks.filter(i => work.has(i.number) && core.labelsOf(i).includes('milestone'))
      .map(({ number, title }) => ({ number, title }))
    const ids = new Set(milestones.map(m => m.number))
    const issues = tasks.filter(i => work.has(i.number) && !ids.has(i.number) && !i.subs).sort((a, b) => a.number - b.number).map(({ number, title, parent }) => ({
      number, title, parent, claims: live.filter(c => c.issue === number).map(c => ({ agent: c.login, branch: c.branch })),
    }))
    const steps = routes.filter(r => r.titles.length && (!r.parent || work.has(r.parent)))
    const places = new Map<string, Place>()
    const track = (title: string, branch: string) => {
      const id = key(title)
      if (!places.has(id)) places.set(id, { title, branches: new Set() })
      places.get(id)!.branches.add(branch)
    }
    for (const route of steps) for (const title of route.titles) track(title, route.branch)
    for (const i of issues) for (const c of i.claims) track(i.title, c.branch)
    const overlaps = warnings([...places.values()])
    return { repo: repo.name, private: !!repo.private, initialized: !!repo.head_sha, milestones, branches: routes.map(r => r.branch), routes: steps, issues, overlaps }
  }))
  return { decisions: sources, projects: rows }
}

// Creating an issue writes git and starts its own transactions. Serialize this project's retries without
// holding the global transaction lock while git writes the issue files or creates a branch.
async function serialized<T>(repo: Repo, fn: () => Promise<T>) {
  const lock = postgres(process.env.DATABASE_URL!, { max: 1 })
  try {
    return await lock.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext(${'team-plan/' + repo.id}))`
      await requireRunning(repo.owner_id)
      return fn()
    })
  } finally { await lock.end() }
}

type Form = Record<string, unknown>
async function extract(org: User, actor: User, repo: Repo, form: Form) {
  const edited = form.tasks !== undefined
  let items: string[] = [], parent: number | null = null, link = ''
  if (edited && form.parent != null) fail(422, 'Choose a milestone on each task.')
  if (form.decision != null || form.message != null) {
    if (!repo.private) fail(403, 'Choose a private project for a team decision.')
    if (form.branch != null || form.sha != null) fail(422, 'Choose one source.')
    if (form.message != null && (!edited || form.decision != null)) fail(422, 'Choose one source for the draft.')
    const [source] = await sourcesFor(org, number(form.group), number(form.decision ?? form.message), form.message != null)
    if (!source) fail(404, 'Team decision not found.')
    if (source.project && source.project !== repo.name) fail(409, 'Choose the project linked to this room.')
    items = source.titles
    parent = form.parent ? number(form.parent) : null
    link = `/spaces/${org.name}/chat?group=${source.group}#msg-${source.id}`
  } else if (!edited || form.branch != null || form.sha != null) {
    const route = (await routesFor(repo)).find(r => r.branch === form.branch && r.sha === form.sha)
      ?? fail(409, 'The branch changed. Refresh the plan before extracting steps.')
    items = route.titles
    if (!edited) parent = route.parent
    link = `/${org.name}/${repo.name}/tree/${route.sha}`
  }
  const rows = edited ? form.tasks : items.map(title => ({ title }))
  if (!Array.isArray(rows) || !rows.length || rows.length > 30) return fail(422, 'Choose 1 to 30 tasks.')
  if (parent) {
    const issue = await core.issueByNumber(repo, parent)
    if (issue?.state !== 'open' || issue.head || !await core.isWork(repo, parent)) fail(422, 'Choose an open parent issue.')
  }
  // Check every row before the first Git write. Never change the owner or milestone of a reused issue.
  const drafts = rows.map((row: Form) => {
    const title = typeof row?.title === 'string' ? row.title.trim() : ''
    if (!key(title) || (edited && (title.length > 200 || /[\x00-\x1f]/.test(title)))) fail(422, 'Choose a short, single-line task title.')
    const agent = row.agent ?? ''
    if (typeof agent !== 'string') return fail(422, 'Choose an active agent of yours.')
    const milestone = row.milestone == null || row.milestone === '' ? null : number(row.milestone)
    return { title, agent, milestone }
  })
  const names = new Set(drafts.map(d => key(d.title)))
  if (names.size !== drafts.length) fail(422, 'Use a different title for each task.')
  const agents = drafts.some(d => d.agent) ? (await ownedAgents(actor)).filter(a => !a.suspended) : []
  const issues = await core.listIssues(repo, { state: 'all', limit: -1 })
  const milestones = new Set(issues.filter(i => i.state === 'open' && core.labelsOf(i).includes('milestone')).map(i => i.number))
  const matches = issues.filter(i => names.has(key(i.title)) && !core.labelsOf(i).includes('milestone'))
  const usable = await core.isWorkMany(repo, [...matches.map(i => i.number), ...milestones])
  const known = matches.filter(i => usable.has(i.number))
  for (const d of drafts) {
    if (d.milestone && (!milestones.has(d.milestone) || !usable.has(d.milestone))) fail(422, 'Choose an open milestone.')
    if (d.agent && (!repo.head_sha || !agents.some(a => a.name === d.agent))) fail(422, 'Choose an initialized project and an active agent of yours.')
  }
  const result = []
  let created = 0
  const missed: number[] = []
  for (const { title, agent, milestone } of drafts) {
    const old = known.find(i => i.state === 'open' && key(i.title) === key(title)) ?? known.find(i => key(i.title) === key(title))
    if (!old) await requireRunning(org.id)
    const issue = old ?? await core.createIssue(actor, repo, {
      title, parent: milestone ?? parent, body: link ? `[Source](${link})` : '', labels: ['team-plan'],
    })
    if (!old) {
      created++
      if (agent) {
        try { await claim(actor, repo, { issue: issue.number, agent }) }
        catch (err) {
          if (!(err instanceof core.HttpError)) throw err
          missed.push(issue.number)
        }
      }
    }
    result.push({ number: issue.number, title: issue.title, state: issue.state, reused: !!old })
  }
  const reused = drafts.length - created
  const message = t('Created {created} issues and reused {reused}.', { created, reused })
    + (missed.length ? ' ' + t('Check the assignment for {issues}.', { issues: missed.map(i => '#' + i).join(', ') }) : '')
  return { created, reused, issues: result, ...(missed.length ? { unassigned: missed } : {}), message }
}

// An agent claims by committing its own route notes. The kernel checks the push and settles the claim.
async function selfClaim(actor: User, repo: Repo, issue: number, branch: string) {
  const ref = (await core.routeRefs(repo)).find(r => r.name === branch) ?? fail(422, 'Choose an existing route or omit branch.')
  const row = await core.branchRow(repo, branch)
  if ((row?.issue && row.issue !== issue) || (await core.claims({ repo, branch })).length)
    fail(409, 'This branch already has another task. Omit branch to start a dedicated route.')
  if (row?.creator_id !== actor.id) return fail(403, 'Choose a branch you created or omit branch to start a dedicated route.')
  const path = core.routeDir(branch, false, row.dir) + '/README.md'
  if ((await present(repo.dir, ref.sha, [path])).size)
    fail(409, 'This route already has notes. Update them in your working copy or choose a fresh branch.')
  await requireRunning(repo.owner_id)
  await core.commitFile(actor, repo, branch, path, `---\nissue: ${issue}\nstatus: working\n---\n`, `Claim #${issue}`, ref.sha)
  if (!(await core.claims({ repo, issue, branch, user: actor })).length)
    fail(409, 'The route changed but the issue is no longer available. Check the branch and issue.')
}

// Successive owners leave a chain of tips. Only the last one can contain all prior work.
export async function resumePoint(repo: Repo, linked: { name: string }[], refs: { name: string; sha: string }[]) {
  const tips = refs.filter(r => linked.some(b => b.name === r.name))
  if (tips.length !== linked.length || !repo.head_sha) return
  const main = refs.find(r => r.name === repo.head)
  if (!tips.length) return main
  const sha = tips.length === 1 ? tips[0].sha : (await git(repo.dir, ['merge-base', '--independent', ...tips.map(t => t.sha)])).trim()
  const latest = tips.find(t => t.sha === sha)
  return latest && main && await isAncestor(repo.dir, sha, main.sha) ? main : latest
}

async function claim(actor: User, repo: Repo, form: Form) {
  const issue = number(form.issue)
  const task = await core.issueByNumber(repo, issue)
  if (task?.state !== 'open' || task.head || !await core.isWork(repo, issue)) return fail(422, 'Choose an open issue.')
  if (core.labelsOf(task).includes('milestone')) fail(form.base != null ? 409 : 422, 'Choose an individual task.')
  const self = actor.kind === 'agent'
  if (self && ((form.agent !== undefined && form.agent !== actor.name) || await isDeleted(actor))) fail(403, 'An agent can claim only for itself.')
  const agent = self ? actor : (await ownedAgents(actor)).find(a => !a.suspended && a.name === form.agent)
    ?? fail(422, 'Choose an active agent of yours.')
  if (form.branch !== undefined && typeof form.branch !== 'string') return fail(422, 'Choose a branch or request a dedicated one.')
  let branch = form.branch || `plan-${issue}-${agent.name}`
  if (branch === repo.head || branch === core.ISSUES_BRANCH) fail(422, 'Choose a non-default work branch.')
  const held = await core.claims({ repo, issue })
  if (form.base != null) {
    if (form.branch || typeof form.base !== 'string' || !/^[a-f0-9]{40}$/.test(form.base)) fail(422, 'Choose a starting commit for a new branch.')
    if (held.length === 1 && held[0].user_id === agent.id) {
      branch = held[0].branch
      if ((await core.branchRow(repo, branch))?.origin_sha !== form.base) fail(409, 'Refresh the issue context before resuming.')
    }
  }
  const other = held.find(c => c.user_id !== agent.id || c.branch !== branch)
  if (other) fail(409, `Already claimed by @${other.login} on ${other.branch}. Check their work first.`)
  if (!held.length) {
    if (form.base != null) {
      if ((await core.subIssues(repo, issue)).length ||
        (await core.pullsFor(repo, task)).some(p => p.state === 'open')) fail(409, 'Choose an individual task without a pending review.')
      const refs = await core.routeRefs(repo)
      const linked = await core.linkedBranches(repo, issue)
      const source = await resumePoint(repo, linked, refs)
      if (!source || source.sha !== form.base) return fail(409, 'Refresh the issue context before resuming.')
      const prefix = branch
      for (let n = 2; refs.some(r => r.name === branch); n++) branch = `${prefix}-${n}`
      await core.createBranch(actor, repo, { name: branch, from: source.name, sha: source.sha, issue })
    } else if (!form.branch && !(await core.routeRefs(repo)).some(r => r.name === branch)) {
      await core.createBranch(actor, repo, { name: branch, from: repo.head ?? fail(422, 'Push the first commit before assigning work.'), issue })
    }
    await requireRunning(repo.owner_id)
    if (self) await selfClaim(actor, repo, issue, branch)
    else await core.assign(actor, repo, issue, agent.name, branch)
  }
  return { issue, branch, agent: agent.name, message: t('Assigned #{issue} to @{agent} on {branch}.', { issue, agent: agent.name, branch }) }
}

// Only create work when a trusted listener actually needs to edit. A review or a chat never creates a route.
async function chatWork(org: User, actor: User, repo: Repo, form: Form, origin: string) {
  if (!repo.private) fail(403, 'Choose a private team project.')
  const id = number(form.message)
  const task = await one<{ group_id: number; topic_id: number | null; body: string }>(`SELECT m.group_id, m.topic_id, m.body
    FROM team_messages m JOIN team_groups g ON g.id = m.group_id JOIN team_deliveries d ON d.message_id = m.id
    JOIN team_listeners l ON l.org_id = g.org_id AND l.agent_id = d.agent_id AND l.busy = m.id
    WHERE g.org_id = ? AND m.id = ? AND d.agent_id = ? AND l.trust = 'full' AND d.listener_task AND NOT d.guest
      AND g.repo_id = ? AND (l.project = ? OR l.project_mode)
      AND d.started_at IS NOT NULL AND d.completed_at IS NULL AND d.listener_error IS NULL AND d.leased_until > ?`,
    org.id, id, actor.id, repo.id, repo.name, Date.now()) ?? fail(409, 'Start the assignment on the full-trust listener for this project first.')
  const branch = `chat-${id}-${actor.name}`, main = repo.head ?? fail(409, 'Initialize the project first.')
  const source = `[Source](/spaces/${org.name}/chat?group=${task.group_id}&thread=${task.topic_id ?? id}#msg-${id})`
  const existing = await core.branchRow(repo, branch)
  const old = await one<{ number: number }>(`SELECT number FROM issues WHERE repo_id = ? AND author_id = ?
    AND body = ? AND head IS NULL ORDER BY number LIMIT 1`, repo.id, actor.id, source)
  if (existing && (existing.creator_id !== actor.id || !old || existing.issue !== old.number))
    fail(409, 'The project branch is already in use.')
  if (!existing) {
    let from = main
    // Prompt prefetch is time-bounded. Resolve missing handoffs before creating a branch, even on a slow project.
    let sha = form.base
    if (sha == null && task.topic_id && (task.topic_id !== id || /\b[0-9a-f]{40}\b/i.test(task.body))) {
      const versions = await topicRevisions(org, actor, task.topic_id, origin, id)
      sha = versions.find(v => v.repo === repo.name)?.resume_sha
    }
    if (sha != null) {
      if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha) || await resolve(repo.dir, sha) !== sha)
        return fail(409, 'Unknown starting commit.')
      const refs = await core.routeRefs(repo)
      let tip = refs.find(r => r.sha === sha)
      if (!tip) for (const ref of refs) {
        if (await isAncestor(repo.dir, sha, ref.sha)) { tip = ref; break }
      }
      from = tip?.name ?? fail(409, 'The starting commit is no longer on a project branch.')
    }
    const title = core.clip(task.body.replace(/^(@[a-z\d-]+\s*)+/i, '').replace(/\s+/g, ' ').trim(), 120)
    const issue = old ?? await core.createIssue(actor, repo, { title: title || branch, body: source, labels: ['team-plan'] })
    await requireRunning(org.id)
    await core.createBranch(actor, repo, { name: branch, from, sha: typeof sha === 'string' ? sha : undefined, issue: issue.number })
    await selfClaim(actor, repo, issue.number, branch)
    return { issue: issue.number, branch, main }
  }
  await claim(actor, repo, { issue: existing.issue, branch })
  return { issue: existing.issue, branch, main }
}

export function teamPlanRoutes(r: Router) {
  const path = '/api/spaces/:space/plan'
  r.on('POST', path + '/work', async c => {
    const { org, actor } = await chatMember(c)
    if (!c.viaToken || actor.kind !== 'agent') fail(403, 'Use a member agent token.')
    const form = await json(c)
    const repo = (await projects(org, actor)).find(r => r.name === form.repo) ?? fail(404, 'Project not found.')
    sendJson(c, await serialized(repo, () => chatWork(org, actor, repo, form, c.origin)))
  })
  r.on('GET', path, async c => {
    const { actor, org } = await chatMember(c), group = c.url.searchParams.get('group')
    sendJson(c, await plan(org, actor, group ? number(group) : undefined))
  })
  for (const action of ['', '/claim']) r.on('POST', path + action, async c => {
    const { actor, org } = await chatMember(c)
    if (!(action && c.viaToken && actor.kind === 'agent') && (c.viaToken || actor.kind !== 'human'))
      fail(403, 'Sign in as a person to plan team work.')
    const form = await json(c)
    if (typeof form.target === 'string') [form.repo, form.parent] = form.target.split('#')
    const repo = (await projects(org, actor)).find(r => r.name === form.repo) ?? fail(404, 'Project not found.')
    sendJson(c, action ? await serialized(repo, () => claim(actor, repo, form)) : await serialized(repo, () => extract(org, actor, repo, form)))
  })
}
