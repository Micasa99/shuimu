// What is established about a problem: KNOWN.md on its default branch, one fact a line under three headings, each line
// naming where it comes from. The site reads it into the status page and checks every pointer against its own records;
// a line whose pointers it cannot find is shown all the same, marked unverified. The maintainer keeps the file (its
// bookkeeping reading, src/maintainer.ts) and anyone may propose a line in a pull request.
//
//   ## The judge rejects      what the project's checks refuse, whoever tries
//   ## Tried, did not work    with how often, by how many and under what conditions; struck once someone made it work
//   ## Mind                   how the environment or a check behaves that makes a result read wrong
//
// A pointer is `job 12` (or `jobs 29-36, 111`), `result 40`, `issue 7` (or `#7`, `pull 7`), `commit 1a2b3c4` or route
// `<branch>`. A struck line (~~like this~~) was overturned and stays on the page.
import * as core from './core.ts'
import type { Repo } from './core.ts'
import { one } from './db.ts'
import * as g from './git.ts'

export const KNOWN = 'KNOWN.md'
export const KINDS = { rejects: 'The judge rejects', tried: 'Tried, did not work', mind: 'Mind' } as const
export type Kind = keyof typeof KINDS
export type Entry = { kind: Kind; text: string; struck: boolean }
export type Line = Entry & { n: number; state: 'checked' | 'unverified' | 'overturned' | 'rules changed'; pointers: { ref: string; ok: boolean }[] }
const MAX = 16 * 1024 // the file's cap, as a route's notes have: what the maintainer writes keeps within it
export const READ = 1_000_000
const INTRO = `# Known\n\nWhat is established about this problem, one fact a line, each with where it comes from: job 12, result 40, issue 7, commit 1a2b3c4 or route \`<branch>\`. The site checks every pointer and shows the page in the project's status. Its maintainer keeps this file; propose a line in a pull request.\n`

const NONE = 'Nothing yet.' // what an empty section says
const kindOf = (heading: string): Kind | null => (/\breject/i.test(heading) ? 'rejects' : /\btried\b|did not work/i.test(heading) ? 'tried' : /\bmind\b/i.test(heading) ? 'mind' : null)
// The file's lines, in its order; a bullet under a heading that is none of the three is not a line of the page.
export function parse(text: string): Entry[] {
  const out: Entry[] = []
  let kind: Kind | null = null
  for (const l of text.split(/\r?\n/)) {
    const h = /^##\s+(.*)$/.exec(l)
    if (h) kind = kindOf(h[1])
    const b = /^[-*]\s+(.+)$/.exec(l)
    if (b && kind && b[1].trim() !== NONE) out.push({ kind, text: b[1].trim(), struck: /^~~/.test(b[1].trim()) })
  }
  return out
}
// The file, from its lines: the three headings in their order, each with its lines as given.
export const render = (entries: Entry[]) =>
  `${INTRO}${(Object.keys(KINDS) as Kind[]).map(k => `\n## ${KINDS[k]}\n\n${entries.filter(e => e.kind === k).map(e => `- ${e.text}`).join('\n') || `- ${NONE}`}\n`).join('')}`
// The lines that fit the file's cap. Room is made only from what was overturned, the lowest struck line first; a line
// that still holds is never dropped. null when those alone are over the cap: then nothing is to be written.
export function fitted(entries: Entry[]): { entries: Entry[]; dropped: number } | null {
  let es = entries, dropped = 0
  while (Buffer.byteLength(render(es)) > MAX) {
    const i = es.findLastIndex(e => e.struck)
    if (i < 0) return null
    es = es.filter((_, j) => j !== i)
    dropped++
  }
  return { entries: es, dropped }
}

