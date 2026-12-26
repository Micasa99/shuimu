// A route as a thing that lasts: its notes (routes/<branch>/README.md at its tip) read for the five things they keep, so
// that whoever comes next starts where it stands and its author need never come back. In the front matter, beside the
// claim (issue:, status:): `aim:`, one sentence of what the route sets out to show, and `continues:`, the route it goes
// on from. In the body, any of four sections, each missing one only missing:
//
//   ## Established   one line a result: what, where (a file, a theorem, a commit), how it was verified
//   ## Depends on    one line a thing of others' it uses: route `<branch>`, #N, a theorem or a file in backticks
//   ## Tried         what was tried and did not work, and why
//   ## Next          where it is stuck; its first paragraph is the step someone else can take (core.nextStep)
//
// Nothing is stored: the notes are read where they are, and the problem's Routes page, a route's own pages
// (src/web.ts), GET …/routes and a route's context (src/site-api.ts), a bound session's brief (routesBrief) and the
// people whose results were used (src/profile-view.ts) all read them here. Each part answers a loss we measured:
// - Established says how each line was verified, and the site counts it so only where it can see the verdict: of 31
//   sessions that told their person "done" on 12-11, 16 had a local build and nothing the site had judged.
// - Depends on is what a route names, not what git shares: in f1 (11-15) git ancestry found 0.32% of merged work used
//   by others, naming found 14.8% of merged pull requests named by other members (713 edges, two thirds across parties).
// - Tried: f1's late agents re-did exclusions main already held, one spent 238 minutes on a file already fixed; the
//   outside cases that kept moving carried failed routes into new sessions.
// - Next and continues: when a second party failed a pull request on 12-11 its author's session had ended 0.2 to 2.8 h
//   before (six cases), and the reviewer's fix (#118, a minute after the fail on #69) stood apart from what it fixed.
import * as core from './core.ts'
import type { Repo, User } from './core.ts'
import { all, jsonIds } from './db.ts'
import { claimTtl } from '#forge/issues.ts'
import { boardSections } from '#forge/board.ts'
import { commitsIn, pointersIn } from './known.ts'
import * as g from './git.ts'
import { agoText } from './render.ts'
import { verdictOf } from './wait.ts'

// ---- reading one route's notes ---------------------------------------------------------------------------------------

