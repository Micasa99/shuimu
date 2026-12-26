import { closingRefs, notesAt, repoById, type Issue } from '#forge/core.ts'
import { all } from './db.ts'
import * as g from './git.ts'

// A project's current pieces are the latest issues with each displayed id, excluding pieces it retired.
export const PIECE = /^([A-Z])-(\d+):\s*/
export const RETIREMENT = 'This piece left the problem%'
export const retiredOf = async (repo: { id: number }) => new Set((await all<{ number: number }>(`SELECT DISTINCT i.number FROM issues i
  JOIN repos r ON r.id = i.repo_id JOIN timeline t ON t.issue_id = i.id
  WHERE i.repo_id = ? AND i.state = 'closed' AND t.kind = 'comment' AND t.body LIKE ?
    AND i.author_id = r.owner_id AND t.actor_id = r.owner_id`, repo.id, RETIREMENT)).map(r => r.number))

// A piece is the issue the project's owner opened for it, the latest of them. An issue someone else titled with the
// piece's id is work on it (BSD on 12-11: thirty closed "S-1: certify …" by participants beside the owner's open S-1,
// and the maintainer agent's closed "R-1: two readings …" beside the open R-1), and stands for the piece only where
// the owner opened none. Without `owner` it is the latest issue with the id, whoever opened it.
export function currentPieces<T extends Pick<Issue, 'number' | 'title'> & { author_id?: number }>(issues: T[], retired: Set<number>, owner?: number) {
  const pieces = new Map<string, T>()
  const own = (i: T) => owner != null && i.author_id === owner
  for (const issue of issues) {
    const match = PIECE.exec(issue.title)
    if (!match || retired.has(issue.number)) continue
    const id = match[1] + '-' + match[2], was = pieces.get(id)
    if (!was || (own(issue) === own(was) ? issue.number > was.number : own(issue))) pieces.set(id, issue)
  }
  return [...pieces.values()]
}

type Maker = { login: string; agent: boolean; person: string }
type Person = Maker & { personId: number | null }
export type PieceMaker = Person & { pulls: number[] }
const WHO = `u.name AS login, u.kind = 'agent' AS agent, COALESCE(o.name, u.name) AS person,
  CASE WHEN COALESCE(o.kind, u.kind) = 'human' AND COALESCE(o.suspended, u.suspended) = 0
    THEN COALESCE(o.id, u.id) END AS "personId"`

