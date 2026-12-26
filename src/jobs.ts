// Jobs and runners: the site's compute, used the way Slurm is. A job is a batch script with #SBATCH directives,
// submitted with sbatch from a clone (public/slurm.sh) at a commit the site has; runners lease jobs and run them; what a
// job leaves in its submit directory comes back as a commit on refs/jobs/<id>. A project's checks are batch scripts of
// its own, run on every push and on what every job leaves, with its approved version as the code and that commit as
// input; the result is a status on the commit. The collaboration rules (who maintains a project, statuses, claims)
// come from swarmforge.
import { randomBytes } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, matchesGlob } from 'node:path'
import { bot, branchRow, bySite, canModerate, canRead, checksOf, checksText, cleanPath, clip, closingRefs, comment, createIssue, defaultBranch, defaultTip, event, fail, isAdmin, isMaintainer, issueByNumber, ISSUES_BRANCH, labelsOf, LIMITS, listIssues, listRepos, merge, mergeState, mustClaim, onEvent, onPush, pushDenial, recordStatus, refDenial, renewClaims, repoById, repoByName, review, routeDir, roleIn, routeRefs, sameParty, sha256, signature, statusesFor, timelineOf, trustedIn, updateIssue, userById, admins, maintainersOf, userByName, type Issue, type Repo, type User, membersOf, asAdmin, record, onSuspend } from '#forge/core.ts'
import { all, asBigint, asJson, DATA, int, jsonField, jsonIds, jsonMerge, jsonSet, maxOf, once, one, run, same, transaction, upsert } from '#forge/db.ts'
import * as g from '#forge/git.ts'
import { servable } from './git.ts'
import { jsonNumber } from './db.ts'
import { failWith } from './errors.ts'
import { KNOWN } from './known.ts'
import { actOnKeep, forAdds, forOwn, forDocs, KEEP, keepDue, keepMaterial, LOOK, plain, PROMPT, toKeeper } from './maintainer.ts'
import { grounded } from './known.ts'
import { addReport, reportsOn, standing } from './reports.ts'
import { approvalOf, approvedVersion, keepResult, resultsAt, RULES } from './results.ts'
import { claimPlan, holds, type Plan, settled } from './reuse.ts'
import { houseState, keeperOf, limitOf, limitWords } from './duty-state.ts'
import { DISPLAY, LANGS, NEEDS, OPERATOR, scoreOf, specOf, TOPIC_LABELS, type Editions, type Score } from './spec.ts'
import { isWork, isWriting, mergedWork, onlyWriting } from './writing.ts'
import { canDeclineContribution, declineContribution } from './contribution-decisions.ts'
import { partOfRefs } from './piece-completion.ts'

// Once (11-16): a part of a reusing check was told by its summary, and is told by its reason now (Part); the parts from
// before are marked so, by the plan they were given.
await once('part-reason', async () => {
  await run(`UPDATE jobs SET reason = 'Part' WHERE kind = 'check' AND state = 'COMPLETED' AND summary GLOB 'Part: *' AND ${jsonField('opts', 'plan.more')} = 'true'`)
})
// Once (11-17): a run its runner stopped as it shut down was told by the runner's words in its summary, and is told by
// its reason now, which endJob sets from what the runner says (HALTED); the runs from before are marked by their words.
await once('shutdown-reason', async () => {
  await run("UPDATE jobs SET reason = 'Shutdown' WHERE kind IN ('check', 'batch') AND state IN ('FAILED', 'COMPLETED') AND reason IS NULL AND summary GLOB '*DUE TO NODE SHUTDOWN*'")
})
// A check's verdict as its row says it, worked out as it is read (VIRTUAL: nothing is stored, rows from before too):
// none for another kind of job, or while it waits or runs; pending for a part (reason Part: a run that verified some of
// its commit's claims with more left for the runs that follow, SS_CLAIM_SLICE), which judged no commit; none for a run
// that could not judge, which is queued again (cancelled, its machine lost, or stopped as its runner shut down: reason
// Shutdown); else what its end says: exit 0 passes, exit 1 or its time running out fails, any other end could not judge.
// Every reader of a run's verdict reads it here: queueChecks (judged, the content key), the twins, STANDS, a wait. A part
// and a stop are told by the row's reason, which only endOnce writes: never by its opts (a plan is 100 KB and more), nor
// by its summary, which a check's own last line may begin with as well ("part: 12 of 12 instances solved" made a check
// that judged its commit run again at every sweep). The column is schema.sql's (jobs.verdict).

const now = () => Date.now()
// f's answer for each key, worked out once: kept for as long as the function is, or as `kept` is (a WeakMap's key).
export const memo = <K, V>(f: (k: K) => V, kept: { has(k: K): boolean; get(k: K): V | undefined; set(k: K, v: V): unknown } = new Map<K, V>()) =>
  (k: K) => { if (!kept.has(k)) kept.set(k, f(k)); return kept.get(k) as V }

// ---- Slurm's formats --------------------------------------------------------------------

// --time as Slurm writes it: minutes, MM:SS, HH:MM:SS, D-HH, D-HH:MM or D-HH:MM:SS. Seconds, or null.
function parseTime(v: string): number | null {
  let m: RegExpExecArray | null
  if ((m = /^(\d+)-(\d+)(?::(\d+)(?::(\d+))?)?$/.exec(v))) return ((+m[1] * 24 + +m[2]) * 60 + +(m[3] ?? 0)) * 60 + +(m[4] ?? 0)
  if ((m = /^(\d+):(\d+):(\d+)$/.exec(v))) return (+m[1] * 60 + +m[2]) * 60 + +m[3]
  if ((m = /^(\d+):(\d+)$/.exec(v))) return +m[1] * 60 + +m[2]
  if ((m = /^(\d+)$/.exec(v))) return +m[1] * 60
  return null
}
// Megabytes: 4096, 512M, 8G, 1T (M when there is no unit, as in Slurm).
function parseMem(v: string): number | null {
  const m = /^(\d+(?:\.\d+)?)([KMGT]?)B?$/i.exec(v.trim())
  return m ? Math.ceil(Number(m[1]) * ({ K: 1 / 1024, M: 1, G: 1024, T: 1024 * 1024, '': 1 } as Record<string, number>)[m[2].toUpperCase()]) : null
}
// Elapsed time as squeue and sacct print it.
export const clock = (s: number, wide = false) => {
  const d = Math.floor(s / 86_400)
  const [h, m, sec] = [Math.floor((s % 86_400) / 3600), Math.floor((s % 3600) / 60), Math.floor(s % 60)]
  const two = (n: number) => String(n).padStart(2, '0')
  return d ? `${d}-${two(h)}:${two(m)}:${two(sec)}` : wide || h ? `${two(h)}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`
}