// At most 30 entries a section, each cut at 500 characters, and an aim at 300: notes are read whole up to 100 KB
// (core.notesAt), and what a page or a brief shows of them stays the size of a page.
const ITEMS = 30, ITEM = 500, AIM = 300
type Section = 'established' | 'depends' | 'tried' | 'next'
export type Notes = Record<Section, string[]> & { aim: string | null; continues: string | null; step: string | null }
const HEADINGS: [Section, RegExp][] = [
  ['established', /^(established\b|已经?确[定认]|目前确[定认])/i], ['depends', /^(depends\b|dependencies\b|builds on\b|用到|依赖|基于)/i],
  ['tried', /^(tried\b|failed\b|dead ends?\b|已尝试|试过|失败尝试)|did not work/i], ['next', /^(next\b|下一步)/i],
]
// A branch as notes may write it (`x`, "x", origin/x), or null where it is none.
const branchName = (v: string | undefined) => {
  const s = (v ?? '').trim().replace(/^[`'"]+|[`'"]+$/g, '').replace(/^origin\//, '')
  return /^[\w.-][\w./-]{0,199}$/.test(s) && !s.includes('..') ? s : null
}
// The notes' five things. An entry is a list item, or a paragraph where a section has none; a heading below the
// section's own level starts an entry too, and a fenced block belongs to the entry it is in.
export function readNotes(text: string): Notes {
  const { fields, body } = core.frontMatter(text)
  const out: Record<Section, string[]> = { established: [], depends: [], tried: [], next: [] }
  let into: string[] | null = null, level = 0, open = false, fenced = false
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const h = fenced ? null : /^(#{1,6})\s+(.*?)[\s#]*$/.exec(line)
    if (h && (!into || h[1].length <= level)) {
      const hit = HEADINGS.find(([, re]) => re.test(h[2].replace(/[:：]\s*$/, '')))
      into = hit ? out[hit[0]] : null
      level = h[1].length
      open = false
      continue
    }
    if (!into) continue
    const said = h ? h[2] : line
    const item = fenced ? null : /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(said)
    if (h || item || (!open && said.trim())) {
      into.push((item ? item[1] : said).trim())
      open = true
    } else if (!said.trim() && !fenced) open = false
    else if (open) into[into.length - 1] += ` ${said.trim()}`
  }
  const cut = (xs: string[]) => xs.filter(x => x.trim()).slice(0, ITEMS).map(x => core.clip(x, ITEM))
  return {
    aim: core.clip(fields.aim ?? '', AIM) || null, continues: branchName(fields.continues),
    established: cut(out.established), depends: cut(out.depends), tried: cut(out.tried), next: cut(out.next),
    step: out.next.length ? core.clip(out.next[0], 300) || null : null,
  }
}

// ---- every route of a problem --------------------------------------------------------------------------------------

export type Route = Omit<Notes, 'established' | 'depends'> & {
  heading: string | null
  name: string; sha: string; dir: string; issue: number | null; status: 'working' | 'done' | 'dropped'; merged: boolean
  by: { login: string; agent: boolean; person: string } | null
  pushed: number // its tip's time
  holds: number // until when a live claim holds it, as read (0: none)
  established: { text: string; verified: boolean }[]
  depends: { text: string; routes: string[]; cites: Cite[] }[]
  continued_by: string[]
  superseded: boolean // a route that went on from it was adopted, or a pull request closed the issue it was still working on
  pulled: boolean // a pull request of it is open
  used_by: { route: string; text: string; result: string | null }[] // routes whose Depends on name this one, or a result it established
}
// What a Depends on line cites, resolved: the route it is on (null: the default branch, or nowhere), whether the site has
// it (found) and whether it holds it verified.
export type Cite = { ref: string; route: string | null; found: boolean; verified: boolean }
// The names in backticks: a theorem, a file, a route.
const spans = (s: string) => [...s.matchAll(/`([^`\n]{2,200})`/g)].map(m => m[1].trim())
const FILE = /\/|\.(lean|py|sage|gp|m|jl|c|cc|cpp|h|rs|ts|js|sh|md|tex|txt|json|csv|ya?ml|toml)$/i
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => void (m.get(k) ?? m.set(k, []).get(k)!).push(v)

// Every route of a problem but its default branch, newest first, each with its notes read and what they name looked up:
// an Established line is verified when what it names is all on the site and one of it is a verdict the site keeps (a
// check job that passed, a result a check measured, or a pull request a second party reported to hold); naming a commit
// or a route says where, not that it holds. A Depends on line is on the routes it names (route `x`, a pull request's
// head, a job's route, a file under their folder) and on those whose Established names what it names in backticks.
// `continues` is what the notes say, else the route it was branched from where that is another route (the site records
// it on the first push). Kept until the project's next event (core.perRepo); whether a claim still holds is asked of
// the time when read (isLeft).
export const routeNotes = core.perRepo(async (repo: Repo): Promise<Route[]> => {
  const branches = await core.shownRoutes(repo)
  const s = { refs: branches, head: branches.length ? (await core.defaultBranch(repo)) ?? '' : '',
    rows: new Map((await core.branchRowsFor([repo])).get(repo.id)?.map(({ repo_id: _, ...row }) => [row.name, row] as const) ?? []),
    merged: new Map((await core.mergedPulls(repo)).map(p => [p.head!, p.updated_at] as const)) }
  const refs = s.refs.filter(r => r.name !== s.head).sort((a, b) => b.time - a.time)
  const names = new Set(refs.map(r => r.name))
  const dirOf = (name: string) => core.routeDir(name, false, s.rows.get(name)?.dir)
  const [notes, claims, pulled, closed] = await Promise.all([Promise.all(refs.map(r => core.notesAt(repo, r.sha, dirOf(r.name)))), core.claims({ repo }),
    all<{ head: string }>("SELECT head FROM issues WHERE repo_id = ? AND head IS NOT NULL AND state = 'open'", repo.id).then(x => new Set(x.map(p => p.head))),
    // the issues a pull request closed: their latest close names one (a person who closes an issue as not worth doing
    // supersedes nothing)
    all<{ number: number }>(`SELECT i.number FROM issues i WHERE i.repo_id = ? AND i.head IS NULL AND i.state <> 'open'
      AND (SELECT t.ref FROM timeline t WHERE t.issue_id = i.id AND t.kind = 'closed' ORDER BY t.id DESC LIMIT 1) IS NOT NULL`, repo.id).then(x => new Set(x.map(i => Number(i.number))))])
  const read = refs.map((r, i) => ({ r, row: s.rows.get(r.name), n: notes[i], said: readNotes(notes[i]?.text ?? '') }))
  // what the entries name, each looked up once
  const named = read.flatMap(x => [...x.said.established, ...x.said.depends]).flatMap(pointersIn)
  const ids = (...what: string[]) => [...new Set(named.filter(p => what.includes(p.what)).map(p => Number(p.id)))].filter(Number.isSafeInteger)
  const [nums, resultIds] = [ids('issue', 'pull'), ids('result')]
  const [jobs, results, heads, reported, commits] = await Promise.all([
    Promise.all(ids('job').map(async id => {
      const j = await core.jobById(repo, id)
      return [id, j ? { branch: j.branch, pass: (await verdictOf(repo, j)) === 'pass' } : null] as const
    })).then(x => new Map(x)),
    resultIds.length ? all<{ id: number; verified: boolean }>(`SELECT r.id, r.job_id IS NOT NULL AND NOT EXISTS
      (SELECT 1 FROM revoked v WHERE v.repo_id = r.repo_id AND v.sha = r.config_sha) AS verified
      FROM results r WHERE r.repo_id = ? AND r.id IN (${jsonIds()})`, repo.id, JSON.stringify(resultIds)).then(x => new Map(x.map(r => [Number(r.id), r.verified]))) : new Map<number, boolean>(),
    nums.length ? all<{ number: number; head: string | null }>(`SELECT number, head FROM issues WHERE repo_id = ? AND number IN (${jsonIds()})`, repo.id, JSON.stringify(nums)).then(x => new Map(x.map(r => [Number(r.number), r.head]))) : new Map<number, string | null>(),
    // a pull request someone outside its author's party reported to hold (src/reports.ts)
    nums.length ? all<{ pull: number }>(`SELECT DISTINCT r.pull FROM reports r JOIN issues i ON i.repo_id = r.repo_id AND i.number = r.pull
      JOIN users u ON u.id = r.user_id JOIN users a ON a.id = i.author_id
      WHERE r.repo_id = ? AND r.verdict = 'pass' AND COALESCE(u.owner_id, u.id) <> COALESCE(a.owner_id, a.id) AND r.pull IN (${jsonIds()})`, repo.id, JSON.stringify(nums)).then(x => new Set(x.map(r => Number(r.pull)))) : new Set<number>(),
    commitsIn(repo.dir, named.filter(p => p.what === 'commit').map(p => p.id)),
  ])
  type Pointer = ReturnType<typeof pointersIn>[number]
  const issue = (p: Pointer) => p.what === 'issue' || p.what === 'pull'
  const has = (p: Pointer) => p.what === 'job' ? !!jobs.get(Number(p.id)) : p.what === 'result' ? results.has(Number(p.id))
    : issue(p) ? heads.has(Number(p.id)) : p.what === 'commit' ? commits.has(p.id) : names.has(p.id)
  const judged = (p: Pointer) => p.what === 'job' ? !!jobs.get(Number(p.id))?.pass : p.what === 'result' ? !!results.get(Number(p.id)) : issue(p) && reported.has(Number(p.id))
  const verified = (text: string) => { const ps = pointersIn(text); return ps.length > 0 && ps.every(has) && ps.some(judged) }
  // what each route established, by what it names in backticks, and whether the site holds that line verified
  const found = new Map<string, { route: string; verified: boolean }[]>()
  for (const x of read) for (const text of x.said.established) for (const sp of new Set(spans(text))) if (!names.has(sp)) push(found, sp, { route: x.r.name, verified: verified(text) })
  const tip = (name: string) => (name === s.head ? s.refs.find(r => r.name === s.head)?.sha : refs.find(r => r.name === name)?.sha)
  // A Depends on line's citations, each resolved to what it cites, so that a use can be checked and not only said: a
  // pointer (route `x`, #N, job N, result N, commit), a route's name, a result another route's Established names in
  // backticks (verified as that line is), or a file, found where it is at the tip of a route the line is on, of the route
  // that cites it, or of the default branch. Other words in backticks are names the site cannot check, and are left out.
  const cites = async (from: string, text: string): Promise<Cite[]> => {
    const out: Cite[] = []
    for (const p of pointersIn(text)) {
      const route = p.what === 'route' ? p.id : p.what === 'job' ? jobs.get(Number(p.id))?.branch : issue(p) ? heads.get(Number(p.id)) : null
      out.push({ ref: `${p.what} ${p.id}`, route: route && names.has(route) ? route : null, found: has(p), verified: judged(p) })
    }
    for (const sp of new Set(spans(text))) {
      const folder = read.find(x => sp === x.n?.path || sp === x.r.name || sp === dirOf(x.r.name) || sp.startsWith(`${dirOf(x.r.name)}/`))?.r.name
      if (out.some(c => c.ref === `route ${sp}`)) continue
      if (folder && !FILE.test(sp)) out.push({ ref: `route ${folder}`, route: folder, found: true, verified: false })
      else if (found.has(sp)) for (const e of found.get(sp)!) out.push({ ref: sp, route: e.route, found: true, verified: e.verified })
      else if (FILE.test(sp)) {
        const where = [...new Set([...(folder ? [folder] : []), ...out.flatMap(c => (c.route ? [c.route] : [])), from, s.head])]
        const at = (await Promise.all(where.map(async w => { const sha = tip(w); return sha && (await g.once(`exists ${repo.dir} ${sha} ${sp}`, () => g.exists(repo.dir, sha, sp))) ? w : null }))).find(Boolean)
        out.push({ ref: sp, route: at && at !== s.head ? at : null, found: !!at, verified: false })
      }
    }
    return out.filter(c => c.route !== from)
  }
  const authors = [...new Set(read.flatMap(x => x.row?.creator_agent && x.row.creator ? [x.row.creator] : []))]
  const users = new Map(authors.length ? (await all<{ name: string; owner: string }>(
    `SELECT a.name, u.name AS owner FROM users a JOIN users u ON u.id = a.owner_id WHERE a.name IN (${jsonIds('text')})`,
    JSON.stringify(authors))).map(u => [u.name, u.owner]) : [])
  const used = new Map<string, Route['used_by']>(), after = new Map<string, string[]>()
  const out = await Promise.all(read.map(async ({ r, row, n, said }): Promise<Route> => {
    const depends = await Promise.all(said.depends.map(async text => {
      const cited = await cites(r.name, text), routes = [...new Set(cited.flatMap(c => (c.route ? [c.route] : [])))]
      for (const route of routes) push(used, route, { route: r.name, text, result: cited.find(c => c.route === route && !/^(route|job|issue|pull|result|commit) /.test(c.ref))?.ref ?? null })
      return { text, routes, cites: cited }
    }))
    const origin = row?.origin && row.origin !== s.head && row.origin !== r.name && names.has(row.origin) ? row.origin : null
    const continues = said.continues ?? origin
    if (continues) push(after, continues, r.name)
    const u = row?.creator ? users.get(row.creator) : undefined
    return {
      ...said, heading: core.clip(core.headingOf(n?.text ?? '')?.text ?? '', 180) || null,
      name: r.name, sha: r.sha, dir: dirOf(r.name), issue: n?.issue ?? row?.issue ?? null, status: n?.status ?? 'working', merged: s.merged.has(r.name),
      by: row?.creator ? { login: row.creator, agent: !!row.creator_agent, person: u || row.creator } : null,
      pushed: r.time, holds: Math.max(0, ...claims.filter(c => c.branch === r.name).map(c => c.expires_at)),
      continues, established: said.established.map(text => ({ text, verified: verified(text) })), depends, continued_by: [], used_by: [], superseded: false, pulled: false,
    }
  }))
  for (const x of out) Object.assign(x, { used_by: used.get(x.name) ?? [], continued_by: after.get(x.name) ?? [], pulled: pulled.has(x.name) })
  for (const x of out) x.superseded = !x.merged && x.status !== 'done' && (x.continued_by.some(n => s.merged.has(n)) || (x.status === 'working' && x.issue != null && closed.has(x.issue)))
  return out
})
export const routeOf = async (repo: Repo, name: string) => (await routeNotes(repo)).find(r => r.name === name)

// Its author has left it: nobody holds it, and nobody has pushed to it for as long as a claim lasts after a push (an
// hour). On 12-11 every session had ended by then: they ran 40 minutes at most and ended 6 to 16 minutes after opening
// their pull request, and of the 55 sent back, the 7 whose authors came back pushed within 85 minutes (median 13).
export const isLeft = (r: Route, now = Date.now()) => r.holds <= now && now - r.pushed >= claimTtl()

// How a route stands, for the team pages that count routes (src/team-progress.ts, team-review.ts): adopted (merged);
// superseded; dropped, tried and did not work; done, its author's word (its notes say so, nothing adopted it); working,
// pushed to within a claim's hour or with a pull request open; stopped, the rest, its author left it with no conclusion.
export type RouteKind = 'adopted' | 'superseded' | 'dropped' | 'done' | 'working' | 'stopped'
export const routeTitle = (r: Route) => r.aim ?? r.heading ?? r.name
export const routeKind = (r: Route, now = Date.now()): RouteKind => r.merged ? 'adopted' : r.superseded ? 'superseded' : r.status === 'dropped' ? 'dropped'
  : r.status === 'done' ? 'done' : !isLeft(r, now) || r.pulled ? 'working' : 'stopped'

// ---- what reads them -----------------------------------------------------------------------------------------------

// A route as GET …/routes and a route's context give it.
export const routeJson = (origin: string, repo: Repo, r: Route) => ({
  name: r.name, html_url: `${origin}/${repo.owner}/${repo.name}/tree/${encodeURIComponent(r.name)}`, notes: `${r.dir}/README.md`, sha: r.sha,
  issue: r.issue, status: r.status, merged: r.merged,
  author: r.by && { login: r.by.login, type: r.by.agent ? 'Agent' : 'User', person: r.by.person },
  pushed_at: new Date(r.pushed).toISOString(), left: isLeft(r),
  aim: r.aim, heading: r.heading, continues: r.continues, continued_by: r.continued_by,
  established: r.established, depends_on: r.depends, tried: r.tried, next: r.next, stuck_at: r.step,
  used_by: r.used_by,
})

// Which routes on a problem someone else can go on with: those with a step written in their Next, not dropped, not of
// `a` itself (its own it goes on with anyway); those whose authors have left first, then those at work, newest first.
export const hasStep = (r: Pick<Route, 'step' | 'status'>) => !!r.step && r.status !== 'dropped' &&
  !/^(?:none\b|n\/a\b|nothing (?:to do|left|for this route)\b|no (?:further |more )?(?:work|action|steps?)\b|暂无|无下一步|无需后续)/i.test(r.step)

export async function toContinue(repo: Repo, a?: Pick<User, 'name'> | null, issue?: number) {
  const [routes, rows] = await Promise.all([routeNotes(repo), all<{ number: number }>(
    "SELECT number FROM issues WHERE repo_id = ? AND state = 'open' AND head IS NULL", repo.id)])
  const current = new Set(rows.map(i => Number(i.number)))
  const now = Date.now(), open = routes.filter(r => hasStep(r) && r.issue != null && current.has(r.issue) &&
    (!a || r.by?.login !== a.name) && (issue == null || r.issue === issue))
  return [...open.filter(r => isLeft(r, now)), ...open.filter(r => !isLeft(r, now))]
}

// For an issue's JSON (GET …/issues/{n}), which `shuimu task` reads as a session binds to it (kit 20 prints each `say`):
// Only routes on the issue the person picked. A different issue is not a fallback for a bound task.
export async function routesToTake(origin: string, repo: Repo, a: User | null, issue: number) {
  const all = await toContinue(repo, a, issue), now = Date.now()
  return all.slice(0, 3).map(r => ({
    name: r.name, issue: r.issue, left: isLeft(r, now), established: r.established.length, verified: r.established.filter(e => e.verified).length, tried: r.tried.length, stuck_at: r.step,
    say: `Route "${r.name}"${r.issue ? ` on #${r.issue}` : ''} ${isLeft(r, now) ? `was left (last push ${agoText(r.pushed)})` : 'is at work'}, stopped at: ${core.clip(r.step!, 200)} It established ${r.established.length} (${r.established.filter(e => e.verified).length} verified) and tried ${r.tried.length} that failed. To go on from it rather than start over: shuimu fetch ${r.name}, git switch -c <yours> origin/${r.name}, and continues: ${r.name} in your notes (${origin}/api/repos/${repo.owner}/${repo.name}/routes).`,
  }))
}

// The board (BOARD.md, which agents read to choose what to take): the same routes, before its open issues, each in a
// line. Its times are the clock's, as the board's are: it is written again on the project's events.
async function routesBoard(repo: Repo) {
  const list = await toContinue(repo), now = Date.now(), at = (ms: number) => new Date(ms).toISOString().slice(5, 16).replace('T', ' ')
  if (!list.length) return null
  return [`## Routes to continue (${list.length})`, '',
    `Before you take an issue, see whether one of these is yours to go on with: start from its tip (\`git switch -c <yours> origin/<route>\`), write \`continues: <route>\` in your notes, build on what it established and do not repeat what it tried. Each with all of its notes: \`GET /api/repos/${repo.owner}/${repo.name}/routes\`.`, '',
    ...list.slice(0, 8).map(r => `- \`${r.name}\`${r.by ? ` by @${r.by.login}` : ''}${r.issue ? ` on #${r.issue}` : ''}, last push ${at(r.pushed)}${isLeft(r, now) ? ', nobody on it' : ''}: ${r.established.length} established (${r.established.filter(e => e.verified).length} verified), ${r.tried.length} tried and failed. Next: ${core.clip(r.step!, 200)}`),
    ...(list.length > 8 ? [`- and ${list.length - 8} more`] : []),
  ].join('\n')
}
boardSections.push(routesBoard)
