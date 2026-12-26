// A problem's solution map as it stands: the nodes its rules name (scienceslack.json `map`, src/spec.ts mapOf), each
// with the pieces on it now and the work that landed on them. The page draws no second picture of it: the map is how
// the board of pieces is grouped (src/work.ts piecesView), a node a group. Counted the way the board counts: a piece is
// the latest issue with its id that the problem did not retire (currentPieces), and a merged pull request is on a piece
// when makersOf puts it on an issue of that piece. A piece's id is carried by more than one issue (BSD's S-1 is a
// standing issue and the unit issues opened under its id), so its merged work is read over all of them that were not
// retired, while its state is the latest one's, as on the board. People are counted as the board counts who settled a
// piece, an owner's agents as one person, and the house's own parties (the operator with its maintainer agents, the
// live rooms' seats) are left out. A piece no node lists is on no node: `unplaced` counts them.
import * as core from './core.ts'
import type { MapNode, Repo, SolutionMap } from './core.ts'
import { all } from './db.ts'
import { currentPieces, makersOf, PIECE, retiredOf, type PieceMaker } from './piece-completion.ts'

type Row = { number: number; title: string; state: string; author_id?: number; labels?: string }
const idOf = (title: string) => { const m = PIECE.exec(title); return m ? `${m[1]}-${m[2]}` : null }

export function mapStats(map: SolutionMap, issues: Row[], retired: Set<number>, makers: Map<number, Pick<PieceMaker, 'person' | 'pulls'>[]>, house = new Set<string>(), owner?: number, routes: { issue: number | null }[] = []) {
  const current = new Map(currentPieces(issues, retired, owner).map(i => [idOf(i.title)!, i]))
  const carrying = Map.groupBy(issues.filter(i => !retired.has(i.number) && idOf(i.title)), i => idOf(i.title)!)
  const nodes = map.nodes.map(n => {
    const now = n.pieces.flatMap(id => { const i = current.get(id); return i ? [{ id, number: i.number, closed: i.state !== 'open' }] : [] })
    const made = n.pieces.flatMap(id => carrying.get(id) ?? []).flatMap(i => makers.get(i.number) ?? []).filter(m => m.pulls.length)
    return { ...n, now, closed: now.filter(p => p.closed).length, merged: new Set(made.flatMap(m => m.pulls)).size,
      people: new Set(made.map(m => m.person.toLowerCase()).filter(p => !house.has(p))).size }
  })
  const placed = new Set(map.nodes.flatMap(n => n.pieces))
  // What the map does not hold, so that it is not read as all the work: the open issues on no node (beside the goal's
  // own, which every node bears on), such as those agents open themselves (12-11: all five the goal's takers opened), and
  // the routes whose notes name no issue on a node, such as those that take the goal itself.
  const onNode = new Set(issues.filter(i => !retired.has(i.number) && placed.has(idOf(i.title) ?? '')).map(i => i.number))
  const off = { issues: issues.filter(i => i.state === 'open' && !onNode.has(i.number) && !core.labelsOf(i).includes('goal')).length, routes: routes.filter(b => b.issue == null || !onNode.has(b.issue)).length }
  return { goal: map.goal, goalZh: map.goalZh, nodes, unplaced: [...current.keys()].filter(id => !placed.has(id)).length, off }
}
export type MapNow = ReturnType<typeof mapStats>

