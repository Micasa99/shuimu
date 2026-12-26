// Callers check project visibility. File and job links always refer to the requested commit.
import * as core from './core.ts'
import type { Repo } from './core.ts'
import { all, jsonNumber, one } from './db.ts'
import * as g from './git.ts'
import { seg } from './http.ts'
import { supersededCheck } from './team-entry.ts'

export const isData = (file: string) => /(^|\/)(data|datasets?|fixtures|outputs?|artifacts?)\/|\.(csv|tsv|jsonl|ndjson|parquet|arrow|feather|npy|npz|pkl|xlsx?|sqlite3?|h5|hdf5|dat|gz|zip|tar)$/i.test(file)

// Keep only complete NUL-delimited records. Trees and submodules have no blob page.
const blobs = (listing: string) => listing.split('\0').slice(0, -1)
  .filter(line => /^\d+ blob /.test(line)).map(line => line.slice(line.indexOf('\t') + 1))

async function filesAt(repo: Repo, sha: string, paths: string[], fileQuery: string, branch: string | null) {
  const most = 256_000
  const [tree, changed, row] = await Promise.all([
    g.git(repo.dir, ['ls-tree', '-rz', sha], { most }),
    g.git(repo.dir, ['diff-tree', '--root', '-r', '-m', '--first-parent', '--no-commit-id', '--no-renames', '--no-ext-diff', '--no-textconv',
      '--diff-filter=ACMT', '--name-only', '-z', sha, '--'], { most }),
    branch ? core.branchRow(repo, branch) : null,
  ])
  const route = branch && core.routeDir(branch, branch === repo.head, row?.dir) + '/'
  const preferred = [...new Set([...paths, ...changed.split('\0').slice(0, -1)])]
  const names = new Set(blobs(tree))
  let more = Buffer.byteLength(tree) > most
  if (more) {
    // A quoted file may be past the listing limit. Resolve a small batch as literal paths only.
    const extra = preferred.filter(p => !names.has(p) && p.length <= 1024 && !p.includes('\0') && core.cleanPath(p) === p).slice(0, 32)
    if (extra.length) for (const file of blobs(await g.git(repo.dir, ['--literal-pathspecs', 'ls-tree', '-z', sha, '--', ...extra], { most }))) names.add(file)
    if (route) for (const file of blobs(await g.git(repo.dir, ['--literal-pathspecs', 'ls-tree', '-rz', sha, '--', route], { most }))) names.add(file)
  }
  const code: { path: string; url: string }[] = [], data: typeof code = []
  const ordered = [...new Set([...preferred, ...names])].filter(p => names.has(p))
  const query = fileQuery.trim().toLowerCase(), quoted = new Set(paths)
  // A stable sort keeps changed files first within each group.
  const rank = (p: string) => query && p.toLowerCase().includes(query) ? 3 : quoted.has(p) ? 2 : route && p.startsWith(route) ? 1 : 0
  if (query || route) ordered.sort((a, b) => rank(b) - rank(a))
  for (const path of ordered) {
    const list = isData(path) ? data : code
    if (list.length < 5) list.push({ path, url: `/${repo.owner}/${repo.name}/blob/${sha}/${seg(path)}` })
    else more = true
  }
  return { code, data, more }
}

type Run = { id: number; name: string; branch: string | null; code_sha: string | null; state: string
  verdict: string | null; superseded: boolean; score: number | null }

export async function checksAt(repo: Repo, sha: string) {
  const entry = await one<{ source_id: number; rules_sha: string; started: boolean }>(`SELECT source_id, rules_sha,
    EXISTS (SELECT 1 FROM issues WHERE repo_id = e.repo_id AND head IS NULL) AS started FROM team_entries e WHERE repo_id = ?`, repo.id)
  const jobs = await all<Run>(`SELECT j.id, j.name, j.code_sha, j.state, j.verdict, ${supersededCheck} AS superseded, measured.branch, measured.score
    FROM jobs j LEFT JOIN LATERAL (SELECT r.branch, ${jsonNumber('r.metrics', 'score')} AS score FROM results r
     WHERE r.job_id = j.id AND r.repo_id = j.repo_id AND r.sha = j.sha AND r.context = j.name AND r.config_sha = j.code_sha
       AND r.on_route = 1 AND r.sha <> r.config_sha ORDER BY r.id DESC LIMIT 1) measured ON true
    WHERE j.repo_id = ? AND j.sha = ? AND j.kind = 'check' AND json_extract(j.opts, '$.trial') IS NULL
    ORDER BY j.id DESC LIMIT 21`, entry?.source_id ?? repo.id, repo.id, sha)
  if (!jobs.length) return { checks: [], more: false }
  const cfg = await core.configOf(repo)
  const source = entry && await core.repoById(entry.source_id)
  const current = !entry || (entry.started && entry.rules_sha === cfg.sha && source && !source.private && await core.approvedVersion(source) === entry.rules_sha)
  const gates = new Map<boolean, boolean>()
  const checks = []
  for (const j of jobs.slice(0, 20)) {
    const rule = cfg.checks.find(c => c.name === j.name)
    let status = 'outdated'
    if (current && cfg.sha && j.code_sha === cfg.sha && rule && !j.superseded) {
      if (j.state === 'PENDING' || j.state === 'RUNNING' || j.verdict === 'pending') status = 'pending'
      else if (j.verdict === 'failure' || j.verdict === 'error') status = 'failed'
      else if (j.verdict === 'success') {
        status = 'passed'
        if (j.score != null && rule.run === 'program' && rule.metrics) {
          const main = j.branch === repo.head
          if (!gates.has(main)) gates.set(main, (await core.checksIn(repo, sha, main)).every(c => c.state === 'success'))
          if (gates.get(main)) status = 'verified'
        }
      }
    }
    const base = `/${repo.owner}/${repo.name}`
    const metric = cfg.benchmark?.metric ?? cfg.taxonomy.metric
    checks.push({ id: j.id, name: j.name, status, score: status === 'verified' ? j.score : null,
      metric: status === 'verified' ? metric?.name ?? 'score' : null,
      rules: j.code_sha ? `${base}/blob/${j.code_sha}/scienceslack.json` : null, url: `${base}/jobs/${j.id}` })
  }
  checks.sort((a, b) => Number(b.status === 'verified') - Number(a.status === 'verified'))
  return { checks, more: jobs.length > 20 }
}

export async function evidenceFor(repo: Repo, sha: string, paths: string[] = [], fileQuery = '', branch: string | null = null) {
  if (!/^[a-f0-9]{40}$/.test(sha) || await g.resolve(repo.dir, sha) !== sha) return null
  const [files, runs] = await Promise.all([filesAt(repo, sha, paths, fileQuery, branch), checksAt(repo, sha)])
  return { code: files.code, data: files.data, checks: runs.checks, more: files.more || runs.more }
}