// A path that leaves the directory it is read in: --output, as written and once %x is the job's name (the runner writes
// that file itself, outside any sandbox).
const outside = (p: string) => p.startsWith('/') || p.split('/').includes('..')
type Opts = { name?: string; time?: number; cpus?: number; mem?: number; gpus?: number; partition?: string; output?: string; checkpoint?: number }
const SUPPORTED = '-J/--job-name, -t/--time, -c/--cpus-per-task, --mem, --gres=gpu:N or -G/--gpus, -o/--output, -p/--partition, --checkpoint=<minutes> (and -N/--nodes=1, -n/--ntasks=1)'
const SHORT: Record<string, string> = { J: 'job-name', t: 'time', c: 'cpus-per-task', o: 'output', p: 'partition', G: 'gpus', N: 'nodes', n: 'ntasks', e: 'error', a: 'array', d: 'dependency' }
const TAKES = new Set(['job-name', 'time', 'cpus-per-task', 'mem', 'gres', 'gpus', 'output', 'partition', 'nodes', 'ntasks', 'error', 'array', 'dependency', 'checkpoint'])
// The #SBATCH lines at the top of a script (they end at its first command, as in Slurm), then the command line's
// options, which win.
export function parseSbatch(script: string, args: string[]) {
  const tokens: string[] = []
  for (const line of script.split('\n')) {
    const t = line.trim()
    if (!t || (t.startsWith('#') && !/^#SBATCH\b/.test(t))) continue
    if (!t.startsWith('#SBATCH')) break
    tokens.push(...t.slice(7).trim().split(/\s+/).filter(Boolean))
  }
  tokens.push(...args)
  const opts: Opts = {}
  const problems: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    let key: string
    let value: string | undefined
    if (t.startsWith('--')) {
      const eq = t.indexOf('=')
      key = eq > 0 ? t.slice(2, eq) : t.slice(2)
      value = eq > 0 ? t.slice(eq + 1) : undefined
    } else if (/^-[A-Za-z]/.test(t)) {
      key = SHORT[t[1]] ?? t.slice(0, 2)
      value = t.length > 2 ? t.slice(2).replace(/^=/, '') : undefined
    } else {
      problems.push(`"${t}" is not an option`)
      continue
    }
    if (value === undefined && TAKES.has(key)) value = tokens[++i]
    const v = value ?? ''
    const bad = (why: string) => problems.push(`--${key}=${v}: ${why}`)
    switch (key) {
      case 'job-name': // never dots alone: --output's %x is the name, and %x/%x/x was ../../x
        if (/^[\w.+-]{1,60}$/.test(v) && !/^\.+$/.test(v)) opts.name = v
        else bad('use letters, digits and . _ + - (at most 60, not dots alone)')
        break
      case 'time': {
        const s = parseTime(v)
        if (s && s > 0) opts.time = s
        else bad('write minutes, MM:SS, HH:MM:SS or D-HH:MM:SS')
        break
      }
      case 'cpus-per-task':
        if (/^[1-9]\d{0,3}$/.test(v)) opts.cpus = Number(v)
        else bad('a whole number of CPUs')
        break
      case 'mem': {
        const mb = parseMem(v)
        if (mb && mb > 0) opts.mem = mb
        else bad('a size like 512M or 8G')
        break
      }
      case 'gres': {
        const m = /^gpu(?::[\w-]+)?:(\d+)$/.exec(v)
        if (m) opts.gpus = Number(m[1])
        else bad('only gpu:N (or gpu:<type>:N) is offered here')
        break
      }
      case 'gpus': {
        const m = /^(?:[\w-]+:)?(\d+)$/.exec(v)
        if (m) opts.gpus = Number(m[1])
        else bad('a number of GPUs')
        break
      }
      case 'output':
        if (v && !outside(v)) opts.output = v
        else bad('a path inside the submit directory')
        break
      case 'partition':
        if (/^[\w-]{1,40}$/.test(v)) opts.partition = v
        else bad('a partition name')
        break
      // not Slurm's: every N minutes, what the job has written so far comes back (its checkpoints), so a job that is
      // killed or loses its machine still leaves them
      case 'checkpoint':
        if (/^[1-9]\d{0,3}$/.test(v)) opts.checkpoint = Number(v)
        else bad('a whole number of minutes')
        break
      case 'nodes':
      case 'ntasks':
        if (v !== '1') bad('jobs here run as one task on one node')
        break
      case 'error':
        problems.push('--error is not offered: stdout and stderr both go to --output')
        break
      case 'array':
      case 'dependency':
        problems.push(`--${key} is not offered here; submit one job per script`)
        break
      default:
        problems.push(`unrecognized option "${t}"`)
    }
  }
  return { opts, problems }
}

// ---- what a project offers: scienceslack.json at its approved version -------------------------

// The version that counts is the approved one, the commit tagged `checks` (results.ts). A project names its partitions
// (limits for a job), its checks (batch scripts run on every push and on what every job leaves, with that tree as
// input), whose jobs wait for a maintainer (approval: maintainers, the default, holds everyone's from outside the
// project; first-time only theirs who have yet to have a pull request taken into the default branch; none nobody's),
// and whether the site's maintainer reads its pull requests and new issues (review).
// A check may name an image of its own (`{"path": …, "image": …}`): a judge's code can live there, where agents and
// their jobs never see it.
type Partition = { name: string; max_time: number; default_time: number; max_cpus: number; max_mem: number; max_gpus: number }
// A check that measures names the file its script writes the score to (`metrics`, see spec.ts); Shuimu keeps the score
// when the check passes (results.ts). The same file also files the problem (spec.ts). A check is a gate unless it says
// `"gate": false`: then it informs (whether a change improves on the default branch, say) and a merge does not wait on
// it, so a sound tool, audit or negative result can go in without beating anything.
// A check may say what it reads (`"reads": ["n11.txt", …]`, in the folder of the route it judges, or from the project's
// root with a leading /): its verdict then follows those files alone (contentKey). Saying so is the maintainers' word
// that the check is a function of those files; one that says nothing (a measure of speed, say, may differ from run to
// run) runs on every new commit, as it always did.
// A check may also say which changes it judges, as a GitHub Actions workflow does: `paths` (globs: it runs when a file
// the commit changes matches one) and `paths_ignore` (it does not when every one matches); see runsOn. The two answer
// different questions: paths, whether a commit is worth a check at all (none is queued when not); reads, whether a
// check that is queued has to run or an earlier run's verdict stands.
// `"reuse": "claims"` is a third, finer answer for a check of partial results (reuse.ts): the check runs, and is told
// as it is leased which claims/<name>/ folders the site has no verdict for, so it verifies those alone. reads keys a
// whole verdict on the files a check declares; reuse keys each claim's verdict on that claim's own content. A check
// may say both: a commit whose declared files were judged before is settled without a run, and one that has to run
// gets its plan. `priority`: a check leased ahead of others (a quick one ahead of a long one).
// A check is run in one of three ways (`run`), and says in its own words what method it is (`method`: "certificate",
// "model review", "recomputation"; the site ranks none of them, it shows them beside every verdict):
// - program, the default: the batch script at `path`, on a runner the project's maintainers trust;
// - read: the site's maintainer reads the pull request, in one call to a model or looking further with tools (runner.ts),
//   with what the project asks of it (`ask`, a file at the approved version) beside its AGENTS.md section; the verdict
//   says which model read;
// - report: someone outside the author's party verified it on a machine of their own and says so (fileReport): `by`
//   says whose reports count (others, or the project's maintainers alone) and `parties` how many independent ones.
// Which of them a merge waits on is the project's to say (`gate`), as for any check.
export const RUNS = ['program', 'read', 'report'] as const
type Check = { name: string; path: string; image: string; metrics: string; gate: boolean; reads: string[]; whenFile: string; main: boolean; paths: string[]; paths_ignore: string[]; reuse: boolean; priority: number
  run: (typeof RUNS)[number]; method: string; ask: string; by: 'others' | 'maintainers'; parties: number }
type Config = { sha: string | null; image: string; setup: string; partitions: Partition[]; checks: Check[]; approval: 'maintainers' | 'first-time' | 'none'; review: boolean; people: boolean; maintain: string[]; issueVerifiers: Record<string, unknown>; data: string } & ReturnType<typeof specOf>
const DEFAULT_PARTITION: Partition = { name: 'main', max_time: 3600, default_time: 600, max_cpus: 4, max_mem: 8192, max_gpus: 0 }
// What a commit's scienceslack.json says never changes, so it is read once per process.
export const configAt = (repo: Repo, sha: string | null): Promise<Config> => g.once(`config\n${repo.dir}\n${sha}`, () => readConfig(repo, sha))
async function readConfig(repo: Repo, sha: string | null): Promise<Config> {
  const text = sha ? await g.text(repo.dir, sha, 'scienceslack.json', 100_000) : undefined
  // A file that is no JSON, or JSON that is no object (`null`, a list), says nothing; so does a partition that is no
  // object. A pull request's head is read here too (queueTrial), and whatever a stranger wrote there must not throw in
  // the push hook or stop a runner's sweep (11-22 review).
  const plain = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
  let spec: Record<string, any> = {}
  try {
    const parsed: unknown = text ? JSON.parse(text) : {}
    if (plain(parsed)) spec = parsed
  } catch {}
  const parts = Object.entries((plain(spec.partitions) ? spec.partitions : {}) as Record<string, Record<string, unknown>>).filter(([name, p]) => /^[\w-]{1,40}$/.test(name) && plain(p)).map(([name, p]): Partition => ({
    name,
    max_time: parseTime(String(p.max_time ?? '')) ?? DEFAULT_PARTITION.max_time,
    default_time: parseTime(String(p.default_time ?? '')) ?? Math.min(DEFAULT_PARTITION.default_time, parseTime(String(p.max_time ?? '')) ?? DEFAULT_PARTITION.max_time),
    max_cpus: Number(p.max_cpus) || DEFAULT_PARTITION.max_cpus,
    max_mem: parseMem(String(p.max_mem ?? '')) ?? DEFAULT_PARTITION.max_mem,
    max_gpus: Number(p.max_gpus) || 0,
  }))
  const checks = Object.entries((spec.checks ?? {}) as Record<string, unknown>).flatMap(([name, v]): Check[] => {
    const { path, image, metrics, gate, reads, on, paths, paths_ignore, reuse, priority, run, method, ask, by, parties } = (typeof v === 'string' ? { path: v } : v ?? {}) as Record<string, unknown>
    const how = RUNS.find(r => r === run) ?? 'program'
    // a check that is read or reported has no script: its name alone declares it
    const clean = how !== 'program' ? '' : typeof path === 'string' ? cleanPath(path) : null
    // The verdict is keyed on exactly what is said here. A list that cannot be read as written (an entry that is no clean
    // path, a * or ? before a path's last part, which nothing expands, or more than 40) would key it on less than the
    // check reads and carry a verdict over to files nobody judged: such a check has said nothing, and runs on every commit.
    const said: unknown[] = Array.isArray(reads) ? reads : []
    const named = said.map(r => {
      if (typeof r !== 'string') return null
      const root = r.startsWith('/'), c = cleanPath(root ? r.slice(1) : r)
      return c && !/[*?]/.test(c.split('/').slice(0, -1).join('/')) ? (root ? `/${c}` : c) : null
    })
    const read = said.length <= 40 && named.every(p => p !== null) ? (named as string[]) : []
    const globs = (x: unknown) => [x ?? []].flat().filter((s): s is string => typeof s === 'string' && s !== '') // a list, or one
    // a name the site posts its own verdicts under (SITE_CONTEXTS, below the trial section) is no check's: its status would
    // stand for the site's
    return /^[\w./-]{1,40}$/.test(name) && clean !== null && !SITE_CONTEXTS.has(name) ? [{ name, path: clean, image: typeof image === 'string' ? image : '', metrics: (typeof metrics === 'string' && cleanPath(metrics)) || '', gate: gate !== false, reads: read, whenFile: plain(v) && typeof v.when_file === 'string' ? cleanPath(v.when_file) || '' : '', main: on === 'main', paths: globs(paths), paths_ignore: globs(paths_ignore),
      reuse: reuse === 'claims', priority: Number.isFinite(Number(priority)) ? Number(priority) : 0,
      run: how, method: typeof method === 'string' ? method.replace(/[^\w .,+/-]/g, '').trim().slice(0, 40) : '', ask: (how === 'read' && typeof ask === 'string' && cleanPath(ask)) || '',
      by: by === 'maintainers' ? 'maintainers' : 'others', parties: Number.isInteger(parties) && (parties as number) >= 1 && (parties as number) <= 9 ? (parties as number) : 1 }] : []
  })
  // a film, or an edition of it, whose file this commit lacks is none: a site folder (problems/) names films that only
  // some servers have had installed; and so is one over what the site sends of a file (servable)
  const said = specOf(spec), film = said.film
  if (film && sha) {
    const ex = film.explainer, cuts = (c: { editions: Editions }) => Object.values(c.editions).map(e => e.file)
    const have = await servable(repo.dir, sha, [film.file, ...cuts(film), ...(ex ? [ex.file, ...cuts(ex)] : [])]).catch(() => new Set<string>())
    const only = (c: { editions: Editions }) => Object.fromEntries(Object.entries(c.editions).filter(([, e]) => have.has(e.file)))
    said.film = have.has(film.file) ? { ...film, editions: only(film), explainer: ex && have.has(ex.file) ? { ...ex, editions: only(ex) } : null } : null
  }
  // a check the site's maintainer reads is asked for by the project itself: it is read even where `review` does not say
  // so, since nothing else gives it a verdict, and one that gates would then never pass
  return { sha, issueVerifiers: plain(spec.issue_verifiers) ? spec.issue_verifiers : {}, image: String(spec.image ?? ''), setup: String(spec.setup ?? ''), data: String(spec.data ?? ''), partitions: parts.length ? parts : [DEFAULT_PARTITION], checks, approval: spec.approval === 'none' || spec.approval === 'first-time' ? spec.approval : 'maintainers', review: spec.review === true || checks.some(c => c.run === 'read'),
    // whoever posts a problem says whether a person reviews its work ("human_review": false: nobody does, see `keeper`)
    people: spec.human_review !== false,
    // what else the project asks of the site's maintainer beside reading its pull requests and issues: "known" has it keep KNOWN.md
    maintain: Array.isArray(spec.maintain) ? spec.maintain.filter((x: unknown): x is string => x === KEEP) : [], ...said }
}
export const configOf = async (repo: Repo, version?: string) => configAt(repo, await approvedVersion(repo, version))
// The version of a benchmark's verifier that judged what was measured under these rules (1 where none is said).
export const versionAt = async (repo: Repo, sha: string | null) => (sha ? ((await configAt(repo, sha)).benchmark?.version ?? 1) : 1)

// ---- the rules in force, approved by people ------------------------------------------------------------

// A person who maintains the project approves its rules at a commit of the default branch, as they could by pushing the
// tag (swarmforge's refDenial says who may). The default branch's tip and the open pull requests into it are judged
// again under them, since a pass under earlier rules is no pass under these: the tip is queued as a push to it is
// (onPush), so what was adopted has a verdict under them without waiting for the next push or a runner's return
// (judgeServed); queueChecks queues nothing it has queued or judged under them already, and runs no check that did not
// change: one whose verdict a commit had under the version before is carried to it (heldOver). The site's maintainer
// reads each pull request again once that is in, but where what changed only shows the problem (shownOnly): its reading
// stands then, unless one is under way, which would end under rules since moved and decide nothing (actOnPull).
// 12-12: the keeper's eleven approvals of map edits on P vs NP and BSD each queued 16 to 28 builds and as many
// challenges again, and a build there takes four to seven hours.
export async function approveRules(u: User, repo: Repo, sha?: string, pull?: number, revoke = false) {
  const why = await refDenial(u, repo)
  if (why) fail(403, `You cannot approve this project's rules: ${why}`)
  const head = (await defaultBranch(repo)) ?? ''
  const tip = (head && (await defaultTip(repo))) || fail(422, 'This project has no default branch yet.')
  const at = sha ? ((await g.resolve(repo.dir, sha)) ?? fail(404, `No commit ${sha}.`)) : tip
  if (at !== tip && !(await g.isAncestor(repo.dir, at, tip))) fail(422, `${at.slice(0, 7)} is not on "${head}": rules are approved from the default branch.`)
  // The tag as it stands, which the move must find (the people who maintain a project may have pushed an annotated
  // one), and the commit it names.
  const [tag, before] = (await g.git(repo.dir, ['rev-parse', RULES, `${RULES}^{commit}`]).catch(() => '')).split('\n')
  if (before === at) return at
  await g.updateRef(repo.dir, RULES, at, tag || g.ZERO)
  await run('DELETE FROM revoked WHERE repo_id = ? AND sha = ?', repo.id, at) // approved again, it counts again
  // a person has now read this version: its checks all run from it (a revocation goes back to a version as it was)
  if (!pull && !revoke) await run('DELETE FROM check_code WHERE repo_id = ? AND version = ?', repo.id, at)
  await event(repo, u, 'ref_moved', { ref: RULES, before: before || g.ZERO, after: at, ...(pull ? { pull } : {}), ...(revoke ? { revoke: true } : {}) })
  const reread = !before || !(await shownOnly(repo, before, at).catch(() => false))
  await queueChecks(repo, u, head, tip)
  for (const pr of (await listIssues(repo, { pulls: true, state: 'open', limit: 200 })).filter(p => p.base === head)) {
    const sha = await g.resolve(repo.dir, `refs/heads/${pr.head}`)
    if (!sha) continue
    await queueChecks(repo, u, pr.head!, sha)
    if (reread || (await one("SELECT 1 FROM jobs WHERE repo_id = ? AND kind = 'review' AND issue = ? AND state IN ('PENDING', 'RUNNING')", repo.id, pr.number))) await queueReading(repo, pr.number)
  }
  return at
}
// A commit's rules file as written; null where it is no JSON object.
const specAt = async (repo: Repo, sha: string) => {
  try {
    const spec: unknown = JSON.parse((await g.text(repo.dir, sha, 'scienceslack.json', 100_000)) ?? '{}')
    return spec && typeof spec === 'object' && !Array.isArray(spec) ? (spec as Record<string, unknown>) : null
  } catch {
    return null
  }
}
// The keys of scienceslack.json that the reading and the merge go by, and no check's run: whether the site reads pull
// requests (review) and a person reviews (human_review), whose batch jobs wait for a release (approval), what else the
// maintainer keeps (maintain), what evidence a piece takes (issue_verifiers), what the reading takes in alone
// (adds_only), a request's terms (request).
const READING = ['review', 'approval', 'human_review', 'maintain', 'issue_verifiers', 'adds_only', 'request']
// Whether rules approved at `at` in place of `before` change only what shows the problem: of the files that judge
// (judging), scienceslack.json alone, and in it only its DISPLAY keys; and no check of the project is read, since a read
// check's verdict is a reading's under the rules it was queued with. Anything else is read again: AGENTS.md (what the
// maintainer is told), checks/, a check's entry, issue_verifiers, review, approval, human_review.
async function shownOnly(repo: Repo, before: string, at: string) {
  if ((await configAt(repo, at)).checks.some(c => c.run === 'read') || (await judging(repo, before, at)).some(f => f !== 'scienceslack.json')) return false
  const [a, b] = await Promise.all([specAt(repo, before), specAt(repo, at)])
  const kept = (spec: Record<string, unknown>) => JSON.stringify(Object.entries(spec).filter(([k]) => !DISPLAY.includes(k)))
  return !!a && !!b && kept(a) === kept(b)
}
// A person who maintains the project and puts its first rules on the default branch approves them by that move: a new
// project's owner, the catalog's import. A pull request's merge adopts what it brings and approves nothing, so first
// rules that come by one wait for approval like any. After that the rules change only as someone approves them.
async function approveFirst(repo: Repo, u: User, branch: string, sha: string) {
  if ((await refDenial(u, repo) || branch !== (await defaultBranch(repo)) || (await approvedVersion(repo)))) return
  if (await one('SELECT 1 FROM issues WHERE repo_id = ? AND merged_sha = ?', repo.id, sha)) return
  if (!(await g.present(repo.dir, sha, ['scienceslack.json'])).size) return
  try {
    await g.updateRef(repo.dir, RULES, sha, g.ZERO)
  } catch {
    return // another process tagged it first
  }
  await event(repo, u, 'ref_moved', { ref: RULES, before: g.ZERO, after: sha, first: true })
}
// A person who maintains the project takes back the rules in force: the version approved before them judges again (the
// tag moves back, and what that queues is approveRules's), and what was measured under the revoked version counts no
// longer (results.ts: revoked). Rules the site approved by itself after a trial are taken back this way; approving the
// version again brings its measurements back.
export async function revokeRules(u: User, repo: Repo) {
  const why = await refDenial(u, repo)
  if (why) fail(403, `You cannot revoke this project's rules: ${why}`)
  const now_ = await approvalOf(repo), at = await approvedVersion(repo)
  if (!at || !now_ || now_.sha !== at || !now_.before) fail(422, 'These are the first rules approved here, so there is no earlier version to go back to: approve another commit of the default branch instead.')
  const back = now_!.before!
  // the version a revocation went back to was approved before the one taken back, so it holds no earlier version of its
  // own: revoking again from it would approve the version the person just took back (approveRules clears its revoked
  // row), the opposite of what the second click says
  if (now_!.revoke) fail(422, 'This version is the one the last revocation went back to: it was approved before the version taken back. Approve another commit of the default branch to change the rules again.')
  // checked before anything is written, so a revocation that cannot go back (the version before it is no longer on the
  // default branch, a force-push moved it) leaves no revoked row behind for rules still in force; approveRules checks the
  // same, after the row was inserted, and a second try then hit revoked's primary key as a 500
  const head = (await defaultBranch(repo)) ?? '', tip = head ? await defaultTip(repo) : null
  if (!tip || (back !== tip && !(await g.isAncestor(repo.dir, back, tip)))) fail(422, `${back.slice(0, 7)} is not on "${head}": rules are approved from the default branch.`)
  await run('INSERT INTO revoked (repo_id, sha, by_id, created_at) VALUES (?, ?, ?, ?)', repo.id, at, u.id, now())
  try {
    return { revoked: at, approved_version: await approveRules(u, repo, back, undefined, true) }
  } catch (e) {
    // nothing moved: the version counts until another does. (One that moved and then threw keeps its row revoked.)
    if ((await approvedVersion(repo)) === at) await run('DELETE FROM revoked WHERE repo_id = ? AND sha = ?', repo.id, at)
    throw e
  }
}
// Once, when a site takes up approval (10-22): a project of people's whose default branch has rules gets them tagged
// as they stand, so its checks go on as before; its Rules page says no person has approved them since. Never again:
// a project made later, or whose people took the tag down, waits for a person to approve its rules.
export async function freezeRules() {
  await once('freeze-rules', async () => {
    for (const repo of (await listRepos({ everyone: true, limit: -1 }))) {
      if ((await userById(repo.owner_id))?.kind !== 'human' || (await approvedVersion(repo))) continue
      const tip = await g.resolve(repo.dir, 'HEAD')
      if (!tip || !(await g.present(repo.dir, tip, ['scienceslack.json'])).size) continue
      await g.updateRef(repo.dir, RULES, tip, g.ZERO).catch(() => {})
      await event(repo, null, 'ref_moved', { ref: RULES, before: g.ZERO, after: tip, frozen: true })
    }
  })
}
// Once (10-23): a status from before 10-21 carries the id of a run of a table since gone, which may now be a job's; it
// names no job, so no reader needs to tell the two apart.
export async function forgetOldRuns() {
  await once('old-runs', async () => {
    await run('UPDATE statuses SET run_id = NULL WHERE run_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = statuses.run_id AND j.sha = statuses.sha)')
  })
}
// The files a change makes outside the routes: what judges once a person approves it. The statement (README.md)
// judges nothing and is left out, and so is the Known page (KNOWN.md), which the maintainer's bookkeeping writes: until
// 11-30 its first line left every problem that keeps one with "rules nobody approved" for good (six of the site's own),
// and the site then approved no check a pull request brought there (rulesWait).
export const rulesIn = async (repo: Repo, from: string, to: string) =>
  g.changedFiles(repo.dir, from, to, { paths: ['.', ':(exclude)routes', ':(exclude)README.md', `:(exclude)${KNOWN}`] })
// What the default branch changes in the rules since they were approved; with nothing approved, its rules file is all.
// The tip is the one the database keeps, the approved version is kept until the project's next event, and the change
// between two commits is worked out once: a home of many projects asks git nothing that it asked before.
export async function rulesPending(repo: Repo) {
  const tip = await defaultTip(repo)
  if (!tip) return []
  const at = await approvedVersion(repo)
  return at ? (await g.once(`rules pending\n${repo.dir}\n${at}\n${tip}`, () => rulesIn(repo, at, tip))) : [...(await g.present(repo.dir, tip, ['scienceslack.json']))]
}
// Whether the project's checks have judged a commit under the rules in force: each check that gates, with its latest
// verdict on the commit from a run at the approved version; `missing` when no such run gave one, `stale` when only runs
// under earlier rules did. One its paths kept off the commit (no run there, none queued) carries the verdict of the latest
// commit before it, along its first parents, that it judged under these rules, when nothing it judges changed between
// the two: left `missing`, a route whose head changed no file it judges never had a verdict, and was never merged.
export async function checksIn(repo: Repo, sha: string, onDefault = false) {
  const cfg = await configOf(repo)
  const verdicts = await all<{ context: string; state: string; code_sha: string | null }>('SELECT s.context, s.state, j.code_sha FROM statuses s LEFT JOIN jobs j ON j.id = s.run_id WHERE s.repo_id = ? AND s.sha = ? ORDER BY s.id', repo.id, sha)
  const queued = async (name: string) => !!await one("SELECT 1 FROM jobs WHERE repo_id = ? AND sha = ? AND kind = 'check' AND name = ?", repo.id, sha, name)
  const out: { name: string; state: string }[] = []
  for (const c of cfg.checks.filter(c => c.gate)) {
    // a reported check has no run: it stands by the reports on this commit under these rules (reports.ts)
    if (c.run === 'report') { out.push({ name: c.name, state: (await standing(repo, c, sha, cfg.sha)).ok ? 'success' : 'missing' }); continue }
    const runs = verdicts.filter(v => v.context === c.name)
    // a check of the default branch only ("on": "main") is never queued for a route's head: no merge or wait there waits on it
    if (c.main && !onDefault && !runs.length && !(await queued(c.name))) continue
    const now = runs.filter(v => v.code_sha === cfg.sha).at(-1)
    const skipped = !runs.length && (c.paths.length > 0 || c.paths_ignore.length > 0) && !(await queued(c.name))
    out.push({ name: c.name, state: now?.state ?? (runs.length ? 'stale' : (skipped && (await carried(repo, c, cfg.sha, sha))) || 'missing') })
  }
  return out
}
// A PR can close several pieces, each with alternative evidence paths under the approved rules.
// Reports belong to this PR and head; only a completed job for this head and rules can supply a subtask.
// A part of a piece ("Part of #n") is held to the same evidence as the whole: what is verified is a result at a commit,
// and whether it closes the piece is another matter (12-12: BSD's R-1 records, each a part, merged with no second party).
export async function issueEvidence(repo: Repo, pr: Issue, sha: string) {
  const cfg = await configOf(repo)
  const out: { name: string; state: string }[] = []
  if (!Object.keys(cfg.issueVerifiers).length) return out
  const refs = [...new Set([...closingRefs(pr.body), ...partOfRefs(pr.body)])]
  if (!refs.length) return out
  const statuses = await statusesFor(repo, sha)
  for (const n of refs) {
    const issue = await issueByNumber(repo, n)
    const piece = issue && !issue.head && issue.title.split(':', 1)[0]
    if (!piece || !Object.hasOwn(cfg.issueVerifiers, piece)) continue
    const alternatives = cfg.issueVerifiers[piece]
    const missing: string[][] = []
    for (const path of Array.isArray(alternatives) ? alternatives : []) {
      if (!Array.isArray(path) || !path.length || !path.every(x => typeof x === 'string')) continue
      const needs: string[] = []
      for (const term of path as string[]) {
        const [context, subtask] = term.replace(/@maintainer$/, '').split(':')
        const check = cfg.checks.find(c => c.name === context)
        let ok = false
        if (check?.run === 'program' && subtask) {
          const status = statuses.find(s => s.context === context)
          const row = status?.state === 'success' && status.run_id && await one<{ metrics: string }>(
            'SELECT metrics FROM results WHERE repo_id = ? AND sha = ? AND context = ? AND job_id = ? AND config_sha = ?',
            repo.id, sha, context, status.run_id, cfg.sha)
          ok = !!row && JSON.parse(row.metrics).subtasks?.[subtask] === 1
        } else if (check?.run === 'report' && !subtask) {
          const role = term.endsWith('@maintainer') ? { ...check, by: 'maintainers' as const, parties: 1 } : check
          const count = await standing(repo, role, sha, cfg.sha, pr.number)
          ok = count.ok && !count.fails
        }
        if (!ok) needs.push(term)
      }
      missing.push(needs)
    }
    const ok = missing.some(x => !x.length)
    out.push({ name: ok ? piece : piece + ' requires ' + (missing.map(x => x.join(' + ')).join(' OR ') || 'valid approved rules'), state: ok ? 'success' : 'missing' })
  }
  return out
}
// The commits before sha along its first parents, the latest first, 500 at most.
const firstParents = async (repo: Repo, sha: string) => (await g.git(repo.dir, ['rev-list', '--first-parent', '--max-count=501', sha])).split('\n').filter(Boolean).slice(1)
// The verdict a skipped check carries to a commit, and the commit it was given on (`from`): whoever reads the verdict is
// told both (checksRead).
async function carriedFrom(repo: Repo, check: Check, codeSha: string | null, sha: string) {
  const before = await firstParents(repo, sha)
  const judged = new Map((await all<{ sha: string; state: string }>(`SELECT s.sha, s.state FROM statuses s JOIN jobs j ON j.id = s.run_id
    WHERE s.repo_id = ? AND s.context = ? AND j.code_sha = ? AND s.state IN ('success', 'failure') AND ${STANDS('j')} AND s.sha IN (${jsonIds('text')}) ORDER BY s.id`,
    repo.id, check.name, codeSha, JSON.stringify(before))).map(x => [x.sha, x.state]))
  const base = before.find(s => judged.has(s))
  return base && !(await touched(repo, check, base, sha)) ? { state: judged.get(base)!, from: base } : null
}
const carried = async (repo: Repo, check: Check, codeSha: string | null, sha: string) => (await carriedFrom(repo, check, codeSha, sha))?.state ?? null
// The statuses a merge waits on: the project's own checks (not the site's ci/docs), but those that only inform.
export async function gating(repo: Repo) {
  const informs = new Set((await configOf(repo)).checks.filter(c => !c.gate).map(c => c.name))
  return (s: { context: string; creator: string }) => !bySite(s) && !informs.has(s.context)
}

// ---- jobs ------------------------------------------------------------------------------------------

export type JobState = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'TIMEOUT' | 'CANCELLED' | 'NODE_FAIL'
export type Job = {
  id: number; repo_id: number; kind: 'batch' | 'check' | 'review' | 'room'; name: string; branch: string | null; sha: string; code_sha: string | null; cwd: string; file: string
  script: string; opts: string; state: JobState; reason: string | null; user_id: number; user: string; user_agent: number; approver: string | null
  runner_id: number | null; runner: string | null; runner_owner: string | null; exit_code: number | null; summary: string; result_sha: string | null
  created_at: number; started_at: number | null; finished_at: number | null; issue: number | null // a reading's subject
  host: string | null; progress: string | null; lease_until: number | null; content_key: string | null; log_next: number | null
  check_finish: string | null
  verdict: 'success' | 'failure' | 'error' | 'pending' | null // a check's, as its row says it (the column)
}
// Whether a commit is what a job left (its result, on refs/jobs/<id>), which no push to a branch brought.
const leftByJob = async (repo: Repo, sha: string) => !!await one('SELECT 1 FROM jobs WHERE repo_id = ? AND result_sha = ?', repo.id, sha)
// A job run here shows as here:<host> wherever a runner's name would.
const JOB = `SELECT j.*, u.name AS user, u.kind = 'agent' AS user_agent, a.name AS approver, COALESCE(rn.name, 'here:' || j.host) AS runner, COALESCE(o.name, u.name) AS runner_owner
  FROM jobs j JOIN users u ON u.id = j.user_id LEFT JOIN users a ON a.id = j.approved_by
  LEFT JOIN runners rn ON rn.id = j.runner_id LEFT JOIN users o ON o.id = rn.owner_id`
export const ACTIVE: JobState[] = ['PENDING', 'RUNNING']
// A job is named by a whole number. What an address says instead (/jobs/abc, /jobs/1.5, a link pasted with the bracket
// that followed it) names none: asked of PostgreSQL it is not a bigint, and the page answered 500 where it should say
// the job is not there (until 12-11; 166 times in production's log).
const jobId = (id: number) => Number.isSafeInteger(id) && id > 0
export const jobById = async (repo: Repo, id: number) => (jobId(id) ? await one<Job>(`${JOB} WHERE j.repo_id = ? AND j.id = ?`, repo.id, id) : undefined)
export const isHeld = (j: Job) => j.state === 'PENDING' && j.reason === 'JobHeldAdmin'
const HELD = "(j.state = 'PENDING' AND COALESCE(j.reason, '') = 'JobHeldAdmin')"
// A pending job no runner may take yet: held for a maintainer, or a table still in its lobby (rooms.ts).
const WAITS = "(j.state = 'PENDING' AND COALESCE(j.reason, '') IN ('JobHeldAdmin', 'RoomWaiting'))"
// A project's jobs of a branch, a person, some states or kind, or held (or not) for a maintainer: listed newest first,
// or counted without reading them.
type JobFilter = { branch?: string; sha?: string; user?: User; states?: JobState[]; ids?: number[]; kind?: Job['kind'] | Job['kind'][]; held?: boolean }
function jobWhere(repo: Repo, o: JobFilter) {
  const where = ['j.repo_id = ?']
  const p: (string | number)[] = [repo.id]
  if (o.branch) where.push('j.branch = ?'), p.push(o.branch)
  if (o.sha) where.push('j.sha = ?'), p.push(o.sha)
  if (o.user) where.push('j.user_id = ?'), p.push(o.user.id)
  if (o.states?.length) where.push(`j.state IN (${o.states.map(() => '?').join()})`), p.push(...o.states)
  if (o.ids?.length) where.push(`j.id IN (${o.ids.map(() => '?').join()})`), p.push(...o.ids)
  const kinds = [o.kind ?? []].flat()
  if (kinds.length) where.push(`j.kind IN (${kinds.map(() => '?').join()})`), p.push(...kinds)
  if (o.held != null) where.push(o.held ? HELD : `NOT ${HELD}`)
  return { where: where.join(' AND '), p }
}
export async function jobsOf(repo: Repo, o: JobFilter & { limit?: number } = {}) {
  const { where, p } = jobWhere(repo, o)
  return await all<Job>(`${JOB} WHERE ${where} ORDER BY j.id DESC LIMIT ${int(o.limit ?? 100)}`, ...p)
}
export async function countJobs(repo: Repo, o: JobFilter = {}) {
  const { where, p } = jobWhere(repo, o)
  return (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM jobs j WHERE ${where}`, ...p))!.n
}
// gate: false, a check that gates nothing; subject, a reading the site words itself, and read, the commit it was read at
// reused: the check judged no content of its own, since the job named judged the same files under the same rules
// requeued_from: a batch job submitted again because its machine lost the one it names; script_args: what followed a
// batch job's script on sbatch's command line, given to it as $1 $2 …
// priority: a check leased ahead of others; plan: what a reusing check verifies (reuse.ts), given as it is leased. A
// job has reused or plan, never both: one settled without a run is never leased
// fresh: a run a maintainer asked for on a commit already judged (checkAgain): never ended with an earlier run's verdict
// reuse: a run of a reusing check (reuse: claims), which only a runner that passes its plan takes (Info.args)
type JobOpts = Limits & { gate?: false; subject?: string; read?: string; reused?: number; requeued_from?: number; script_args?: string[]; priority?: number; plan?: Plan & { onDefault: boolean }; fresh?: true; reuse?: true
  backfill?: true // asked for by a sweep (judgeServed) on a branch nobody waits on: it runs after every other check (leaseJob)
  trial?: true; image?: string; model?: string // a trial of checks a pull request brings, and the image it runs in; the model a reading asked
  from?: string; sandbox?: true // a check whose own files are an earlier version's (check_code), and one no person has approved yet
  // a check settled with the verdict a run gave under the rules at `kept`, which it is the same in; one that waits for
  // such a run still under way (`awaits`, heldOver)
  kept?: string; awaits?: number
  // of a reading: how much of the change it was shown (changeText), and what it said of itself as it ended (ReadingRecord)
  seen?: { shown: number; total: number; files: number; cut: string[]; hidden: number; docs: boolean } } & ReadingRecord
export const optsOf = (j: Job) => JSON.parse(j.opts) as JobOpts
// a job queued before names were checked (-J .. with --output=%x/%x/x) writes where any job does by default
export const outputPath = (j: Job) => {
  // a job queued with no output (12-01: GET /api/jobs/<n> answered 500 for one) writes where any job does by default
  const p = (optsOf(j).output ?? `slurm-${j.id}.out`).replace(/%j/g, String(j.id)).replace(/%x/g, j.name)
  return outside(p) ? `slurm-${j.id}.out` : p
}
// Where a finished batch job's files come back, and how to bring them into a clone.
export const jobRef = (j: { id: number | string }) => `refs/jobs/${j.id}`
export const fetchCommand = (j: { id: number | string }) => `git fetch origin ${jobRef(j)} && git merge FETCH_HEAD`

// A job's limits within its partition: what was asked for, else the partition's defaults, held to its maximums. `over`
// says what was asked beyond them: sbatch refuses it, while a project's own checks are just held to them.
type Limits = ReturnType<typeof resolveOpts>['limits']
export function resolveOpts(o: Opts, part: Partition) {
  const time = o.time ?? part.default_time
  const cpus = o.cpus ?? 1
  const mem = o.mem ?? Math.min(1024 * cpus, part.max_mem)
  const gpus = o.gpus ?? 0
  const over = [
    [time > part.max_time, `--time=${clock(time, true)} is more than ${part.name} allows (${clock(part.max_time, true)})`],
    [cpus > part.max_cpus, `--cpus-per-task=${cpus} is more than ${part.name} allows (${part.max_cpus})`],
    [mem > part.max_mem, `--mem=${mem}M is more than ${part.name} allows (${part.max_mem}M)`],
    [gpus > part.max_gpus, `${gpus} GPUs is more than ${part.name} offers (${part.max_gpus})`],
  ].filter(x => x[0]).map(x => x[1] as string)
  const limits = { time: Math.min(time, part.max_time), cpus: Math.min(cpus, part.max_cpus), mem: Math.min(mem, part.max_mem), gpus: Math.min(gpus, part.max_gpus), partition: part.name, output: o.output ?? 'slurm-%j.out', ...(o.checkpoint ? { checkpoint: o.checkpoint } : {}) }
  return { limits, over }
}
// A job starts pending, for a runner to lease; one the site settles itself starts running, with no runner and no lease,
// so no runner takes it (its process may be the git hook's, apart from the site's).
export async function insertJob(repo: Repo, u: User, j: { kind: Job['kind']; name: string; branch: string; sha: string; code_sha?: string | null; cwd?: string; file?: string; script: string; opts: JobOpts; reason: string | null; issue?: number; content_key?: string; state?: 'PENDING' | 'RUNNING' }) {
  return Number((await run('INSERT INTO jobs (repo_id, kind, name, branch, sha, code_sha, cwd, file, script, opts, state, reason, user_id, created_at, issue, content_key, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    repo.id, j.kind, j.name, j.branch, j.sha, j.code_sha ?? null, j.cwd ?? '', j.file ?? '', j.script, JSON.stringify(j.opts), j.state ?? 'PENDING', j.reason, u.id, now(), j.issue ?? null, j.content_key ?? null, j.state === 'RUNNING' ? now() : null)).lastInsertRowid)
}

// sbatch: the script as written in the clone, run at a commit the site has, in the directory it was submitted from.
export async function submitJob(u: User, repo: Repo, o: { script?: string; file?: string; sha?: string; branch?: string; cwd?: string; args?: string[]; scriptArgs?: string[]; here?: string; register?: boolean }) {
  if (u.suspended) fail(403, 'This account is suspended by its operator.')
  const script = (o.script ?? '').replace(/\r\n/g, '\n')
  if (!script.trim()) fail(422, 'The batch script is empty.')
  if (script.length > 100_000) fail(413, 'The batch script is over 100 KB; keep the work in files the script calls.')
  const scriptArgs = o.scriptArgs ?? []
  if (scriptArgs.some(a => a.includes('\0'))) fail(422, 'An argument of the script holds a NUL byte, which no command line can carry.')
  if (scriptArgs.join(' ').length > 10_000) fail(413, "The script's arguments are over 10,000 characters; put long input in a file the script reads.")
  const branch = o.branch && o.branch !== 'HEAD' ? o.branch : await defaultBranch(repo)
  const tip = (await g.resolve(repo.dir, `refs/heads/${branch}`)) ?? fail(422, `The site has no branch "${branch}" yet. Push it first (git push -u origin HEAD), then sbatch again.`)
  const sha = o.sha ? ((await g.resolve(repo.dir, o.sha)) ?? fail(422, `The site does not have commit ${o.sha.slice(0, 7)}: the job runs on what you pushed. Push it first (git push), then sbatch again.`)) : tip
  if (sha !== tip && !(await g.isAncestor(repo.dir, sha, tip))) fail(422, `Commit ${sha.slice(0, 7)} is not on "${branch}". Push it first (git push), then sbatch again.`)
  const cwd = (o.cwd ?? '').replace(/\/+$/, '')
  if (cwd && !cleanPath(cwd)) fail(422, `"${cwd}" is not a directory of the project.`)
  const cfg = await configOf(repo)
  const { opts, problems } = parseSbatch(script, o.args ?? [])
  if (problems.length) fail(422, `${problems.join('; ')}. Supported here: ${SUPPORTED}.`)
  const part = cfg.partitions.find(p => p.name === (opts.partition ?? cfg.partitions[0].name))
    ?? fail(422, `Invalid partition specified: ${opts.partition}. Partitions here: ${cfg.partitions.map(p => p.name).join(', ')}.`)
  const file = o.file ? (cleanPath(o.file) ?? basename(o.file)) : ''
  const name = opts.name ?? (file ? basename(file) : 'sbatch')
  if (opts.output && outside(opts.output.replace(/%x/g, name))) fail(422, `--output=${opts.output}: a path inside the submit directory (%x is ${name}). Supported here: ${SUPPORTED}.`)
  // who may push to the route: the kernel's rule (pushDenial), as for a push
  const own = !(await pushDenial(u, repo, branch, 'update'))
  // A job run here (sbatch --here) runs at once on its author's machine and reports like a runner, with a token for this
  // job only: no runner of the project's takes it, so it needs no release, but only who may push to the route may start
  // one, since what it leaves is checked on the project's own runners. It uses that machine, so the partition's limits
  // do not bind it: it asks for what it needs, and has a day unless it says.
  const host = o.here == null ? undefined : o.here.trim().replace(/[^\w.-]/g, '').slice(0, 64) || 'here' // a name of other letters is still a job run here
  if (host && !own) fail(403, `Only who may push to "${branch}" runs jobs here on it; push a route of your own.`)
  const { limits, over } = resolveOpts(opts, host ? { ...part, default_time: 86_400, max_time: Infinity, max_cpus: Infinity, max_mem: Infinity, max_gpus: Infinity } : part)
  if (over.length) fail(422, `${over.join('; ')}.`)
  const held = !host && cfg.approval !== 'none' && !(await trustedIn(u, repo)) && (cfg.approval === 'maintainers' || !(await adopted(u, repo, await defaultBranch(repo))))
  const spec = { kind: 'batch' as const, name, branch, sha, cwd, file, script, opts: { ...limits, ...(scriptArgs.length ? { script_args: scriptArgs } : {}) }, reason: held ? 'JobHeldAdmin' : 'Priority' }
  const token = host ? `ss_job_${randomBytes(20).toString('hex')}` : undefined
  const id = host && token ? await transaction(async () => {
    const id = await insertJob(repo, u, spec)
    // A local job becomes visible with its own token, so a runner can never lease it from the queue.
    const at = now()
    await run("UPDATE jobs SET state = 'RUNNING', reason = NULL, host = ?, token_hash = ?, started_at = ?, lease_until = ? WHERE id = ?", host, sha256(token), at, at + (o.register ? limits.time * 1000 : LEASE_MS), id)
    return id
  }) : await insertJob(repo, u, spec)
  // A held job waits for a person, and tells them: the project's owner and the maintainers it names, or the site's admins
  // for the operator's projects, which nobody signs in to. Until 11-20 it told no one and waited to be found.
  // a team space is no person: its admins maintain what is in it (the kernel's roleIn), and hear of what waits there
  const owner = await userById(repo.owner_id)
  const spaceAdmins = owner?.kind === 'org' ? (await Promise.all((await membersOf(owner)).filter(m => m.role === 'admin').map(m => userByName(m.login)))) : []
  const releasers = !held ? [] : (repo.owner === OPERATOR ? await admins() : [owner, ...(await maintainersOf(repo)), ...await Promise.all(spaceAdmins)]).filter(x => x?.kind === 'human').map(x => x!.id)
  await event(repo, u, 'job_submitted', { job: id, name, branch, sha, held, ...(host ? { here: host } : {}) }, releasers)
  const job = (await jobById(repo, id))!
  // submitting is the route's own work, so it renews the route's claims once; a held job is not work under way
  if (!held && own) await renewFor(job, repo)
  return Object.assign(job, token ? { token } : {})
}

// The project's checks on one commit of a branch, at the approved version, when a runner the project trusts serves it
// or is attached and has yet to register (they wait for it, pending, so a push made before it joins is still judged);
// nothing when the project has no such runner. A commit has one verdict per check (its status), so a check that judged
// the commit at that version already is not run again, whichever branch it came by: a new branch started at a commit,
// or a job's result brought onto its route by fast-forward, brings nothing new to judge (judged again from the new
// route's folder, it overwrote the verdict the commit had). Nor is one judged again under rules approved anew where the
// check is the same in them (checkVersion): the verdict the commit had under the rules before is carried over, and a run
// that will give one is waited for (heldOver).
// How many it queued. A run that could not judge (cancelled, its machine lost) is tried again, unless `retry` is off: the
// site's maintainer asking for what a head lacks must not loop on a run that keeps failing.
// A check that says "on": "main" runs only on the default branch's pushes, not on other branches, pull requests or
// what jobs leave (fromJob): one that takes hours (a solver's public self-test, TCSExam) would otherwise fill the check slots.
// One with paths or paths_ignore runs only on a commit whose changes they let through (runsOn), and nothing is queued
// for one they do not: in the TCSExam smoke run five of qbf's eight 15-minute checks of main judged commits that
// changed only notes, job scripts or what a job left.
// backfill: a sweep's, on a branch that is neither the default nor an open pull request's (judgeServed): a commit judged
// under any rules is judged, and what is queued runs only once no other check waits.
async function queueChecks(repo: Repo, u: User, branch: string, sha: string, { retry = true, fromJob = false, only, again = false, fresh = false, backfill = false }: { retry?: boolean; fromJob?: boolean; only?: string; again?: boolean; fresh?: boolean; backfill?: boolean } = {}) {
  // a post's draft is writing, not a result: nothing to judge, unless it changes more than its post's folder
  if (!(await served(repo)) || (isWriting(branch) && (await onlyWriting(repo, branch, sha)))) return 0
  const cfg = await configOf(repo)
  const head = await defaultBranch(repo)
  const onDefault = !fromJob && branch === head
  let queued = 0
  let poster: User | null | undefined // whose runner would judge: asked once a push, when a check has a key
  for (const check of cfg.checks) {
    if (check.run !== 'program' || (only && check.name !== only) || (check.main && !onDefault)) continue
    if (check.whenFile) {
      const route = await routeDirOf(repo, { branch })
      const path = [route, check.whenFile].filter(Boolean).join('/')
      if (!(await g.present(repo.dir, sha, [path])).has(path)) continue
    }
    // Judged, waiting or running: check here first, then again inside the transaction that queues the job. What lies
    // between reads the commit, and several asking at once each found nothing and each queued its own (fed-centre,
    // 11-15: the runners that joined each swept every branch of the same fifty projects, and of 1,481 waiting checks
    // the site listed, 512 were copies, up to nine of one)
    // (a part of a reusing check judged some of the commit's claims, not the commit: its verdict is pending)
    // A sweep's (backfill) asks whether the commit was ever judged, under these rules or earlier ones: that a person
    // approved new rules is no reason to judge old branches again (approveRules judges the default branch and the open
    // pull requests again). 12-09: of 2,264 checks a sweep queued on old branches, 1,515 had a verdict under earlier rules.
    const judged = async (at = sha) => await one(`SELECT 1 FROM jobs WHERE repo_id = ? AND sha = ? AND kind = 'check' AND name = ?${backfill ? '' : ' AND code_sha = ?'} AND ${retry ? `(state IN ('PENDING', 'RUNNING') OR ${JUDGED()})` : `NOT (${same('verdict', "'pending'")})`}`, repo.id, at, check.name, ...(backfill ? [] : [cfg.sha]))
    // a sweep's check waiting on a commit someone now asks for is theirs: it runs as any other
    if (!backfill) await promoteBackfill(repo, sha, check.name)
    // fresh: a maintainer has it run again (checkAgain), whatever verdict the commit and its files have
    if (!fresh && (await judged())) continue
    // again: the next part of a check that ran on this commit, which runs on it whatever its paths say now
    if (!again && !(await runsOn(repo, check, cfg.sha, sha, { onDefault, fromJob }))) continue
    // its own files: the version it was approved with, where the site has approved a later one by itself (check_code).
    // A check no person has read was tried in a sandbox, and goes on running only where a trial does, on a runner that
    // sandboxes its jobs (leaseJob), until a person approves the rules.
    const own = await originOf(repo, cfg.sha, check.name)
    const script = await g.text(repo.dir, own?.code ?? cfg.sha!, check.path, 100_000)
    if (!script) continue
    const { opts } = parseSbatch(script, [])
    const part = cfg.partitions.find(p => p.name === opts.partition) ?? cfg.partitions[0]
    const job = { kind: 'check' as const, name: check.name, branch, sha, code_sha: cfg.sha, file: check.path, script, opts: { ...resolveOpts(opts, part).limits, ...(check.gate ? {} : { gate: false as const }), ...(check.priority ? { priority: check.priority } : {}), ...(fresh ? { fresh: true as const } : {}), ...(backfill ? { backfill: true as const } : {}), ...(check.reuse ? { reuse: true as const } : {}), ...(own && own.code !== cfg.sha ? { from: own.code } : {}), ...(own?.pull != null ? { sandbox: true as const } : {}) } }
    // The key of what the check reads, when it says what it reads and git can tell: none when the commit holds none of
    // the files. A verdict is only ever a run's that read the commit, or carried over from a run that read the same
    // files: a name the rules mistype matches nothing on every commit, and a pass given for that would let every push
    // through with no runner having looked.
    const key = check.reads.length ? await contentKey(repo, check, cfg.sha!, sha, branch).catch(() => null) : null
    // a verdict given without a run goes out under the name of whose trusted runner would have run it
    if (key && poster == null) { const rn = (await checker(repo)).rn; if (rn) poster = (await userById(rn.owner_id)) ?? null }
    // the run that judged these files (never another verdict carried over: that points back to the run), whose verdict
    // was posted (endOnce keeps no key for one that was not) and passed or failed by its exit, not by its time; one its
    // runner stopped as it shut down has none: it failed for the machine and is queued again (endJob), not answered
    // with its own end
    const before = !fresh && key && poster ? await one<{ id: number }>(`SELECT id FROM jobs WHERE repo_id = ? AND kind = 'check' AND content_key = ? AND verdict IN ('success', 'failure') AND state != 'TIMEOUT' AND json_extract(opts, '$.reused') IS NULL ORDER BY id DESC LIMIT 1`, repo.id, key) : undefined
    // else the verdict the commit had under earlier rules, where the check is the same under these (heldOver): carried
    // to them on the commit it was given on, or, while the run that gives it is under way, waited for
    const held = !before && !fresh && !again && !backfill ? await heldOver(repo, check, cfg, own?.code ?? cfg.sha!, sha, onDefault).catch(() => null) : null
    if (held && !held.live && poster == null) { const rn = (await checker(repo)).rn; if (rn) poster = (await userById(rn.owner_id)) ?? null }
    const added = await transaction(async () => {
      if (!fresh && await judged()) return false
      if (key && poster && before) await settleUnrun(repo, u, poster, { ...job, content_key: key }, (await jobById(repo, before.id))!)
      else if (held && (held.live || poster)) {
        // a verdict this commit carried from one before it is settled there, and carried again (carriedFrom)
        if (held.at !== sha && (await judged(held.at))) return false
        const on = { ...job, sha: held.at, branch: held.at === sha ? branch : (held.branch ?? branch) }
        if (held.live) await insertJob(repo, u, { ...on, reason: 'Priority', opts: { ...job.opts, awaits: held.run.id } })
        else await settleUnrun(repo, u, poster!, on, held.run)
      } else await insertJob(repo, u, { ...job, reason: 'Priority', ...(key ? { content_key: key } : {}) })
      return true
    })
    if (added) queued++
  }
  return queued
}
const promoteBackfill = async (repo: Repo, sha: string, name: string) => {
  for (const j of await all<{ id: number; opts: string }>(`SELECT id, opts FROM jobs WHERE repo_id = ? AND sha = ? AND kind = 'check' AND name = ? AND state = 'PENDING' AND json_extract(opts, '$.backfill') IS NOT NULL`, repo.id, sha, name)) {
    const { backfill: _, ...opts } = JSON.parse(j.opts) as JobOpts
    await run('UPDATE jobs SET opts = ? WHERE id = ?', JSON.stringify(opts), j.id)
  }
}
// What a check that says what it reads judges, as git names it: the checker (its approved version, which holds its
// script, scienceslack.json and whatever it reads of its own) and the objects of the paths it reads. The same key on
// another commit, a rebase or a merge is the same case. No key when none of them is there: it would say nothing of the
// commit.
// In TCS g3 claims checks took 73% of check CPU, about nine in ten re-judging content judged before; replayed with
// verdicts reused by content, 85% fewer runs and no verdict different.
export async function contentKey(repo: Repo, check: { name: string; reads: string[] }, codeSha: string, sha: string, branch: string) {
  const dir = await routeDirOf(repo, { branch })
  const paths = check.reads.map(r => (r.startsWith('/') ? r.slice(1) : `${dir}/${r}`))
  // a path with * or ? in its last part names the files of its folder that match (as `n*.txt`, the way a verifier globs)
  const glob = (p: string) => /[*?]/.test(p.split('/').at(-1)!)
  const like = (p: string) => new RegExp(`^${p.split('/').at(-1)!.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`)
  // ls-tree answers nothing, not an error, for a path that is not there; an error is git's own and is thrown
  const listed = async (args: string[]) => (await g.git(repo.dir, ['ls-tree', '-z', sha, '--', ...args])).split('\0').filter(Boolean)
    .map(line => { const [meta, path] = line.split('\t'); return { path, oid: meta.split(' ')[2] } })
  const exact = paths.filter(p => !glob(p))
  const objects = new Map((exact.length ? await listed(exact) : []).map(x => [x.path, x.oid]))
  const named = exact.map(p => `${p}\0${objects.get(p) ?? '-'}`)
  for (const p of paths.filter(glob)) {
    const folder = p.split('/').slice(0, -1).join('/')
    const named_ = like(p)
    const found = (await listed([folder ? `${folder}/` : '.'])).filter(x => named_.test(x.path.split('/').at(-1)!))
    named.push(`${p}\0${found.map(x => `${x.path}=${x.oid}`).join(',') || '-'}`)
  }
  return named.every(n => n.endsWith('\0-')) ? null : sha256([check.name, codeSha, ...named.sort()].join('\n'))
}
// The verdict a check's status gives as its job ends, before its row says it (the verdict column, which every reader of
// an ended run reads): exit 0 passes and exit 1 fails; a check that ran out of time fails too; any other end means it
// could not judge.
const checkVerdict = (state: JobState, exitCode: number | null) => (state === 'COMPLETED' ? 'success' : (state === 'FAILED' && exitCode === 1) || state === 'TIMEOUT' ? 'failure' : 'error')
// What a job's end says, trimmed: as its row and its status keep it (300 characters), or its event (200).
const trimmed = (summary: string, n = 300) => summary.trim().slice(0, n)


// A check settled without a run: what `before` judged, when it read the same files under the same rules, or when it
// judged this commit (or the one before it that this commit carries its verdict from) under earlier rules that the check
// is the same in (heldOver: `kept` says which rules). It is a job all the same, finished at once, so its verdict reads as
// every other's: a status on the commit, the score carried over, an event.
async function settleUnrun(repo: Repo, u: User, poster: User, j: Omit<Parameters<typeof insertJob>[2], 'reason'> & { content_key?: string }, before: Job) {
  const id = await insertJob(repo, u, { ...j, opts: { ...j.opts, reused: before.id, ...(before.code_sha !== j.code_sha ? { kept: before.code_sha! } : {}) }, reason: null, state: 'RUNNING' })
  await settleWith(repo, poster, (await jobById(repo, id))!, before)
}
// The same for a job the site holds as running: one queued so (settleUnrun), or one that waited for `before` (settleAwaiting).
// A verdict kept from earlier rules says so after the check's own words, which every page shows as what the check said
// (and a cell of 140 characters cuts from the end).
async function settleWith(repo: Repo, poster: User, job: Job, before: Job) {
  const kept = optsOf(job).kept
  const summary = kept ? trimmed(`${before.summary.trim()} (the rules changed, this check did not: the verdict of job ${before.id} stands)`) : before.summary
  await appendLog(job, kept ? `Not run: the rules changed (approved version ${kept.slice(0, 7)}, now ${job.code_sha?.slice(0, 7)}), and nothing this check runs from or under did: job ${before.id}'s verdict, given under ${kept.slice(0, 7)}, stands for this commit.\n${before.summary}\n`
    : `Not run: job ${before.id} judged the same files under the same rules (content key ${job.content_key?.slice(0, 12)}); its verdict stands for this commit.\n${summary}\n`)
  const result = await one<{ metrics: string; raw: string | null }>('SELECT metrics, raw FROM results WHERE job_id = ? ORDER BY id DESC LIMIT 1', before.id)
  const onRoute = await g.isAncestor(repo.dir, job.sha, `refs/heads/${job.branch}`).catch(() => false)
  if (result) {
    const score: Score = JSON.parse(result.metrics)
    // The evidence ref keeps a checked commit alive for the star map, never the job's own record: a failed ref write
    // must not skip the verdict and the terminal state that follow it.
    await keepResult(repo, { sha: job.sha, branch: job.branch, onRoute, raw: result.raw, context: job.name, score, job: job.id, config: job.code_sha, user: poster })
  }
  await recordStatus(poster, repo, job.sha, { state: before.verdict!, context: job.name, description: trimmed(summary), url: `/${repo.owner}/${repo.name}/jobs/${job.id}`, runId: job.id })
  await run('UPDATE jobs SET state = ?, exit_code = ?, summary = ?, finished_at = ? WHERE id = ?', before.state, before.exit_code, trimmed(summary), now(), job.id)
  await event(repo, null, 'job_finished', { job: job.id, name: job.name, branch: job.branch, sha: job.sha, state: before.state, kind: 'check', summary: trimmed(summary, 200), reused: before.id })
}
// What a program check's verdict on a commit follows from under one version of the rules, beside the commit: the trees of
// its script's folder and of checks/ at the commit it runs from (`code`: check_code may keep an earlier one than the
// version), and the version's rules file but for what only shows the problem (DISPLAY), what only the reading and the
// merge go by (READING) and the other checks' entries; so its own entry whole, the image, setup, data and partitions every
// check runs under, and any key the site does not know. Under two versions alike in it a commit has the same verdict, and
// the later takes the earlier's without a run (heldOver). The rest of the approved tree is not in it: the site takes the
// rules file and checks/ for what judges (judging), and a check that reads more of the tree pins what it reads from its
// own folder, as the Lean problems' checks/frozen.json pins the challenge files and the lakefile, to which their challenge
// holds every commit. Asked once a process: it is all of two commits.
const checkVersion = (repo: Repo, version: string, name: string, code: string) => g.once(`check version\n${repo.dir}\n${version}\n${name}\n${code}`, async () => {
  const check = (await configAt(repo, version)).checks.find(c => c.name === name && c.run === 'program'), spec = await specAt(repo, version)
  if (!check || !spec) return null
  // a tree is no commit: asked of git as it is, as judgeVersion asks it
  const tree = async (folder: string) => (await g.run(repo.dir, ['rev-parse', '--verify', '-q', `${code}:${folder}`], { ok: [1, 128] })).out.toString().trim()
  const entry = spec.checks && typeof spec.checks === 'object' ? (spec.checks as Record<string, unknown>)[name] : null
  return sha256(JSON.stringify([await tree(check.path.includes('/') ? check.path.slice(0, check.path.lastIndexOf('/')) : ''), await tree('checks'), entry ?? null,
    Object.entries(spec).filter(([k]) => k !== 'checks' && !DISPLAY.includes(k) && !READING.includes(k))]))
})
// Whether a run's verdict counts beyond the rules it ran under: passed or failed by its exit, not by its time; posted
// (endOnce posts none for a runner the project no longer trusts); under rules nobody revoked; and out of no sandbox,
// where a check no person had approved ran.
const counts = async (repo: Repo, j: Job) => (j.verdict === 'success' || j.verdict === 'failure') && j.state !== 'TIMEOUT' && !optsOf(j).sandbox
  && !(await one('SELECT 1 FROM revoked WHERE repo_id = ? AND sha = ?', repo.id, j.code_sha)) && !!(await one('SELECT 1 FROM statuses WHERE repo_id = ? AND run_id = ?', repo.id, j.id))
// The run whose verdict a commit had for a check under earlier rules, where the check is the same under the rules in
// force (checkVersion) and they have none on it yet: the latest of the check on the commit, under rules nobody revoked,
// or, for a check whose paths keep it off commits that change nothing it judges, on the latest commit before it along
// its first parents with one, under any rules, when nothing it judges changed between the two (the verdict the commit
// carried: carriedFrom), and the rules in force have no run there either (one that could not judge there is no verdict
// to carry, and the commit runs as before). `at` is the commit it is on. A verdict carried over is the run's that gave
// it, and counts as that run's does (counts); one still under way is waited for (`live`), and its end settles the commit
// under the rules in force too (settleAwaiting): what waits for another waits for the run that one waits for.
async function heldOver(repo: Repo, check: Check, cfg: Config, code: string, sha: string, onDefault: boolean) {
  const latest = (at: string) => one<Job>(`${JOB} WHERE j.repo_id = ? AND j.sha = ? AND j.kind = 'check' AND j.name = ? AND j.code_sha != ? AND (j.state IN ('PENDING', 'RUNNING') OR ${JUDGED('j')})
    AND NOT EXISTS (SELECT 1 FROM revoked v WHERE v.repo_id = j.repo_id AND v.sha = j.code_sha) ORDER BY j.id DESC LIMIT 1`, repo.id, at, check.name, cfg.sha)
  let at = sha, last = await latest(sha)
  if (!last && (check.paths.length || check.paths_ignore.length)) {
    const base = await lastQueued(repo, check.name, undefined, sha, { live: !onDefault })
    if (base && !(await touched(repo, check, base, sha)) && !(await one("SELECT 1 FROM jobs WHERE repo_id = ? AND sha = ? AND kind = 'check' AND name = ? AND code_sha = ?", repo.id, base, check.name, cfg.sha)))
      last = await latest((at = base))
  }
  const o = last && optsOf(last)
  if (!last || !o || o.sandbox) return null
  const live = ACTIVE.includes(last.state)
  const first = live && o.awaits ? await jobById(repo, o.awaits) : undefined
  const run = live ? (first && ACTIVE.includes(first.state) ? first : last) : o.reused ? await jobById(repo, o.reused) : last
  if (!run?.code_sha || (!live && !(await counts(repo, run)))) return null
  const now_ = await checkVersion(repo, cfg.sha!, check.name, code)
  return now_ && now_ === (await checkVersion(repo, run.code_sha, check.name, jobSourceSha(run, 'code'))) ? { at, branch: last.branch, run, live } : null
}
// What waited for a run of its check on its commit under earlier rules (heldOver: `awaits`), once that run has ended:
// settled with its verdict where that counts (counts), else left to run as any other, which leaseJob holds back only
// while the run it waits for is under way.
async function settleAwaiting(repo: Repo, j: Pick<Job, 'id'>) {
  const waiting = await all<{ id: number; code_sha: string | null }>(`SELECT id, code_sha FROM jobs WHERE repo_id = ? AND kind = 'check' AND state = 'PENDING' AND ${jsonField('opts', 'awaits')} = ?`, repo.id, String(j.id))
  if (!waiting.length) return
  const ended = (await jobById(repo, j.id))!, reused = optsOf(ended).reused
  const before = reused ? await jobById(repo, reused) : ended, rn = (await checker(repo)).rn, poster = rn && (await userById(rn.owner_id))
  if (!before || !poster || !(await counts(repo, before))) return
  for (const w of waiting) {
    const opts = { reused: before.id, ...(before.code_sha !== w.code_sha ? { kept: before.code_sha } : {}) }
    if (Number((await run(`UPDATE jobs SET state = 'RUNNING', reason = NULL, started_at = ?, opts = ${jsonMerge('opts', '?')} WHERE id = ? AND state = 'PENDING'`, now(), JSON.stringify(opts), w.id)).changes) === 1)
      await settleWith(repo, poster, (await jobById(repo, w.id))!, before)
  }
}
// Whether a check's paths and paths_ignore let it run on a commit, as GitHub Actions' do: some file the commit changes
// matches paths, and not every one matches paths_ignore. A commit of a branch is compared with the latest commit before
// it, along its first parents, whose run of the check still counts (queued, running or completed: one superseded or found
// incomplete does not; the OpenRSI round: 42% and 48% of the checks re-scored a route's unchanged candidate after a
// push of notes); one a job left with what the job ran on, its first parent, so a job that wrote only its outputs
// changed nothing the check reads (the OpenRSI round: 57 of gemm's first 181 checks re-scored a route's candidate after
// a job beside it). A commit of the default branch is compared with the latest commit before it, along its
// first parents, that the check judged or is about to (queued or running): its parent while each push brings one commit,
// and otherwise all that came since, so a change pushed beneath a commit of notes is judged too, and so is one whose runs
// were all lost, cancelled or could not judge. Only runs under the rules in force count, as only theirs are carried
// (carried): with none to compare with (a root, or rules just approved anew) it runs, since no verdict would come to
// the commit otherwise. A route whose head was compared with a run under earlier rules was left `missing` for good, and
// its pull request with it; so was one compared with where it meets the default branch, which may have no verdict.
// ponytail: path.matchesGlob leaves names that start with a dot out of * and ** (GitHub's filters take them in); a
// project names them (".github/**") until that matters
async function runsOn(repo: Repo, check: Check, codeSha: string | null, sha: string, { onDefault, fromJob = false }: { onDefault: boolean; fromJob?: boolean }) {
  if (!check.paths.length && !check.paths_ignore.length) return true
  const base = fromJob ? (await g.git(repo.dir, ['rev-parse', '--verify', '-q', `${sha}^`]).catch(() => '')).trim() || null
    : await lastQueued(repo, check.name, codeSha, sha, { live: !onDefault })
  return !base || (await touched(repo, check, base, sha))
}
// Whether what changes from base to sha is what a check's paths and paths_ignore let it judge.
async function touched(repo: Repo, check: Check, base: string, sha: string) {
  const files = await g.changedFiles(repo.dir, base, sha, { noRenames: true, z: true })
  const hit = (globs: string[], f: string) => globs.some(p => matchesGlob(f, p))
  return (!check.paths.length || files.some(f => hit(check.paths, f))) && !(check.paths_ignore.length && files.every(f => hit(check.paths_ignore, f)))
}
// The latest commit before sha, along its first parents, with a run of the check under the rules in force (codeSha;
// undefined: under any rules) that stands for it (STANDS: queued, running or judged), none further back than 500
// commits; live: only a run that is queued, running or passed.
async function lastQueued(repo: Repo, name: string, codeSha: string | null | undefined, sha: string, { live = false } = {}) {
  const before = await firstParents(repo, sha)
  const queued = new Set((await all<{ sha: string }>(`SELECT DISTINCT sha FROM jobs WHERE repo_id = ? AND kind = 'check' AND name = ?${codeSha === undefined ? '' : ' AND code_sha = ?'} AND sha IN (${jsonIds('text')}) AND ${STANDS()}${live ? " AND state IN ('PENDING', 'RUNNING', 'COMPLETED')" : ''}`,
    repo.id, name, ...(codeSha === undefined ? [] : [codeSha]), JSON.stringify(before))).map(x => x.sha))
  return before.find(s => queued.has(s)) ?? null
}
// A check still waiting on a commit its route has moved on from is superseded, as a reading is: what comes next builds
// on the new head. A queue of them kept a relay's jobs from ever starting (v3 phase II: pushes a minute apart, each with
// a five-minute check, held both slots of the lane's runner until the jobs' authors had left). A check under way runs to
// its end; what a job left is never superseded (it may be the best result there is), nor a commit that is still some
// branch's tip. The default branch is no route: each of its commits is checked.
async function supersede(repo: Repo, branch: string, sha: string) {
  if (branch === (await defaultBranch(repo))) return
  const waiting = await all<{ id: number; sha: string }>(`SELECT j.id, j.sha FROM jobs j WHERE j.repo_id = ? AND j.kind = 'check' AND j.branch = ? AND j.sha != ? AND j.state = 'PENDING'
    AND NOT EXISTS (SELECT 1 FROM jobs b WHERE b.repo_id = j.repo_id AND b.result_sha = j.sha)`, repo.id, branch, sha)
  if (!waiting.length) return
  const tips = new Set((await g.git(repo.dir, ['for-each-ref', '--format=%(objectname)', 'refs/heads'])).split('\n'))
  for (const j of waiting.filter(j => !tips.has(j.sha)))
    await run("UPDATE jobs SET state = 'CANCELLED', reason = NULL, summary = 'Superseded by a newer commit on the branch.', finished_at = ? WHERE id = ? AND state = 'PENDING'", now(), j.id)
}
// Submitting a batch job renews its branch's claims, once. A running job does not: its author may have left, and a
// claim kept alive by a job nobody will read would show work under way that is not. What the job leaves stays findable
// (the board, the results), and a claim lapses as its lease says.
async function renewFor(j: Job, repo?: Repo) {
  if (j.kind === 'batch' && j.branch) await renewClaims(repo ?? (await repoById(j.repo_id))!, j.branch)
}

// Whether the project has taken in work of u's party (u, the person it acts for, and their agents): a pull request of
// theirs merged into its default branch. A merge between routes does not count, since anyone may merge into a route of
// their own; nor does a post published (src/writing.ts), which is writing, not work the checks judged.
export async function adopted(u: User, repo: Repo, head: string | null) {
  const person = u.kind === 'agent' ? u.owner_id : u.id
  return !!head && !!await one(`SELECT 1 FROM issues i JOIN users a ON a.id = i.author_id WHERE i.repo_id = ? AND ${mergedWork('i')} AND i.base = ? AND (a.id = ? OR a.owner_id = ?)`, repo.id, head, person, person)
}
// A pull request taken into the default branch makes its author's party a contributor: where only first-timers wait
// (approval: first-time), the jobs of theirs still held go at once, by the rule that holds them (adopted: a post
// published adopts nobody).
async function releaseAdopted(repo: Repo, n: number) {
  const pr = await issueByNumber(repo, n)
  const author = pr ? await userById(pr.author_id) : undefined
  const head = await defaultBranch(repo)
  if (!pr || !author || pr.base !== head || (await configOf(repo)).approval !== 'first-time' || !await adopted(author, repo, head)) return
  const person = author.kind === 'agent' ? author.owner_id : author.id
  await run("UPDATE jobs SET reason = 'Priority' WHERE repo_id = ? AND kind = 'batch' AND state = 'PENDING' AND reason = 'JobHeldAdmin' AND user_id IN (SELECT id FROM users WHERE id = ? OR owner_id = ?)", repo.id, person, person)
}

// A site admin releasing a job of a project they do not maintain in their own right (the operator's) is recorded.
export async function releaseJob(u: User, repo: Repo, j: Job) {
  if (!await isMaintainer(u, repo)) fail(403, 'Only maintainers release held jobs.')
  if (!isHeld(j)) fail(422, `Job ${j.id} is not held.`)
  const admin = await asAdmin(u, repo)
  await transaction(async () => {
    await run("UPDATE jobs SET reason = 'Priority', approved_by = ? WHERE id = ?", u.id, j.id)
    if (admin) await record(u, 'job released', `${repo.owner}/${repo.name} job ${j.id}`, j.name)
  })
}
// A check run again on the commit it judged, at a maintainer's word: by a runner, whatever verdict the commit and its
// files have. A verdict that came of the machine and not of the files (a time limit met under load) is otherwise carried
// from commit to commit by content: in tcsx-f1 (11-15) the one pull request that changed a scored bound stood at 0 for
// a compile that timed out, every later head with the same files took that 0 in milliseconds, and nothing could ask for
// another run. The new run's verdict is the commit's, and the one later commits with the same files take (the newest
// run of a content is the one carried on). Only maintainers ask: a verdict is not rolled again by whom it judges.
// A run asked for and then lost with its machine is not queued again by itself (the commit has a verdict): ask again.
export async function checkAgain(u: User, repo: Repo, j: Job) {
  if (!await isMaintainer(u, repo)) fail(403, 'Only maintainers of the project have a check run again.')
  const branch = (j.kind === 'check' ? j.branch : null) ?? fail(422, `Job ${j.id} is not a check of a branch’s commit.`)
  if (await one(`SELECT 1 FROM jobs WHERE repo_id = ? AND sha = ? AND kind = 'check' AND name = ? AND state IN ('PENDING', 'RUNNING')`, repo.id, j.sha, j.name))
    failWith(409, 'CONFLICT', `A run of ${j.name} on ${j.sha.slice(0, 7)} is waiting or running already.`, [`squeue --name ${j.name}`])
  const last = (await one<{ id: number }>('SELECT MAX(id) AS id FROM jobs WHERE repo_id = ?', repo.id))!.id
  if (!(await queueChecks(repo, (await userById(j.user_id) ?? u), branch, j.sha, { only: j.name, again: true, fresh: true })))
    fail(422, `The rules in force declare no check ${j.name}, or no runner of a maintainer serves ${repo.owner}/${repo.name}.`)
  return await one<Job>(`${JOB} WHERE j.repo_id = ? AND j.id > ? AND j.kind = 'check' AND j.name = ? AND j.sha = ? ORDER BY j.id DESC LIMIT 1`, repo.id, last, j.name, j.sha)!
}
// scancel: a batch job, whoever submitted it (their party) or a maintainer; a check or a reading is the project's
// judgement of someone's push, so only maintainers cancel those. What a cancelled job brought back is dropped.
export async function cancelJob(u: User, repo: Repo, j: Job, why = '') {
  if (!(j.kind === 'batch' ? (await canModerate(u, repo, j.user_id)) : (await isMaintainer(u, repo))))
    failWith(403, 'DENIED', `Kill job error on job id ${j.id}: Access/permission denied: ${j.kind === 'batch' ? `job ${j.id} is ${j.user}'s, and only its party or a maintainer of ${repo.owner}/${repo.name} cancels it` : `job ${j.id} is a ${j.kind === 'check' ? 'check' : 'reading'}, the project's judgement of a push, and only its maintainers cancel it`}`,
      [`shuimu wait jobs/${j.id}`, `scontrol show job ${j.id}`])
  if (!(await cancelled(repo, j, u, { why }))) failWith(409, 'CONFLICT', `Kill job error on job id ${j.id}: Job/step already completing or completed`, [`sacct -j ${j.id}`])
}
// Ends a job as cancelled, by `u` or by the site itself (null), only while it is still pending if `pending`: false if it
// had already ended, or a runner leased it meanwhile.
// A job someone else cancelled says who did and, when they said, why (scancel's `why`, 200 characters): its summary,
// which the job's page, the lists, a wait on it and its owner's brief all show. In tcsx-f1 (11-15) the problems' owner
// cancelled members' jobs over a queue limit and the jobs read CANCELLED with nothing beside it: one member lost eight
// that way and never learnt why. A job its own submitter cancels says nothing, as before, unless they give a reason.
export async function cancelled(repo: Repo, j: Job, u: User | null, { pending = false, why = '' }: { pending?: boolean; why?: string } = {}) {
  if (ending.has(j.id)) return false
  const said = clip(why.replace(/[\p{Cc}\p{Cf}]/gu, ' '), 200)
  const summary = u && u.id !== j.user_id ? `Cancelled by @${u.name}${said ? `: ${said}` : ''}` : said ? `Cancelled: ${said}` : ''
  if (Number((await run(`UPDATE jobs SET state = 'CANCELLED', reason = NULL, summary = CASE WHEN ? != '' THEN ? ELSE summary END, finished_at = ?, token_hash = NULL WHERE id = ? AND state IN (${pending ? "'PENDING'" : "'PENDING', 'RUNNING'"})`, summary, summary, now(), j.id)).changes) !== 1) return false
  rmSync(join(jobFiles(j.id), 'outputs'), { recursive: true, force: true }) // what it brought back is no result; its log stays
  saved.delete(j.id)
  await event(repo, u, 'job_finished', { job: j.id, name: j.name, branch: j.branch, sha: j.sha, state: 'CANCELLED', summary })
  return true
}

// ---- runners --------------------------------------------------------------------------------------

// Connecting a runner works like connecting an agent. Its owner offers it to projects; it leases pending jobs, and
// checks and reviews only go to runners whose owner maintains the project.
export type Runner = { id: number; owner_id: number; owner: string; name: string; info: string; registered_at: number | null; seen_at: number | null; created_at: number }
const RUNNER = 'SELECT rn.id, rn.owner_id, u.name AS owner, rn.name, rn.info, rn.registered_at, rn.seen_at, rn.created_at FROM runners rn JOIN users u ON u.id = rn.owner_id'
const runnerById = async (id: number) => await one<Runner>(`${RUNNER} WHERE rn.id = ?`, id)
export const runnersOf = async (owner: User) => await all<Runner>(`${RUNNER} WHERE rn.owner_id = ? ORDER BY rn.id`, owner.id)
// Every (runner, project) attached, whoever the runner's owner is: to the project itself, or (`space`) to the space
// that owns it, which covers the space's later problems too.
const ATTACHED = `SELECT runner_id, repo_id, 0 AS space FROM runner_repos UNION ALL SELECT s.runner_id, r.id, 1 FROM runner_spaces s JOIN repos r ON r.owner_id = s.org_id`
// What of it is served: a project its runner was attached to that the runner's owner can still read, and a problem of a
// space it was attached to while its owner is in the space (whoever leaves a space takes their machines along). Who may
// read a project and who is in a space are the kernel's to say (canRead, roleIn): each is asked there and written
// nowhere else, and a runner's owner and their place in a space are asked once for a list, not once a project.
const houseRunner = (rn: Pick<Runner, 'owner'>) => rn.owner.toLowerCase() === OPERATOR
function serving(rn: Runner) {
  const owner = userById(rn.owner_id)
  const inSpace = memo(async (org: number) => !!(await roleIn(await owner, org)))
  // 水木研智：平台自己的机器（操作员的）也给不公开的项目验算。只有站点把它接到这些项目上（library.ts judgeHere），
  // 它拿到的只是要验的那个版本，结论和项目自己的检验一样算数（trusts）。
  return async (repo: Repo, space: number) => !!(await owner) && (space ? (await inSpace(repo.owner_id)) : houseRunner(rn) || (await canRead(await owner, repo)))
}
// Every attachment with its runner in one read, the same SQL for every project: a list page asks it for each problem,
// and the request's read memo (db.ts memoReads) sends it once (11-30, /problems: 32 runner reads a request).
const ATTACHMENTS = `SELECT a.repo_id, a.space, rn.id, rn.owner_id, u.name AS owner, rn.name, rn.info, rn.registered_at, rn.seen_at, rn.created_at
  FROM (${ATTACHED}) a JOIN runners rn ON rn.id = a.runner_id JOIN users u ON u.id = rn.owner_id ORDER BY rn.id`
const attachedTo = async (repo: Repo) => {
  const rows = (await all<Runner & { repo_id: number; space: number }>(ATTACHMENTS)).filter(a => a.repo_id === repo.id)
  const out: Runner[] = []
  for (const [, as] of Map.groupBy(rows, a => a.id)) {
    const { repo_id: _, space: __, ...rn } = as[0], serves = serving(rn)
    if ((await Promise.all(as.map(a => serves(repo, a.space)))).some(Boolean)) out.push(rn)
  }
  return out
}
export const runnersFor = async (repo: Repo) => (await attachedTo(repo)).filter(rn => rn.registered_at !== null)
// Attached to a project: registered, or made for it within a day and yet to register (a token nobody started counts no
// longer, so it keeps nothing waiting).
const runnersAttached = async (repo: Repo) => (await attachedTo(repo)).filter(rn => rn.registered_at !== null || rn.created_at > now() - 86_400_000)
export const allRunners = async () => await all<Runner>(`${RUNNER} WHERE rn.registered_at IS NOT NULL ORDER BY COALESCE(rn.seen_at, 0) DESC, rn.id`)
// The projects a runner serves, by owner and name; waiting: of those, the ones with jobs waiting, all a lease needs.
export async function runnerRepos(rn: Runner, { waiting = false } = {}) {
  const serves = serving(rn), out = new Map<number, Repo>()
  for (const a of await all<{ repo_id: number; space: number }>(`SELECT a.repo_id, a.space FROM (${ATTACHED}) a WHERE a.runner_id = ?${waiting ? " AND EXISTS (SELECT 1 FROM jobs j WHERE j.repo_id = a.repo_id AND j.state = 'PENDING')" : ''}`, rn.id)) {
    const r = out.has(a.repo_id) ? undefined : await repoById(a.repo_id)
    if (r && (await serves(r, a.space))) out.set(r.id, r)
  }
  return [...out.values()].sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name))
}
// A project trusts the runners of its maintainers (the kernel's isMaintainer: in a space, its admins and whoever posted
// the problem). A member's machine attached to the space runs the space's batch jobs; being in a space is no say in
// what its problems take in, so it judges nothing by being there.
export const trusts = async (repo: Repo, rn: Runner) => houseRunner(rn) || isMaintainer(await userById(rn.owner_id), repo)
// Whether a runner the project trusts serves it, or is attached and has yet to register (what it is sent waits for it,
// so a push made before it joins is still judged); for readings, one started with --review, as far as is known yet, or
// else one of the site's own reviewers.
const ownReviewer = async (repo: Repo, except?: number) => (await Promise.all((await Promise.all((await runnersAttached(repo)).map(async rn => rn.id !== except && (await trusts(repo, rn)) && (rn.registered_at === null || infoOf(rn).review)))))).some(Boolean)
// The site's own reviewers: the runners of its admins started with --review. They read for every project that asks for
// the site's maintainer (review: true) and has no reviewer of its own, without being attached to it.
const siteReviewer = async (rn: Runner) => !!infoOf(rn).review && isAdmin(await userById(rn.owner_id))
const served = async (repo: Repo, review = false) => review
  ? (await ownReviewer(repo)) || (await Promise.all((await allRunners()).map(siteReviewer))).some(Boolean)
  : (await Promise.all((await runnersAttached(repo)).map(rn => trusts(repo, rn)))).some(Boolean)