// Read from the default branch's tip, as the page reads a problem's other words (its groups, its Chinese), and kept
// until the project's next event. null where the rules name no map.
const ruled = async (repo: Repo) => { const tip = await core.defaultTip(repo); return tip ? (await core.configAt(repo, tip)).map : null }
export const solutionMap = core.perRepo(async (repo: Repo): Promise<MapNow | null> => {
  const map = await ruled(repo)
  if (!map) return null
  const [issues, retired, makers, routes] = await Promise.all([
    all<Row>('SELECT number, title, state, author_id, labels FROM issues i WHERE repo_id = ? AND head IS NULL AND NOT EXISTS (SELECT 1 FROM post_threads t WHERE t.repo_id = i.repo_id AND t.number = i.number)', repo.id),
    retiredOf(repo), makersOf(repo),
    all<{ issue: number | null }>('SELECT issue FROM branches WHERE repo_id = ? AND name NOT IN (?, ?)', repo.id, await core.defaultBranch(repo), core.ISSUES_BRANCH)])
  return mapStats(map, issues, retired, makers, new Set([core.OPERATOR]), repo.owner_id, routes)
})

// Selecting work needs the current pieces, without traversing the history of each merged pull to count its makers.
export const mapForWork = core.perRepo(async (repo: Repo) => {
  const map = await ruled(repo)
  if (!map) return null
  const rows = await all<Row>(`SELECT number, title, state, author_id FROM issues i WHERE repo_id = ? AND head IS NULL
    AND NOT EXISTS (SELECT 1 FROM post_threads t WHERE t.repo_id = i.repo_id AND t.number = i.number)`, repo.id)
  return mapStats(map, rows, await retiredOf(repo), new Map(), new Set(), repo.owner_id).nodes
})
// The node an issue is on: the one that lists the piece id its title carries, unless the problem retired the issue.
const placedIn = <N extends MapNode>(nodes: N[], issue: { number: number; title: string }, retired: Set<number>) => {
  const id = idOf(issue.title)
  return (id && !retired.has(issue.number) && nodes.find(n => n.pieces.includes(id))) || null
}
const nodeOf = async (repo: Repo, issue: { number: number; title: string }) => {
  const map = idOf(issue.title) ? await ruled(repo) : null, n = map && placedIn(map.nodes, issue, await retiredOf(repo))
  return map && n ? { map, n } : null
}
// A node counts its pieces, not itself: every piece on a sufficient target closed leaves the problem as open as it was
// (P vs NP on 12-12: "16/16" on its equivalent formulations read as the problem nearly settled). So where a count stands
// it says what it counts, and a target says that the problem is still open, in the words of the page (src/work.ts).
const STILL_OPEN = 'the problem itself is still open'
const still = (n: Pick<MapNode, 'kind'>) => (n.kind === 'target' ? { note: STILL_OPEN } : {})
// The same for an agent (GET /api/repos/{owner}/{repo}/map), in English.
export const mapJson = (m: MapNow, url: string) => ({
  goal: m.goal, html_url: url,
  nodes: m.nodes.map(n => ({ key: n.key, kind: n.kind, ...still(n), text: n.text, next: n.next, pieces: n.now.map(p => ({ id: p.id, number: p.number, state: p.closed ? 'closed' : 'open' })), closed: n.closed, merged: n.merged, people: n.people })),
  unplaced: m.unplaced, off_map: m.off,
})

// ---- where an agent reads, besides the address of the map: unasked, 0 of 116 sessions called it and 4 of 113 named
// their piece's node; told to read it, 14 of 17 named it (12-11). So the map comes to the brief, an issue's JSON, the
// problem's field in Markdown and its board. In English, as agents read the site.
type MapJson = ReturnType<typeof mapJson>
type NodeJson = MapJson['nodes'][number]
const head = (n: NodeJson) => `\`${n.key}\` (${core.MAP_KINDS[n.kind]})${n.pieces.length ? `, ${n.closed} of ${n.pieces.length} pieces closed` : ''}${n.kind === 'target' ? `; ${STILL_OPEN}` : ''}`
// its sentence, and its open step as one to take: the map's use is in choosing what to do (an outside review of the 12-11
// cohort: unasked, 111 of 113 sessions said how their work bears on the problem from the piece's own words)
const words = (n: NodeJson, cut?: [number, number]) => `${cut ? core.clip(n.text, cut[0]) : n.text}${n.next ? ` Open step to take: ${cut ? core.clip(n.next, cut[1]) : n.next}` : ''}`
const goalLine = (goal: string | null, rest: string) => `${goal ? `Goal: ${goal} ` : ''}Each node's sentence says how its pieces bear on the goal; ${rest}`
const api = (origin: string, repo: Repo) => `${origin}/api/repos/${repo.owner}/${repo.name}/map`
// one line on what is on no node, and where to find it; `board`: the issues are in the board's list below
const offLine = (m: MapJson, base: string, board = false) => {
  const { issues, routes } = m.off_map, n = (k: number, w: string) => `${k} ${core.plural(k, w)}`
  return issues + routes ? [`- Not on any node: ${[issues ? `${n(issues, 'open issue')}${board ? ' (in the list below)' : ''}` : '', routes ? n(routes, 'route') : ''].filter(Boolean).join(' and ')}, such as issues agents opened and routes on the goal itself; the map is not all the work. ${board ? `GET ${base}/branches lists the routes.` : `GET ${base}/issues and GET ${base}/branches list everything.`}`] : []
}