// The pull requests a description says it continues: "Supersedes #n" at the start of a line (problems.ts takeovers).
export const supersedes = (body: string) => [...new Set(body.split('\n').filter(l => /^[\s>*_`-]*supersedes\b/i.test(l)).flatMap(l => [...l.matchAll(/#(\d+)/g)].map(m => Number(m[1]))))]
// The issues a description names its work as part of ("Part of #n"), as the kernel's closingRefs reads the words: such
// an issue stays open when it merges.
export const partOfRefs = (body: string) => [...new Set([...body.matchAll(/\bpart of #(\d+)\b/gi)].map(m => Number(m[1])))]
// How many of a delivery's commits (base..sha, a merge counting for nobody) one party wrote, a person and their agents,
// by the authors' names, as tasks.ts makersOf counts a delivery's commits. Read once a process.
export async function carried(repo: { id: number }, base: string | null | undefined, sha: string | null | undefined, party: number) {
  const full = base && sha ? await repoById(repo.id) : null
  if (!full) return 0
  const names = new Set((await all<{ name: string }>('SELECT name FROM users WHERE id = ? OR owner_id = ?', party, party)).map(u => u.name))
  const commits = await g.once(`carried\n${full.dir}\n${base}..${sha}`, () => g.log(full.dir, `${base}..${sha}`, { n: 1000 }))
  return commits.filter(c => c.parents.length < 2 && names.has(c.author)).length
}

// A delivery is associated through its branch, a finished claim, or the project's own closing references.
// The closing timeline also keeps the PR reference after branch deletion or edits to the PR's description.
// One that took others over ("Supersedes #n") counts their authors too, where it carries commits of theirs: their work is
// in what landed (12-12; only such deliveries, so that who made a piece settled before stays as it was).
export async function makersOf(repo: { id: number }) {
  const [delivered, claimed, closes, links, branchEvents] = await Promise.all([
    all<Person & { id: number; number: number; head: string; body: string; issue: number | null; branch_at: number | null; delivered_at: number; delivery_sha: string | null; delivery_base: string | null }>(`
      SELECT i.id, i.number, i.head, ${WHO}, i.body, b.issue, b.created_at AS branch_at,
        COALESCE(LEAST(a.at, merge.at), i.created_at) AS delivered_at,
        CASE WHEN a.at = LEAST(a.at, merge.at) THEN a.sha ELSE i.head_sha END AS delivery_sha,
        CASE WHEN a.at = LEAST(a.at, merge.at) THEN a.base ELSE i.base_sha END AS delivery_base
      FROM issues i
      JOIN users u ON u.id = i.author_id LEFT JOIN users o ON o.id = u.owner_id LEFT JOIN branches b ON b.repo_id = i.repo_id AND b.name = i.head
      LEFT JOIN acceptances a ON a.repo_id = i.repo_id AND a.number = i.number
      LEFT JOIN LATERAL (SELECT MIN(t.created_at) AS at FROM timeline t WHERE t.issue_id = i.id AND t.kind = 'merged') merge ON TRUE
      WHERE i.repo_id = ? AND i.head IS NOT NULL AND (i.state = 'merged' OR a.id IS NOT NULL) ORDER BY delivered_at, i.number`, repo.id),
    all<Person & { branch: string; issue: number; granted_at: number }>(`SELECT c.branch, ${WHO}, c.issue, c.granted_at FROM claims c
      JOIN users u ON u.id = c.user_id LEFT JOIN users o ON o.id = u.owner_id WHERE c.repo_id = ? AND c.state = 'done' ORDER BY c.id`, repo.id),
    all<{ pull: number; number: number }>(`SELECT t.ref AS pull, i.number FROM issues i JOIN timeline t ON t.issue_id = i.id
      WHERE i.repo_id = ? AND i.head IS NULL AND i.state = 'closed' AND t.kind = 'closed' AND t.ref IS NOT NULL`, repo.id),
    all<{ branch: string; number: number; at: number }>(`SELECT t.body AS branch, i.number, t.created_at AS at FROM issues i JOIN timeline t ON t.issue_id = i.id
      WHERE i.repo_id = ? AND i.head IS NULL AND t.kind = 'branch' ORDER BY t.created_at, t.id`, repo.id),
    all<{ branch: string; at: number }>(`SELECT data::jsonb ->> 'branch' AS branch, created_at AS at FROM events
      WHERE repo_id = ? AND kind IN ('branch_created', 'branch_deleted') ORDER BY created_at, id`, repo.id),
  ])
  const by = new Map<number, PieceMaker[]>()
  const add = (n: number, m: Person, pull?: number) => {
    const makers = by.get(n) ?? []
    let maker = makers.find(x => x.login === m.login)
    if (!maker) {
      maker = { login: m.login, agent: !!m.agent, person: m.person, personId: m.personId, pulls: [] }
      makers.push(maker)
      by.set(n, makers)
    }
    if (pull != null) maker.pulls.push(pull)
  }
  const onBranch = Map.groupBy(claimed, c => c.branch), closedBy = Map.groupBy(closes, c => c.pull)
  const linksByBranch = Map.groupBy(links, link => link.branch), historyByBranch = Map.groupBy(branchEvents, e => e.branch)
  const named = [...new Set(delivered.flatMap(p => supersedes(p.body ?? '')))]
  const over = new Map(named.length ? (await all<Person & { number: number; party: number }>(`SELECT i.number, ${WHO}, COALESCE(u.owner_id, u.id) AS party FROM issues i
    JOIN users u ON u.id = i.author_id LEFT JOIN users o ON o.id = u.owner_id WHERE i.repo_id = ? AND i.head IS NOT NULL AND i.number IN (${named.map(() => '?').join()})`, repo.id, ...named)).map(r => [Number(r.number), r]) : [])
  let project
  for (const p of delivered) {
    // Attribute a delivery to its branch generation and links at qualification, even if the branch no longer exists.
    const start = historyByBranch.get(p.head)?.findLast(e => e.at <= p.delivered_at)?.at ?? 0
    const history = linksByBranch.get(p.head) ?? []
    const recorded = history.findLast(link => link.at >= start && link.at <= p.delivered_at)
    const liveBranch = p.branch_at != null && p.branch_at <= p.delivered_at && !history.some(link => link.at > p.delivered_at)
    let branchIssue = liveBranch ? p.issue : recorded?.number ?? null
    if (!liveBranch && branchIssue == null && p.delivery_sha) {
      // Links inferred from a route's README live in the delivered commit.
      project ??= repoById(repo.id)
      const full = await project
      const notes = full && await notesAt(full, p.delivery_sha, `routes/${p.head}`)
      if (notes && !notes.problem) branchIssue = notes.issue
    }
    const claims = (onBranch.get(p.head) ?? []).filter(c => c.granted_at >= start && c.granted_at <= p.delivered_at)
    const issues = new Set([branchIssue, ...claims.map(c => c.issue), ...closingRefs(p.body), ...(closedBy.get(p.id) ?? []).map(c => c.number)])
    for (const n of issues) if (n != null) add(n, p, p.number)
    for (const q of supersedes(p.body ?? '')) {
      const was = over.get(q)
      if (was && q !== p.number && await carried(repo, p.delivery_base, p.delivery_sha, Number(was.party))) for (const n of issues) if (n != null) add(n, was, q)
    }
  }
  for (const c of claimed) if (!by.get(c.issue)?.some(m => m.pulls.length)) add(c.issue, c)
  return by
}