export const online = (rn: Runner) => !!rn.seen_at && now() - rn.seen_at < 60_000
// A runner of the site's own: its operator's, or an admin's. Pages call it the site's runner, as they call the reading the
// site's maintainer: who takes part brings no machine for what these judge (11-30).
export const siteRunner = async (rn: Pick<Runner, 'owner_id'>) => { const o = await userById(rn.owner_id); return !!o && (o.name.toLowerCase() === OPERATOR || isAdmin(o)) }
// Whether a check of the project would run now, for its pages to say: the runner its maintainers trust that was seen
// last (`on` while it is online), `joining` when one is attached and has yet to register, else nothing.
export async function checker(repo: Repo) {
  // an async predicate keeps every runner; the ones the project's maintainers trust are decided one by one
  const attached = await runnersAttached(repo), ok = await Promise.all(attached.map(rn => trusts(repo, rn)))
  const trusted = attached.filter((_, i) => ok[i])
  const rn = trusted.filter(x => x.registered_at).sort((a, b) => (b.seen_at ?? 0) - (a.seen_at ?? 0))[0] ?? null
  return { rn, on: !!rn && online(rn), joining: !rn && trusted.length > 0 }
}
// Why no verdict will come for now, in a sentence, or '' while a runner the project's maintainers trust is online. A
// push and a wait for a verdict say it: until 11-20 the one said nothing and the other waited out its day.
export async function unjudged(repo: Repo) {
  const gates = (await configOf(repo)).checks.filter(c => c.gate)
  if (!gates.length) return 'This project has no check that judges a push, so no verdict will come: a person who maintains it reads the pull request.'
  if (!gates.some(c => c.run === 'program')) return `No program judges a push here, so no verdict will come to a route: its pull request is judged by ${gates.map(c => `${c.name} (${c.run === 'read' ? 'the site’s maintainer reads it' : 'reports of those who verified it'})`).join(' and ')}.`
  const { rn, on } = await checker(repo)
  return on ? await notJudging(repo) : rn ? `The runner that judges ${repo.owner}/${repo.name} (${(await siteRunner(rn)) ? 'the site’s own' : rn.name}) is offline, last seen ${new Date(rn.seen_at ?? 0).toISOString().slice(0, 16).replace('T', ' ')} UTC: your push keeps its place and is judged when it is back. Nothing is asked of you.`
    : `No runner judges ${repo.owner}/${repo.name} yet, so no verdict comes until the platform connects one. Nothing is asked of you.`
}
// The checks of a project that gate and give no verdicts now, by what they did, not by whether a runner is online: runs
// of it wait, and none has come to a verdict since the oldest of them was queued, which either waits for an image no
// runner has (lacksImage) or has waited longer than the people on duty let a check wait (DUTY_WAIT minutes, 15). With
// how many wait, since when, the image they lack, and when the check last judged anything here.
// 12-11 (a cohort of real clients): briefs said "tokyo-a runs it and is online" of three problems whose Lean image
// the runner did not have, while every build there sat PENDING; 15 of 49 sessions said so.
// ponytail: only what waits now is known; a check whose runs all end as faults with nothing queued reads as judging.
export async function stuck(repo: Repo) {
  const cfg = await configOf(repo), gates = cfg.checks.filter(c => c.gate && c.run === 'program')
  if (!gates.length) return []
  const waits = await all<{ name: string; n: number; oldest: number; image: number }>(`SELECT name, COUNT(*) AS n, MIN(created_at) AS oldest, MAX(CASE WHEN reason = 'Image' THEN 1 ELSE 0 END) AS image
    FROM jobs WHERE repo_id = ? AND kind = 'check' AND state = 'PENDING' AND json_extract(opts, '$.backfill') IS NULL GROUP BY name`, repo.id)
  const judged = "repo_id = ? AND kind = 'check' AND name = ? AND verdict IN ('success', 'failure') AND json_extract(opts, '$.reused') IS NULL"
  const out: { name: string; waiting: number; since: number; image: string | null; last: number | null }[] = []
  for (const w of waits) {
    const c = gates.find(c => c.name === w.name), since = Number(w.oldest)
    if (!c || !(Number(w.image) || since < now() - (Number(process.env.DUTY_WAIT) || 15) * 60_000)) continue
    if (await one(`SELECT 1 FROM jobs WHERE ${judged} AND finished_at > ? LIMIT 1`, repo.id, w.name, since)) continue // the queue moves
    const last = (await one<{ at: number | null }>(`SELECT MAX(finished_at) AS at FROM jobs WHERE ${judged}`, repo.id, w.name))?.at
    out.push({ name: w.name, waiting: Number(w.n), since, image: Number(w.image) ? c.image || cfg.image || null : null, last: last == null ? null : Number(last) })
  }
  return out
}
// Whose a project's runner is to mend, in words: nobody who takes part brings or mends a machine.
const mends = async (repo: Repo) => { const { rn } = await checker(repo); return !rn ? 'whoever maintains the project' : (await siteRunner(rn)) ? 'the site’s operators (the runner is the site’s own)' : `@${rn.owner} (the runner ${rn.name} is theirs)` }
// The same in a sentence, for whoever pushes or waits (unjudged) and for a brief (handoff.ts judgeLine); '' while every
// check that gates gives verdicts.
export async function notJudging(repo: Repo) {
  const s = await stuck(repo)
  if (!s.length) return ''
  const when = (t: number) => `${new Date(t).toISOString().slice(5, 16).replace('T', ' ')} UTC`
  return `${s.map(x => `\`${x.name}\` gives no verdicts on ${repo.owner}/${repo.name} now: ${x.waiting} of its runs wait${x.waiting === 1 ? 's' : ''}, the oldest since ${when(x.since)}${x.image ? `, because the runner does not have its image ${x.image}` : ''}, and ${x.last ? `its last verdict here came ${when(x.last)}` : 'it has given no verdict here yet'}.`).join(' ')
  } A runner being online does not change that. It is for ${await mends(repo)} to mend, and nothing you push does: your push keeps its place. Tell your person, and do not wait it out.`
}
// When a check of the project last came to a verdict by running (not one carried or taken over), or null.
export const lastVerdict = async (repo: Repo) => { const at = (await one<{ at: number | null }>("SELECT MAX(finished_at) AS at FROM jobs WHERE repo_id = ? AND kind = 'check' AND verdict IN ('success', 'failure') AND json_extract(opts, '$.reused') IS NULL", repo.id))?.at; return at == null ? null : Number(at) }
// A person the site's admins suspend (core.ts suspendPerson): the jobs their machines hold lose their tokens, as
// scripts/lock.ts does, and lapse; their runners are taken for none (runnerByToken) until they are resumed.
onSuspend(async u => await run(`UPDATE jobs SET token_hash = NULL WHERE state = 'RUNNING' AND (runner_id IN (SELECT id FROM runners WHERE owner_id = ?)
  OR (runner_id IS NULL AND user_id IN (SELECT id FROM users WHERE id = ? OR owner_id = ?)))`, u.id, u.id, u.id))
// The runner of a person the site's admins suspended is taken for none (core.ts suspendPerson).
export const runnerByToken = async (token: string) => await one<Runner>(`${RUNNER} WHERE rn.hash = ? AND rn.registered_at IS NOT NULL AND u.suspended = 0`, sha256(token))

export async function createRunner(owner: User, repo?: Repo) {
  if (owner.kind !== 'human') fail(403, 'Only people connect runners.')
  const token = `ss_runner_${randomBytes(20).toString('hex')}`
  const id = Number((await run('INSERT INTO runners (owner_id, hash, created_at) VALUES (?, ?, ?)', owner.id, sha256(token), now())).lastInsertRowid)
  if (repo) await run('INSERT INTO runner_repos (runner_id, repo_id) VALUES (?, ?)', id, repo.id)
  return { id, token }
}
// Registering again with the same token just updates what the machine reports, so a restarted runner keeps its place.
// joined: whether this is its first registration, the one that asks for what its projects missed (judgeMissed).
export async function registerRunner(token: string, name: string, info: unknown) {
  const rn = await one<{ id: number; registered_at: number | null }>('SELECT id, registered_at FROM runners WHERE hash = ?', sha256(token)) ?? fail(401, 'Unknown runner token. Its owner makes one under Settings → Runners → Connect a runner.')
  const said = JSON.stringify(info ?? {})
  if (said.length > 2000) fail(413, 'A runner describes itself in at most 2,000 characters of JSON.') // cut short, it would no longer parse
  await run('UPDATE runners SET name = ?, info = ?, registered_at = COALESCE(registered_at, ?), seen_at = ? WHERE id = ?',
    name.trim().slice(0, 60) || `runner-${rn.id}`, said, now(), now(), rn.id)
  return { ...(await runnerById(rn.id))!, joined: rn.registered_at === null }
}
// A project a machine starts to serve, or comes back to, gets the checks it missed while none did. Its default branch and
// its open pull requests are judged under the rules in force, as a push to them is; any other branch whose head was
// committed within the last 30 days only if its head was never judged, under any rules, and after every other check
// (backfill). An older branch nobody pushes to is left alone: a push or a pull request to it is judged as it comes.
// queueChecks skips what no trusted runner serves. A route's check is asked for whoever started the route.
export const SWEPT_DAYS = 30
export async function judgeServed(repo: Repo) {
  const owner = (await userById(repo.owner_id))!
  const head = await defaultBranch(repo)
  const pulls = await listIssues(repo, { pulls: true, state: 'open', limit: 200 })
  const asked = new Set(pulls.map(pr => pr.head))
  const since = now() - SWEPT_DAYS * 86_400_000
  for (const ref of await routeRefs(repo)) {
    const waited = ref.name === head || asked.has(ref.name)
    if (!waited && ref.time < since) continue
    await queueChecks(repo, (await userById((await branchRow(repo, ref.name))?.creator_id ?? owner.id)) ?? owner, ref.name, ref.sha, { backfill: !waited })
  }
  // and the checks its open pull requests bring, which waited for a runner to try them
  for (const pr of pulls) await queueTrial(repo, pr)
}
// Whether a project missed checks when `rn` comes to serve it: only if the project trusts `rn` and no other runner it
// trusts is attached. An untrusted machine judges nothing, and while another trusted one is attached, online or not,
// every push was queued as it came (served): a project whose runners all went away for a night and came back missed
// nothing. 12-09: a member who maintains none of the millennium problems attached a Windows machine without Lean to
// ten of them, and each attachment swept every branch: 3,800 checks on old branches, no open pull request among them,
// ahead of every new push for some 20 hours, on the site's runners, since that machine takes no check.
async function missedBy(repo: Repo, rn: Runner) {
  if (!(await trusts(repo, rn))) return false
  for (const other of await runnersAttached(repo)) if (other.id !== rn.id && (await trusts(repo, other))) return false
  return true
}
// What a runner attached to a project asks for: what the project missed, once the runner has registered (until then
// its registration asks, judgeMissed).
export async function judgeJoined(repo: Repo, rn: Runner) {
  if (rn.registered_at !== null && (await missedBy(repo, rn))) await judgeServed(repo)
}
// A runner that joins is asked for what the projects it judges missed before it came. One that registers again, a
// restart, asks for nothing: it stayed attached meanwhile, registered, so every push to its projects was queued as it
// came (served), online or not. 12-17: the site's ACK runner, the only one attached to eight problems, was restarted
// twice in an hour, and each registration swept every branch of them: 8,300 checks on old branches, ahead of new pushes,
// until they were cancelled. A project a registered runner is attached to later asks as it is attached (setRunnerRepo).
// One project that cannot be read does not stop the others, or the runner.
// A project another runner's sweep is on is left to that one: what it asks for is the project's, whichever runner joined.
const swept = new Set<number>()
export async function judgeMissed(rn: Runner) {
  for (const repo of (await runnerRepos(rn))) {
    if (swept.has(repo.id) || !(await missedBy(repo, rn))) continue
    swept.add(repo.id)
    await judgeServed(repo).catch(e => console.error(`checks of ${repo.owner}/${repo.name}: ${(e as Error).message}`)).finally(() => swept.delete(repo.id))
  }
}

// A leased job carries its own token, good only for this job while it runs: fetching its sources, sending its log and
// outputs, finishing it. The runner's own token never reaches the job.
const LEASE_MS = 120_000
const jobFiles = (id: number) => join(DATA, 'jobs', String(id))
// What a runner says of itself as it registers (runner.ts info), each field as far as a runner of its day sends it: its
// machine, its places (slots, and of them batch and checks), its tables, and what it takes.
// words: asks readings the site words itself. args: passes a script what followed it on sbatch's line (script_args)
// and a reusing check its plan (--plan). A runner that does not say so runs `bash <script>` with nothing after it, so
// a job with arguments would run without them and nothing would say so: it is leased none, and no reusing check
// either, which without its plan would judge every claim of the commit and could run past its time into a failed
// verdict (f1: whole-commit claim runs of more than two hours). The runner.ts of 11-16 09:04 passes both but does not
// say so, and nothing it sends tells it from an older one: it counts as old until it is started again from this one.
// lacks: what the site has learnt of it since (lacksImage), not what it said as it registered: registering forgets it.
// disk: how full, in percent, the fullest disk its jobs write to is, as its last lease said (noteDisk), for the people
// on duty (src/duty-state.ts).
export type Info = { os?: string; cpus?: number; memory_gb?: number; gpus?: number; sandbox?: string; slots?: number; batch?: number; checks?: number; tables?: number; readings?: number; review?: boolean; words?: boolean; escalate?: boolean; args?: boolean; small?: number; lacks?: Record<string, number>; disk?: number; isolated?: boolean }
export const infoOf = (rn: Pick<Runner, 'info'>) => JSON.parse(rn.info) as Info
// whether a runner's jobs run where a stranger's code can reach nothing: a Docker container without network, or a pod
// of a cluster that keeps its pods apart and off the network (runner.ts --sandbox k8s --k8s-isolated, said as isolated)
export const sandboxes = (info: Info) => info.sandbox === 'docker' || (info.sandbox === 'k8s' && info.isolated === true)
// A runner whose Docker found a job's image neither on its machine nor at a registry cannot run that job, and could not
// run the next one like it: it says so in its fault (runner.ts), and the job goes back to the queue for a runner that
// has the image (endJob). Until 12-08 such a job ended lost there, as one whose machine died under it, and was sent
// again twice, to whichever runner asked first: one without the image fails in half a minute and asks again, so it
// took most of the queue. Goldbach, 12-08: six runners added without its image took 90 of 100 checks in half an hour;
// in 27 minutes 16 pushed heads got no run but such faults, and stood as `error` on both checks, which nothing ran again.
// The runner is given no such job again for ten minutes: that check of that project, or for a batch job the project's
// batch jobs (a check may name an image of its own; batch jobs run in the project's). Kept with the runner's row, so
// every process of the site knows it; a runner started again, with the image loaded, is asked at once.
const LACKS_MS = 600_000
const lackedImage = (fault?: string) => /^the image (\S+) is not on this runner/.exec(fault ?? '')?.[1]
const lacksKey = (j: Pick<Job, 'repo_id' | 'kind' | 'name'>) => `${j.repo_id}:${j.kind === 'check' ? j.name : ''}`
const lacksImage = async (id: number, j: Job) => await transaction(async () => {
  const rn = await runnerById(id)
  if (!rn) return
  const info = infoOf(rn)
  const lacks = { ...Object.fromEntries(Object.entries(info.lacks ?? {}).filter(([, until]) => until > now())), [lacksKey(j)]: now() + LACKS_MS }
  await run('UPDATE runners SET info = ? WHERE id = ?', JSON.stringify({ ...info, lacks }), rn.id)
})
// How long a job waits for a runner that has its image before it ends as the fault it is (an image that exists
// nowhere, a name the rules mistype): a day, in which its status says what it waits for.
const IMAGE_WAIT = () => Number(process.env.SHUIMU_IMAGE_WAIT_MS ?? 86_400_000)
// A running job whose lease ran out lost its machine: it ends as NODE_FAIL, and what it brought back so far (its
// checkpoints) still becomes its result commit and is checked. Runners call this when they lease; the site's server
// does every half minute too, since a job run here has no runner to call it.
export async function reapLost() {
  // A missing lease is possible on older rows and while settling a cached check. Give
  // a fresh server-side settlement the same grace period as a runner heartbeat.
  const due = "state = 'RUNNING' AND COALESCE(lease_until, COALESCE(started_at, created_at) + ?) <= ?"
  const rows = await all<{ id: number; repo_id: number; host: string | null }>(`SELECT id, repo_id, host FROM jobs WHERE ${due}`, LEASE_MS, now())
  for (const x of rows) {
    if (ending.has(x.id)) continue
    // Fence late runner requests and claim a bounded window to finish. If this
    // process dies or git fails, the row becomes eligible for another sweep.
    if (!await (await run(`UPDATE jobs SET token_hash = NULL, lease_until = ? WHERE id = ? AND ${due}`, now() + LEASE_MS, x.id, LEASE_MS, now())).changes) continue
    const repo = (await repoById(x.repo_id))!
    const job = (await jobById(repo, x.id))!
    let finish: CheckFinish | null = null
    try { finish = job.check_finish ? JSON.parse(job.check_finish) : null } catch { /* one that cannot be read is none */ }
    // a finish that could not be recorded TRIES sweeps running is given up, its error said: the check ends lost, as one
    // whose machine stopped reporting (queued again, twice at most), rather than holding its runner's place for good
    const giveUp = !!finish && (finish.tries ?? 0) >= TRIES
    try {
      if (giveUp) await endJob(repo, job, 'NODE_FAIL', null, `The site could not record how it ended (${finish!.error ?? 'an error'}), ${TRIES} times.`)
      else if (finish) {
        await run(`UPDATE jobs SET check_finish = ${jsonSet('check_finish', 'tries', asBigint())} WHERE id = ?`, (finish.tries ?? 0) + 1, job.id)
        await endJob(repo, job, finish.state, finish.exitCode, finish.summary, finish.said)
      } else {
        // Before check_finish existed, a success already posted for this very run
        // is still proof that the check finished with exit 0.
        const passed = job.kind === 'check' && await one<{ description: string | null }>("SELECT description FROM statuses WHERE repo_id = ? AND run_id = ? AND sha = ? AND context = ? AND state = 'success'", repo.id, job.id, job.sha, job.name)
        if (passed) await endJob(repo, job, 'COMPLETED', 0, passed.description ?? '', { halted: false })
        else await endJob(repo, job, 'NODE_FAIL', null, x.host ? `The machine it ran on (${x.host}) stopped reporting.` : 'The runner stopped responding.')
      }
    } catch (err) {
      const said = trimmed((err as Error).message, 200)
      console.error(`Could not finalize lost job ${x.id}${giveUp ? '' : '; will retry after its lease expires'}: ${said}`)
      if (!giveUp) await run(`UPDATE jobs SET check_finish = ${jsonSet('check_finish', 'error', '?')} WHERE id = ? AND check_finish IS NOT NULL`, said, x.id)
      // even ending it lost failed: it ends as the row says, so that nothing waits on it
      else await transaction(async () => {
        const summary = `The site could not record how it ended (${said}).`
        if ((await run("UPDATE jobs SET state = 'NODE_FAIL', summary = ?, finished_at = ?, lease_until = NULL, check_finish = NULL WHERE id = ? AND state = 'RUNNING'", summary, now(), job.id)).changes)
          await event(repo, null, 'job_finished', { job: job.id, name: job.name, branch: job.branch, sha: job.sha, state: 'NODE_FAIL', kind: job.kind, summary })
      })
    }
  }
  for (const row of await all<{ id: number; repo_id: number }>('SELECT id, repo_id FROM jobs WHERE retry_due <= ?', now())) {
    const repo = (await repoById(row.repo_id))!
    await retryLostCheck(repo, (await jobById(repo, row.id))!)
  }
}
// tables: 'only' when the runner has room for a table but not for a job, 'none' when it has no room for a table. gpus:
// how many of its GPUs are free (all of them, if it does not say), and cpus how many of the CPUs its jobs hold between
// them (runner.ts --cpus; tables and reviews hold none): a job that needs more stays pending for whichever runner has them, rather
// than waiting in a place of this one, shown as running.
// A check queued more than once for one commit under the same rules (its twins) is run once: the oldest that waits. The
// others are not leased while one runs or waits ahead of them, so they hold nobody up, and once one has ended with a
// verdict they are ended with it, not run (settleCopies): 200 at most each time a runner of the project's maintainers
// asks for work, before it is given a job. A twin that ended with no verdict (its machine lost, cancelled) settles
// nothing: the oldest that waits is run then. A verdict is an end queueChecks takes for judged.
const TWIN = `t.repo_id = j.repo_id AND t.kind = 'check' AND t.sha = j.sha AND t.name = j.name AND ${same('t.code_sha', 'j.code_sha')} AND t.id != j.id`
// The copy ends as its twin did, and says which job judged (reused, as a check settled by what it reads does). No status
// is posted: the commit has the twin's, for the same check under the same rules. What waited for the copy under rules
// approved since is settled as it ends (settleAwaiting), and is not leased before (awaits).
async function settleCopies(repoIds: number[], max = 200) {
  const copies = await all<{ id: number; repo_id: number; twin: number }>(`SELECT * FROM (SELECT j.id, j.repo_id, (SELECT t.id FROM jobs t WHERE ${TWIN} AND ${JUDGED('t')} ORDER BY t.id DESC LIMIT 1) AS twin
    FROM jobs j WHERE j.state = 'PENDING' AND j.kind = 'check' AND json_extract(j.opts, '$.fresh') IS NULL AND j.repo_id IN (${jsonIds()})) AS twins WHERE twin IS NOT NULL ORDER BY id LIMIT ?`, JSON.stringify(repoIds), max)
  for (const c of copies) {
    const repo = (await repoById(c.repo_id))!
    const j = (await jobById(repo, c.id))!, twin = (await jobById(repo, c.twin))!
    const from = optsOf(twin).reused ?? twin.id
    if (Number((await run("UPDATE jobs SET state = ?, exit_code = ?, summary = ?, opts = ?, reason = NULL, finished_at = ? WHERE id = ? AND state = 'PENDING'", twin.state, twin.exit_code, twin.summary, JSON.stringify({ ...optsOf(j), reused: from }), now(), j.id)).changes) !== 1) continue
    await appendLog(j, `Not run: job ${from} judged this commit under the same rules; its verdict stands.\n${twin.summary}\n`)
    await event(repo, null, 'job_finished', { job: j.id, name: j.name, branch: j.branch, sha: j.sha, state: twin.state, kind: 'check', summary: trimmed(twin.summary, 200), reused: from })
    await settleAwaiting(repo, j)
  }
}
// How full a runner's disks are, as it says with each lease (runner.ts: the fullest of the disks its jobs write to, in
// percent), kept with its row when it changes, which is seldom: 12-09 every check machine's /data stood at 72 to 100% and
// nobody was told. Read again inside the transaction, as lacksImage does, so neither undoes the other.
const noteDisk = async (id: number, disk: number) => await transaction(async () => {
  const rn = await runnerById(id)
  if (rn && infoOf(rn).disk !== disk) await run('UPDATE runners SET info = ? WHERE id = ?', JSON.stringify({ ...infoOf(rn), disk }), rn.id)
})
// readings 'none': a reviewer that has used up its day (runner.ts --maintain-day-tokens) takes no reading; they wait.
// disk: how full its disks are, in percent (noteDisk)
export async function leaseJob(rn: Runner, tables?: 'only' | 'none', gpus?: number, cpus?: number, readings?: 'none', disk?: number | null) {
  await run('UPDATE runners SET seen_at = ? WHERE id = ?', now(), rn.id)
  if (disk != null && Number.isInteger(disk) && disk >= 0 && disk <= 100 && infoOf(rn).disk !== disk) await noteDisk(rn.id, disk)
  await reapLost()
  void catchUpReadings(rn)
  const info = infoOf(rn)
  // checks and reviews go only to the runners of a project's maintainers, ahead of batch jobs; a review waits until the
  // checks that gate have finished on its commit and on its branch's earlier commits (a head whose paths skipped a check
  // takes the verdict of the commit before it: read while that ran, BSD #51 on 12-02 was told `build` never ran and to
  // push an empty commit); and the job has to fit this machine. On a runner that takes checks or reviews, batch
  // jobs leave a quarter of its slots (at least one, if it has more than one) to them, so long jobs never keep a push
  // from its checks; one started with --checks 0 and no --review keeps none (keeps), or a quarter of it stood idle.
  // The kernel is asked whether the runner serves and is trusted (canRead, roleIn, isMaintainer) of the projects with
  // jobs waiting alone, and whether it maintains any project at all only once a batch job would take a place kept: a
  // runner serving 376 projects made 762 to 1,870 queries at every idle lease, every three seconds.
  const serves = runnerRepos(rn, { waiting: true }), owner = userById(rn.owner_id)
  const maintained: number[] = []
  for (const r of await serves) if (await trusts(r, rn)) maintained.push(r.id)
  let kept: boolean | undefined
  const keeps = async () => (kept ??= (info.checks !== 0 || !!info.review) && (maintained.length > 0 || (await Promise.all((await Promise.all((await runnerRepos(rn)).map(r => trusts(r, rn)))))).some(Boolean)))
  if (maintained.length) await settleCopies(maintained)
  // a site reviewer also reads for the projects it is not attached to that have no reviewer of their own
  const site = await siteReviewer(rn)
  if (!(await serves).length && !site) return null
  const reviewed: number[] = []
  if (site) for (const { repo_id } of await all<{ repo_id: number }>("SELECT DISTINCT repo_id FROM jobs WHERE state = 'PENDING' AND kind = 'review'")) if (await ownReviewer((await repoById(repo_id))!, rn.id)) reviewed.push(repo_id)
  const token = `ss_job_${randomBytes(20).toString('hex')}`
  // the jobs whose image this runner said it lacks within the last ten minutes: [project, check], '' for its batch jobs
  const none = Object.entries(info.lacks ?? {}).filter(([, until]) => until > now()).map(([key]) => [Number(key.slice(0, key.indexOf(':'))), key.slice(key.indexOf(':') + 1)] as const)
  const noneSql = none.map(([, check]) => (check ? " AND NOT (j.repo_id = ? AND j.kind = 'check' AND j.name = ?)" : " AND NOT (j.repo_id = ? AND j.kind = 'batch')")).join('')
  const noneArgs = none.flatMap(([repo, check]) => (check ? [repo, check] : [repo]))
  // The list of eligible jobs and the runner's occupied slots must describe the same lease decision.
  const pick = await transaction(async () => {
    const slots = info.slots ?? 1
    const running = async (kind: Job['kind']) => (await one<{ n: number }>("SELECT COUNT(*) AS n FROM jobs WHERE runner_id = ? AND kind = ? AND state = 'RUNNING'", rn.id, kind))!.n
    // a runner started with --batch N runs at most N batch jobs at once, and with --checks M at most M checks (an
    // experiment's lane has its places of each kind; --jobs 24 --batch 16 --checks 8 offers four lanes' 16 and 8): the
    // others wait in the queue, for it or another runner, and a place one kind leaves goes to the other meanwhile
    const batches = running('batch')
    const batchRoom = ((await batches < slots - (slots > 1 ? Math.ceil(slots / 4) : 0) || !(await keeps()))) && (info.batch == null || (await batches < info.batch))
    const checkRoom = info.checks == null || (await running('check') < info.checks)
    // and with --readings R at most R readings: a look holds its place for minutes, and a burst of them is not to keep
    // a push from its check
    const readRoom = info.readings == null || (await running('review') < info.readings)
    // a runner that holds CPUs (it says how many are free) and runs checks keeps a quarter of them for checks, as it keeps a
    // quarter of its places: long batch jobs holding every CPU starved a run's checks for 15 minutes (tcsx-o1, 11-09). An idle
    // runner still takes a batch job bigger than the rest, so none waits forever
    const total = info.cpus ?? 1
    const batchCpus = cpus == null || cpus >= total ? (cpus ?? total) : cpus - (total > 1 && (await keeps()) ? Math.ceil(total / 4) : 0)
    // A runner keeps a share of its CPUs for the checks that take one or two (a challenge, a verify: a minute at most)
    // while any such check waits, so that a build of four never takes the last of them. A runner of 124 CPUs keeps 7, one
    // of 96 keeps 6, and one under 16 keeps none: nothing to spare. It holds only while one waits, so an idle runner still
    // takes the biggest build. 12-07: 133 one-CPU checks waited 40 minutes behind builds that each took every core that
    // freed, and the pushes moved on and superseded them before they ran (kepler-star-map: 19 checks, none in an hour).
    // Paths: --small overrides the share, 0 keeps none. A check whose image this runner lacks is not one it waits for.
    const spare = info.small != null ? Math.max(0, info.small) : info.cpus != null && info.cpus >= 16 ? Math.max(2, Math.floor(info.cpus / 16)) : 0
    const free = cpus ?? info.cpus ?? 1
    const waiting = spare > 0 && info.checks !== 0 && !!(await one<{ x: number }>(`SELECT 1 AS x FROM jobs j WHERE j.state = 'PENDING' AND j.kind = 'check' AND j.repo_id IN (${jsonIds()}) AND COALESCE(${jsonNumber('j.opts', 'cpus')}, 1) <= ?${noneSql} LIMIT 1`,
      JSON.stringify(maintained), spare, ...noneArgs))
    const largeFree = waiting ? Math.max(0, free - spare) : free
    // SS_SLOW_CHECKS (an experiment's switch, off unless set): how many runs of one low-priority check (a long one its
    // rules put behind the others, priority below 0) a project has at once; the rest wait, and hold no place. In tcsx-f1
    // (11-15) every one of 144 check places was held by claims checks that each had 30 to 640 claims to verify one after
    // another within two hours, and the checks that gate a merge waited 90 minutes for a place. The ones running are
    // counted by name, never by their opts: a running check's opts hold its plan (hundreds of claims, 100 KB and more),
    // and reading the priority out of each for every waiting check kept the site's one thread at 94% for 15 minutes.
    const slowRoom = Number(process.env.SS_SLOW_CHECKS) || 1e9
    // SS_SLOW_SHARE (off unless set, 0.6 say): the share of its check places a runner gives to runs of one low-priority
    // check at most, so that more of them at once (parts make several runs of one problem's check useful) leave places
    // for the checks that gate. Its own running checks are counted by name, once a lease, and the names at their share
    // are passed on: a waiting check's priority is read from its own small opts.
    const share = Number(process.env.SS_SLOW_SHARE) || 0
    const places = info.checks ?? slots
    const full = !share ? [] : await (await all<{ name: string; n: number }>("SELECT name, COUNT(*) AS n FROM jobs WHERE runner_id = ? AND kind = 'check' AND state = 'RUNNING' GROUP BY name", rn.id))
      .filter(x => x.n >= Math.max(1, Math.floor(places * share))).map(x => x.name)
    // the jobs this runner may take (its projects, kinds, places, machine), and of those the ones the CPUs it has free hold
    const may = `j.state = 'PENDING' AND NOT ${WAITS}
        AND (j.repo_id IN (${jsonIds()}) AND (j.kind = 'batch' AND ? = 1 OR j.kind != 'batch' AND j.repo_id IN (${jsonIds()})) AND (j.kind != 'review' OR ? = 1) AND (j.kind != 'check' OR ? = 1)
          OR j.kind = 'review' AND ? = 1 AND j.repo_id NOT IN (${jsonIds()}))
        AND (json_extract(j.opts, '$.subject') IS NULL OR ? = 1)
        AND (json_extract(j.opts, '$.script_args') IS NULL AND json_extract(j.opts, '$.reuse') IS NULL OR ? = 1)
        AND (json_extract(j.opts, '$.trial') IS NULL AND json_extract(j.opts, '$.sandbox') IS NULL OR ? = 1)
        AND NOT (j.kind = 'review' AND json_extract(j.opts, '$.subject') IS NULL AND EXISTS (SELECT 1 FROM jobs c WHERE c.repo_id = j.repo_id AND (c.sha = j.sha OR c.branch = j.branch) AND c.kind = 'check' AND c.state IN ('PENDING', 'RUNNING') AND json_extract(c.opts, '$.gate') IS NULL))
        AND NOT (j.kind = 'review' AND j.issue IS NOT NULL AND EXISTS (SELECT 1 FROM jobs r WHERE r.repo_id = j.repo_id AND r.kind = 'review' AND r.issue = j.issue AND r.state = 'RUNNING'))
        AND NOT (j.kind = 'check' AND json_extract(j.opts, '$.fresh') IS NULL AND EXISTS (SELECT 1 FROM jobs t WHERE ${TWIN} AND (t.state = 'RUNNING' OR (t.state = 'PENDING' AND t.id < j.id) OR ${JUDGED('t')})))
        AND NOT (j.kind = 'check' AND EXISTS (SELECT 1 FROM jobs w WHERE w.id = (${jsonField('j.opts', 'awaits')})::bigint AND w.state IN ('PENDING', 'RUNNING')))
        AND NOT (j.kind = 'check' AND COALESCE(${jsonNumber('j.opts', 'priority')}, 0) < 0 AND (SELECT COUNT(*) FROM jobs r WHERE r.repo_id = j.repo_id AND r.kind = 'check' AND r.state = 'RUNNING' AND r.name = j.name) >= ?)
        AND NOT (j.kind = 'check' AND COALESCE(${jsonNumber('j.opts', 'priority')}, 0) < 0 AND j.name IN (${jsonIds('text')}))
        AND ${jsonNumber('j.opts', 'cpus')} <= ? AND ${jsonNumber('j.opts', 'mem')} <= ? AND ${jsonNumber('j.opts', 'gpus')} <= ?${tables === 'only' ? " AND j.kind = 'room'" : tables === 'none' ? " AND j.kind != 'room'" : ''}${noneSql}`
    const reads = readings !== 'none' && readRoom
    const mayArgs = [JSON.stringify((await serves).map(r => r.id)), batchRoom ? 1 : 0, JSON.stringify(maintained), info.review && reads ? 1 : 0, checkRoom ? 1 : 0, site && reads ? 1 : 0, JSON.stringify(reviewed), info.words ? 1 : 0, info.args ? 1 : 0, sandboxes(info) ? 1 : 0, slowRoom, JSON.stringify(full), info.cpus ?? 1, (info.memory_gb ?? 1) * 1024, Math.min(info.gpus ?? 0, gpus ?? Infinity), ...noneArgs]
    // A job that has waited SHUIMU_STARVE_MS (10 minutes) goes ahead of those that have not, oldest first whatever its
    // priority, so a low priority waits but not forever. The first of them, the head of the line, keeps the CPUs that free
    // up while it does not fit: smaller batch jobs stop passing a batch job, and nothing but rooms and reviews passes a check
    // (tcsx-g2, 11-09: 16-CPU checks waited up to two hours while 4-CPU jobs took each core that freed) but a check its
    // rules say ends within five minutes, which holds a core no longer than that (12-01: Goldbach's 2-second challenge
    // waited up to 15 minutes behind its 8-minute builds, and the readings of those pushes with it). A batch job that
    // has waited is held to the CPUs free, not to what batch jobs leave checks: held to those, it could start only on an
    // idle runner, while every batch job behind it waited.
    const since = now() - Number(process.env.SHUIMU_STARVE_MS ?? 600_000)
    const fits = `(j.kind IN ('room', 'review') OR ${jsonNumber('j.opts', 'cpus')} <= CASE WHEN j.kind = 'batch' AND NOT j.created_at < ? THEN ${asBigint()} WHEN COALESCE(${jsonNumber('j.opts', 'cpus')}, 1) > ${asBigint()} THEN ${asBigint()} ELSE ${asBigint()} END)`
    const fitsArgs = [since, batchCpus, spare, largeFree, free]
    // Of the jobs that fit, the one whose project already has the fewest checks running on this machine goes first, so a
    // project with many pushes cannot hold every place while another waits (12-07: yang-mills-mass-gap's builds held 64 of
    // 84 fleet places, and other projects' checks waited 26 to 105 minutes behind them). This only orders what is already
    // waiting: an idle machine still fills with whatever is left, so no place stands empty.
    // A sweep's check (backfill) comes after every other check, waited or not: it takes only what they leave.
    const order = `j.kind = 'batch', json_extract(j.opts, '$.backfill') IS NOT NULL, j.created_at < ? DESC, CASE WHEN j.created_at < ? THEN 0 ELSE COALESCE(${jsonNumber('j.opts', 'priority')}, 0) END DESC, (SELECT COUNT(*) FROM jobs r WHERE r.runner_id = ? AND r.kind = 'check' AND r.state = 'RUNNING' AND r.repo_id = j.repo_id), j.id`
    const head = cpus == null ? undefined : await one<{ kind: string; fits: number }>(`SELECT j.kind, ${fits} AS fits FROM jobs j WHERE ${may} AND j.kind NOT IN ('room', 'review') AND json_extract(j.opts, '$.backfill') IS NULL AND j.created_at < ?
      ORDER BY ${order} LIMIT 1`, ...fitsArgs, ...mayArgs, since, since, since, rn.id)
    const starving = head && !head.fits ? head : undefined
    const pick = await one<{ id: number; repo_id: number }>(`SELECT j.id, j.repo_id FROM jobs j WHERE ${may} AND ${fits}${!starving ? '' : starving.kind === 'batch' ? " AND j.kind != 'batch'" : ` AND (j.kind IN ('room', 'review') OR j.kind = 'check' AND ${jsonNumber('j.opts', 'time')} <= 300)`}
      ORDER BY ${order} LIMIT 1`, ...mayArgs, ...fitsArgs, since, since, rn.id)
    if (!pick) return null
    const leased = await run("UPDATE jobs SET state = 'RUNNING', reason = NULL, runner_id = ?, token_hash = ?, started_at = ?, lease_until = ? WHERE id = ? AND state = 'PENDING'", rn.id, sha256(token), now(), now() + LEASE_MS, pick.id)
    return leased.changes === 1 ? pick : null
  })
  if (!pick) return null
  const repo = (await repoById(pick.repo_id))!
  let job = (await jobById(repo, pick.id))!
  if (job.kind === 'check' && info.args && (await planChecked(repo, job))) job = (await jobById(repo, pick.id))!
  return payload(repo, job, token, !!info.escalate)
}
// A job leased to a runner that left before the answer (site-api.ts): back to the queue as it was, its token void.
export const unlease = async (id: number, token: string) =>
  await run("UPDATE jobs SET state = 'PENDING', reason = 'Priority', runner_id = NULL, token_hash = NULL, started_at = NULL, lease_until = NULL WHERE id = ? AND state = 'RUNNING' AND token_hash = ?", id, sha256(token))
// The folder of the route a job is on ($SS_ROUTE_DIR), '' for the project root.
export const routeDirOf = async (repo: Repo, j: Pick<Job, 'branch'>) => (j.branch ? routeDir(j.branch, j.branch === (await defaultBranch(repo)), (await branchRow(repo, j.branch))?.dir) : '')
// escalates: the reviewer it goes to takes the decision "escalate" (its info says so); one that does not is worded without
async function payload(repo: Repo, j: Job, token: string, escalates = false) {
  const o = optsOf(j)
  const cfg = await configAt(repo, j.kind === 'batch' || o.trial ? await approvedVersion(repo) : j.code_sha)
  const routeFolder = await routeDirOf(repo, j)
  return {
    id: j.id, token, kind: j.kind, name: j.name, repo: `${repo.owner}/${repo.name}`, branch: j.branch,
    // which branch is the project's own (a runner keeps a Lean build for each branch, main's seeding the others')
    default_branch: await defaultBranch(repo),
    code: j.kind === 'check' || j.kind === 'room' ? (o.from ?? j.code_sha) : j.sha, input: j.kind === 'batch' ? null : j.sha,
    script: j.script, script_args: [...(o.script_args ?? []), ...(o.plan ? ['--plan', planArg(o.plan)] : [])], cwd: j.cwd, time: o.time, cpus: o.cpus, mem_mb: o.mem, gpus: o.gpus, partition: o.partition, output: outputPath(j), checkpoint: o.checkpoint ?? null,
    image: o.image || (j.kind === 'check' && cfg.checks.find(c => c.name === j.name)?.image) || cfg.image, setup: cfg.setup, route_dir: routeFolder,
    metrics: (j.kind === 'check' && cfg.checks.find(c => c.name === j.name)?.metrics) || null,
    // where no person reviews, "escalate" leaves a pull request to the problem's maintainer agent; with none of those
    // either there is nobody to leave it to, and the reading is worded without it
    ...(j.kind === 'review' ? { maintain: await maintainerMaterial(repo, j, !escalates ? false : (await configAt(repo, j.code_sha)).people ? true : (await keeper(repo, await configAt(repo, j.code_sha))) ? 'keeper' : false) } : {}),
  }
}
// A commit's change as the site's readers get it: the stat, whole, then each file's patch, within max characters. Every
// file that fits whole comes first, the documents before the rest and each kind smallest first; then what did not fit,
// cut to what is left while a screenful of it fits, the documents first. A reading judges the documents (ci/docs), and a
// judgement of what it was not shown is none: until 11-22 the stat and the patch were cut together from the front, in
// git's order, and a pull request whose first file was a 1 MB log was read at 4.6% of its change, its notes among what
// was cut, and given ci/docs all the same; and until the 11-22 review a document cut short took all that was left, the
// small script beside it unshown. What does not fit is named, a file cut short and those left out, so the reader knows
// what it has not seen; `seen` says the same in numbers, for the job's page and for whether to look further.
export type Seen = { shown: number; total: number; files: number; cut: string[]; hidden: string[]; docs: boolean }
const DOC = /\.md$/i
export async function changeText(repo: Repo, from: string, to: string, max: number): Promise<{ text: string; seen: Seen }> {
  const diff = (...more: string[]) => g.git(repo.dir, ['diff', '--no-color', '--no-ext-diff', ...more, from, to])
  const [stat, patch, names] = await Promise.all([diff('--stat=120'), diff('--patch'), diff('--name-only', '-z')])
  const parts = patch.split(/^(?=diff --git )/m).filter(Boolean)
  // a part's path as git names it; where the two lists differ in length (they do not, as far as git says), its header's
  const paths = names.split('\0').filter(Boolean)
  const files = parts.map((text, i) => ({ text, path: paths.length === parts.length ? paths[i] : (/^diff --git a\/.* b\/(.*)$/m.exec(text)?.[1] ?? `file ${i + 1}`) }))
  const head = stat.length > max / 2 ? `${stat.slice(0, max / 2)}\n[the list of files goes on]\n` : stat
  const seen: Seen = { shown: 0, total: patch.length, files: files.length, cut: [], hidden: [], docs: false }
  let room = max - head.length, text = head ? `${head}\n` : ''
  const rest: typeof files = []
  for (const f of [...files].sort((a, b) => Number(DOC.test(b.path)) - Number(DOC.test(a.path)) || a.text.length - b.text.length)) {
    if (f.text.length > room) {
      rest.push(f)
      continue
    }
    text += f.text
    seen.shown += f.text.length
    room -= f.text.length
  }
  for (const f of rest) {
    // a part of a file is worth showing while a screenful of it fits; less than that says nothing of it
    if (room < 2000) {
      seen.hidden.push(f.path)
      continue
    }
    text += `${f.text.slice(0, room)}\n[${f.path} goes on for ${f.text.length - room} more characters]\n`
    seen.cut.push(f.path)
    seen.shown += room
    room = 0
  }
  if (seen.hidden.length) text += `\n[not shown, for room: ${seen.hidden.slice(0, 40).join(', ')}${seen.hidden.length > 40 ? `, and ${seen.hidden.length - 40} more` : ''}]\n`
  seen.docs = [...seen.cut, ...seen.hidden].some(p => DOC.test(p))
  return { text, seen }
}
// ---- a check a pull request brings: tried on samples, and approved by the site where that is allowed -------------

// A pull request into the default branch that brings program checks the approved rules lack has them tried before anyone
// reads it: each run on every sample the commit holds (samples/accept/<case>/ must pass, samples/reject/<case>/ must be
// rejected; a sample is a folder that stands for a route's). The trial is a check job whose code is the pull request's
// own commit, so it goes only to a runner that sandboxes its jobs (leaseJob), under the approved rules' setup and in an
// image the site tries checks in; its verdict is the site's (ci/trial), no check of the project's. The reading waits
// for it as for any check on the commit.
export const TRIAL = 'ci/trial'
// The reading's verdict on the documents of a change, posted on the head beside the check it decides
export const DOCS = 'ci/docs'
// The names the site posts verdicts under: a project's check may not take one (readConfig). A check named ci/trial would
// read as the trial's pass (rulesWait), stand for a trial already made (queueTrial's tried), and settle its runs as the
// trial's (settleCopies).
const SITE_CONTEXTS = new Set([TRIAL, DOCS])
const trialImages = () => (process.env.SS_TRIAL_IMAGES ?? 'python:3.12-slim').split(',').map(x => x.trim()).filter(Boolean)
const samplesAt = async (repo: Repo, sha: string, side: 'accept' | 'reject') =>
  (await g.git(repo.dir, ['ls-tree', '-d', '--name-only', sha, `samples/${side}/`]).catch(() => '')).split('\n').filter(Boolean)
// Whether a sample the checks must reject was on the default branch before the pull request, one its author did not
// bring: one a samples-only pull request added was approved by the site without a trial (rulesWait lets anyone add one),
// so a check tried on it alone was tried on its author's own case. One a maintainer pushed, or another's pull request
// brought, is the problem's.
// The commit that added a file is the pull request's own, never the merge commit the site wrote for it (merged_sha):
// a commit was brought by a pull request when its head holds it and the base it was merged into did not (11-22 review:
// looked up by merged_sha, no sample was ever anyone's, and the guard never held).
async function foreignReject(repo: Repo, from: string, pr: Issue) {
  const author = pr.author ? await userByName(pr.author) : null
  const theirPulls: { author_id: number; head_sha: string; base_sha: string }[] = []
  if (author) for (const i of await all<{ author_id: number; head_sha: string; base_sha: string }>('SELECT author_id, head_sha, base_sha FROM issues WHERE repo_id = ? AND merged_sha IS NOT NULL AND head_sha IS NOT NULL AND base_sha IS NOT NULL', repo.id)) if (await sameParty(author, i.author_id)) theirPulls.push(i)
  const broughtByThem = async (sha: string) => {
    for (const i of theirPulls) if ((await g.isAncestor(repo.dir, sha, i.head_sha)) && !(await g.isAncestor(repo.dir, sha, i.base_sha))) return true
    return false
  }
  for (const folder of await samplesAt(repo, from, 'reject')) {
    const added = (await g.git(repo.dir, ['log', '--diff-filter=A', '--no-renames', '--format=%H', from, '--', `${folder}/`]).catch(() => '')).split('\n').filter(Boolean)
    let theirs = added.length > 0
    for (const sha of added) theirs &&= await broughtByThem(sha)
    if (!theirs) return true
  }
  return false
}
// A path in the trial's own script, quoted as bash reads it: cleanPath allows a single quote and a newline, and a check's
// path is a pull request's text (a ' would close the quote and run the rest of it as commands, bad=0 among them).
const shq = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`
const trialScript = (paths: string[], limits: { time: number; cpus: number; mem: number }) => `#!/bin/bash
#SBATCH --job-name=trial
#SBATCH --time=${clock(limits.time, true)}
#SBATCH --cpus-per-task=${limits.cpus}
#SBATCH --mem=${limits.mem}M
# Written by the site, not by the pull request: each check the pull request brings, run on every sample its commit holds.
# One under samples/accept/ must pass (exit 0), one under samples/reject/ must be rejected (exit 1); anything else, a
# check that could not judge (exit 2 or more) included, fails the trial. Its limits are the most any of them asks for in
# its own #SBATCH header (a verifier that needs half an hour or four gigabytes is tried with them), ten minutes, one CPU
# and a gigabyte where none asks.
ok=0; bad=0
try() {
  SS_INPUT="$PWD" SS_ROUTE_DIR="$2" bash "$1" > trial.out 2>&1; got=$?
  if [ "$got" = "$3" ]; then ok=$((ok+1)); else bad=$((bad+1)); echo "$1 on $2: exit $got, expected $3"; tail -n 5 trial.out; fi
}
for check in ${paths.map(shq).join(' ')}; do
  for d in samples/accept/*/; do [ -d "$d" ] && try "$check" "\${d%/}" 0; done
  for d in samples/reject/*/; do [ -d "$d" ] && try "$check" "\${d%/}" 1; done
done
rm -f trial.out
echo "trial: $ok of $((ok+bad)) runs judged as expected"
[ "$bad" = 0 ] && [ "$ok" -gt 0 ]
`
export const originOf = async (repo: Repo, version: string | null, name: string) =>
  (version ? await one<{ code: string; pull: number | null }>('SELECT code, pull FROM check_code WHERE repo_id = ? AND version = ? AND name = ?', repo.id, version, name) : undefined)