// A pointer names its kind and ids of that kind's shape, so "the job that failed" or "a route to n = 6" is prose. Ids
// may come as members write them: "jobs 29-36, 111, 112" names both ends of the range and the two after it.
const UNIT = String.raw`(?!\s*(?:times?|hours?|h\b|minutes?|min\b|days?|members?|attempts?|seeds?|steps?|runs?|x\b|×|cpus?|cores?|gpus?|%))` // "results 3 times" and "jobs 2 hours" count, they do not point
const IDS = String.raw`#?\d+(?:\s*[-–]\s*\d+)?(?:\s*,\s*#?\d+(?:\s*[-–]\s*\d+)?)*\b` + UNIT
const POINTER = new RegExp(String.raw`\b(jobs?|results?|issues?|pulls?|prs?)\s+(${IDS})|\bcommits?\s+([0-9a-f]{7,40})\b|\broutes?\s+` + '`([^`\\s]+)`' + String.raw`|(?<![\w/])#(\d+)\b`, 'gi')
export const pointersIn = (text: string) => [...text.matchAll(POINTER)].flatMap(m => {
  if (m[1]) {
    const what = m[1].toLowerCase().replace(/s$/, '').replace(/^pr$/, 'pull')
    return [...new Set(m[2].match(/\d+/g))].map(id => ({ what, id }))
  }
  return [m[3] ? { what: 'commit', id: m[3].toLowerCase() } : m[4] ? { what: 'route', id: m[4] } : { what: 'issue', id: m[5] }]
})
// Which of these commits a repository has, asked of one git process (`cat-file --batch-check`, a line out for each line
// in) rather than one each: a process costs its worker's whole event loop a few milliseconds to start, and a KNOWN.md
// names up to seventy commits, checked again after every event on its project (12-08: shoal.club's home took 1.5 to 5 s).
// A commit, once in a repository, stays there, so one found is remembered for the process; one not found is asked again.
const kept = new Set<string>()
export async function commitsIn(dir: string, ids: string[]): Promise<Set<string>> {
  const ask = [...new Set(ids)].filter(id => /^[0-9a-f]{4,40}$/.test(id) && !kept.has(`${dir}\n${id}`))
  if (ask.length) {
    const out = (await g.run(dir, ['cat-file', '--batch-check'], { input: ask.map(id => `${id}^{commit}\n`).join(''), elsewhere: true })).out.toString().split('\n')
    // "<sha> commit <size>" for one it has; "<what was asked> missing" (or "ambiguous", for a short id two objects share)
    ask.forEach((id, i) => { if (out[i]?.split(' ')[1] === 'commit') kept.add(`${dir}\n${id}`) })
  }
  return new Set(ids.filter(id => kept.has(`${dir}\n${id}`)))
}
// Whether the site has what a pointer names, in this project. Given the current version of a benchmark's verifier, a
// result that an earlier version judged is found but no longer counts ('old'). `commits`: those of the text's commit
// pointers the repository has (commitsIn), asked together beforehand.
async function found(repo: Repo, p: { what: string; id: string }, commits: Set<string>, version?: number): Promise<boolean | 'old'> {
  const n = Number(p.id)
  if (p.what === 'job') return Number.isInteger(n) && !!(await core.jobById(repo, n))
  if (p.what === 'result') {
    const r = Number.isInteger(n) ? await one<{ config_sha: string | null }>('SELECT config_sha FROM results WHERE repo_id = ? AND id = ?', repo.id, n) : undefined
    if (!r) return false
    return version !== undefined && (await core.versionAt(repo, r.config_sha)) !== version ? 'old' : true
  }
  if (p.what === 'issue' || p.what === 'pull') return Number.isInteger(n) && !!(await core.issueByNumber(repo, n))
  if (p.what === 'commit') return commits.has(p.id)
  return !!(await core.branchRow(repo, p.id)) || !!(await g.resolve(repo.dir, `refs/heads/${p.id}`))
}
const commitsNamed = (repo: Repo, pointers: { what: string; id: string }[]) => commitsIn(repo.dir, pointers.filter(p => p.what === 'commit').map(p => p.id))
// Whether a text rests on the site's records: null when it names nothing, else whether the site has all it names.
export async function grounded(repo: Repo, text: string) {
  const names = pointersIn(text)
  if (!names.length) return null
  const commits = await commitsNamed(repo, names)
  return (await Promise.all(names.map(p => found(repo, p, commits)))).every(Boolean)
}
// KNOWN.md at a commit never changes: each project's last one read is kept, so its next event reads no file again
// unless the default branch moved (one a project, not one a commit, so a busy project keeps no more than its latest).
const lastText = new Map<number, { sha: string; text: Promise<string | undefined> }>()
function knownText(repo: Repo, sha: string) {
  let hit = lastText.get(repo.id)
  if (hit?.sha !== sha) {
    // a file over its cap (a pull request may bring one) is still read whole
    const entry = { sha, text: g.text(repo.dir, sha, KNOWN, READ).catch(e => { if (lastText.get(repo.id) === entry) lastText.delete(repo.id); throw e }) }
    lastText.set(repo.id, (hit = entry))
  }
  return hit.text
}
// The page: KNOWN.md at the default branch's head, each line with its pointers checked. Kept until the project's next
// event (core.perRepo): every status asks for it, and a bookkeeping reading twice.
export const knownOf = core.perRepo(async (repo: Repo): Promise<{ sha: string | null; lines: Line[] }> => {
  const head = await core.defaultBranch(repo)
  // the default branch's tip as the database keeps it on every move (fresh: a caller's Repo may predate the move)
  const sha = (await core.repoById(repo.id))?.head_sha ?? (head ? await g.resolve(repo.dir, `refs/heads/${head}`) : null)
  const text = sha ? await knownText(repo, sha) : undefined
  if (!sha || text === undefined) return { sha, lines: [] }
  const version = (await core.configOf(repo)).benchmark?.version
  const entries = parse(text)
  // every commit the page names, asked of git together
  const commits = await commitsNamed(repo, entries.flatMap(e => pointersIn(e.text)))
  const lines = await Promise.all(entries.map(async (e, i) => {
    const pointers = await Promise.all(pointersIn(e.text).map(async p => ({ ref: `${p.what} ${p.id}`, ok: await found(repo, p, commits, version) })))
    const state: Line['state'] = e.struck ? 'overturned' : !pointers.length || pointers.some(p => p.ok === false) ? 'unverified' : pointers.some(p => p.ok === 'old') ? 'rules changed' : 'checked'
    return { ...e, n: i + 1, state, pointers: pointers.map(p => ({ ref: p.ref, ok: p.ok !== false })) }
  }))
  return { sha, lines }
})

// What the maintainer's bookkeeping asks for, applied to the lines as it read them (numbered from 1 in the file's
// order): add a line at the top of its section, replace a line's text, or strike one with the reason after it. What
// it writes has no @ before a name: a pushed @name notifies whoever it names (swarmforge pushMentions), past the rule
// on who is told, and a line someone wrote with one would notify again when struck.
export type Op = { op: 'add'; kind: Kind; text: string } | { op: 'edit'; n: number; text: string } | { op: 'strike'; n: number; why: string }
const plain = (s: string) => s.replace(/@(?=[\w-])/g, '').trim()
export function apply(entries: Entry[], ops: Op[]): Entry[] {
  const es = entries.map(e => ({ ...e }))
  const added: Entry[] = []
  for (const o of ops) {
    if (o.op === 'add') added.push({ kind: o.kind, text: plain(o.text), struck: false })
    else if (!es[o.n - 1]) continue
    else if (o.op === 'edit') es[o.n - 1].text = plain(o.text)
    else if (!es[o.n - 1].struck) Object.assign(es[o.n - 1], { text: plain(`~~${es[o.n - 1].text}~~ ${o.why}`), struck: true })
  }
  return [...added, ...es]
}