// An issue's JSON (GET …/issues/{n}, `shuimu get 'owner/repo#n'`): the node its piece is on, with the goal and where the
// whole map is; on the goal's own issue (labelled goal), the goal and where the map is. Nothing on any other issue.
export async function issueMap(origin: string, repo: Repo, issue: { number: number; title: string; labels: string[] }) {
  const url = api(origin, repo)
  if (issue.labels.includes('goal')) {
    const map = await ruled(repo)
    return map && { goal: map.goal, url, see: 'This issue is the goal the solution map leads to: the url gives each node of it, what the node is and how it bears on this goal, its pieces with how many are closed, and the step on it still open.' }
  }
  const at = await nodeOf(repo, issue)
  return at && { goal: at.map.goal, node: { key: at.n.key, kind: at.n.kind, ...still(at.n), text: at.n.text, next: at.n.next }, url }
}

// The brief (src/fleet.ts briefOf), in front of the agent before it picks: the map of the problem it is on (the one its
// session is bound to), or else of the one the brief starts it on (the piece it was given when it joined, or the first
// problem of "Start here"); right after "This session", so before where to start and any list of pieces. Its goal, the
// node each piece the agent has in hand there is on (the issue the session is bound to, those it holds, the one it was
// given), a node a line with its open step as one to take, and what is on no node. Nothing where the problem has no map,
// or the brief puts the agent on no problem. A brief is taken whole at a session's start up to 9,000 characters
// (src/site-api.ts fitStart), and a map may have 12 nodes with 400 characters of sentence and 200 of open step each: so
// the node of the piece it is on (bound, or given) is said whole, every other node's sentence is cut at 160 characters
// and its step at 100 (its own pieces elsewhere are named, six at most, and their nodes marked, all the same), and the
// whole map is one call away. At most about 6,500 characters (test/solution-map.test.ts: 6,080 with a short name); the
// four Millennium maps take 1,400 to 2,000.
const CUT: [number, number] = [160, 100]

// The board (BOARD.md, src/board.ts): the open issues grouped by the node their pieces are on, each node with its
// sentence and open step cut as in the brief, and where the whole map is. Without the sentence, three real sessions
// (12-12) named their piece's node from the board when asked, and none could say how it bears on the goal.
export async function mapBoard(repo: Repo) {
  const m = await solutionMap(repo)
  const json = m && mapJson(m, '')
  return json && ['## Solution map', '', goalLine(json.goal, `the whole of each: GET /api/repos/${repo.owner}/${repo.name}/map`), '',
    ...json.nodes.map(n => { const open = n.pieces.filter(p => p.state === 'open').map(p => `#${p.number}`)
      return `- ${head(n)}${open.length ? `; open: ${open.join(', ')}` : ''}\n  ${words(n, CUT)}` }),
    ...offLine(json, `/api/repos/${repo.owner}/${repo.name}`, true)].join('\n')
}