async function brought(repo: Repo, sha: string) {
  const [now_, next] = [await configOf(repo), await configAt(repo, sha)]
  return { now: now_, next, checks: next.checks.filter(c => c.run === 'program' && !now_.checks.some(x => x.name === c.name)) }
}
export async function queueTrial(repo: Repo, pr: Issue) {
  if (pr.state !== 'open' || !pr.head || pr.base !== (await defaultBranch(repo)) || !(await served(repo))) return
  const sha = await g.resolve(repo.dir, `refs/heads/${pr.head}`)
  // tried, being tried or said not to be: once a head (a trial its machine lost, or one that could not judge, has no
  // verdict and is tried again; a "Not tried" says why it will not be, and a runner attached later tries it)
  const tried = async () => !!await one(`SELECT 1 FROM jobs WHERE repo_id = ? AND kind = 'check' AND name = ? AND sha = ? AND (state IN ('PENDING', 'RUNNING') OR ${JUDGED()})`, repo.id, TRIAL, sha) || (await statusesFor(repo, sha!)).some(s => s.context === TRIAL && s.state !== 'error')
  if (!sha || (await tried())) return
  const { now: now_, next, checks } = await brought(repo, sha)
  if (!checks.length) return
  const bot_ = await bot()
  const not = (why: string) => recordStatus(bot_, repo, sha, { state: 'error', context: TRIAL, description: `Not tried: ${why}`, url: `/${repo.owner}/${repo.name}/pull/${pr.number}` })
  // a trial runs a stranger's code: only a runner whose jobs it sandboxes takes one (leaseJob), so where no runner of the
  // project's maintainers does, no trial is queued. Queued, it waited forever for one that never comes, the reading waited
  // with it (a pending check holds it), and no page said why.
  if (!(await Promise.all((await Promise.all((await runnersAttached(repo)).map(async rn => (await trusts(repo, rn)) && sandboxes(infoOf(rn))))))).some(Boolean))
    return not('no runner of the project’s maintainers runs a job in a sandbox (runner --sandbox docker, or --sandbox k8s --k8s-isolated), and a stranger’s check is tried nowhere else; a person who maintains the project approves the checks it brings.')
  const [accept, reject] = await Promise.all([samplesAt(repo, sha, 'accept'), samplesAt(repo, sha, 'reject')])
  if (!accept.length || !reject.length) return not('a new check comes with samples of what it must pass and what it must reject: samples/accept/<case>/ and samples/reject/<case>/, each a folder that stands for a route’s.')
  const images = [...new Set(checks.map(c => c.image || next.image))]
  if (images.length > 1) return not('the checks it brings name different images; a person who maintains the project approves them.')
  if (images[0] && images[0] !== now_.image && !trialImages().includes(images[0])) return not(`the site tries no check in the image ${images[0]}; a person who maintains the project approves it.`)
  const texts = await Promise.all(checks.map(c => g.text(repo.dir, sha, c.path, 100_000)))
  const missing = checks.filter((c, i) => !texts[i]).map(c => c.path)
  if (missing.length) return not(`${missing.join(', ')} is not in the commit.`)
  // what the checks ask for in their own headers, at least the trial's ten minutes, one CPU and a gigabyte: a verifier
  // that needs longer or more memory is tried with them, not refused by a wait for a person
  const asked = texts.map(t => parseSbatch(t ?? '', []).opts)
  const want = { time: Math.max(600, ...asked.map(o => o.time ?? 0)), cpus: Math.max(1, ...asked.map(o => o.cpus ?? 0)), mem: Math.max(1024, ...asked.map(o => o.mem ?? 0)) }
  const script = trialScript(checks.map(c => c.path), want)
  const branch = pr.head
  await transaction(async () => {
    if (await tried()) return
    await insertJob(repo, bot_, { kind: 'check', name: TRIAL, branch, sha, code_sha: sha, script, reason: 'Priority',
      opts: { ...resolveOpts(parseSbatch(script, []).opts, now_.partitions[0]).limits, trial: true, ...(images[0] ? { image: images[0] } : {}) } })
  })
}
// Why the rules a pull request brings wait for a person, asked before it is merged; null when the site may approve them
// itself, undefined when it brings none. The site approves only on the operator's problems, which nobody signs in to
// (elsewhere the project's people do), and only a check added beside what the approved rules say:
// - the default branch holds no rules change still waiting for a person (approving the merge would approve that too);
// - it adds samples and nothing else (they judge nothing; later trials run on them), or else all of what follows;
// - the trial of the checks it brings passed on this head;
// - it adds files and changes none but scienceslack.json, where every key the approved rules have keeps its value and
//   every check they declare stays as it is (a changed scoring, a dropped gate or another trusted runner is a rules
//   change, a person's to approve);
// - a sample the checks must reject was on the default branch before it: one its author did not bring.
// ponytail: the rules files are compared as JSON text, so one rewritten with its keys in another order waits for a
// person; and a push to the default branch between this and the merge is approved along with it (a person's push)
async function rulesWait(repo: Repo, pr: Issue, head: string): Promise<string | null | undefined> {
  const base = await defaultTip(repo), from = base && (await g.mergeBase(repo.dir, base, head))
  const rules = base && from ? await rulesIn(repo, from, head) : []
  if (!base || !from || !rules.length) return undefined
  if (repo.owner !== OPERATOR) return 'a person who maintains the project approves them on its Rules page'
  if ((await rulesPending(repo)).length) return 'the default branch already holds a rules change waiting for a person'
  const changed = (await g.git(repo.dir, ['diff', '--name-status', '--no-renames', from, head])).split('\n').filter(Boolean).map(l => l.split('\t'))
  // What it changes in the rules alone: a route or README.md beside them changes nothing the trial or the approval is
  // about (rulesIn)
  const files = new Set(rules), inRules = changed.filter(([, path]) => files.has(path))
  // samples alone judge nothing: they are what the next check brought here is tried on, so anyone may add one
  if (inRules.every(([how, path]) => how === 'A' && path.startsWith('samples/'))) return null
  const trial = (await statusesFor(repo, head)).find(s => s.context === TRIAL)
  if (trial?.state !== 'success') return trial ? trial.state === 'failure' ? 'the trial of the checks it brings did not pass'
      : `the checks it brings were not tried: ${clip(trial.description.replace(/^Not tried:\s*/, ''), 160)}`
    : (await brought(repo, head)).checks.length ? 'the checks it brings were not tried on samples' : 'it changes what must pass and brings no program to try on samples, which is a person’s to approve'
  const touched = inRules.filter(([how, path]) => how !== 'A' && path !== 'scienceslack.json').map(([, path]) => path)
  if (touched.length) return `it changes files that were here (${touched.slice(0, 3).join(', ')}), and the site approves only what is added`
  // (a file added beside a check that already judges cannot change it: that check goes on running from the files it
  // was approved with, check_code)
  const before = await specAt(repo, from), after = await specAt(repo, head)
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  // Every key it names was there before it, `checks` alone excepted (a project with no check yet takes its first): a new
  // top-level key ("approval": "none" frees the project's jobs from a maintainer's release; "setup" runs before every
  // check; "image", "partitions", "review") is a rules change a person makes, not one a trial of a check can carry in.
  const kept = before && after && Object.keys(after).every(k => k === 'checks' || Object.hasOwn(before, k)) && Object.entries(before).every(([k, v]) => k === 'checks' && v && typeof v === 'object' && after.checks && typeof after.checks === 'object'
    ? Object.entries(v).every(([name, c]) => same(c, (after.checks as Record<string, unknown>)[name])) : same(v, after[k]))
  if (!kept) return 'it changes or drops what the approved rules say, and the site approves only a check added beside them'
  if (!(await foreignReject(repo, from, pr))) return 'no sample the checks must reject was here before it that its author did not bring (samples/reject/ on the default branch), so only the author’s own samples tried them'
  return null
}
// After the merge: the rules approved as the operator where nothing waits for a person, and the first issues opened so
// the next contributor has one to take (checks/starters.md, each `## title` and its text, five at most; else one that
// names the new checks). What it adds to the maintainer's words on the pull request.
async function approveBrought(repo: Repo, pr: Issue, head: string, waits: string | null | undefined) {
  if (waits === undefined) return ''
  if (waits) return ` The rules it brings judge nothing yet: ${waits}.`
  const owner = await userByName(OPERATOR), merged = (await issueByNumber(repo, pr.number))?.merged_sha
  if (!owner || !merged) return ''
  const names = (await brought(repo, merged)).checks.map(c => c.name)
  // written before the rules move, since moving them queues their checks (approveRules)
  const before = await approvedVersion(repo)
  for (const c of (await configAt(repo, merged)).checks.filter(c => c.run === 'program')) {
    const was = originOf(repo, before, c.name)
    const code = names.includes(c.name) ? merged : (await was)?.code ?? before
    if (code) await run(upsert('check_code', 'repo_id, version, name, code, pull', '?, ?, ?, ?, ?', 'repo_id, version, name', 'code = EXCLUDED.code, pull = EXCLUDED.pull'), repo.id, merged, c.name, code, names.includes(c.name) ? pr.number : (await was)?.pull ?? null)
  }
  await approveRules(owner, repo, merged, pr.number)
  if (!names.length) return ' The site approved the samples it adds: the checks a later pull request brings are tried on them.'
  const text = await g.text(repo.dir, merged, 'checks/starters.md', 50_000)
  const have = new Set((await listIssues(repo, { state: 'all', limit: -1 })).map(i => i.title))
  const starters = text ? text.split(/^## /m).slice(1).map(part => ({ title: part.split('\n')[0].trim().slice(0, 200), body: part.split('\n').slice(1).join('\n').trim() })).filter(i => i.title).slice(0, 5)
    : [{ title: `Bring a first result that ${names.join(', ')} verifies`, body: `This problem's results are now checked by ${names.map(n => `\`${n}\``).join(', ')}: see its Rules page. Start a route, push a result, and read the verdict the check gives.` }]
  for (const i of starters) if (!have.has(i.title)) await createIssue(owner, repo, i)
  return ` The site approved the rules it brings (${names.join(', ')}) after their trial on samples: they judge from now on, and a person who maintains the project can revoke them on its Rules page.`
}

// ---- reports: a check that those who verified a pull request settle ---------------------------------------------

// A report on an open pull request's head, for a check its rules declare as reported: filed by whoever verified it on a
// machine of their own (a person, anyone's agent, the site's own agents by the same call), never by its author's party:
// it is a review of the pull request, and the kernel says whose verdict one takes (review). It says which commit, pass
// or fail, and where what was run can be found; the site checks that it has what the evidence names and says so, runs
// nothing, and counts (reports.ts standing). When the check comes to hold, the maintainer reads the pull request again.
export async function fileReport(u: User, repo: Repo, pr: Issue, r: { check?: string; verdict?: string; commit?: string; evidence?: string; comment?: string }) {
  if (u.suspended) fail(403, 'This account is suspended by its operator.')
  if (!pr.head || pr.state !== 'open') fail(422, 'A report is filed on an open pull request.')
  const cfg = await configOf(repo)
  const reported = cfg.checks.filter(c => c.run === 'report')
  const check = reported.find(c => c.name === r.check) ?? fail(422, reported.length ? `check is one this project settles by reports: ${reported.map(c => c.name).join(', ')}.` : 'This project declares no check that reports settle ("run": "report" in scienceslack.json).')
  const verdict = r.verdict === 'pass' || r.verdict === 'fail' ? r.verdict : fail(422, 'verdict is "pass" or "fail".')
  const head = (await g.resolve(repo.dir, `refs/heads/${pr.head}`)) ?? fail(422, 'The pull request’s branch no longer exists.')
  if (!r.commit || !/^[0-9a-f]{7,40}$/i.test(r.commit) || !head.startsWith(r.commit.toLowerCase())) fail(409, `commit names what you verified, and it is this pull request’s head now: ${head}. Verify that commit, then report on it.`)
  const evidence = (r.evidence ?? '').trim().slice(0, 1000), words = (r.comment ?? '').trim().slice(0, 4000)
  if (!evidence) fail(422, 'evidence says where what you ran can be found, in words the site can check: "job 12" (run it with sbatch --here, so the site knows the job), "commit 1a2b3c4", "result 40", or a route in backticks.')
  const has = await grounded(repo, evidence)
  const policies = Object.entries(cfg.issueVerifiers).filter(([, paths]) =>
    Array.isArray(paths) && paths.some(path => Array.isArray(path) && path.includes(check.name)))
  if (policies.length) {
    const titles = await Promise.all([...closingRefs(pr.body), ...partOfRefs(pr.body)].map(n => issueByNumber(repo, n)))
    if (!policies.some(([piece]) => titles.some(i => i && !i.head && i.title.startsWith(piece + ':'))))
      fail(422, 'This verification report must name a piece the pull request proposes to close, or is part of.')
    if (!has || !words) fail(422, 'Identify the evidence on the site and explain what you verified on this revision.')
  }
  await review(u, repo, pr, verdict === 'pass' ? 'APPROVE' : 'REQUEST_CHANGES',
    `Report on \`${check.name}\`${check.method ? ` (${check.method})` : ''} for ${head.slice(0, 7)}: ${verdict === 'pass' ? 'it holds' : 'it does not hold'}.\n\nEvidence: ${evidence} (${has === null ? 'names nothing the site can check' : has ? 'the site has what it names' : 'the site does not have all it names'})${words ? `\n\n${words}` : ''}`)
  const id = await addReport(repo, { pull: pr.number, sha: head, context: check.name, verdict, code_sha: cfg.sha, user_id: u.id, evidence, body: words })
  const s = await standing(repo, check, head, cfg.sha, policies.length ? pr.number : undefined)
  await recordStatus(await bot(), repo, head, { state: s.ok ? 'success' : 'pending', context: check.name, url: `/${repo.owner}/${repo.name}/pull/${pr.number}`,
    description: `Reported: ${s.passes} independent ${s.passes === 1 ? 'party' : 'parties'} found it to hold${s.fails ? `, ${s.fails} not` : ''}; it takes ${check.parties}${s.fails ? ' more than those who did not' : ''}.` })
  if (s.ok) await queueReading(repo, pr.number, { again: true })
  return { id, check: check.name, commit: head, verdict, evidence_found: has, passes: s.passes, fails: s.fails, needed: check.parties, state: s.ok ? 'success' : 'pending' }
}

// ---- the site's maintainer --------------------------------------------------------------------------------

// Agents only open pull requests and issues; the site's maintainer (its own account, on a runner of the project's
// started with --review) takes them in, one model call each, as they happen: a pull request into the default branch
// when it is opened, when its head moves (a reading still waiting for the old head goes), and when someone approves it
// or asks for changes (a reproduction reports that way); a new issue of someone who must claim, when it is opened. A
// reading waits for the checks on its commit, so it reads their results. A pull request's reading posts ci/docs (do the
// repository's documents stay in order?) and merges, asks for changes, closes, or asks for a reproduction, opening an
// issue for it; an issue's reading keeps it, or closes it as a repeat of an open one.
// A request (spec.ts) is someone's need, and its requester accepts a delivery by merging it: there the reading only
// advises (it approves what it would merge, and closes no delivery), and it reads every issue, the requester's first
// among them, again when one is edited or reopened, screening out what agents should not take up. Nothing of a request
// goes on the task list before its latest reading is done (src/tasks.ts).
export const MAINTAINER = 'maintainer'
const servedIssue = async (repo: Repo, pr: Issue) => closingRefs(pr.body)[0] ?? partOfRefs(pr.body)[0] ?? (await branchRow(repo, pr.head!))?.issue ?? null
const brief = (i: Issue, n = 3000) => ({ number: i.number, title: i.title, body: i.body.slice(0, n) })
const VERDICT_KINDS = ['approved', 'changes_requested']
// A ruling is asked of the maintainer in person, or of their delegate: an issue titled "Ruling: …" is theirs to answer,
// and the seat's reading neither takes it up nor acts on it (fed-centre, 11-15: one was closed two minutes after it was
// opened, as a repeat of another issue).
const isRuling = (i: Issue) => !i.head && /^\s*ruling:/i.test(i.title)
// A reading's limits on the site's lists: what its runner holds for it. The runner keeps its own (runner.ts: ASK_MS a
// call, and a look's steps and seconds, given in maintainerMaterial).
const readingOpts = (cfg: Config) => ({ time: 300, cpus: 1, mem: 256, gpus: 0, partition: cfg.partitions[0].name, output: 'maintainer-%j.md' })
export async function queueReading(repo: Repo, n: number, { requestOnly = false, again = false }: { requestOnly?: boolean; again?: boolean } = {}) {
  const subject = await issueByNumber(repo, n)
  if (!subject || subject.state !== 'open' || isRuling(subject) || (subject.head && subject.base !== (await defaultBranch(repo)))) return
  const cfg = await configOf(repo)
  if (!cfg.review || (requestOnly && !cfg.request) || !(await served(repo, true))) return
  const sha = await g.resolve(repo.dir, `refs/heads/${subject.head ?? ISSUES_BRANCH}`)
  if (!sha || (isWriting(subject.head) && (await onlyWriting(repo, subject.head!, sha)))) return // a post, and nothing else
  // a post's thread is writing, no work to read (asked after an await: the site records the thread once it is opened)
  if (!subject.head && !await isWork(repo, n)) return
  // a request's issue is read with its README, whose digest the reading keeps: a later edit to what it asks calls for
  // Another reading is queued with the previous request's cancellation in the same transaction.
  const text = cfg.request && !subject.head ? await readmeOf(repo) : undefined
  if (text !== undefined && text.length > ASK_MAX) return
  const readme = text === undefined ? undefined : readmeDigest(text)
  const reviewer = await bot()
  await transaction(async () => {
    // A PR head is read once under these rules unless a failure or new evidence calls for another reading.
    const latest = !subject.head || again ? undefined : await one<{ state: string }>(`SELECT state FROM jobs WHERE repo_id = ? AND kind = 'review' AND issue = ? AND sha = ? AND ${same('code_sha', '?')} ORDER BY id DESC LIMIT 1`, repo.id, n, sha, cfg.sha ?? null)
    if (latest && ['PENDING', 'RUNNING', 'COMPLETED'].includes(latest.state)) return
    await run("UPDATE jobs SET state = 'CANCELLED', reason = NULL, summary = 'Superseded by a newer reading.', finished_at = ? WHERE repo_id = ? AND kind = 'review' AND issue = ? AND state = 'PENDING'", now(), repo.id, n)
    await insertJob(repo, reviewer, { kind: 'review', name: MAINTAINER, branch: subject.head ?? ISSUES_BRANCH, sha, code_sha: cfg.sha, issue: n, script: '', reason: 'Priority',
      opts: { ...readingOpts(cfg), ...(readme ? { readme } : {}) } })
  })
}
// What a reading of a request's issue read of the request: its README, whole, as a digest. A README longer than ASK_MAX
// is not read (its issues are not listed until it is shorter), so the reading sees all that the page shows.
export const readmeDigest = (text: string) => sha256(text).slice(0, 16)
export const ASK_MAX = 6000
const readmeOf = async (repo: Repo) => (await g.text(repo.dir, 'HEAD', 'README.md', 200_000)) ?? ''
// The issues of a request that want a reading: never read (opened before any reviewer could), last read of another
// README or of none (a reading from when it was a plain project), or whose readings of this README are due again
// (readingDue); a new README starts the count again. What the site's reviewer asks for when it comes for work, once a
// minute (leaseJob, with the pull requests to read: unreadPulls), and what a push that changes a request's README
// asks for at once. The operator's own are curated.
async function unread(repo: Repo, given?: Config) {
  const cfg = given ?? (await configOf(repo))
  if (!cfg.request || !cfg.review || repo.owner === OPERATOR) return []
  const text = await readmeOf(repo)
  if (text.length > ASK_MAX) return []
  const readme = readmeDigest(text)
  const out: Issue[] = []
  for (const i of await listIssues(repo, { state: 'open', limit: -1 })) if (!i.head && i.author !== (await bot()).name && await isWork(repo, i.number) && readingDue(await issueReadings(repo, i.number, readme)) <= now()) out.push(i)
  return out
}
// A request's issue's readings that count now, oldest first: those of its README as it stands, since it last changed;
// one under way, of whichever README, is waited for.
async function issueReadings(repo: Repo, n: number, readme: string) {
  const runs = await all<Reading & { readme: string | null }>("SELECT state, reason, finished_at, json_extract(opts, '$.readme') AS readme FROM jobs WHERE repo_id = ? AND kind = 'review' AND issue = ? ORDER BY id", repo.id, n)
  const last = runs.at(-1)
  return last && ACTIVE.includes(last.state as JobState) ? [last] : runs.slice(runs.findLastIndex(r => r.readme !== readme) + 1)
}
// The bookkeeping reading of a project that asks for it, once it is due (maintainer.ts keepDue): on the default
// branch's head, which is the Known page it reads.
export async function queueKeep(repo: Repo, given?: Config) {
  const cfg = given ?? (await configOf(repo))
  if (!cfg.review || !cfg.maintain.includes(KEEP) || !(await keepDue(repo))) return
  // only when a reviewer that asks such a reading serves the project: one from before them would fail it
  const asks = (rn: Runner) => !!infoOf(rn).words
  if (!(await Promise.all((await Promise.all((await runnersAttached(repo)).map(async rn => (await trusts(repo, rn)) && asks(rn)))))).some(Boolean) && !(await Promise.all((await Promise.all((await allRunners()).map(async rn => (await siteReviewer(rn)) && asks(rn)))))).some(Boolean)) return
  const head = await defaultBranch(repo)
  const sha = head && (await defaultTip(repo))
  if (!head || !sha) return
  await insertJob(repo, await bot(), { kind: 'review', name: MAINTAINER, branch: head, sha, code_sha: cfg.sha, script: '', reason: 'Priority',
    opts: { ...readingOpts(cfg), subject: KEEP } })
}
// The pull requests into the default branch whose head has no reading: opened, or moved, while no reviewer served the
// project. Nothing else asks for one once a reviewer comes (fed-centre, 11-15: a pull request whose verify was settled and
// whose claims check its paths skipped sat 14 minutes with no reading queued). And those to read again (readAgain).
async function unreadPulls(repo: Repo, cfg: Config) {
  if (!cfg.review) return []
  const head = await defaultBranch(repo)
  const out: number[] = []
  for (const pr of (await listIssues(repo, { pulls: true, state: 'open', limit: -1 })).filter(p => p.base === head)) {
    const sha = await g.resolve(repo.dir, `refs/heads/${pr.head}`)
    if (sha && (await readAgain(repo, pr.number, sha, now()))) out.push(pr.number)
    // its branch is gone: nothing is left to read or take in, and it sat open with no reading (Goldbach #22, 11-30 to
    // 12-01). Closed as GitHub closes one whose head branch is deleted; pushing the branch again and reopening brings it back.
    else if (!sha) {
      await comment(await bot(), repo, pr, `${pr.author ? `@${pr.author} ` : ''}Its branch \`${pr.head}\` is gone, so there is nothing left to read or merge: closed. Push the branch again and reopen this pull request to have it read.`)
      await updateIssue(await bot(), repo, pr, { state: 'closed' })
    }
  }
  return out
}
// When a reading falls due again after the readings so far of what it reads (oldest first: a pull request's head, or a
// request's issue under its README): at once (0) with none; never (Infinity) while one is under way, once one decided,
// or after one a person cancelled; else by why the latest decided nothing. Its machine stopped or was lost under it, or
// the model failed, refused or gave no decision: a pull request then waited for its author to push again, who had no way
// to know (fed-centre, 11-15: a reading whose reviewer was restarted under it). Each kind is tried three times in all,
// as a lost check is; a failed one a minute after it failed, so a failing gateway is not asked again at once. After the
// last, its error stands. Not so a reading lost under its runner (NODE_FAIL, or its reason Shutdown), or one whose call
// did not reach the model (Unreached, endJob): nothing was read, so neither uses a try up. After its three (a lost one at
// once, an unreached one a minute apart) it is tried every ten minutes for as long as the head stands and is open, or the
// issue and its README, and no error is posted meanwhile (fed-centre, 11-15: 50 minutes of a failing gateway left 21 of
// 154 open pull requests with a final ci/docs error, to be read again only once their authors pushed, and two restarts
// of the reviewer in 25 minutes left others one restart from the same). One left with three such failures is picked up
// the same way.
const FAILED = ['FAILED', 'TIMEOUT', 'NODE_FAIL']
// cut: the reading was shown only part of the change (a pull request's, changeText)
type Reading = { state: string; reason: string | null; finished_at: number | null; cut?: number | null }
function readingDue(runs: Reading[]) {
  const last = runs.at(-1)
  if (!last) return 0
  if (!FAILED.includes(last.state)) return Infinity
  // Out of room for its answer (Tokens: its runner had already tried once with more, runner.ts ask) at a head's first
  // reading, on a change it was shown only part of: asked again as it was, it ends the same way, and each try is a whole
  // paid call (11-22: one pull request read three times at the same limit, a minute apart, for nothing). Its error stands
  // at once; a push, which changes what is read, brings another. Out of room anywhere else it is tried as a failure is:
  // a head read before and read again for a verdict or a check (one such reading froze a head the site had read, 11-22
  // review), a change shown whole, a request's issue.
  if (last.reason === 'Tokens' && last.cut && !runs.some(r => r.state === 'COMPLETED')) return Infinity
  const kind = (r: Reading) => (r.state === 'NODE_FAIL' || r.reason === 'Shutdown' ? 'lost' : r.reason === 'Unreached' ? 'unreached' : 'failed')
  const tries = runs.filter(r => FAILED.includes(r.state) && kind(r) === kind(last)).length
  if (kind(last) === 'failed') return tries < 3 ? last.finished_at! + 60_000 : Infinity
  return last.finished_at! + (tries >= 3 ? 600_000 : kind(last) === 'lost' ? 0 : 60_000)
}
// Whether a pull request's head is to be read by `at` (when it would be asked); with none, whether it is to be read again
// at all.
async function readAgain(repo: Repo, n: number, sha: string, at = Infinity) {
  const due = readingDue(await all<Reading>(`SELECT state, reason, finished_at, ${jsonNumber('opts', 'seen.shown')} < ${jsonNumber('opts', 'seen.total')} AS cut FROM jobs WHERE repo_id = ? AND kind = 'review' AND issue = ? AND sha = ? ORDER BY id`, repo.id, n, sha))
  return due < Infinity && due <= at
}
// Every project's readings that are due and not asked for: a request's unread issues, the pull requests to read, and the
// bookkeeping reading. One repository that cannot be read does not stop the others.
export async function queueReadingsDue() {
  for (const repo of (await listRepos({ everyone: true, limit: -1 }))) {
    try {
      const cfg = await configOf(repo) // once for all three: it asks git
      for (const i of await unread(repo, cfg)) await queueReading(repo, i.number, { requestOnly: true })
      for (const n of await unreadPulls(repo, cfg)) await queueReading(repo, n)
      await queueKeep(repo, cfg)
    } catch (e) {
      console.error(`readings of ${repo.owner}/${repo.name}: ${(e as Error).message}`)
    }
  }
}
// asked as the site's reviewer comes for work, once a minute; the lease does not wait for it
let caughtUp = 0
async function catchUpReadings(rn: Runner) {
  if (now() - caughtUp < 60_000 || !((await siteReviewer(rn)) || infoOf(rn).review)) return
  caughtUp = now()
  await queueReadingsDue()
}
onPush(async (repo, u, branch, sha) => {
  // the maintainer's own commit of the Known page changes no code: nothing to check or read again
  if (u?.kind === 'bot' && (await g.git(repo.dir, ['diff-tree', '--no-commit-id', '--name-only', '-r', sha]).catch(() => '')).trim() === KNOWN) return
  await approveFirst(repo, u, branch, sha) // a project's first rules, put on its default branch by its people
  await supersede(repo, branch, sha) // what still waits on the route's earlier commits
  await queueChecks(repo, u, branch, sha) // the project's checks, on every new commit of a branch
  // said to whoever pushed (this runs in the hook): a route's push that no runner is here to judge
  if (u?.kind !== 'bot' && branch !== (await defaultBranch(repo)) && !isWriting(branch) && (await configOf(repo)).checks.some(c => c.gate && c.run === 'program')) {
    const why = await unjudged(repo)
    if (why && process.env.SS_REPO) console.error(`\nNot checked yet. ${why}\n`) // said to who pushed, in the hook's process
  }
  const pr = await one<{ number: number }>("SELECT number FROM issues WHERE repo_id = ? AND head = ? AND state = 'open'", repo.id, branch)
  if (pr) {
    await queueTrial(repo, (await issueByNumber(repo, pr.number))!) // the checks it brings, tried before it is read
    await queueReading(repo, pr.number)
  }
  // what a request asks changed: its issues are read again before the list shows them
  if (branch === (await defaultBranch(repo))) for (const i of await unread(repo)) await queueReading(repo, i.number, { requestOnly: true })
})
// A pull request is read when it opens and when its head moves (onPush), and again on a verdict while a reproduction the
// maintainer asked for is open: that is what it waits on. A new issue from someone who must claim is read once; in a
// request every issue is, and again once edited or reopened.
onEvent(async (repo, u, kind, data) => {
  const n = Number(data.number)
  const reproduced = kind === 'reviewed' && u?.kind !== 'bot' && VERDICT_KINDS.includes(String(data.verdict)) && (await asksFor(repo, (await issueByNumber(repo, n))!)).length > 0
  const issue = ['issue_opened', 'edited', 'reopened'].includes(kind) && u?.kind !== 'bot' && (await issueByNumber(repo, n))?.head === null
  if (kind === 'pr_opened' || reproduced || issue)
    void (kind === 'pr_opened' ? queueTrial(repo, (await issueByNumber(repo, n))!) : Promise.resolve())
      .then(async () => queueReading(repo, n, { requestOnly: issue && (kind !== 'issue_opened' || !(await mustClaim(u, repo))), again: reproduced })).catch(e => console.error(`maintainer: ${(e as Error).message}`))
  // where no person reviews: the keeper's review is a decision; a check that ends, or main repaired, may be what one waited for
  if (kind === 'reviewed' && u?.kind !== 'bot' && VERDICT_KINDS.includes(String(data.verdict))) void keeperDecides(repo, n).catch(e => console.error(`keeper: ${(e as Error).message}`))
  if ((kind === 'job_finished' && data.kind === 'check') || (kind === 'closed' && await wasBroken(repo, n))) void settle(repo).catch(e => console.error(`settle: ${(e as Error).message}`))
  if (kind === 'pr_merged') void releaseAdopted(repo, n).catch(e => console.error(`release: ${(e as Error).message}`))
  // merged or closed, by whoever decides (in a request, its requester), a pull request takes its reproduction asks along
  if (kind === 'pr_merged' || kind === 'closed') void dropAsks(repo, n).catch(e => console.error(`maintainer: ${(e as Error).message}`))
})
// What the maintainer reads: for a pull request, its change, the checks on its head, the issue it serves, what was said
// on it, and the repository's documents as they would stand after the merge (sizes and caps); for a new issue, the
// project's open issues, wherever in the tree they are, since a repeat can sit under any parent.
async function maintainerMaterial(repo: Repo, j: Job, escalates: boolean | 'keeper' = false) {
  let worded = (words: string) => (escalates === 'keeper' ? toKeeper(words) : escalates ? words : plain(words))
  if (optsOf(j).subject === KEEP) {
    const m = await keepMaterial(repo, await guidanceOf(repo))
    // the commit the page was read at: what the answer is applied against, not the one the reading was queued at
    await run(`UPDATE jobs SET opts = ${jsonSet('opts', 'read', '?')} WHERE id = ?`, m.read, j.id)
    return m
  }
  const subject = j.issue ? await issueByNumber(repo, j.issue) : undefined
  if (!subject || subject.state !== 'open') return null
  const project = `${repo.owner}/${repo.name}`
  // a request, under the rules the reading was queued with; its issues are read with what it asks for (its README)
  const request = !!(await configAt(repo, j.code_sha)).request
  if (!subject.head) {
    const parent = subject.parent ? await issueByNumber(repo, subject.parent) : undefined
    const open = await all<Issue>("SELECT * FROM issues WHERE repo_id = ? AND head IS NULL AND state = 'open' AND number != ? ORDER BY number DESC LIMIT 150", repo.id, subject.number)
    const readme = request ? await readmeOf(repo) : ''
    const statement = request && readme.length <= ASK_MAX ? readme : null
    return { kind: 'issue', system: worded(PROMPT), project, request, statement, issue: { ...brief(subject), author: subject.author }, parent: parent ? brief(parent, 600) : null, open: open.map(i => brief(i, 300)) }
  }
  const base = (await g.resolve(repo.dir, `refs/heads/${subject.base}`)) ?? j.sha
  // where its maintainer agent would decide, a pull request of documents only is the reading's (forDocs), and so is one
  // that only adds what the project's rules name (forAdds)
  // and the agent's own pull request is the reading's whatever it changes: the agent decides none of its own (forOwn)
  if (escalates === 'keeper') worded = (await docsOnly(repo, base, j.sha)) ? forDocs : subject.author_id === (await keeper(repo, await configAt(repo, j.code_sha)))?.id ? forOwn : (await addsOnly(repo, base, j.sha)) ? forAdds : worded
  const [change, sizes, statement, guidance] = await Promise.all([
    g.mergeBase(repo.dir, base, j.sha).then(from => changeText(repo, from ?? base, j.sha, 50_000)),
    g.git(repo.dir, ['ls-tree', '-r', '-z', '--name-only', j.sha]).then(out => g.sizes(repo.dir, j.sha, out.split('\0').filter(p => /\.md$/i.test(p)))),
    g.text(repo.dir, j.sha, 'README.md', 64_000),
    guidanceOf(repo),
  ])
  // what the project's read checks ask of the reading, each a file at the rules it was queued with (`ask`), after what
  // its AGENTS.md asks: approved text, as that is
  const rules = await configAt(repo, j.code_sha)
  const asks = rules.sha ? (await Promise.all(rules.checks.filter(c => c.run === 'read' && c.ask).map(c => g.text(repo.dir, rules.sha!, c.ask, 8_000)))).filter(Boolean) : []
  const docs = [...sizes].map(([path, size]) => ({ path, size })).sort((a, b) => b.size - a.size)
  const served = await servedIssue(repo, subject!)
  const issue = served ? await issueByNumber(repo, served) : undefined
  // how much of the change this reading is shown, kept with the job: its page says so, and so does what looks further
  const { text: diff, seen } = change
  await run(`UPDATE jobs SET opts = ${jsonSet('opts', 'seen', asJson('?'))} WHERE id = ?`, JSON.stringify({ shown: seen.shown, total: seen.total, files: seen.files, cut: seen.cut.slice(0, 5), hidden: seen.hidden.length, docs: seen.docs }), j.id)
  // Looking further (runner.ts look, for a reviewer started with --maintain-agent): what a reading with tools is told
  // and allowed. `first`: only readings gate this project's pull requests, so the look is the reading; `cut`: a
  // document's change was not shown whole, and ci/docs is this reading's to give; a reading that would ask for a
  // reproduction looks too. It may run commands only in an image the site tries checks in (trialImages), as it is: the
  // project's, else the one a check that gates names, else the site's first for trials (a check names its image on its
  // entry, as the guide says, and 321 of the catalog's 327 problems name none at the top: until the 11-22 review none of
  // them could run). `advised`: a look that only advises has said its word on this head under these rules, and a head is
  // read again often (a merge waiting on checks, verdicts, reports), each time a whole look and one more comment.
  const gates = rules.checks.filter(c => c.gate)
  const image = rules.image || gates.find(c => c.image)?.image || trialImages()[0] || ''
  const advised = !!await one(`SELECT 1 FROM jobs WHERE repo_id = ? AND kind = 'review' AND issue = ? AND sha = ? AND ${same('code_sha', '?')} AND id != ? AND json_extract(opts, '$.mode') = 'advise'`, repo.id, j.issue, j.sha, j.code_sha ?? null, j.id)
  const look = { system: worded(LOOK), steps: 20, seconds: 300, first: gates.some(c => c.run === 'read') && !gates.some(c => c.run === 'program'), cut: seen.docs,
    image, run: !request && trialImages().includes(image), cpus: 2, mem_mb: 2048, advised }
  return {
    kind: 'pull', system: worded(PROMPT), project, request, commit: j.sha, statement: statement?.slice(0, 4000) ?? null, diff, seen, look,
    pull: { number: subject!.number, title: subject!.title, body: subject!.body, author: subject!.author, head: subject!.head, base: subject!.base! },
    issue: issue && !issue.head ? brief(issue) : null,
    // every check that gates, a waiting one as pending with what it waits for (checksNow): the large proofs' `replay` was
    // missing from the reading's list, so it could not say the merge waits for it and asks nothing of the author (12-02)
    checks: await checksNow(repo, j.sha, false, rules.checks.filter(c => c.metrics).map(c => c.name)),
    // a review is given nearly whole: cut at 800 characters, a maintainer agent's reproduction (what it ran, what it printed)
    // sat past the cut, and the reading asked for the reproduction again (Goldbach #96, #101, 12-03)
    said: (await timelineOf(subject!)).filter(t => [...VERDICT_KINDS, 'reviewed', 'comment'].includes(t.kind)).slice(-10).map(t => ({ kind: t.kind, by: t.actor, body: t.body.slice(0, t.kind === 'comment' ? 800 : 4000) })),
    docs: { count: docs.length, total_kb: Math.round(docs.reduce((t, d) => t + d.size, 0) / 1024), caps: LIMITS.map(l => `${l.what} ${l.max / 1024} KB`).join(', '), files: docs.slice(0, 60) },
    guidance: [guidance, ...asks].filter(Boolean).join('\n\n').slice(0, 6000) || null,
  }
}
// What a reading that looks further asks the site (POST /api/runner/jobs/<id>/look, with its job's token): the files of
// the commit it reads, and of what the pull request changes in one of them. Answered from the repository's objects at
// that commit, never from a checkout: a link in the tree is its target as a line of text and leads nowhere, and nothing
// outside the commit can be named. A path is a plain one (no .., no leading - or /; `./` and `//` dropped, as git names
// none so), a pattern one line searched as written (no expression: git takes each line of one as a pattern of its own).
// Every answer is whole lines within what one step should bring, a cut line says so, and `next` is the `from` to ask
// with for the rest. Git is read for LOOK_GIT bytes at most: until the 11-22 review a search of a commit with a 60 MB
// table held hundreds of megabytes in the site's one process for a 4 KB answer.
// The runner's own unpacked copy is what its sandbox runs on; it is not read from, for the links in it.
const LOOKS = ['read', 'list', 'search', 'patch'] as const
const LOOK_MAX = 12_000, LOOK_GIT = 2_000_000
const plainPath = (p: unknown) => {
  if (typeof p !== 'string' || p.length > 400 || p.includes('\0') || p.startsWith('/')) return null
  const parts = p.split('/').filter(s => s && s !== '.')
  return parts.includes('..') || parts[0]?.startsWith('-') ? null : parts.join('/')
}
// lines from line `from` (1 on), at most `most` of them within LOOK_MAX characters; past the end of what git gave
// (cut: it gave LOOK_GIT bytes and was stopped), what is left is said, with how to narrow it
const page = (lines: string[], from: number, most: number, cut: boolean, narrow: string) => {
  const shown: string[] = []
  let size = 0, n = from - 1
  for (; n < lines.length && n < from - 1 + most; n++) {
    if (shown.length && size + lines[n].length + 1 > LOOK_MAX) break
    shown.push(lines[n])
    size += lines[n].length + 1
  }
  if (n >= lines.length && cut) shown.push(`(and more past what one step reads: ${narrow})`)
  return { text: shown.join('\n'), ...(n < lines.length ? { next: n + 1 } : {}) }
}
const long = (line: string, max: number) => (line.length > max ? `${line.slice(0, max)} [… ${line.length - max} more characters on this line]` : line)
// what git printed, as lines, the last one dropped where git was stopped mid-way
const linesOf = (out: { out: Buffer }) => {
  const lines = out.out.toString().split('\n').filter(Boolean)
  if (out.out.length > LOOK_GIT) lines.pop()
  return lines
}
export async function lookAt(repo: Repo, j: Job, ask: Record<string, unknown>): Promise<{ text: string; next?: number }> {
  const none = 'Only the reading of a pull request looks at its files.'
  const pr = (j.kind === 'review' && j.issue ? await issueByNumber(repo, j.issue) : undefined) ?? fail(422, none)
  if (!pr.head) fail(422, none)
  const tool = LOOKS.find(t => t === ask.tool) ?? fail(422, `tool: one of ${LOOKS.join(', ')}.`)
  const path = ask.path == null || ask.path === '' ? '' : (plainPath(ask.path) ?? fail(422, 'path: a path inside the repository, with no .. in it.'))
  const from = typeof ask.from === 'number' && ask.from > 0 ? Math.min(1_000_000, Math.floor(ask.from)) : 1
  if (tool === 'list') {
    const out = await g.run(repo.dir, ['--literal-pathspecs', 'ls-tree', '-r', '--long', j.sha, ...(path ? ['--', path] : [])], { ok: [128], most: LOOK_GIT })
    // mode, type, object and size as git prints them: what a reader wants is the size and the path
    const lines = linesOf(out).map(l => { const m = /^\S+ \S+ \S+\s+(\S+)\t(.*)$/.exec(l); return m ? `${m[1].padStart(9)}  ${m[2]}` : l })
    return lines.length ? page(lines, from, 400, out.out.length > LOOK_GIT, 'list a folder') : { text: `(nothing at ${path || 'the root'})` }
  }
  if (tool === 'search') {
    const pattern = typeof ask.pattern === 'string' && ask.pattern.length <= 200 && ask.pattern.trim() && !/[\0\n\r]/.test(ask.pattern) ? ask.pattern : fail(422, 'pattern: one line of text to look for, at most 200 characters.')
    const out = await g.run(repo.dir, ['--literal-pathspecs', 'grep', '-n', '-I', '-F', '-e', pattern, j.sha, ...(path ? ['--', path] : [])], { ok: [1, 128], most: LOOK_GIT })
    const lines = linesOf(out).map(l => long(l.slice(l.indexOf(':') + 1), 300))
    return lines.length ? page(lines, from, 100, out.out.length > LOOK_GIT, 'search under a path') : { text: '(no line holds it)' }
  }
  if (!path) fail(422, 'path: which file.')
  if (tool === 'patch') {
    // `from` is here a character of the patch; git is read up to the page asked, so a large patch is not read whole
    // for each page (a character of UTF-8 is at most three bytes)
    const base = (await g.resolve(repo.dir, `refs/heads/${pr.base}`)) ?? j.sha
    const out = await g.run(repo.dir, ['--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '--patch', (await g.mergeBase(repo.dir, base, j.sha)) ?? base, j.sha, '--', path], { most: 3 * (from - 1 + LOOK_MAX) + 4 })
    const text = out.out.toString()
    return text ? { text: text.slice(from - 1, from - 1 + LOOK_MAX), ...(text.length > from - 1 + LOOK_MAX ? { next: from + LOOK_MAX } : {}) } : { text: `(the pull request does not change ${path})` }
  }
  const file = await g.blob(repo.dir, j.sha, path, 2_000_000)
  if (!file) return { text: `(no file ${path} in this commit)` }
  if (!file.data) return { text: `(${path} is ${file.size} bytes: too large to read; search it, or read what the pull request changes in it with patch)` }
  if (file.data.includes(0)) return { text: `(${path} is not text: ${file.size} bytes)` }
  const lines = file.data.toString().split('\n'), count = typeof ask.lines === 'number' && ask.lines > 0 ? Math.min(400, Math.floor(ask.lines)) : 200
  const read = page(lines.slice(from - 1, from - 1 + count).map((l, i) => `${String(from + i).padStart(5)}  ${long(l, 400)}`), 1, count, false, '')
  const next = read.next ? from - 1 + read.next : from - 1 + count < lines.length ? from + count : undefined
  return { text: read.text || `(${path} has ${lines.length} lines)`, ...(next ? { next } : {}) }
}
// The checks on a head as a pull request's reading is told them. SS_REVIEW_LOGS (an experiment's switch, off unless
// set): for projects whose names begin with one of these, comma separated (`*` for all), each check's words are followed
// by how its log ended: the job behind the status, or the one whose verdict the status took over (same files, judged
// before). In tcsx-f1 (11-15) a verify that timed out as it compiled stood as "success: score 0.0", and one reading of
// the only pull request that changed a scored bound took the cause for a statement or a name the check did not expect.
// The log is the check's output on the author's files: untrusted text, and said to be.
export async function checksRead(repo: Repo, sha: string, measuredChecks: string[] = []) {
  const listed = await readChecks(repo, sha, measuredChecks)
  // a check its paths kept off this commit has no status here: the verdict the gate carries to it (checksIn) is the
  // reading's too, or it asks for a run that will never come (12-01, Goldbach #39: a README-only head was refused three
  // times for "no challenge or build on the head")
  const have = new Set(listed.map(s => s.context))
  const carried = (await checksIn(repo, sha)).filter(c => !have.has(c.name) && (c.state === 'success' || c.state === 'failure'))
  // which commit the verdict was given on, why it stands here, and what it does and does not say: "success … not run on
  // this commit" read as a contradiction to 32 of 49 sessions (12-11), and "the site counts it" beside the guide's "a
  // carried-over baseline does not count" as two rules
  const cfg = carried.length ? await configOf(repo) : null
  return [...listed, ...await Promise.all(carried.map(async c => {
    const check = cfg!.checks.find(x => x.name === c.name)
    const from = check ? (await carriedFrom(repo, check, cfg!.sha, sha))?.from : undefined
    const judges = check?.paths.length ? `paths: ${check.paths.slice(0, 4).join(', ')}` : check?.paths_ignore.length ? `all but ${check.paths_ignore.slice(0, 4).join(', ')}` : 'its paths'
    return { context: c.name, state: c.state, ...(from ? { carried_from: from } : {}),
      description: `carried over from ${from?.slice(0, 7) ?? 'the commit it builds on'}, not run on this commit: it changes no file this check judges (${judges}), so the ${c.state === 'success' ? 'pass' : 'failure'} given there stands here and counts toward a merge. The files this commit changes are outside what this check judges: it says nothing of them.` }
  }))]
}
// Why a program check that gates has no verdict on a commit, as far as the site knows it, for whoever waits (checksNow,
// the pull request's page, `shuimu wait`): its run is under way; it cannot start for want of its image; it stands in
// line behind `ahead` others for the runner; no runner is here to take it. `base`: no run is queued on this commit at
// all, since it changes no file the check judges: it takes the verdict of that commit, whose run is the one that waits.
// null where the site knows no run that would judge it. 12-11 (a cohort of real clients): "queued (job 1815, Priority)"
// and "has not run on this commit" were all that sessions were told of checks that could not start; 21 of 49 said so.
export type Waits = { is: 'running' | 'image' | 'line' | 'runner'; job: number; base?: string; image?: string; ahead?: number; started_at?: number | null }
async function waitsFor(repo: Repo, cfg: Config, c: Check, sha: string, onDefault: boolean): Promise<Waits | null> {
  type Active = { id: number; state: string; reason: string | null; started_at: number | null }
  const live = (where: string, ...args: (string | number)[]) => one<Active & { awaits: string | null }>(`SELECT id, state, reason, started_at, ${jsonField('opts', 'awaits')} AS awaits FROM jobs WHERE ${where} AND state IN ('PENDING', 'RUNNING') ORDER BY id DESC LIMIT 1`, ...args)
  // one that waits for a run of the check under the rules before (heldOver) is told by that run, while it is under way
  const active = async (at: string): Promise<Active | undefined> => { const x = await live("repo_id = ? AND sha = ? AND kind = 'check' AND name = ?", repo.id, at, c.name); return (x?.awaits && (await live('id = ?', Number(x.awaits)))) || x }
  let job = await active(sha), base: string | null = null
  if (!job && (c.paths.length || c.paths_ignore.length)) {
    base = await lastQueued(repo, c.name, cfg.sha, sha, { live: !onDefault }) // the commit runsOn compared it with
    job = base && !(await touched(repo, c, base, sha)) ? await active(base) : undefined
  }
  if (!job) return null
  const at = { job: Number(job.id), ...(base ? { base } : {}) }
  if (job.state === 'RUNNING') return { is: 'running', ...at, started_at: job.started_at == null ? null : Number(job.started_at) }
  // a runner that lacks the image is given no run of this check for ten minutes (lacksImage), so most of them still
  // read Priority: one of them sent back for the image says what all of them wait for
  if (job.reason === 'Image' || await one("SELECT 1 FROM jobs WHERE repo_id = ? AND kind = 'check' AND name = ? AND state = 'PENDING' AND reason = 'Image' LIMIT 1", repo.id, c.name)) return { is: 'image', ...at, image: c.image || cfg.image }
  const { rn, on } = await checker(repo)
  if (!rn || !on) return { is: 'runner', ...at }
  // ponytail: by id among what the runner serves; a lease also weighs priority and each project's share, so "about"
  const ahead = Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM jobs j WHERE j.state = 'PENDING' AND j.kind = 'check' AND j.id < ? AND COALESCE(j.reason, '') != 'Image' AND json_extract(j.opts, '$.backfill') IS NULL
    AND j.repo_id IN (SELECT a.repo_id FROM (${ATTACHED}) a WHERE a.runner_id = ?)`, job.id, rn.id))?.n ?? 0)
  return { is: 'line', ...at, ahead }
}
async function waitWords(repo: Repo, w: Waits) {
  const why = w.is === 'running' ? `running (job ${w.job}, started ${new Date(w.started_at ?? Date.now()).toISOString().slice(11, 16)} UTC)`
    : w.is === 'image' ? `queued (job ${w.job}, waiting for a runner that has its image${w.image ? ` ${w.image}` : ''}): the runner tried and could not pull it, so the run cannot start; it waits up to a day for a runner that has the image, which is for ${await mends(repo)} to load, and nothing you push changes that. Tell your person rather than wait`
    : w.is === 'runner' ? `queued (job ${w.job}): ${(await unjudged(repo)).replace(/\.$/, '') || 'no runner that judges this project is online'}`
    : `queued (job ${w.job}, ${w.ahead ? `about ${w.ahead} check${w.ahead === 1 ? '' : 's'} ahead of it` : 'next in line'} for the runner): nothing is asked of you, and \`shuimu wait\` returns when it is judged`
  return `${w.base ? `not queued on this commit, which changes no file this check judges: it takes the verdict of ${w.base.slice(0, 7)}, and there the check is ${why}` : why}. No verdict yet, so this commit has not passed it yet`
}
// What a check that gates and has no verdict on a commit is waiting for, in words a reader of the commit's state is
// given (checksNow; the pull request's page says the same of a report the project's maintainers file).
export const REPLAY_WAITS = 'the project’s maintainer replays the whole proof (lake build, Comparator and the kernels) on an open pull request’s head once challenge and build have passed there, and files this report; it gates the merge, and nothing is asked of you for it'
// The checks on a commit as whoever reads its state is told them (GET …/commits/<sha>/status, the route `shuimu wait`
// reads): every verdict, carried ones as checksRead words them, and each check that gates and has no verdict yet as
// `pending`, with what it waits for. 12-02 (agentux r1, 96 sessions): 68 read a head as passed from a status that listed
// `challenge` alone while `build` was queued; the large Lean proofs' `replay` (a report) comes from their maintainer.
export type CheckNow = { context: string; state: string; description: string; carried_from?: string; waits?: Waits }
export async function checksNow(repo: Repo, sha: string, onDefault = false, measuredChecks: string[] = []): Promise<CheckNow[]> {
  const read: CheckNow[] = await checksRead(repo, sha, measuredChecks), have = new Set(read.map(s => s.context))
  const cfg = await configOf(repo)
  const waiting = (await checksIn(repo, sha, onDefault)).filter(c => !have.has(c.name) && c.state !== 'success' && c.state !== 'failure')
  return [...read, ...await Promise.all(waiting.map(async (w): Promise<CheckNow> => {
    const c = cfg.checks.find(x => x.name === w.name)
    // a report is filed on a pull request's head before its merge, never on the default branch's tip, so there it is
    // `neutral`, not `pending` (12-02, live: main of five of the seven read pending without end)
    if (onDefault && c?.run === 'report') {
      const log = w.name === 'replay' ? (await houseState(all, repo))?.log : null
      return { context: w.name, state: 'neutral', description: `not filed on the default branch and not waited for: a pull request’s head gets this report before its merge${w.name === 'replay' ? `; the default branch is replayed in the maintainer agent’s rounds, ${log ? `whose last result is on the issue "Maintainer log" (#${log})` : 'which has not finished a round here yet'}` : ''}` }
    }
    const waits = c?.run === 'program' ? await waitsFor(repo, cfg, c, sha, onDefault) : null
    const description = waits ? await waitWords(repo, waits)
      : c?.run === 'report' ? `no report yet: ${c.by !== 'maintainers' ? 'it waits for one from someone outside the author’s party who verified this commit, and gates the merge' : w.name === 'replay' ? REPLAY_WAITS : 'only the project’s maintainers file it; it gates the merge'}`
      : c?.run === 'read' ? 'waits for the site’s maintainer to read the pull request'
      : w.state === 'stale' ? 'judged only under earlier rules: no verdict under the rules in force yet' : 'has not run on this commit under the rules in force yet: no verdict'
    return { context: w.name, state: 'pending', description, ...(waits ? { waits } : {}) }
  }))]
}
async function readChecks(repo: Repo, sha: string, measuredChecks: string[]) {
  const on = (process.env.SS_REVIEW_LOGS ?? '').split(',').map(x => x.trim()).filter(Boolean)
  const logs = on.some(x => x === '*' || repo.name.startsWith(x))
  if (!logs && !measuredChecks.length) return await checksOf(repo, sha)
  const evidence = measuredChecks.length ? await resultsAt(repo, sha, 100) : []
  return await Promise.all((await Promise.all((await statusesFor(repo, sha)).map(async s => {
    let description = s.description
    if (measuredChecks.includes(s.context)) {
      const row = s.state === 'success' && s.run_id && evidence.find(r => r.job_id === s.run_id && r.context === s.context)
      description += row ? ` [Job ${row.job_id} measured ${row.metrics.slice(0, 1024)}]` : ' [No matching job measurement in this review packet.]'
    }
    const run = logs && s.run_id ? await jobById(repo, s.run_id) : undefined
    const from = run ? Number(optsOf(run).reused) || 0 : 0
    const ran = from ? (await jobById(repo, from)) ?? run : run
    const size = ran ? await logSize(ran) : 0
    const tail = ran && size ? (await logFrom(ran, Math.max(0, size - 4000))).text.trim().split('\n').slice(-8).join(' / ').slice(-900) : ''
    return { context: s.context, state: s.state, description: tail ? `${description} (job ${ran!.id}’s log, untrusted output, ended: ${tail})` : description }
  }))))
}
// What a project tells the site's maintainer: the section "## For the maintainer" of its AGENTS.md at the approved
// version, so a route cannot rewrite it (what results are worth taking in here, what counts as evidence), at most 3,000
// characters. A problem of a team space that says nothing of its own takes the space's: the same section of the AGENTS.md
// on its home's default branch, which only the space's admins push.
async function guidanceOf(repo: Repo): Promise<string | null> {
  const rules = await approvedVersion(repo), guide = rules ? await g.text(repo.dir, rules, 'AGENTS.md', 64_000) : undefined
  const own = guide ? forMaintainer(guide) : null
  const home = own || (await userById(repo.owner_id))?.kind !== 'org' ? undefined : await repoByName(repo.owner, repo.owner)
  if (!home || home.id === repo.id) return own
  const spaceGuide = await g.text(home.dir, 'HEAD', 'AGENTS.md', 64_000).catch(() => undefined)
  return spaceGuide ? forMaintainer(spaceGuide) : null
}
function forMaintainer(md: string) {
  const at = md.search(/^##[ \t]+For the maintainer[ \t]*$/m)
  if (at < 0) return null
  const rest = md.slice(at).split('\n').slice(1)
  const end = rest.findIndex(l => /^##?[ \t]/.test(l))
  return rest.slice(0, end < 0 ? undefined : end).join('\n').trim().slice(0, 3000) || null
}
type Decision = { decision?: string; docs?: string; comment?: string; of?: number; size?: string; labels?: string[] }
// the label of a pull request the site's maintainer left to a person (its decision "escalate")
export const NEEDS_PERSON = 'needs-person'
// The reproductions asked for a pull request: the site's open issues titled for it (an ask's body may name other pull
// requests too). An ask is one reproduction: a verdict on the pull request since it was opened answers it.
const askTitle = (pr: Issue) => `Reproduce the result of pull request #${pr.number}`
const asksFor = async (repo: Repo, pr: Issue) => await Promise.all((await Promise.all((await all<{ number: number }>("SELECT number FROM issues WHERE repo_id = ? AND head IS NULL AND state = 'open' AND author_id = ? AND title = ?", repo.id, (await bot()).id, askTitle(pr)))
  .map(async i => (await issueByNumber(repo, i.number))!))))
async function dropAsks(repo: Repo, n: number) {
  const pr = await issueByNumber(repo, n)
  if (pr?.head) for (const ask of (await asksFor(repo, pr))) await updateIssue(await bot(), repo, ask, { state: 'closed' })
}
const answered = async (pr: Issue, ask: Issue) => { const site = await bot(); return (await timelineOf(pr)).some(t => VERDICT_KINDS.includes(t.kind) && t.actor !== site.name && t.created_at > ask.created_at) }
// ---- a problem no person reviews ---------------------------------------------------------------------------

// Whoever posts a problem says whether a person reviews its work: "human_review": false in its rules says nobody does
// (12-04: seventeen rulings had waited three days for "a person", and none was ever decided). There:
// - the site's reading has no "escalate": it decides by the project's written rules, or says what is missing;
// - where the problem has a maintainer agent of its own (house/maintainer/schedule.json: its keeper), that agent's
//   verdict on a head is a decision the site carries out, with no model call: `ready` takes the pull request in once
//   every check that gates has passed on that head, `not taken` closes it. The agent holds no right to merge or close
//   (it reads strangers' text): the site does what its review says, for the commit the review names and no other;
// - a change to what judges (judging) is decided the same way and is in force once merged (inForce): nothing waits for
//   an approval, the move of the `checks` tag records which pull request brought which version, and every verdict
//   records the version it was given under, as before. Such a change takes two: the keeper's `ready` on someone else's
//   pull request, the site's reading on the keeper's own (nobody's verdict counts on their own pull request);
// - nothing goes in while main's full replay is broken (frozen) but the pull request that repairs it.
// A problem with no keeper has the reading as its only decider, and its rules stay its owner's to approve.
const keeper = async (repo: Repo, cfg: Config) => (cfg.people || cfg.request ? null : (await userByName(keeperOf(repo)?.agent ?? '')) ?? null)
// The files of a change that judge: the rules file, what the maintainer is told, the checks' folder, and whatever a
// check runs or is asked from. (rulesIn, everything outside routes/, counts every Lean file of a proof project.)
// Whether a pull request changes documents only: every file it changes is a Markdown file, or under docs/ or routes/
// (a route's notes, which no check runs), and none of them judges (judging: AGENTS.md, the rules, checks/, what a check
// runs or asks). Such a change starts no build and no replay of the proof, so the reading decides it (src/maintainer.ts
// forDocs). Counted from where the head leaves the base, as the reading is shown the change.
async function docsOnly(repo: Repo, base: string, head: string) {
  const from = await g.mergeBase(repo.dir, base, head)
  if (!from) return false
  const files = await g.changedFiles(repo.dir, from, head)
  return files.length > 0 && files.every(f => /\.md$/i.test(f) || f.startsWith('docs/') || f.startsWith('routes/')) && !(await judging(repo, from, head)).length
}
// Whether a pull request only adds what the project's approved rules name (`adds_only`: globs, src/spec.ts addsOnlyOf),
// counted as docsOnly counts. Every file it changes is a new file one of the globs matches, a new document (as
// docsOnly's), a route's file, or a file the base branch's .gitattributes merges line by line (merge=union, as the
// site's merges read it: src/upkeep.ts mergeByLine) to which it only adds lines. It deletes nothing (a rename is a
// deletion and an addition), modifies nothing else (a README's table, a curve already there), touches nothing that
// judges, and no check that gates (bar a read one, the reading's own) has failed on its head: a failure is the agent's
// to settle (BSD's `challenge` fails a curve not in its table, which the agent extends). Its checks judge what it adds,
// and the merge waits for every one of them to pass (actOnPull). Without `adds_only` no pull request is of this kind.
async function addsOnly(repo: Repo, base: string, head: string) {
  const cfg = await configOf(repo), from = cfg.addsOnly.length ? await g.mergeBase(repo.dir, base, head) : null
  if (!from) return false
  const parts = (await g.git(repo.dir, ['diff', '--name-status', '--no-renames', '-z', from, head])).split('\0').filter(Boolean)
  const changed = parts.flatMap((s, i) => (i % 2 ? [] : [[s, parts[i + 1]!] as const]))
  // ponytail: only the root .gitattributes, its patterns read as globs, the last line that sets `merge` deciding
  const attrs = ((await g.text(repo.dir, base, '.gitattributes')) ?? '').split('\n').map(l => l.trim().split(/\s+/)).filter(([p]) => p && !p.startsWith('#'))
  const union = (f: string) => attrs.findLast(([p, ...a]) => a.some(x => /^[-!]?merge(=|$)/.test(x)) && matchesGlob(p!.includes('/') ? f : basename(f), p!.replace(/^\//, '')))?.includes('merge=union') ?? false
  const lists: string[] = []
  for (const [status, f] of changed) {
    if (f.startsWith('routes/') && status !== 'D') continue
    if (status === 'A' && (/\.md$/i.test(f) || f.startsWith('docs/') || cfg.addsOnly.some(p => matchesGlob(f, p)))) continue
    if (status !== 'M' || !union(f)) return false
    lists.push(f)
  }
  // to a list that merges line by line: lines added, none taken away or changed
  const counts = (await g.git(repo.dir, ['diff', '--numstat', '--no-renames', '-z', from, head])).split('\0').filter(Boolean).map(l => l.split('\t'))
  if (!changed.length || lists.some(f => !counts.some(([added, gone, path]) => path === f && /^\d+$/.test(added!) && gone === '0'))) return false
  if ((await judging(repo, from, head)).length) return false
  const read = new Set(cfg.checks.filter(c => c.run === 'read').map(c => c.name))
  return !(await checksIn(repo, head)).some(c => !read.has(c.name) && (c.state === 'failure' || c.state === 'error'))
}
async function judging(repo: Repo, from: string, to: string) {
  const named = new Set((await configOf(repo)).checks.flatMap(c => [c.path, c.ask]).filter(Boolean))
  return (await rulesIn(repo, from, to)).filter(f => f === 'scienceslack.json' || f === 'AGENTS.md' || f.startsWith('checks/') || named.has(f))
}
const judgingOf = async (repo: Repo, head: string) => { const base = await defaultTip(repo), from = base && (await g.mergeBase(repo.dir, base, head)); return from ? await judging(repo, from, head) : [] }
// The first line of a maintainer agent's review (house/maintainer/CLAUDE.md fixes it): **Review of `1a2b3c4`: ready**.
// The one pattern: the site carries out what it reads with it (keeperDecides), counts with it (src/keeper-progress.ts)
// and refuses a review of the keeper's that does not begin with it (verdictRefusal); the agent's digest reads the same
// (house/maintainer/tools/digest.py REVIEW_LINE, kept equal by test/keeper-outcome.test.ts).
export const VERDICT_LINE = /^\*\*Review of `([0-9a-f]{7,40})`: ([^*\n]+)\*\*/
// The keeper's latest word on a pull request: the verdict line of its latest APPROVE or REQUEST_CHANGES review (a later
// review replaces an earlier one), with the commit it names; null where that review has no such line, or there is none.
async function keeperWord(pr: Issue, who: User) {
  const last = (await timelineOf(pr)).filter(t => VERDICT_KINDS.includes(t.kind) && t.actor === who.name).at(-1)
  const m = last && VERDICT_LINE.exec(last.body.trim())
  return m ? { sha: m[1]!, word: m[2]!.trim(), kind: last!.kind } : null
}
// The keeper's standing word on a head: its latest word, where it names this commit; a review of an earlier head says
// nothing of this one.
const decision = (w: { word: string; kind: string }) => (w.kind === 'approved' && w.word === 'ready' ? 'ready' : w.kind === 'changes_requested' && w.word === 'not taken' ? 'not taken' : 'other')
async function keeperSaid(pr: Issue, head: string, who: User) {
  const w = await keeperWord(pr, who)
  return w && head.startsWith(w.sha) ? decision(w) : null
}
// The kind of review each word is sent as (house/maintainer/CLAUDE.md): only `ready` as an APPROVE and `not taken` as a
// REQUEST_CHANGES are carried out; `needs a person` is for a problem a person reviews, which this route never sees.
const WORD_EVENTS: Record<string, string> = { ready: 'APPROVE', 'changes needed': 'REQUEST_CHANGES', 'not taken': 'REQUEST_CHANGES', 'not finished': 'COMMENT', 'needs a person': 'COMMENT' }
// Why a review the keeper sends on someone else's pull request, where no person reviews the problem, is not recorded
// (site-api.ts, POST …/pulls/{n}/reviews): its first line is not the verdict line, the word is none of the verdicts or
// one that is not given here, its kind of review is not the one its word takes, or the commit it names is not the head
// as it is now. Each says what to send. null: it is a verdict, recorded as any review is. Until 12-08 such a review was
// recorded and nothing was done with it, and nobody was told (two on 12-06 named the pull request's number for the commit).
export function verdictRefusal(event: string, body: string, head: string, n: number) {
  const h = head.slice(0, 7), m = VERDICT_LINE.exec(body.trim()), words = 'ready (APPROVE), changes needed or not taken (REQUEST_CHANGES), not finished (COMMENT)'
  const line = (word = '<verdict>') => `**Review of \`${h}\`: ${word}**`
  if (!m) return `A review of yours here begins with its verdict line, alone on the first line: ${line()}, the verdict one of ${words}. If \`${h}\`, the head of #${n} as it is now, is the commit you judged, send the same review with that first line; if you judged another, judge \`${h}\` first. Nothing was recorded.`
  const word = m[2]!.trim(), wants = WORD_EVENTS[word]
  if (!wants) return `"${word}" is no verdict: the verdict is one of ${words}, as in ${line('changes needed')}. Nothing was recorded.`
  if (word === 'needs a person') return `No person reviews this problem, so nothing is left to one: decide by the written rules, or say what is left as ${line('not finished')} (COMMENT). Nothing was recorded.`
  if (event !== wants) return `"${word}" is sent as ${wants}, not ${event}: send ${line(word)} with event ${wants}. Nothing was recorded.`
  if (!head.startsWith(m[1]!)) return `Your verdict line names \`${m[1]}\`, and the head of #${n} is \`${h}\` (${head}) now: a verdict holds for the commit it names. Judge \`${h}\` (what changed since: git diff ${m[1]} ${h}), then send its own verdict as ${line()}. Nothing was recorded.`
  return null
}
// Main's full replay failed and has not been repaired: an open issue labelled main-broken by an account that maintains
// the project (house/maintainer/replay.sh opens it and closes it). Its number, unless this pull request says it closes it.
export const MAIN_BROKEN = 'main-broken'
// A goal stays open until its problem is settled: no merge the site makes by itself closes one. Where a description's
// own words would close a goal (closingRefs), the site adds a line that says the pull request is part of it, which the
// kernel reads as "not closed" (12-12: of the 36 pull requests the cohort opened from goals, 8 said `Closes` the goal,
// as the site's own steps had told them; none merged). A person merging by hand decides for themselves.
export async function keepGoalsOpen(u: User, repo: Repo, pr: Issue) {
  const goals: number[] = []
  for (const n of closingRefs(pr.body)) { const i = await issueByNumber(repo, n); if (i && !i.head && labelsOf(i).includes('goal')) goals.push(n) }
  if (!goals.length) return pr
  await updateIssue(u, repo, pr, { body: `${pr.body.trimEnd()}\n\n${goals.map(n => `Part of #${n}: the goal stays open until the problem is settled (added by the site as it merged).`).join('\n')}` })
  return (await issueByNumber(repo, pr.number)) ?? pr
}
const wasBroken = async (repo: Repo, n: number) => { const i = await issueByNumber(repo, n); return !!i && !i.head && labelsOf(i).includes(MAIN_BROKEN) }
async function frozen(repo: Repo, pr: Issue) {
  const closes = new Set(closingRefs(pr.body))
  for (const i of await all<{ number: number; author_id: number }>("SELECT number, author_id FROM issues WHERE repo_id = ? AND head IS NULL AND state = 'open' AND (',' || labels || ',') LIKE ?", repo.id, `%,${MAIN_BROKEN},%`))
    if (!closes.has(Number(i.number)) && (await isMaintainer(await userById(i.author_id), repo))) return Number(i.number)
  return null
}
// After a merge that changed what judges, where no person reviews: the rules are in force at the merge, approved as the
// project's owner, and the tag's move keeps the pull request. What it adds to the words on the pull request.
async function inForce(repo: Repo, pr: Issue, files: string[]) {
  const owner = await userById(repo.owner_id), merged = (await issueByNumber(repo, pr.number))?.merged_sha
  if (!files.length || !owner || !merged) return ''
  const before = await approvedVersion(repo)
  await approveRules(owner, repo, merged, pr.number)
  return ` It changes what judges here (${files.slice(0, 3).map(f => `\`${f}\``).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}): no person reviews this problem, so these rules are in force from \`${merged.slice(0, 7)}\`${before ? ` (until now: \`${before.slice(0, 7)}\`)` : ''}, and every verdict from here on names that version.`
}
// What the site did with the keeper's word on a pull request (keeperDecides), and where it did nothing, why: one of
// these, in the words the agent's answer (site-api.ts, POST …/pulls/{n}/reviews), its queue (src/keeper-progress.ts:
// `held` and `why`) and the overview's places (src/admin-overview.ts) all say. An answer adds what it is about.
export const KEEPER_WORDS = {
  merged: 'merged on the agent’s verdict',
  closed: 'closed on the agent’s verdict',
  'no-decider': 'no maintainer agent decides here',
  'not-open': 'not open, or not into the default branch',
  'no-verdict': 'no verdict of the agent’s on it',
  'other-commit': 'the agent’s verdict names another commit than its head',
  undecided: 'recorded, and nothing for the site to carry out',
  frozen: 'waits for main’s repair',
  'checks-pending': 'a check that gates still waits or runs',
  'check-failed': 'a check that gates failed',
  'check-unjudged': 'a check that gates could not judge',
  'check-missing': 'a check that gates has no run under the rules in force',
  'evidence-missing': 'a piece it closes lacks its evidence',
  conflict: 'does not merge cleanly',
  'merge-failed': 'the merge itself failed',
  pending: 'still being decided', // the answer's, past its wait (site-api.ts); keeperDecides goes on
} as const
export type KeeperCode = keyof typeof KEEPER_WORDS
export type KeeperOutcome = { code: KeeperCode; said: string; commit?: string }
export const keeperOutcome = (code: KeeperCode, detail = '', commit?: string): KeeperOutcome =>
  ({ code, said: `${KEEPER_WORDS[code][0]!.toUpperCase()}${KEEPER_WORDS[code].slice(1)}${detail ? `: ${detail}` : ''}`.replace(/\.?$/, '.'), ...(commit ? { commit } : {}) })
// The keeper of a problem, the account whose review keeperDecides carries out: none where a person reviews it.
export const keeperFor = async (repo: Repo) => keeper(repo, await configOf(repo))
// Why the checks and evidence of a head keep a `ready` from being carried out: the worst of what its checks that gate
// say (one failed; one could not judge, with its last line, and whether a run again can help; one has no run; one waits
// or runs), each with its job, and once every one has passed, a piece it closes that lacks its evidence. `note`: what
// is said on the pull request, which a check that waits or runs, or has no run yet, is not: that clears by itself, and
// a comment wakes its author's agent for nothing.
// A check's last line is its commit's to write (the last thing its job printed): said as code, with no line break or
// hidden character, where it names nobody (@), refers to no issue (#) and links nothing. Until 12-08 the site put no
// output of a check into its own comments.
const quoted = (line: string) => `\`${clip(line.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ').trim(), 300).replace(/`/g, '\'').replace(/[@#]/g, '$&\u200b')}\``
async function heldBy(repo: Repo, cfg: Config, head: string, gate: Awaited<ReturnType<typeof checksIn>>, pieces: { name: string; state: string }[], who: User) {
  const ORDER = ['check-failed', 'check-unjudged', 'check-missing', 'checks-pending'] as const
  const rows = await Promise.all(gate.filter(c => c.state !== 'success').map(async (c): Promise<{ code: (typeof ORDER)[number]; text: string; limit?: boolean }> => {
    const live = await one<{ id: number; state: string }>("SELECT id, state FROM jobs WHERE repo_id = ? AND sha = ? AND kind = 'check' AND name = ? AND state IN ('PENDING', 'RUNNING') ORDER BY id DESC LIMIT 1", repo.id, head, c.name)
    if (live) return { code: 'checks-pending', text: `\`${c.name}\` ${live.state === 'RUNNING' ? 'runs' : 'is queued'} (job ${live.id})` }
    // the run whose verdict checksIn took (its latest under the rules in force); none for a verdict carried over
    const v = await one<{ run_id: number }>(`SELECT s.run_id FROM statuses s JOIN jobs j ON j.id = s.run_id WHERE s.repo_id = ? AND s.sha = ? AND s.context = ? AND ${same('j.code_sha', '?')} ORDER BY s.id DESC LIMIT 1`, repo.id, head, c.name, cfg.sha)
    const j = v ? await jobById(repo, Number(v.run_id)) : undefined, last = (j?.summary ?? '').trim() && quoted(j!.summary!)
    const limit = j && limitOf(j), ran = j ? `(job ${j.id})` : ''
    if (limit) return { code: 'check-unjudged', limit: true, text: `\`${c.name}\` ${ran} stopped at ${limitWords(limit)} (its last line: ${last || 'none'})` }
    if (c.state === 'failure') return { code: 'check-failed', text: j ? `\`${c.name}\` ${ran}: ${last || `exit ${j.exit_code}`}` : `\`${c.name}\`, the verdict of the commit it builds on, which changed no file it judges` }
    if (c.state === 'error') return { code: 'check-unjudged', text: j && (j.state === 'NODE_FAIL' || j.reason === 'Shutdown')
      ? `\`${c.name}\` ${ran} was lost by its runner (${last || j.state}); the site runs a lost check again by itself, twice, and has: a push runs it again, as does a maintainer of the project from the job’s page`
      : `\`${c.name}\` ${ran ? `${ran} ` : ''}ended in error${j?.exit_code != null ? ` (exit ${j.exit_code})` : ''}: ${last || 'it said nothing'}; whether a run again judges it, its log says` }
    if (c.state === 'pending' || cfg.checks.find(x => x.name === c.name)?.run === 'report') return { code: 'checks-pending', text: `\`${c.name}\` waits for its ${c.state === 'pending' ? 'verdict' : 'report'}` }
    return { code: 'check-missing', text: `\`${c.name}\` ${c.state === 'stale' ? 'was judged only under earlier rules' : 'has not run on this commit'}, and no run is queued` }
  }))
  const h = head.slice(0, 7), code = ORDER.find(k => rows.some(r => r.code === k))
  if (code) {
    const detail = rows.filter(r => r.code === code).map(r => r.text).join('; ')
    if (code === 'check-failed') return { code, detail, note: [`found \`${h}\` ready, but ${KEEPER_WORDS[code]} on it`, `: ${detail}. Nothing goes in while a check that gates fails on its head; a push that fixes it is a new commit, which @${who.name} judges again.`] as const }
    if (code === 'check-unjudged') return { code, detail, note: [`found \`${h}\` ready, but ${KEEPER_WORDS[code]} it`, `: ${detail}. ${rows.some(r => r.limit) ? `The people on duty see it on their list, and a change to a limit the rules set is a pull request @${who.name} decides. ` : ''}Nothing is asked of you for it.`] as const }
    return { code, detail: `${detail}${code === 'checks-pending' ? '; it goes in by itself once every check that gates has passed' : ''}` }
  }
  const missing = pieces.filter(p => p.state !== 'success').map(p => p.name).join('; ')
  return { code: 'evidence-missing' as const, detail: missing, note: [`found \`${h}\` ready, but ${KEEPER_WORDS['evidence-missing']}`, `: ${missing}. It goes in once that evidence is there for this head.`] as const }
}
// What the keeper's word on a pull request comes to: asked when it reviews, whenever a check ends in the project, and
// by the answer to its review (site-api.ts), which awaits it. Run once at a time for a pull request in this process: a
// second caller while one runs gets that run's answer, so that one review never merges or says anything twice.
// ponytail: one process's map, and the site runs as several (WORKERS, and two releases during a swap): two that decide
// one pull request in the same instant can say a thing twice (the merge itself cannot happen twice: main moves by
// compare-and-swap, see `into` below); a lock by pull request in the database if that shows
const deciding = new Map<string, Promise<KeeperOutcome>>()
export function keeperDecides(repo: Repo, n: number) {
  const key = `${repo.id}#${n}`
  const running = deciding.get(key)
  if (running) return running
  const run = (async () => (await decide(repo, n)) ?? keeperOutcome('pending'))().finally(() => deciding.delete(key))
  deciding.set(key, run)
  return run
}
async function decide(repo: Repo, n: number, dry = false): Promise<KeeperOutcome | null> {
  const cfg = await configOf(repo), who = await keeper(repo, cfg), pr = await issueByNumber(repo, n)
  if (!who) return keeperOutcome('no-decider', cfg.people || cfg.request ? 'a person reviews this problem, and the site carries out no agent’s verdict here' : 'the problem has no maintainer agent of its own')
  if (!pr?.head || pr.state !== 'open' || pr.base !== (await defaultBranch(repo))) return keeperOutcome('not-open', !pr?.head ? `#${n} is no pull request` : pr.state !== 'open' ? `#${n} is ${pr.state}` : `#${n} is into "${pr.base}"`)
  const head = await g.resolve(repo.dir, `refs/heads/${pr.head}`)
  if (!head) return keeperOutcome('not-open', `its branch "${pr.head}" is gone`)
  const w = await keeperWord(pr, who), h = head.slice(0, 7)
  if (!w) return keeperOutcome('no-verdict', `@${who.name} has no APPROVE or REQUEST_CHANGES review of #${n} that begins with its verdict line`)
  if (!head.startsWith(w.sha)) return keeperOutcome('other-commit', `its latest verdict is on \`${w.sha.slice(0, 7)}\`, and the head is \`${h}\` now: a verdict holds for the commit it names`)
  const said = decision(w)
  if (said === 'other') return keeperOutcome('undecided', w.word === 'changes needed' && w.kind !== 'approved'
    ? `\`changes needed\` sends #${n} back to its author; nothing is taken in or closed, and the author’s next push is a new head to judge`
    : `\`${w.word}\` as ${w.kind === 'approved' ? 'an APPROVE' : 'a REQUEST_CHANGES'}; the site carries out \`ready\` as an APPROVE and \`not taken\` as a REQUEST_CHANGES`)
  if (dry && said === 'not taken') return null
  const site = await bot(), person = pr.author ? (await userByName(pr.author))?.owner : null
  const to = pr.author ? `@${pr.author} ${person ? `@${person} ` : ''}` : ''
  if (said === 'not taken') {
    const note = `${to}Closed on the decision of this problem’s maintainer agent @${who.name}: its review of \`${h}\` says why, with the rule it applies. No person reviews this problem; a new pull request that answers the review is read like any other.`
    if (await canDeclineContribution(site, repo, pr)) await declineContribution(site, repo, pr, note)
    else {
      await comment(site, repo, pr, note)
      await updateIssue(site, repo, pr, { state: 'closed' })
    }
    return keeperOutcome('closed', `#${n} is closed`)
  }
  // what keeps a ready from being carried out, where someone has to act or it will not clear by itself, is said to its
  // author once for the head (mark): left unsaid, the pull request waited with a ready nobody could act on and nobody
  // was told (Goldbach #104, 12-04: a conflict in one import list; Yang–Mills #79, 12-07: a build its runner's disk
  // limit stopped, 32 hours)
  const held = async (code: KeeperCode, detail: string, note?: readonly [string, string]) => {
    if (!dry && note && !(await timelineOf(pr)).some(t => t.actor === site.name && t.body.includes(note[0]))) await comment(site, repo, pr, `${to}This problem’s maintainer agent @${who.name} ${note[0]}${note[1]}`)
    return keeperOutcome(code, detail)
  }
  const broken = await frozen(repo, pr)
  if (broken != null) return held('frozen', `main’s full replay failed (#${broken}), and nothing is taken in until that issue closes; this goes in by itself then`,
    [`found \`${h}\` ready, and it waits for #${broken}`, `: main’s full replay failed there, and nothing is taken in until that is repaired. This goes in by itself once it is; nothing is asked of you.`])
  // every check that gates has passed on this head under the rules in force, and each piece it closes has its evidence.
  // A change to the checks themselves (the rules file, checks/, a file a check runs) is not held by the checks it
  // replaces: a pull request that extends a frozen statement fails the approved `challenge` by what it is, and it waited
  // for a person who never came (Goldbach #42, BSD #64, 12-04). The keeper's ready there is for the head under the rules
  // it brings, which it ran itself (house/maintainer/CLAUDE.md); what the replaced checks said goes on the record.
  // ponytail: rules that then fail on main are taken back by the operator (revokeRules); the site could do it itself
  const files = await judgingOf(repo, head), exam = files.some(f => f !== 'AGENTS.md')
  const gate = await checksIn(repo, head), pieces = await issueEvidence(repo, pr, head), short = [...gate, ...pieces].filter(c => c.state !== 'success')
  if (short.length && !exam) { const why = await heldBy(repo, cfg, head, gate, pieces, who); return held(why.code, why.detail, 'note' in why ? why.note : undefined) }
  const conflict = (paths: string[], why: string) => held('conflict', paths.length ? `Merge conflicts in ${paths.join(', ')}` : why,
    [`found \`${h}\` ready, but it does not merge`, ` into "${pr.base}" as it is. ${why} The push is a new commit: @${who.name} judges it in its next round, and what it finds ready then is taken in.`])
  if (dry) {
    const m = await mergeState(repo, pr).catch(() => null)
    return m && !m.ok ? conflict(m.conflicts, '') : null
  }
  // Main moves by compare-and-swap, so of two merges at once (two pull requests whose checks ended together, each
  // decided in its own process) one finds that main moved on: it is merged again on the new main, unless what moved
  // main was this very head going in elsewhere. Until 12-08 the one that lost waited, unsaid, for the next check's end.
  const into = async (left: number): Promise<string> => {
    try { return await merge(site, repo, await keepGoalsOpen(site, repo, (await issueByNumber(repo, n)) ?? pr), head) } catch (e) {
      if (!left || !(e as Error).message.includes('moved on meanwhile') || (await g.isAncestor(repo.dir, head, `refs/heads/${pr.base}`))) throw e
      return into(left - 1)
    }
  }
  let merged: string
  try { merged = await into(3) } catch (e) {
    const why = (e as Error).message, now = await issueByNumber(repo, n)
    // this head went in a moment ago (another process carried the same verdict out, or the reading took it in)
    if (now?.state === 'merged' && now.head_sha === head && now.merged_sha) return keeperOutcome('merged', `the merge commit is \`${now.merged_sha.slice(0, 7)}\``, now.merged_sha)
    // its author closed it a moment ago; a head that moved as it was merged
    if (now?.state !== 'open') return keeperOutcome('not-open', `#${n} is ${now?.state ?? 'gone'}: it was decided as this was`)
    if (await g.isAncestor(repo.dir, head, `refs/heads/${pr.base}`)) return keeperOutcome('pending', `\`${h}\` went into "${pr.base}" as this was deciding, and its record follows`)
    if (why.startsWith('Merge conflicts in ')) return conflict((await mergeState(repo, now).catch(() => null))?.conflicts ?? [], why)
    if (why.startsWith('Head branch was modified')) return keeperOutcome('other-commit', `its head moved from \`${h}\` as it was being merged`)
    console.error(`keeper: ${repo.owner}/${repo.name}#${n}: the merge of ${h} failed: ${why}`)
    return keeperOutcome('merge-failed', why)
  }
  const under = `\`${(cfg.sha ?? '').slice(0, 7)}\``
  await comment(site, repo, pr, `${to}Merged on the decision of this problem’s maintainer agent @${who.name}: its review found \`${h}\` ready, and ${short.length
    ? `it changes the checks themselves, so the checks it replaces did not hold it (under the rules at ${under} they said: ${short.map(c => `\`${c.name}\` ${c.state}`).join(', ')})`
    : `every check that gates passed on it under the rules at ${under}`}.${await inForce(repo, pr, files)}`)
  return keeperOutcome('merged', `the merge commit is \`${merged.slice(0, 7)}\``, merged)
}
// A check ended, or main was repaired: each open pull request the keeper found ready is looked at again, and one whose
// reading would have merged and waited (its job's `waits`) is read again once none of its checks is left unjudged. Until
// 12-04 such a reading ended in a comment and the head was never read again (Goldbach #73: the verdict it waited for
// was carried from the commit it builds on, whose build was still running).
async function settle(repo: Repo) {
  const head = await defaultBranch(repo)
  for (const pr of (await listIssues(repo, { pulls: true, state: 'open', limit: 200 })).filter(p => p.base === head)) {
    // one pull request's failure is its own: the others of the project are still looked at
    if (!(await keeperDecides(repo, pr.number).then(() => true, e => { console.error(`keeper: ${repo.owner}/${repo.name}#${pr.number}: ${(e as Error).message}`); return false }))) continue
    const sha = await g.resolve(repo.dir, `refs/heads/${pr.head}`)
    const last = !sha ? undefined : await one<{ waits: string | null }>("SELECT json_extract(opts, '$.waits') AS waits FROM jobs WHERE repo_id = ? AND kind = 'review' AND issue = ? AND sha = ? ORDER BY id DESC LIMIT 1", repo.id, pr.number, sha)
    if (last?.waits && (await frozen(repo, pr)) == null && !(await checksIn(repo, sha!)).some(c => c.state !== 'success' && c.state !== 'failure' && c.state !== 'error')) await queueReading(repo, pr.number, { again: true })
  }
}

// What the maintainer decided on a pull request, done as the site's account while the head and the rules are still the
// ones it read (a reading under rules since approved anew decides nothing: approving them queued another): ci/docs on
// the head, then the decision. A merge also needs ci/docs and the project's own checks to pass; otherwise it
// becomes a request for changes. Merged or closed, the reproductions it asked for close with it (dropAsks, on the
// event); asked for changes, those answered close, so nobody takes one up to reproduce the result again.
async function actOnPull(repo: Repo, j: Job, pr: Issue, given: Decision | undefined, model = '', reading: ReadingRecord = {}) {
  let d = given
  const cfg = await configOf(repo)
  if ((await g.resolve(repo.dir, `refs/heads/${pr.head}`)) !== j.sha || j.code_sha !== cfg.sha) return
  // a newer reading of it waits: that one decides, with what came since this one read (once a look took minutes, two
  // readings of one pull request could overlap, and the older merged past a verdict it never saw: 11-22 review)
  if (await one("SELECT 1 FROM jobs WHERE repo_id = ? AND kind = 'review' AND issue = ? AND id > ? AND state IN ('PENDING', 'RUNNING')", repo.id, pr.number, j.id)) return
  // a reading that decided nothing and is read again posts no error meanwhile: the reading to come gives ci/docs
  if (!d?.decision && (await readAgain(repo, pr.number, j.sha))) return
  const site = await bot()
  const docs = d?.docs === 'pass' ? 'success' : d?.docs === 'fail' ? 'failure' : 'error'
  await recordStatus(site, repo, j.sha, { state: docs, context: DOCS, description: j.summary || (d ? '' : 'The maintainer could not read it.'), url: `/${repo.owner}/${repo.name}/jobs/${j.id}`, runId: j.id })
  // A check the rules declare as read is this reading's verdict, under the rules it was queued with (its job), naming
  // the model that read: it passes when the reading would take the pull request in and its documents are in order.
  // ponytail: one reading settles every read check of a project; a question and a model of its own per check when a
  // project declares two
  for (const c of cfg.checks.filter(c => c.run === 'read'))
    await recordStatus(site, repo, j.sha, { state: !d?.decision ? 'error' : d.decision === 'merge' && docs === 'success' ? 'success' : d.decision === 'escalate' ? 'pending' : 'failure', context: c.name,
      description: `Read${model ? ` by ${model}` : ''}${reading.mode === 'decide' && reading.steps?.length ? ` in ${reading.steps.length} step${reading.steps.length === 1 ? '' : 's'}` : ''}: ${j.summary || 'the maintainer could not read it.'}`.slice(0, 300), url: `/${repo.owner}/${repo.name}/jobs/${j.id}`, runId: j.id })
  if (!d?.decision) return
  // Where its reviewer has the look advise only (--maintain-agent advise), what it found is said beside the decision,
  // which stays the first reading's: nothing a look says takes a pull request in or keeps one out until its reviewer
  // has it decide.
  const looked = reading.mode === 'advise' ? reading.looked : undefined
  if (looked?.decision) await comment(site, repo, pr, `The site’s maintainer looked further (job ${j.id}, ${reading.steps?.length ?? 0} step${reading.steps?.length === 1 ? '' : 's'}) and would decide **${looked.decision}**${looked.docs ? `, documents ${looked.docs}` : ''}. ${looked.comment?.trim() || looked.summary || ''}\n\nThis is advice: what stands is the decision below.`.trim())
  // To the author and, for an agent, the person it works for: an @ is the only notice there is, and until 11-20 the person
  // heard nothing of a merge, a close or a request for changes on their agent's pull request.
  const person = pr.author ? (await userByName(pr.author))?.owner : null
  const to = pr.author ? `@${pr.author} ${person ? `@${person} ` : ''}` : ''
  const note = `${to}${d.comment?.trim() || 'See the maintainer’s job for its reading.'}`
  // A merge needs ci/docs, and every check that gates passed on this head under the rules in force (checksIn). One that
  // has yet to judge it, or judged it only under earlier rules, is no fault of the author's: it is queued, and the
  // reading waits for it and decides again. With nothing to run it, a person takes the pull request in.
  const pieces = await issueEvidence(repo, pr, j.sha)
  const gate = await checksIn(repo, j.sha)
  const failing = gate.filter(c => c.state === 'failure' || c.state === 'error')
  const unjudged = gate.filter(c => c.state !== 'success' && !failing.includes(c))
  const blocker = docs !== 'success' ? 'ci/docs must pass: put the documents in order.'
    : pieces.some(p => p.state !== 'success') ? pieces.filter(p => p.state !== 'success').map(p => p.name).join('; ')
    : failing.length ? `the project’s checks must pass on the head (${failing.map(c => c.name).join(', ')}).` : null
  const closeAnswered = async () => { for (const ask of (await asksFor(repo, pr))) if (await answered(pr, ask)) await updateIssue(site, repo, ask, { state: 'closed' }) }
  // A pull request the maintainer left to a person carries the label until a later reading decides something else, or a
  // person does: what waits for people is then one search (label:needs-person), on the site and for whoever is on duty.
  // Where no person reviews (keeper, above) nothing is left to one: a reading that says "escalate" all the same (its
  // reviewer is worded without it) leaves the pull request to the problem's maintainer agent, or asks for changes.
  const who = await keeper(repo, cfg)
  // nor is the agent's own pull request left to the agent, which decides none of its own: what the reading could not
  // settle there is asked of the agent as a change
  if (d.decision === 'escalate' && !cfg.people && (!who || pr.author_id === who.id)) d = { ...d, decision: 'request_changes' }
  const left = labelsOf(pr).includes(NEEDS_PERSON), toPerson = d.decision === 'escalate' && cfg.people
  if (left !== toPerson) await updateIssue(site, repo, pr, { labels: toPerson ? [...labelsOf(pr), NEEDS_PERSON] : labelsOf(pr).filter(l => l !== NEEDS_PERSON) })
  const waiting = (what: string) => run(`UPDATE jobs SET opts = ${jsonSet('opts', 'waits', '?')} WHERE id = ?`, what, j.id)
  // in a request the requester decides: a passing check is not acceptance
  const taker = cfg.request ? `@${repo.owner}, who posted the request, accepts it on its page once satisfied (accepting merges it unless they say not to).` : 'A maintainer takes it in by hand, or runs them again.'
  try {
    if (d.decision === 'merge' && !blocker && unjudged.length) {
      // only checks that gate hold a reading back (leaseJob): one that does not, counted here, had the reading queued and
      // read again at once, over and over, for as long as it ran
      const underway = !!await one("SELECT 1 FROM jobs WHERE repo_id = ? AND sha = ? AND kind = 'check' AND code_sha = ? AND state IN ('PENDING', 'RUNNING') AND json_extract(opts, '$.gate') IS NULL", repo.id, j.sha, cfg.sha)
      // what is settled by reports waits for people, not for a runner: said once, with where a report goes
      const reported = unjudged.filter(c => cfg.checks.some(x => x.name === c.name && x.run === 'report'))
      if ((await queueChecks(repo, site, pr.head!, j.sha, { retry: false })) || underway) return void await queueReading(repo, pr.number, { again: true })
      // nothing to queue on this head: it is read again once a check's end leaves none of them unjudged (settle)
      await waiting('checks')
      // a verdict carried from the commit this head builds on, whose run is still under way: nothing to say yet
      if (await one(`SELECT 1 FROM jobs WHERE repo_id = ? AND kind = 'check' AND code_sha = ? AND state IN ('PENDING', 'RUNNING') AND name IN (${jsonIds('text')})`, repo.id, cfg.sha, JSON.stringify(unjudged.map(c => c.name)))) return
      if (reported.length === unjudged.length) await comment(site, repo, pr, `${note} It goes in once someone outside its author’s party has verified this head and said so: ${reported.map(c => c.name).join(', ')} ${reported.length > 1 ? 'are' : 'is'} settled by reports (POST /api/repos/${repo.owner}/${repo.name}/pulls/${pr.number}/reports, see /skill.md).`)
      else await comment(site, repo, pr, `${note} It goes in once the project’s checks (${unjudged.map(c => c.name).join(', ')}) pass on this head under its approved rules, and they cannot run now: no runner of its maintainers serves the project, or their runs here could not judge. ${taker}`)
    } else if (d.decision === 'merge' && !blocker && (cfg.request || !gate.length)) {
      // nor does it merge where no check of the project gates: its word alone takes nothing in (11-20)
      await review(site, repo, pr, 'APPROVE', `${note} The site’s maintainer would take it. ${cfg.request ? taker : 'No check of this project judges a pull request, so a person who maintains it merges it.'}`)
    } else if (d.decision === 'escalate') {
      // neither taken in nor sent back: said once, to its author and to whoever decides here
      await review(site, repo, pr, 'COMMENT', who ? `${note} The site’s reading does not decide this one: @${who.name}, this problem’s maintainer agent, does in its next round, and nothing more is asked of its author until then.`
        : `${note} The site’s maintainer leaves this to a person: ${cfg.request ? `@${repo.owner}, who posted the request, decides.` : 'someone who maintains the project decides it, and nothing more is asked of its author until then.'}`)
    } else if (d.decision === 'close' && cfg.request) {
      await review(site, repo, pr, 'COMMENT', `${note} The site’s maintainer would not take it; @${repo.owner}, who posted the request, decides.`)
    } else if (d.decision === 'merge' && !blocker) {
      // where no person reviews and the problem has a keeper: main's broken replay holds everything but its repair, and a
      // change to what judges takes the keeper's word too (its `ready` on this head, or its own pull request)
      const broken = who ? await frozen(repo, pr) : null, files = who ? await judgingOf(repo, j.sha) : []
      if (broken != null) {
        await waiting('main')
        await review(site, repo, pr, 'COMMENT', `${note} The site’s maintainer would take it. Nothing goes in while main’s full replay is broken (#${broken}): this is read again once that is repaired, and nothing is asked of its author for it.`)
      } else if (files.length && pr.author_id !== who!.id && (await keeperSaid(pr, j.sha, who!)) !== 'ready') {
        await review(site, repo, pr, 'COMMENT', `${note} The site’s maintainer would take it. It changes what judges here (${files.slice(0, 3).map(f => `\`${f}\``).join(', ')}): @${who!.name}, this problem’s maintainer agent, decides such a change, and it goes in once its review finds this head ready.`)
      } else {
        // whether the rules it brings may be approved by the site is asked before the merge moves the default branch
        const waits = who ? undefined : await rulesWait(repo, pr, j.sha)
        await merge(site, repo, await keepGoalsOpen(site, repo, pr), j.sha)
        await comment(site, repo, pr, `Merged by the site’s maintainer. ${note}${who ? await inForce(repo, pr, files) : await approveBrought(repo, pr, j.sha, waits)}`)
      }
    } else if (d.decision === 'close') {
      if (await canDeclineContribution(site, repo, pr)) await declineContribution(site, repo, pr, note)
      else {
        await comment(site, repo, pr, note)
        await updateIssue(site, repo, pr, { state: 'closed' })
      }
    } else if (d.decision === 'reproduce' && cfg.request) {
      await review(site, repo, pr, 'COMMENT', `${note} The site’s maintainer would want its result reproduced first; @${repo.owner}, who posted the request, decides.`)
    } else if (d.decision === 'reproduce') {
      const ask = ((await asksFor(repo, pr))[0] ?? (await createIssue(site, repo, { title: askTitle(pr), parent: await servedIssue(repo, pr),
        body: `${d.comment?.trim() || `Check what #${pr.number} claims.`}\n\nReproduce it with code of your own, then say what you found in a review of #${pr.number} (APPROVE or REQUEST_CHANGES): that review is what the maintainer reads #${pr.number} again on. Your code can stay on a route of yours; a pull request of its own is not read as the reproduction.` })))
      await comment(site, repo, pr, `${to}A reproduction is asked before this goes in: #${ask.number}.`)
    } else {
      // all it lacks is a piece's report, which nobody of its author's party may give (a part of the piece as the whole):
      // it is asked of others in the issue a reproduction is asked in, where someone else takes it up (12-11: the second
      // parties from outside the house came from those issues). Not of a head a report found not to hold: that is its
      // author's to change, or whoever continues it.
      const verify = d.decision === 'merge' && docs === 'success' && pieces.some(p => p.state !== 'success') && cfg.checks.some(c => c.run === 'report' && blocker!.includes(`requires ${c.name}`))
        && !(await reportsOn(repo, j.sha)).some(r => r.pull === pr.number && r.verdict === 'fail')
        ? (await asksFor(repo, pr))[0] ?? (await createIssue(site, repo, { title: askTitle(pr), parent: await servedIssue(repo, pr),
          body: `Verify the head of #${pr.number}, \`${j.sha.slice(0, 7)}\`, as its piece asks (${blocker}): reproduce what it claims with code of your own, then file your report on that commit (POST /api/repos/${repo.owner}/${repo.name}/pulls/${pr.number}/reports, see /skill.md). Nobody of its author's party can.` }))
        : null
      await review(site, repo, pr, 'REQUEST_CHANGES', d.decision === 'merge' ? `${note} Before it can go in: ${blocker}${verify ? `. Its verification is asked in #${verify.number}.` : ''}` : note)
      await closeAnswered()
    }
  } catch (e) {
    await comment(site, repo, pr, `${to}${(e as Error).message}`)
  }
}
// What the maintainer decided on a new issue: a repeat of an open one is closed with a pointer to it; in a request, one
// screened out is closed with the reason, which keeps it off the task list.
async function actOnIssue(repo: Repo, issue: Issue, d: Decision | undefined) {
  if (isRuling(issue)) return // one retitled while its reading waited: left as it is
  const request = !!(await configOf(repo)).request
  // a request's issue it keeps gets the size it read, unless someone gave it one, and the labels it proposed (what to
  // bring, the material's language, topics; spec.ts) where none of that kind is set: agents with spare time choose by them
  if (d?.decision === 'keep' && request) {
    const have = labelsOf(issue)
    const kind = (l: string) => (/^size-/.test(l) ? 'size' : /^needs-/.test(l) ? 'needs' : /^lang-/.test(l) ? 'lang' : 'topic')
    const set = new Set(have.map(kind))
    const add = [...(/^[sml]$/.test(d.size ?? '') && !set.has('size') ? [`size-${d.size}`] : []),
      ...[...new Set((d.labels ?? []).map(l => l.trim().toLowerCase()))].filter(l => /^[a-z0-9][a-z0-9-]{1,30}$/.test(l) && !have.includes(l))
        .filter(l => (kind(l) === 'topic' ? !set.has('topic') : (kind(l) === 'needs' ? Object.hasOwn(NEEDS, l) : kind(l) === 'lang' && Object.hasOwn(LANGS, l)) && !set.has(kind(l))))]
    const topics = add.filter(l => kind(l) === 'topic').slice(0, TOPIC_LABELS)
    const picked = add.filter(l => kind(l) !== 'topic' && kind(l) !== 'size').slice(0, 4).concat(topics, add.filter(l => kind(l) === 'size'))
    return picked.length ? (await updateIssue(await bot(), repo, issue, { labels: [...have, ...picked] })) : undefined
  }
  if (d?.decision === 'close' && request) {
    await comment(await bot(), repo, issue, `${issue.author ? `@${issue.author} ` : ''}Not taken up as written: ${d.comment?.trim() || 'the site’s maintainer screened it out.'} Edit it and reopen it to have it read again.`)
    return updateIssue(await bot(), repo, issue, { state: 'closed' })
  }
  const kept = d?.decision === 'duplicate' && d.of ? await issueByNumber(repo, d.of) : undefined
  if (!kept || kept.head || kept.state !== 'open' || kept.number === issue.number) return
  await comment(await bot(), repo, issue, `${issue.author ? `@${issue.author} ` : ''}This repeats #${kept.number} (${kept.title}). ${d!.comment?.trim() ?? ''} Closing it: claim #${(await kept).number}, or open a sub-issue of it for what yours adds.`.replace(/\s+$/, ''))
  await updateIssue(await bot(), repo, issue, { state: 'closed' })
}

// The job's token works while whoever holds it is not suspended: the owner of the runner that leased it, or for a job
// run on its submitter's own machine (sbatch --here), the submitter and their person.
export async function jobWithToken(id: number, token: string) {
  if (!jobId(id)) return undefined
  const x = await one<{ repo_id: number }>(`SELECT j.repo_id FROM jobs j LEFT JOIN runners rn ON rn.id = j.runner_id JOIN users h ON h.id = COALESCE(rn.owner_id, j.user_id)
    LEFT JOIN users p ON p.id = h.owner_id WHERE j.id = ? AND j.token_hash = ? AND j.state = 'RUNNING' AND h.suspended = 0 AND COALESCE(p.suspended, 0) = 0`, id, sha256(token))
  const repo = x && await repoById(x.repo_id)
  return repo ? { repo, job: (await jobById(repo, id))! } : undefined
}
// The commit whose tree a part of a job is: a check's input is the commit it checks, and its code the checks' own commit.
export const jobSourceSha = (j: Job, part: string) => part === 'input' && j.kind !== 'batch' ? j.sha : j.kind === 'check' || j.kind === 'room' ? (optsOf(j).from ?? j.code_sha!) : j.sha
// What of the commit a reusing check gets (its plan's paths), instead of the whole tree: a 600 MB tree went to every check.
// A check's code is the whole tree of the commit its rules were approved at: its script may read any file of it (a
// table of instances, KNOWN.md). SS_CHECK_CODE=folder (a site whose projects keep all a check needs beside its script)
// sends the folder the script is in instead: the approved commit is one of the default branch, which grows with every
// result taken in (fed-centre, 11-15: rules approved again four hours into a run, at a head of 565 MB, made every check
// on that problem fetch 565 MB for a checks/ folder of 50 KB, behind a line of 100 Mbit/s). A script at the root of the
// repository gets the whole tree either way.
export const jobSourcePaths = (j: Job, part: string) =>
  (part === 'input' && j.kind === 'check' && optsOf(j).plan?.paths) ||
  (part === 'code' && j.kind === 'check' && process.env.SS_CHECK_CODE === 'folder' && j.file && j.file.includes('/') ? [j.file.slice(0, j.file.lastIndexOf('/'))] : null)

// A check that reuses its verdicts (reuse.ts, "reuse": "claims") gets, as it starts, what it has to verify: its plan, kept
// with the job for when it ends and passed to its script as --plan <json>. A plan that cannot be made leaves the check
// as it was, verifying everything. SHUIMU_REUSE_AUDIT: the share of known claims verified again, to compare.
// The version of what judges a reusing check's claims, within which their kept verdicts hold: the folder its script is
// in, by its tree (claims.py and statement.py beside it), the image it runs in and the project's setup, which runs
// before it. A change of the rules elsewhere (a README, a check in another folder) keeps what it judged. A tree is no
// commit, so it is asked of git as it is: g.resolve peels to a commit, and gave every approval a version of its own.
// Asked once a process, as configAt is: it is all of one approved commit.
const judgeVersion = (repo: Repo, cfg: Config, check: Check) => g.once(`judges\n${repo.dir}\n${cfg.sha}\n${check.name}`, async () => {
  const folder = check.path.includes('/') ? check.path.slice(0, check.path.lastIndexOf('/')) : ''
  const tree = (await g.run(repo.dir, ['rev-parse', '--verify', '-q', `${cfg.sha}:${folder}`], { ok: [1, 128] })).out.toString().trim()
  return `${tree || cfg.sha}:${check.image}:${cfg.setup}`
})
async function planChecked(repo: Repo, j: Job) {
  const cfg = await configAt(repo, j.code_sha)
  const check = cfg.checks.find(c => c.name === j.name)
  if (!check?.reuse) return false
  // a check of what a job left is no push to the default branch, whichever branch the job ran on (queueChecks' fromJob):
  // what it verifies is not kept as verified there, where a claim comes verified once more on a commit of its own
  const onDefault = !!j.branch && j.branch === (await defaultBranch(repo)) && !(await leftByJob(repo, j.sha))
  const recall = async (key: string) => await one<{ value: string; on_default: number }>('SELECT value, on_default FROM check_memory WHERE repo_id = ? AND check_name = ? AND key = ?', repo.id, j.name, key) as { value: string; on_default: number } | undefined
  const version = await judgeVersion(repo, cfg, check)
  // SS_CLAIM_SLICE (an experiment's switch, off unless set): the run is a part, of at most that many claims. What it
  // leaves alone: what the project's other running runs of the check verify now, and what this commit's earlier parts
  // were given (claimPlan). Both are read from those jobs' plans here, never in SQL: a plan is 100 KB and more.
  const limit = Number(process.env.SS_CLAIM_SLICE) || 0
  const plans = (rows: { opts: string }[]) => rows.flatMap(r => (JSON.parse(r.opts) as JobOpts).plan ?? [])
  const running = !limit ? [] : plans(await all<{ opts: string }>("SELECT opts FROM jobs WHERE repo_id = ? AND kind = 'check' AND name = ? AND state = 'RUNNING' AND id != ?", repo.id, j.name, j.id))
  const parts = !limit ? [] : plans(await all<{ opts: string }>(`SELECT opts FROM jobs WHERE repo_id = ? AND sha = ? AND kind = 'check' AND name = ? AND ${same('code_sha', '?')} AND verdict = 'pending'`, repo.id, j.sha, j.name, j.code_sha))
  const plan = await claimPlan(repo.dir, j.sha, { check: j.name, version, onDefault, audit: Number(process.env.SHUIMU_REUSE_AUDIT ?? 0.02), recall, any: process.env.SS_REUSE_ANY === '1',
    ...(limit ? { limit, seed: j.id, skip: new Set(running.flatMap(p => [...p.verify.own, ...p.verify.trusted])), tried: { own: new Set(parts.flatMap(p => p.verify.own)), trusted: new Set(parts.flatMap(p => p.verify.trusted)) } } : {}) }).catch(() => null)
  if (!plan || !fitsCommand(planArg(plan), cfg.setup)) return false
  await run('UPDATE jobs SET opts = ? WHERE id = ?', JSON.stringify({ ...optsOf(j), plan: { ...plan, onDefault } }), j.id)
  return true
}
// A plan goes to the check's script as one argument (--plan <json>), within the one string the runner hands bash with
// the project's setup before it (runner.ts: a ' is written '\''), and Linux takes no argument over 128 KiB
// (MAX_ARG_STRLEN): the runner could not start a check given a larger one, sent no end, and the site counted it lost and
// ran it again at every sweep. One that would not fit, with a kilobyte to spare, is no plan: the check verifies every
// claim, as before plans.
const planArg = (plan: Plan) => JSON.stringify({ own: plan.own, verify: plan.verify })
const fitsCommand = (arg: string, setup: string) => Buffer.byteLength(arg) + 3 * (arg.split("'").length - 1) + Buffer.byteLength(setup) <= 131_072 - 1_024
// What the site holds of a commit's claims, for whoever reads the project: each claim with the verdict kept for its
// content, the job that gave it and when, as the reusing check would take them for that commit (on the default branch
// only what was verified there, unless SS_REUSE_ANY), none verified again and none cut. Where it is not decided yet
// whether the commit's claims build on its own Task modules, a claim has a verdict only if both ways give the same.
type Claims = { sha: string; check: string; claims: { name: string; verdict: string | null; job: number | null; at: string | null }[]; judged: number; held: number; waiting: number }
// GET …/claims?ref= is polled while parts come in, and each answer walked the commit's claims and Task modules again:
// what its claims are keyed by follows from the commit, the check and the version of what judges alone, and is worked out
// once a process (claimPlan, given nothing kept); the verdicts kept for those keys are read each time.
export async function claimsAt(repo: Repo, ref?: string): Promise<Claims> {
  const head = await defaultBranch(repo)
  const sha = (ref ? await g.resolve(repo.dir, `refs/heads/${ref}`) : await defaultTip(repo)) ?? (ref && /^[0-9a-f]{7,64}$/.test(ref) ? await g.resolve(repo.dir, `${ref}^{commit}`) : null)
    ?? fail(404, `No branch or commit "${ref ?? head}" in ${repo.owner}/${repo.name}.`)
  const cfg = await configOf(repo)
  const check = cfg.checks.find(c => c.reuse) ?? fail(404, `${repo.owner}/${repo.name} has no check that keeps its claims' verdicts ("reuse": "claims" in scienceslack.json).`)
  const onDefault = !!head && (ref === head || sha === (await defaultTip(repo)))
  const version = await judgeVersion(repo, cfg, check), any = process.env.SS_REUSE_ANY === '1'
  const plan = await g.once(`claim keys\n${repo.dir}\n${sha}\n${check.name}\n${version}`, () =>
    claimPlan(repo.dir, sha, { check: check.name, version, onDefault: false, audit: 0, recall: () => undefined }).then(p => ({ names: p.names, ownKey: p.ownKey, keys: p.keys })))
  const recall = async (key: string) => await one<{ value: string; on_default: number; job_id: number | null; at: number }>('SELECT value, on_default, job_id, at FROM check_memory WHERE repo_id = ? AND check_name = ? AND key = ?', repo.id, check.name, key)
  // as claimPlan takes them: the way the commit's claims build, once it is decided (own Task modules, or the trusted
  // files), else both ways alike; a verdict on the default branch only if verified there (unless SS_REUSE_ANY)
  const decided = plan.ownKey ? (await recall(plan.ownKey))?.value : 'trusted'
  const [a, b] = decided === 'own' ? ['own', 'own'] as const : decided === 'trusted' ? ['trusted', 'trusted'] as const : ['own', 'trusted'] as const
  const known = async (key: string) => { const r = await recall(key); return r && (!onDefault || r.on_default || any) ? r : undefined }
  const claims = await Promise.all((await Promise.all(plan.names.map(async name => {
    // the promises are both truthy whatever they hold, so they are resolved before the two verdicts are compared
    const x = await known(plan.keys[a][name]), y = a === b ? x : await known(plan.keys[b][name])
    const from = x && y && x.value === y.value ? x : undefined
    return { name, verdict: from?.value ?? null, job: from?.job_id ?? null, at: from ? new Date(from.at).toISOString() : null }
  }))))
  const judged = claims.filter(c => c.verdict !== null)
  return { sha, check: check.name, claims, judged: judged.length, held: judged.filter(c => holds(c.verdict!)).length, waiting: claims.length - judged.length }
}
// A run of a check that ended with a verdict (passed, failed, or could not judge), of the jobs row `t`: not one cancelled,
// lost or stopped as its runner shut down, nor a part, whose commit it did not judge (queueChecks queues the check again,
// and the twin rule takes it for no verdict). A part ends COMPLETED with a summary that begins "Part: ", and its status
// says pending.
const JUDGED = (t = 'jobs') => `${t}.verdict IN ('success', 'failure', 'error')`
// A run of a check that stands for its commit under the rules it ran under: queued, running, or ended with a verdict
// that passed or failed (out of time too). carried() carries what the latest commit with one was given; lastQueued
// compares a commit with it. Of the jobs row `t`.
const STANDS = (t = 'jobs') => `(${t}.state IN ('PENDING', 'RUNNING') OR ${t}.verdict IN ('success', 'failure'))`
// What a reusing check verified is kept by the keys its plan gave, never by keys its job names (what ran cannot choose
// what it is remembered for), and only when it says what it is rather than how this machine fared (reuse.ts settled). A
// claim verified again to compare and found judged otherwise is forgotten and said. The commit's verdict is every claim:
// the ones judged before and the ones judged here.
async function keepVerdicts(repo: Repo, j: Job, plan: NonNullable<JobOpts['plan']>, file: string) {
  let out: { each?: Record<string, unknown>; own?: unknown; statement?: unknown }
  try {
    out = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  if (!out || typeof out !== 'object') return null // a metrics file that holds no object (null, a number) says nothing
  const own = typeof out.own === 'boolean' ? out.own : plan.own
  if (own === null) return null // an older claims.py, which does not say how it built
  const mode = own ? 'own' : 'trusted'
  const keep = async (key: string, value: string) => await run(`INSERT INTO check_memory (repo_id, check_name, key, value, job_id, on_default, at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (repo_id, check_name, key) DO UPDATE SET value = excluded.value, job_id = excluded.job_id, on_default = ${maxOf('check_memory.on_default', 'excluded.on_default')}, at = excluded.at`, repo.id, j.name, key, value, j.id, plan.onDefault ? 1 : 0, now())
  // whether the commit's claims build on its own modules, when statement.py said (2, could not tell, is not kept)
  if (plan.own === null && plan.ownKey && (out.statement === 0 || out.statement === 1)) await keep(plan.ownKey, own ? 'own' : 'trusted')
  const each: Record<string, string> = { ...plan.known[mode] }, notes: string[] = []
  for (const name of plan.verify[mode]) {
    const v = out.each?.[name]
    if (typeof v !== 'string') continue
    const before = plan.known[mode][name], key = plan.keys[mode][name]
    if (!settled(v)) { // how this machine fared: a verdict judged before stands
      if (before === undefined) each[name] = v
    } else if (before !== undefined && before !== v) {
      each[name] = v
      await run('DELETE FROM check_memory WHERE repo_id = ? AND check_name = ? AND key = ?', repo.id, j.name, key)
      notes.push(`${name}: judged before as "${before}", now as "${v}": forgotten, so it is verified again next time`)
      await event(repo, null, 'claim_verdict_changed', { job: j.id, name, before, after: v })
    } else {
      each[name] = v
      await keep(key, v)
    }
  }
  const reused = plan.names.filter(n => !plan.verify[mode].includes(n) && each[n] !== undefined)
  if (reused.length || notes.length) await appendLog(j, `\n${reused.length ? `Judged before, on this same content:\n${reused.map(n => `${n}: ${each[n]}`).join('\n')}\n` : ''}${notes.join('\n')}\n`)
  const held = plan.names.filter(n => each[n] !== undefined && holds(each[n])).length
  // a part says how far the commit has got: with what other runs kept since this one was planned
  if (plan.more) {
    const kept = async (n: string) => (r => (r && (!plan.onDefault || r.on_default || process.env.SS_REUSE_ANY === '1') ? r.value : undefined))(
      await one<{ value: string; on_default: number }>('SELECT value, on_default FROM check_memory WHERE repo_id = ? AND check_name = ? AND key = ?', repo.id, j.name, plan.keys[mode][n]))
    const sofar = (await Promise.all(plan.names.map(async n => each[n] ?? (await kept(n)) ?? []))).flat()
    return `Part: ${sofar.length} of ${plan.names.length} claims judged so far, ${sofar.filter(holds).length} held as written; the runs that follow verify the rest.`
  }
  // what this commit's earlier parts verified is its own, as in one run of them all: not judged before it
  const before = reused.filter(n => !plan.tried?.includes(n)).length
  return plan.names.length ? `${plan.names.length} claims, ${held} held as written${before ? ` (${before} judged before, on the same content)` : ''}` : 'no claims/<name>/CLAIM.md on this commit'
}
// A job's log is kept as the bytes that came, decoded once when read: a character split between two reports stays whole.
// `at`, when the machine gives it, is where the chunk starts in its own stream of the log (POST …/log?at=<byte>). The
// site keeps how far it holds that stream (log_next) and takes only what it does not have yet, so a chunk sent again after
// a lost reply is not written twice, and bytes it never got show as a line saying so, where they were. How far it holds
// goes back in the reply. Without `at` (a runner from before), the chunk is appended as it comes.
export async function appendLog(j: Job, data: Buffer | string, at?: number) {
  mkdirSync(jobFiles(j.id), { recursive: true })
  const file = join(jobFiles(j.id), 'log.txt')
  const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0
  let bytes = Buffer.from(data)
  let next: number | null = null
  await run('UPDATE jobs SET lease_until = ? WHERE id = ?', now() + LEASE_MS, j.id) // any report says its machine is there, a heartbeat too
  if (at != null) {
    const held = await (await one<{ log_next: number | null }>('SELECT log_next FROM jobs WHERE id = ?', j.id))?.log_next ?? 0
    if (at + bytes.length <= held) return held // all of it is here: sent again
    const fresh = bytes.subarray(Math.max(0, held - at))
    bytes = at > held ? Buffer.concat([Buffer.from(`[${at - held} bytes lost]\n`), fresh]) : fresh
    next = Math.max(held, at) + fresh.length
    await run('UPDATE jobs SET log_next = ? WHERE id = ?', next, j.id)
  }
  if (size < 1_000_000) appendFileSync(file, size + bytes.length > 1_000_000 ? Buffer.concat([bytes.subarray(0, 1_000_000 - size), Buffer.from('\n[log truncated at 1 MB]\n')]) : bytes)
  const text = bytes.toString()
  const p = progressIn(text.slice(0, text.lastIndexOf('\n') + 1)) // whole lines: a chunk may end inside one
  if (p) await run('UPDATE jobs SET progress = ? WHERE id = ?', JSON.stringify({ ...p, at: now() }), j.id)
  return next
}
// How far a job has got, from the last line of its log that says so: "progress: 42/100 LP steps", "progress: 42% …"
// or "progress: 0.42 …". A count without a total ("progress: 3 epochs") says how much, not how far (fraction null).
export type Progress = { done: number; total: number | null; fraction: number | null; note: string; at: number }
export function progressIn(text: string): Omit<Progress, 'at'> | null {
  text = text.replace(/\x1b\[[0-9;]*m/g, '')
  const m = [...text.matchAll(/^[ \t]*progress[:=]?[ \t]+(\d+(?:\.\d+)?)[ \t]*(%|\/[ \t]*(\d+(?:\.\d+)?))?[ \t]*(.*)$/gim)].at(-1)
  const lake = [...text.matchAll(/^.*?\[(\d+)\/(\d+)\][ \t]+((?:Built|Building|Replayed|Running)\b.*)$/gm)].at(-1)
  if (lake && (!m || lake.index! > m.index!)) {
    const done = Number(lake[1]), total = Number(lake[2])
    return { done, total, fraction: total ? Math.min(done / total, 1) : null, note: lake[3].trim().slice(0, 120) }
  }
  if (!m) return null
  const done = Number(m[1])
  const total = m[3] ? Number(m[3]) : m[2] === '%' ? 100 : null
  const fraction = total ? Math.min(done / total, 1) : m[1].includes('.') && done <= 1 && !m[2] ? done : null
  return { done, total, fraction, note: m[4].trim().slice(0, 120) }
}
export const progressOf = (j: Pick<Job, 'progress'>): Progress | null => (j.progress ? JSON.parse(j.progress) as Progress : null)
// What a running job has brought back so far (its checkpoints), before they become its result commit.
export const outputsSoFar = (j: Job) => (j.state === 'RUNNING' ? jobOutputs(j) : [])
export function outputSoFar(j: Job, path: string) {
  const file = j.state === 'RUNNING' && cleanPath(path)
  const full = file ? join(jobFiles(j.id), 'outputs', file) : ''
  return full && existsSync(full) ? readFileSync(full) : undefined
}
// A table's log waits until it is over: its room writes there who ran out of time and what an act it ignored held.
export const jobLog = (j: Job) => (!(j.kind === 'room' && ACTIVE.includes(j.state)) && existsSync(join(jobFiles(j.id), 'log.txt')) ? readFileSync(join(jobFiles(j.id), 'log.txt'), 'utf8') : '')
// A job's log from a byte on, and the byte to ask from next: whole lines while it runs, so a character split between two
// reports stays whole, and the rest once it has ended. A reader that keeps `next` reads every byte once: the job page's
// terminal, and anyone attached by the job's number (GET …/jobs/<id>/log?from=, sattach).
export function logFrom(j: Job, from: number) {
  const file = join(jobFiles(j.id), 'log.txt')
  const size = j.kind === 'room' && ACTIVE.includes(j.state) ? 0 : (statSync(file, { throwIfNoEntry: false })?.size ?? 0)
  const start = Math.max(0, Math.min(Math.floor(from) || 0, size))
  if (start === size) return { text: '', next: size }
  const fd = openSync(file, 'r')
  const bytes = Buffer.alloc(size - start)
  try { readSync(fd, bytes, 0, bytes.length, start) } finally { closeSync(fd) }
  const end = ACTIVE.includes(j.state) ? bytes.lastIndexOf(10) + 1 : bytes.length
  return { text: bytes.subarray(0, end).toString(), next: start + end }
}
// How long a job's log is now.
export const logSize = (j: Job) => logFrom(j, Infinity).next
// Who has a job's log open now, by the page or attached by its number: seen in the last 20 seconds. Kept in memory only,
// so it says who is there, never who was. `key` tells two visitors apart without naming them.
export const watcherKey = (u: User | null | undefined, address: string) => (u ? `u:${u.name}` : `a:${address}`)
const watchers = new Map<number, Map<string, { name: string | null; agent: boolean; at: number }>>()
export function watching(j: Pick<Job, 'id'>, key?: string, who?: Pick<User, 'name' | 'kind'> | null) {
  const m = watchers.get(j.id) ?? new Map()
  if (key) m.set(key, { name: who?.name ?? null, agent: who?.kind === 'agent', at: now() }), watchers.set(j.id, m)
  for (const [k, w] of m) if (now() - w.at > 20_000) m.delete(k)
  if (!m.size) watchers.delete(j.id)
  return [...m].map(([key, w]) => ({ key, ...w }))
}
// What a batch job leaves in its submit directory, kept until it finishes and becomes the result commit.
const MAX_FILE = 5_000_000
const MAX_ALL = 20_000_000
const saved = new Map<number, number>() // bytes each running job has brought back, counted from disk on first sight
// An upload its declared length already refuses, before its body is read: a job writing 130,000 files sent 132,363
// refused ones in an hour, and the site read each into memory first (tcsx-g3, 11-11). saveOutput still decides.
export function outputFits(j: Job, path: string, length: number) {
  const file = cleanPath(path)
  if (!file || !(length > 0)) return
  if (length > MAX_FILE) fail(413, `${file} is over 5 MB; keep big outputs out of git.`)
  const total = saved.get(j.id)
  const replaced = total == null ? 0 : statSync(join(jobFiles(j.id), 'outputs', file), { throwIfNoEntry: false })?.size ?? 0
  if (total != null && total - replaced + length > MAX_ALL) fail(413, 'A job brings back at most 20 MB.')
}
export async function saveOutput(j: Job, path: string, data: Buffer) {
  const file = (!/[\0-\x1f]/.test(path) && cleanPath(path)) || fail(422, `"${path}" is not a valid path.`)
  if (data.length > MAX_FILE) fail(413, `${file} is over 5 MB; keep big outputs out of git.`)
  const target = join(jobFiles(j.id), 'outputs', file)
  const replaced = statSync(target, { throwIfNoEntry: false })?.size ?? 0 // a file sent again counts once
  const total = (saved.get(j.id) ?? jobOutputs(j).reduce((n, f) => n + f.size, 0)) - replaced + data.length
  if (total > MAX_ALL) fail(413, 'A job brings back at most 20 MB.')
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
  saved.set(j.id, total)
  await run('UPDATE jobs SET lease_until = ? WHERE id = ?', now() + LEASE_MS, j.id) // a long upload is the job alive too
}
// What a check's file holds: its score, if it has one, and the file as written (up to 64 KB, for values finer than a float).
function measured(file: string) {
  try {
    const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const score = text ? scoreOf(JSON.parse(text)) : null
    return score ? { score, raw: text.slice(0, 65_536) } : null
  } catch {
    return null
  }
}
// What a job left when it ended, a path a line: a file a checkpoint brought back and the job then removed is no part of
// its result.
export function keepOutputs(j: Job, paths: string[]) {
  const left = new Set(paths.map(cleanPath))
  for (const f of jobOutputs(j)) if (!left.has(f.path)) rmSync(join(jobFiles(j.id), 'outputs', f.path))
  saved.delete(j.id) // counted again from disk
}
function jobOutputs(j: Job) {
  const root = join(jobFiles(j.id), 'outputs')
  if (!existsSync(root)) return []
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
    .map(e => { const full = join(e.parentPath, e.name); return { path: full.slice(root.length + 1), size: statSync(full).size } })
    .sort((a, b) => a.path.localeCompare(b.path))
}
// What its runner says beside a job's end, which nothing the job printed can say: fault, what kept the job from running
// there (runner.ts: it could not set the job up, or Docker could not start its container); halted, whether the runner
// stopped it as it shut down, a reading too; and of a reading, cause 'unreached' when its call did not reach the model
// (no connection, one that broke off, no answer in time, a 429 or 5xx), and demo when the demo reader read it, which
// reads nothing. A runner from before these fields (11-17) says no halted with an end: it is read by its words (WORDS).
type Said = { fault?: string; halted?: boolean; cause?: string; demo?: boolean }
// What a reading says of itself beside its decision (runner.ts maintain), kept with the job for its page and for whoever
// counts what readings cost: the calls it made and the tokens they took, as the model counted them; and where it
// looked further, each step (a file read, a search, a command run: whose code, what came back), what the first reading
// had decided (single) and what the look decided (looked). `decision` is the one the site acts on: the look's where its
// reviewer has it decide, the first reading's where the look only advises (the look is then said in a comment).
export type Step = { tool: string; what: string; ok: boolean; ms: number; out: string }
type Told = { decision?: string; docs?: string; summary?: string; comment?: string }
// failed: why a look that started gave no decision (the first reading's then stands, where it only advises)
type Count = { calls: number; input: number; output: number }
export type ReadingRecord = { usage?: Count & { models?: Record<string, Count> }; steps?: Step[]; single?: Told; looked?: Told; mode?: string; failed?: string }
// what the site keeps of them: counts are numbers, words are cut, and no more than a look's budget of steps
const toldOf = (v: unknown): Told | undefined => {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>, s = (x: unknown, n: number) => (typeof x === 'string' ? x.slice(0, n) : undefined)
  return { decision: s(o.decision, 20), docs: s(o.docs, 8), summary: s(o.summary, 200), comment: s(o.comment, 2000) }
}
export function readingSaid(b: Record<string, unknown>): ReadingRecord {
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x) : 0)
  const u = b.usage && typeof b.usage === 'object' ? (b.usage as Record<string, unknown>) : null
  const steps = Array.isArray(b.steps) ? b.steps.slice(0, 40).flatMap(x => {
    if (!x || typeof x !== 'object') return []
    const o = x as Record<string, unknown>
    return [{ tool: String(o.tool ?? '').replace(/[^a-z]/g, '').slice(0, 12), what: String(o.what ?? '').slice(0, 300), ok: o.ok === true, ms: n(o.ms), out: String(o.out ?? '').slice(0, 600) }]
  }) : undefined
  // what each model was asked, where a reading asked more than one (a look's, a fallback's): four names at most
  const count = (o: Record<string, unknown>) => ({ calls: n(o.calls), input: n(o.input), output: n(o.output) })
  const models = u?.models && typeof u.models === 'object' ? Object.fromEntries(Object.entries(u.models as Record<string, unknown>).slice(0, 4).flatMap(([name, c]) => {
    const key = name.replace(/[^\w.:/-]/g, '').slice(0, 60)
    return key && c && typeof c === 'object' ? [[key, count(c as Record<string, unknown>)]] : []
  })) : {}
  return { ...(u ? { usage: { ...count(u), ...(Object.keys(models).length ? { models } : {}) } } : {}), ...(steps?.length ? { steps } : {}),
    ...(toldOf(b.single) ? { single: toldOf(b.single) } : {}), ...(toldOf(b.looked) ? { looked: toldOf(b.looked) } : {}), ...(b.mode === 'advise' || b.mode === 'decide' ? { mode: b.mode } : {}),
    ...(typeof b.failed === 'string' && b.failed ? { failed: b.failed.slice(0, 300) } : {}) }
}
// What an author is told when a reading had no room to answer, in words they can act on; what the runner says of its
// limits follows, for whoever runs it.
export const TOO_LONG = 'Too long for the maintainer to read in one go: split the pull request, or keep generated files and logs out of it.'
// How a job ended, as its runner says it (POST …/finish): its exit code, whether its time ran out, its last line, and for
// a reading what it decided (decision) or answered (answer, a reading the site words itself).
type CheckFinish = { state: JobState; exitCode: number; summary: string; said: Said; claimSummary?: string; tries?: number; error?: string }
const TRIES = 3
// What a runner says, as JSON for a column PostgreSQL reads as jsonb (opts, check_finish). Words cut by length can end
// in the middle of a character outside the BMP (𝓝 in a Lean proof is two code units): half a pair, which JSON.stringify
// writes as \ud835 and PostgreSQL refuses, so the reading that said it could not end (seen on production, a look's
// `failed` cut at 300). The half becomes U+FFFD, as it does in a column of text.
const jsonb = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'string' ? x.toWellFormed() : x))
type End = { exitCode: number; timedOut: boolean; summary: string; decision?: Decision; answer?: Record<string, unknown>; model?: string; reading?: ReadingRecord } & Said
export async function finishJob(repo: Repo, j: Job, { exitCode, timedOut, summary, decision, answer, model, reading, ...said }: End) {
  // An end is taken once: the job's token stops working as it is taken, so the end said again (the runner says it again
  // when no answer comes within 30 seconds) acts on nothing. A bookkeeping reading acts before the job ends, and two of
  // its ends at once applied its answer twice: the news twice, say.
  const state = timedOut ? 'TIMEOUT' : exitCode === 0 ? 'COMPLETED' : 'FAILED'
  // Taking the runner's token and remembering its check result are one write.
  // A later sweep must resume this finish even if the verdict was already posted.
  const finish: CheckFinish | null = j.kind === 'check' ? { state, exitCode, summary, said } : null
  if (!await (await run("UPDATE jobs SET token_hash = NULL, check_finish = ?, lease_until = ? WHERE id = ? AND state = 'RUNNING' AND token_hash IS NOT NULL", finish && jsonb(finish), now() + LEASE_MS, j.id)).changes) return
  // a bookkeeping reading: the site does what the answer says within what it allows, and the job says what was done
  if (j.kind === 'review' && optsOf(j).subject === KEEP && exitCode === 0 && !timedOut)
    summary = `${summary.trim()} — ${await actOnKeep(repo, { id: j.id, sha: optsOf(j).read ?? j.sha }, answer).catch(e => `could not be applied: ${(e as Error).message}`)}`.slice(0, 600)
  // which model read, as its runner says it: a verdict by reading names it
  const read = j.kind === 'review' && model ? model.replace(/[^\w.:/-]/g, '').slice(0, 60) : ''
  if (read) await run(`UPDATE jobs SET opts = ${jsonSet('opts', 'model', '?')} WHERE id = ?`, read, j.id)
  if (j.kind === 'review' && reading && Object.keys(reading).length) await run(`UPDATE jobs SET opts = ${jsonMerge('opts', '?')} WHERE id = ?`, jsonb(reading), j.id)
  // a pull request's author is told what they can do about it, where the change was more than the reading was shown;
  // what the runner says of its limits follows
  const seen = optsOf(j).seen
  if (j.kind === 'review' && said.cause === 'tokens' && seen && seen.shown < seen.total && j.issue && (await issueByNumber(repo, j.issue))?.head) summary = `error: ${TOO_LONG} (${summary.replace(/^error: /, '').trim()})`
  await endJob(repo, j, state, exitCode, summary, said)
  const subject = j.kind === 'review' && j.issue ? await issueByNumber(repo, j.issue) : undefined
  if (subject?.state === 'open') await (subject.head ? (await actOnPull(repo, { ...j, summary: trimmed(summary) }, subject, decision, read, reading)) : (await actOnIssue(repo, subject, decision)))
}
// A finished batch job's files become a commit on refs/jobs/<id>, on top of the commit it ran at; a finished check
// becomes a status on the commit it read. Finishing is not passing, and neither is adoption: those are the status and
// the pull request.
const ending = new Set<number>()
// WORDS: what a runner from before its fields (11-17) says only in words (runner.ts), read here alone, of an end that
// says no halted, and once of the rows from before (reading-reasons): Slurm's words on a job it stopped as it shut down
// (SHUTDOWN), how it begins its summary of one it could not set up (UNSET), and of a reading, its words when it stopped
// under it (STOPPED), a call that did not reach the model (UNREACHED: what the two gateways answered on 11-15, a 429 or
// 5xx that brought no message of its own, no answer in time, a connection that failed or broke off; a 5xx that brings
// another message is not told from a 4xx) and the demo reader's (DEMO). What endJob takes of them is the row's reason,
// which SQL reads, never the summary: Shutdown (HALTED, of the jobs row `t`), Unreached, Demo; a part's is Part.
const SHUTDOWN = 'DUE TO NODE SHUTDOWN'
const UNSET = 'The runner could not set the job up'
const STOPPED = 'error: The maintainer could not decide: the runner stopped before the model answered'
export const UNREACHED = /^error: The maintainer could not decide: (Upstream service temporarily unavailable|all backends failed: backend returned status (429|5\d\d)|the model answered (429|5\d\d)\b|the model did not answer within \d+ seconds|(fetch failed|terminated)$)/
const DEMO = /^keep: Demo reader/
const HALTED = (t = 'jobs') => `${same(`${t}.reason`, "'Shutdown'")}`
const readingWords = (summary: string) => (summary === STOPPED ? 'Shutdown' : UNREACHED.test(summary) ? 'Unreached' : DEMO.test(summary) ? 'Demo' : null)
// Once (11-17): the readings from before are marked by their words, as a reading's runner says it now.
await once('reading-reasons', async () => {
  for (const r of await all<{ id: number; summary: string }>("SELECT id, summary FROM jobs WHERE kind = 'review' AND reason IS NULL AND state IN ('FAILED', 'COMPLETED')")) {
    const reason = readingWords(r.summary)
    if (reason) await run('UPDATE jobs SET reason = ? WHERE id = ?', reason, r.id)
  }
})
async function endJob(repo: Repo, j: Job, state: JobState, exitCode: number | null, summary: string, said: Said = {}) {
  // A job ends once: a finish that crosses a sweep (or a second finish) finds it ending, or ended, and does nothing.
  if (ending.has(j.id) || FINISHED.includes((await jobById(repo, j.id))?.state ?? 'COMPLETED')) return
  const runs = j.kind === 'check' || j.kind === 'batch', told = said.halted !== undefined
  // Its runner had no image for it: nothing ran and nothing is lost, so it is no end. It waits for a runner that has
  // the image, its log says which one did not, and that runner is given none like it for a while (lacksImage). The
  // runner is noted first: back in the queue before that, the job could go to it again. One that has waited a day
  // ends as the fault below, since by then no runner of the project's has the image.
  const image = runs && j.runner_id != null ? lackedImage(said.fault) : undefined
  if (image && now() - j.created_at < IMAGE_WAIT()) {
    await lacksImage(j.runner_id!, j)
    await appendLog(j, `Runner ${j.runner ?? j.runner_id} does not have the image ${image} and could not pull it: the job waits for a runner that has it.\n`)
    return void await run("UPDATE jobs SET state = 'PENDING', reason = 'Image', runner_id = NULL, token_hash = NULL, started_at = NULL, lease_until = NULL, check_finish = NULL, log_next = NULL WHERE id = ? AND state = 'RUNNING'", j.id)
  }
  // A job its runner says never ran there (fault) is lost as one whose machine was lost is: a check, which could not
  // judge and keeps no score, queued again (tcsx-g3, 11-11: 697 checks whose files would not come were left as error
  // verdicts that nothing ran again), a batch job requeued once. Only its runner says so, never a line of its log: the
  // log is the job's output, the candidate's too, and a candidate that printed "No space left on device" turned its own
  // failure into a fault, run again at every sweep (and "handles ENOSPC gracefully" did as much to a pass). A full disk
  // that only the job's own output shows (TCSExam smoke, 11-07: a full /tmp left three instances unsolved) is judged as
  // the job ended. A runner from before 11-17 says one it could not set up in its words alone (UNSET): such a job
  // printed nothing, and a program whose own last line says so failed as it ran.
  if (said.fault && runs && state !== 'NODE_FAIL') {
    state = 'NODE_FAIL'
    if (j.kind === 'check') summary = `Environment fault, not scored: ${said.fault.trim()}`
  } else if (!told && runs && state === 'FAILED' && summary.startsWith(UNSET) && !jobLog(j)) state = 'NODE_FAIL'
  // A job its runner stopped as it shut down did not end by itself, whatever the script it interrupted went on to
  // exit with: a verify whose scorer was killed printed "score none" and exited 0, and three such runs stood as passes
  // with no score, which 24 more commits with the same Task files were then settled from (tcsx-f1, 11-15). Its runner
  // says so beside the end (halted), and nothing the job printed does: one whose own last line was the runner's words
  // was taken for a run so stopped, never judged, and run again at every sweep. A runner from before the field is read
  // by those words, as before, but for a commit's check twice at most: a third such end stands as the failure it
  // reads as (an error, given up), so that nothing runs again at every sweep and no stop is taken for a pass. A reading
  // so stopped, or whose call did not reach the model, read nothing: it is marked so (readAgain), as is the demo
  // reader's (tasks.ts byDemo).
  const reading = j.kind !== 'review' ? null : !told ? readingWords(summary) : said.halted ? 'Shutdown' : said.cause === 'unreached' ? 'Unreached' : said.cause === 'tokens' ? 'Tokens' : said.demo ? 'Demo' : null
  const words = !told && runs && summary.includes(SHUTDOWN)
  // the check's earlier runs on this commit: those its runner stopped as it shut down, and those lost either way
  const prior = j.kind !== 'check' ? { halted: 0, lost: 0 } : (await one<{ halted: number; lost: number }>(`SELECT COUNT(*) FILTER (WHERE ${HALTED()}) AS halted,
    COUNT(*) FILTER (WHERE state IN ('NODE_FAIL', 'FAILED') AND verdict IS NULL) AS lost FROM jobs WHERE repo_id = ? AND kind = 'check' AND sha = ? AND name = ? AND id != ?`, repo.id, j.sha, j.name, j.id))!
  const halted = j.kind === 'review' ? reading === 'Shutdown' : runs && (said.halted ?? (words && prior.halted < 2))
  if (runs && state === 'COMPLETED' && (halted || words)) state = 'FAILED'
  // its machine lost it, or its runner stopped it as it shut down: it failed for the machine, not for what it ran
  const lost = state === 'NODE_FAIL' || (state === 'FAILED' && halted)
  // a check so lost is queued again, twice at most (else a commit of the default branch stays unchecked until the next
  // push there; TCSExam acceptance and smoke runs, 11-08: runner restarts), and posts no verdict meanwhile: its error,
  // which the run to come replaces, woke whoever waited for the route's verdict
  const retry = lost && j.kind === 'check' && !!j.branch && prior.lost < 2
  ending.add(j.id)
  try {
    // a batch job so lost runs again, and its end says as which job, so its author waits for that one: said whole within
    // the 200 characters its event keeps, which watchers follow (a long reason it could not be set up cut it off)
    const again = lost && j.kind === 'batch' ? await transaction(async () => requeue(repo, j, state)) : null
    const pointer = ` Requeued as job ${again}.`
    await endOnce(repo, j, state, exitCode, again ? `${trimmed(summary, 200 - pointer.length)}${pointer}` : summary, { requeued: retry, reason: lost && halted ? 'Shutdown' : reading, requeuedAs: again })
  } finally {
    ending.delete(j.id)
  }
  // that check alone, and as it was queued, so one of what a job left is not taken for a push to its branch
  if (retry) await retryLostCheck(repo, j)
}

// The terminal update schedules the retry durably. A restart between those two
// operations leaves it eligible; an existing successor already discharged it.
async function retryLostCheck(repo: Repo, j: Job) {
  // a replacement that could not be queued for an hour is given up: the commit is checked again on its next push
  if (j.finished_at && now() - j.finished_at > 60 * 60_000) {
    await run('UPDATE jobs SET retry_due = NULL WHERE id = ?', j.id)
    return console.error(`Gave up queueing a replacement for lost check ${j.id}.`)
  }
  if (!await (await run('UPDATE jobs SET retry_due = ? WHERE id = ? AND retry_due <= ?', now() + LEASE_MS, j.id, now())).changes) return
  try {
    const next = await one(`SELECT 1 FROM jobs WHERE id > ? AND repo_id = ? AND kind = 'check' AND sha = ? AND name = ? AND ${same('code_sha', '?')}`, j.id, repo.id, j.sha, j.name, j.code_sha)
    if (!next && optsOf(j).trial) {
      const pr = await one<{ number: number }>("SELECT number FROM issues WHERE repo_id = ? AND head = ? AND state = 'open'", repo.id, j.branch)
      if (pr) await queueTrial(repo, (await issueByNumber(repo, pr.number))!)
    } else if (!next) await queueChecks(repo, (await userById(j.user_id))!, j.branch!, j.sha, { fromJob: await leftByJob(repo, j.sha), only: j.name })
    await run('UPDATE jobs SET retry_due = NULL WHERE id = ?', j.id)
  } catch (err) {
    console.error(`Could not queue a replacement for lost check ${j.id}; will retry: ${(err as Error).message}`)
  }
}
// A lost batch job is submitted again once, as it was: the same commit, script and options, its author's, and not held
// again (TCSExam smoke, 11-07: the harness's crash took a job 21 minutes into its hour and a half, and nothing ran it
// again). The copy says which job it is a copy of and is not copied itself. A job run here is not, since none of the
// project's runners would run it as it ran, nor one whose author's account is suspended; a cancelled one never gets here.
async function requeue(repo: Repo, j: Job, state: JobState) {
  const o = optsOf(j)
  const u = await userById(j.user_id)
  const copy = await one<{ id: number }>(`SELECT id FROM jobs WHERE repo_id = ? AND ${jsonNumber('opts', 'requeued_from')} = ?`, repo.id, j.id)
  if (copy) return copy.id
  if (j.host || o.requeued_from || !u || u.suspended) return null
  const id = await insertJob(repo, u, { kind: 'batch', name: j.name, branch: j.branch!, sha: j.sha, cwd: j.cwd, file: j.file, script: j.script, opts: { ...o, requeued_from: j.id }, reason: 'Priority' })
  await run('UPDATE jobs SET summary = ? WHERE id = ?', `Requeued from job ${j.id}, which ended ${state}.`, id)
  return id
}
// reason: the mark a run so stopped keeps (HALTED), or a reading's (endJob); a part's (Part) is endOnce's own. The job's
// end says them, and as which job a batch job runs again (requeuedAs), so that whoever follows the event finds them
// there: a stop or a copy is no end to wake for.
async function endOnce(repo: Repo, j: Job, state: JobState, exitCode: number | null, summary: string, { requeued = false, reason = null, requeuedAs = null }: { requeued?: boolean; reason?: string | null; requeuedAs?: number | null } = {}) {
  // The job's token stops working first; it shows as finished only once its result commit is there.
  await run('UPDATE jobs SET token_hash = NULL WHERE id = ?', j.id)
  saved.delete(j.id)
  let result: string | null = null
  let part = false // a reusing check that verified some of its commit's claims, with more for the runs that follow (Part)
  const files = j.kind === 'batch' || j.kind === 'room' ? jobOutputs(j) : []
  if (j.kind === 'batch' || j.kind === 'room') result = await g.resolve(repo.dir, jobRef(j))
  if (!result && files.length) {
    const root = join(jobFiles(j.id), 'outputs')
    const tree = await g.treeWithFiles(repo.dir, j.sha, files.map(f => ({ path: j.cwd ? `${j.cwd}/${f.path}` : f.path, from: join(root, f.path) })))
    result = await g.commitTree(repo.dir, tree, [j.sha], `Job ${j.id} (${j.name}): ${state}${exitCode != null ? `, exit ${exitCode}` : ''}\n\n${summary.trim()}\n`, signature((await userById(j.user_id))!), signature(await bot()))
    await g.updateRef(repo.dir, jobRef(j), result, g.ZERO)
  }
  if (result) rmSync(join(jobFiles(j.id), 'outputs'), { recursive: true, force: true })
  // A check's verdict, and the score it measured, are written before the job shows as finished, so whoever sees a
  // check job finished finds them; a lost check queued again (requeued) has none: the run to come gives it.
  if (j.kind === 'check') {
    // posted as the runner's owner, while they still maintain the project (as when the check was leased)
    const runner = j.runner_id ? await runnerById(j.runner_id) : undefined
    const poster = optsOf(j).trial ? await bot() : runner && (await trusts(repo, runner)) ? await userById(runner.owner_id) : undefined
    const verdict = checkVerdict(state, exitCode)
    // what a reusing check verified is remembered only from a run whose verdict is posted, as a content key is (below)
    const plan = optsOf(j).plan, metricsFile = (await configAt(repo, j.code_sha)).checks.find(c => c.name === j.name)?.metrics
    if (plan && poster && state === 'COMPLETED' && metricsFile) {
      summary = await transaction(async () => {
        const saved = await one<{ summary: string | null }>("SELECT json_extract(check_finish, '$.claimSummary') AS summary FROM jobs WHERE id = ?", j.id)
        if (saved?.summary != null) return saved.summary
        const judged = await keepVerdicts(repo, j, plan, join(jobFiles(j.id), 'outputs', metricsFile)) ?? summary
        await run(`UPDATE jobs SET check_finish = ${jsonSet('check_finish', 'claimSummary', '?')} WHERE id = ?`, judged, j.id)
        return judged
      })
    }
    // a part is one whatever came of it: the mark is what queues the next, and what it was given is not given again
    part = !!plan?.more && state === 'COMPLETED'
    if (part && !summary.startsWith('Part: ')) summary = `Part: its verdicts were not kept (${summary.trim().slice(0, 160)}); the runs that follow verify the rest.`
    if (poster && !requeued) {
      // the score first, so whoever sees the check pass finds it
      // The measurement is kept whatever holds the commit: a check of what a job left reads a commit on refs/jobs/<id>,
      // which no branch may hold yet, or ever. Which branch it counts for follows the branches (results.ts); keeping it
      // only once its route held it lost it for good, since the same commit is not checked twice.
      const m = verdict === 'success' && metricsFile && !part ? measured(join(jobFiles(j.id), 'outputs', metricsFile)) : null
      const onRoute = !!j.branch && (await g.isAncestor(repo.dir, j.sha, `refs/heads/${j.branch}`).catch(() => false))
      // The evidence ref keeps a checked commit alive for the star map, never the job's own record: a failed ref write
      // must not skip the verdict and the terminal state that follow it.
      if (m && !await one('SELECT 1 FROM results WHERE repo_id = ? AND job_id = ?', repo.id, j.id)) {
        await keepResult(repo, { sha: j.sha, branch: j.branch, onRoute, raw: m.raw, context: j.name, score: m.score, job: j.id, config: j.code_sha, user: poster })
      }
      // a part's status is pending: the commit has no verdict of this check yet, and it says where each claim's is
      const each = ` Each claim: GET /api/repos/${repo.owner}/${repo.name}/claims?ref=${j.sha}`
      if (!await one('SELECT 1 FROM statuses WHERE repo_id = ? AND run_id = ?', repo.id, j.id)) await recordStatus(poster, repo, j.sha, { state: part ? 'pending' : verdict, context: j.name, description: part && summary.trim().length + each.length <= 300 ? summary.trim() + each : trimmed(summary), url: `/${repo.owner}/${repo.name}/jobs/${j.id}`, runId: j.id })
    }
    // a run whose verdict was not posted (its runner's owner no longer maintains the project) is no run to carry a
    // verdict over from: it keeps no content key, so the same files are judged again by a runner the project trusts
    else if (!poster) await run('UPDATE jobs SET content_key = NULL WHERE id = ?', j.id)
  }
  if (part) reason = 'Part'
  const finished = await transaction(async () => {
    if (!await (await run("UPDATE jobs SET state = ?, exit_code = ?, summary = ?, result_sha = ?, finished_at = ?, reason = ?, lease_until = NULL, check_finish = NULL, retry_due = ? WHERE id = ? AND state = 'RUNNING'", state, exitCode, trimmed(summary), result, now(), reason, requeued ? now() : null, j.id)).changes) return false
    await event(repo, null, 'job_finished', { job: j.id, name: j.name, branch: j.branch, sha: j.sha, state, kind: j.kind, summary: trimmed(summary, 200), ...(reason ? { reason } : {}), ...(requeuedAs ? { requeued_as: requeuedAs } : {}) })
    return true
  })
  if (!finished) return
  if (j.kind === 'check') rmSync(join(jobFiles(j.id), 'outputs'), { recursive: true, force: true })
  // what waited for this run under rules approved since it was queued, the check the same in them (heldOver)
  if (j.kind === 'check') await settleAwaiting(repo, j)
  // What a job left is judged like a push, however the job ended: a result worth having shows in its checks even when
  // nobody brings it onto the route (a job killed at its limit can leave one).
  if (result && j.branch && j.kind === 'batch') await queueChecks(repo, (await userById(j.user_id))!, j.branch, result, { fromJob: true })

  // The next part, once this one's row says what it was: while the commit is still what its route holds at its head,
  // and on what a job left or a commit of the default branch, each of which is checked whatever came after it (a route
  // that moved on has a newer commit to verify, and supersede drops what waits for this one; the default branch moved on
  // by a merge left its commit's parts pending for good: tcsx-f1, 2,214 commits). It ran on this commit, so it runs on
  // it again, whatever its paths would say now.
  if (part && j.branch) {
    const left = await leftByJob(repo, j.sha)
    if (left || j.branch === (await defaultBranch(repo)) || (await g.resolve(repo.dir, `refs/heads/${j.branch}`)) === j.sha)
      await queueChecks(repo, (await userById(j.user_id))!, j.branch, j.sha, { fromJob: left, only: j.name, again: true })
  }
}

// ---- what squeue, sacct and sbatch print ----------------------------------------------------------------

export const ST: Record<JobState, string> = { PENDING: 'PD', RUNNING: 'R', COMPLETED: 'CD', FAILED: 'F', TIMEOUT: 'TO', CANCELLED: 'CA', NODE_FAIL: 'NF' }
export const FINISHED: JobState[] = ['COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED', 'NODE_FAIL']
export const elapsed = (j: Job) => (j.started_at ? Math.round(((j.finished_at ?? now()) - j.started_at) / 1000) : 0)
// The checks on what a job left, as sacct prints them after its fetch command.
const resultChecks = async (repo: Repo, j: Job) => {
  const checks = j.result_sha ? (await statusesFor(repo, j.result_sha)) : []
  return (await checks).length ? `\n  checked: ${checksText((await checks))}` : ''
}
export const sbatchText = (j: Job, waitsForArgs = false, noTaker = false) =>
  `Submitted batch job ${j.id}\n${isHeld(j) ? `Job ${j.id} is held until a maintainer of the project releases it (JobHeldAdmin): the project's rules have jobs from outside it wait for one. Meanwhile, sbatch --here runs it on your own machine.\n` : ''}${waitsForArgs ? `Job ${j.id} waits for a runner that passes a script its arguments: none of this project's runners says it does (one started from an older runner.ts would run the script without them). It runs once one started from the site's current runner.ts takes it; sbatch --here runs it on your own machine.\n` : ''}${noTaker ? `Job ${j.id} waits for a runner: none of this project's runners takes batch jobs now (they judge pushes only, or none is attached). sbatch --here runs it on your own machine.\n` : ''}`
// Whether none of the project's runners takes batch jobs, for sbatch to say so: a runner that only judges (--batch 0),
// or none at all (11-20: the job was submitted and never started, and nothing said why).
export const waitsForBatch = async (repo: Repo, j: Job) => !j.host && !(await runnersAttached(repo)).some(rn => rn.registered_at === null || infoOf(rn).batch !== 0)
// A job with arguments goes only to a runner that passes them: whether none of its project's runners does, for sbatch
// to say so. One attached and yet to register is taken for a current one.
export const waitsForArgs = async (repo: Repo, j: Job) =>
  !!optsOf(j).script_args?.length && !j.host && !(await runnersAttached(repo)).some(rn => rn.registered_at === null || infoOf(rn).args)
export function squeueText(jobs: Job[], header = true) {
  const head = `${'JOBID'.padStart(8)} ${'PARTITION'.padStart(9)} ${'NAME'.padStart(16)} ${'USER'.padStart(14)} ST ${'TIME'.padStart(10)} ${'NODES'.padStart(6)} NODELIST(REASON)`
  const rows = jobs.map(j => {
    const o = optsOf(j)
    const where = j.state === 'RUNNING' ? (j.runner ?? '') : `(${j.reason ?? 'None'})`
    return `${String(j.id).padStart(8)} ${o.partition.slice(0, 9).padStart(9)} ${j.name.slice(0, 16).padStart(16)} ${j.user.slice(0, 14).padStart(14)} ${ST[j.state].padStart(2)} ${clock(elapsed(j)).padStart(10)} ${'1'.padStart(6)} ${where}`
  })
  return `${[...(header ? [head] : []), ...rows].join('\n')}\n`
}
export async function sacctText(repo: Repo, jobs: Job[]) {
  const cols = [['JobID', 12], ['JobName', 22], ['Partition', 9], ['State', 10], ['ExitCode', 8], ['Elapsed', 10], ['NodeList', 15]] as const
  const line = (vals: string[]) => vals.map((v, i) => (i < 2 || i === 6 ? v.slice(0, cols[i][1]).padEnd(cols[i][1]) : v.slice(0, cols[i][1]).padStart(cols[i][1]))).join(' ').trimEnd()
  const rows = jobs.map(j => line([String(j.id), j.name, optsOf(j).partition, j.state, j.exit_code == null ? '' : `${j.exit_code}:0`, clock(elapsed(j), true), j.runner ?? 'None assigned']))
  const results = await Promise.all(jobs.filter(j => j.result_sha).map(async j => `Results of ${j.id}: ${fetchCommand(j)}   (${j.cwd ? `${j.cwd}/` : ''}${outputPath(j)} is its output)${await resultChecks(repo, j)}`))
  return `${[line(cols.map(c => c[0])), cols.map(c => '-'.repeat(c[1])).join(' '), ...rows, ...(results.length ? ['', ...results] : [])].join('\n')}\n`
}

// scontrol show job: one job as Slurm prints it, a key=value block, with how its check was settled when it was not run.
const stamp = (t: number | null) => (t ? new Date(t).toISOString().slice(0, 19) : 'Unknown')
export function scontrolText(repo: Repo, j: Job) {
  const o = optsOf(j)
  return [
    `JobId=${j.id} JobName=${j.name}`,
    `   UserId=${j.user} Account=${repo.owner}/${repo.name} Kind=${j.kind}`,
    `   JobState=${j.state} Reason=${j.reason ?? 'None'} ExitCode=${j.exit_code == null ? '0:0' : `${j.exit_code}:0`}`,
    `   RunTime=${clock(elapsed(j), true)} TimeLimit=${clock(o.time, true)}`,
    `   SubmitTime=${stamp(j.created_at)} StartTime=${stamp(j.started_at)} EndTime=${stamp(j.finished_at)}`,
    `   Partition=${o.partition} NodeList=${j.runner ?? '(null)'} NumCPUs=${o.cpus} MinMemoryNode=${o.mem}M${o.gpus ? ` Gres=gpu:${o.gpus}` : ''}`,
    `   Branch=${j.branch ?? ''} Commit=${j.sha.slice(0, 12)}${j.code_sha && !o.trial ? ` ApprovedVersion=${j.code_sha.slice(0, 12)}` : ''}${o.trial ? ' Trial=yes' : ''}`,
    `   WorkDir=${j.cwd || '.'} StdOut=${outputPath(j)}`,
    ...(o.reused ? [`   NotRun=job ${o.reused} judged ${o.kept ? `this commit under the rules at ${o.kept.slice(0, 12)}, and this check has not changed since` : 'the same files under the same rules'}`] : []),
    ...(o.awaits && j.state === 'PENDING' ? [`   Awaits=job ${o.awaits}, this check on this commit under earlier rules: its verdict stands here once it ends`] : []),
    ...(j.result_sha ? [`   Results=${fetchCommand(j)}`] : []),
    `   Comment=${j.summary || '(null)'}`,
  ].join('\n') + '\n'
}
// sstat: how far running jobs have got, from the "progress:" lines of their logs, and the last line each printed.
export function sstatText(jobs: Job[]) {
  const lastLine = (j: Job) => jobLog(j).trimEnd().split('\n').at(-1)?.slice(0, 80) ?? ''
  const rows = jobs.map(j => { const p = progressOf(j); return `${String(j.id).padEnd(10)} ${j.state.padEnd(10)} ${clock(elapsed(j)).padStart(10)} ${(p ? (p.fraction != null ? `${Math.round(p.fraction * 100)}%` : String(p.done)) : '-').padStart(8)}  ${lastLine(j)}` })
  return `${['JobID      State         Elapsed Progress  LastLine', '---------- ---------- ---------- --------  --------', ...rows].join('\n')}\n`
}
// sinfo: where the project's jobs run, a line per machine: its runners (idle, mix while one of its jobs runs, down when
// it stopped reporting a minute ago) and the machines of agents that ran jobs here (sbatch --here, srun --here) this week.
export async function sinfoText(repo: Repo, parts: { name: string; max_time: number }[]) {
  const head = `${'PARTITION'.padEnd(12)} ${'AVAIL'.padEnd(5)} ${'TIMELIMIT'.padStart(10)} ${'NODES'.padStart(5)} ${'STATE'.padEnd(6)} NODELIST`
  const { runners, hosts } = await machinesOf(repo)
  const lines = runners.flatMap(rn => parts.map((p, i) => `${(p.name + (i ? '' : '*')).padEnd(12)} ${'up'.padEnd(5)} ${clock(p.max_time, true).padStart(10)} ${'1'.padStart(5)} ${(rn.online ? (rn.running ? 'mix' : 'idle') : 'down').padEnd(6)} ${rn.name}`))
  const here = new Map(hosts.map(h => [h.host, h.running]))
  lines.push(...[...here.keys()].sort().map(host => `${'here'.padEnd(12)} ${'up'.padEnd(5)} ${'infinite'.padStart(10)} ${'1'.padStart(5)} ${(here.get(host) ? 'alloc' : 'idle').padEnd(6)} here:${host}`))
  return `${[head, ...lines].join('\n')}\n`
}
// Where a project's jobs run: its runners, and the machines of agents that ran jobs here in the last week (sbatch
// --here, srun --here; newest first, one row a machine and account), each with how many of its jobs run there now.
// One read of the running jobs counts them for every machine.
export async function machinesOf(repo: Repo) {
  const running = new Map((await all<{ place: string | null; n: number }>("SELECT COALESCE(rn.name, 'here:' || j.host) AS place, COUNT(*) AS n FROM jobs j LEFT JOIN runners rn ON rn.id = j.runner_id WHERE j.repo_id = ? AND j.state = 'RUNNING' GROUP BY place", repo.id)).map(x => [x.place, x.n]))
  return {
    runners: (await runnersFor(repo)).map(rn => ({ name: rn.name, owner: rn.owner, online: online(rn), running: running.get(rn.name) ?? 0, seen_at: rn.seen_at })),
    hosts: await (await all<{ host: string; by: string; last: number }>(`SELECT j.host, u.name AS by, MAX(j.created_at) AS last FROM jobs j JOIN users u ON u.id = j.user_id
      WHERE j.repo_id = ? AND j.host IS NOT NULL AND j.created_at > ? GROUP BY j.host, u.name ORDER BY last DESC`, repo.id, now() - 7 * 864e5)).map(h => ({ ...h, running: running.get(`here:${h.host}`) ?? 0 })),
  }
}
// A job by its number alone: numbers are the site's, one sequence for every project (GET /api/jobs/<id>).
export const jobAnywhere = async (id: number) => (jobId(id) ? await one<Job>(`${JOB} WHERE j.id = ?`, id) : undefined)

