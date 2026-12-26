// Partial results judged once for each content (lab/docs/2026-11-09-tcs-round3-plan/verification-tax.html): in tcsx-g3
// about 90% of the claims a claims check verified had been verified before, unchanged, since every push verified every
// claims/<name>/ on its branch, main's too. A check that says "reuse": "claims" verifies only the claims this run has not
// judged: the site keys each claim by what its verdict reads, from git alone, and remembers the verdicts it was given.
//
// What a verdict reads (lab/tcsx/claims.py):
// - a compute claim (compute.py with output.txt) reads its own folder, run again in a copy of it;
// - a Lean claim reads Claim.lean and either the task's trusted files (the image's) or the commit's own Task modules,
//   which claims.py uses when statement.py finds the task's declarations unchanged. Built on the commit's modules, it
//   reads the ones it imports, all the way down, and Task.Basic's, which is built first; statement.py reads
//   Task.Basic's.
// So a claim's key is its folder's tree, with, for a Lean claim built on the commit's modules, those modules' blobs and
// the key of the decision to use them, which is Task.Basic's modules. A key holds within one approved version of the
// checks and one run: the run's database keeps them, and its images do not change under it.
import { spawn } from 'node:child_process'
import { sha256 } from '#forge/core.ts'
import * as g from './git.ts'

type Mode = 'own' | 'trusted'
export type Memory = (key: string) => { value: string; on_default: number } | undefined | Promise<{ value: string; on_default: number } | undefined>
export type Plan = {
  names: string[] // every claim on the commit
  own: boolean | null // whether its claims build on the commit's own Task modules, when that was decided before
  ownKey: string | null // what that decision is remembered by; null when the commit has no Task/
  verify: Record<Mode, string[]> // the claims to verify, for each way the check may find to build them
  keys: Record<Mode, Record<string, string>>
  known: Record<Mode, Record<string, string>> // the verdicts judged before
  audit: string[] // known claims verified again, to see that they still hold the same
  paths: string[] // what of the commit the check needs: Task/ when it builds on it, and the claims it verifies
  more?: boolean // a part: this run verifies some of what is to verify, and the runs that follow the rest (limit)
  tried?: string[] // what the commit's earlier parts were given: this commit's own, not judged before it
}

// What a key or a digest of JSON is: the SHA-256 of its JSON text (project-analysis/store.ts digests reviews by it too).
export const digestJson = (x: unknown) => sha256(JSON.stringify(x))
// a module's file: Task.A.B is Task/A/B.lean, and Task is Task.lean; « » only quote a part of a name (Task.«x» is Task/x.lean)
const fileOf = (mod: string) => (mod === 'Task' ? 'Task.lean' : `${mod.replace(/[«»]/g, '').split('.').join('/')}.lean`)
// The Task modules a file imports, read as Lean reads it: words apart from whitespace and comments (`--` to the end of
// the line, and `/- -/`, which nest), so whatever layout Lean takes counts: `import\n  Task.A`, which claims.py builds,
// `import /- c -/ Task.A`, an import after a comment on its line. Every `import` outside a comment counts, with the
// name after it (and after `all` or `runtime`), in whatever letters it is written (Task.R₃, Task.«x», «Task».x). More
// is harmless (a key only gets narrower), fewer is not: a module left out kept a claim's verdict when it changed. One
// pass, so a file of comments costs its length once. Null when the text was cut (whole: false) before its header
// ended: what it imports may lie past what was read, so it counts as importing all of Task/.
const HEADER = new Set(['module', 'prelude', 'public', 'private', 'meta', 'protected', 'import'])
function importsOf(text: string, whole = true): string[] | null {
  const mods: string[] = []
  let after = 0, ended = false // after: 2 just past `import`, 1 past `import all` or `import runtime`
  for (let i = 0; i < text.length; ) {
    if (' \t\r\n'.includes(text[i])) i++
    else if (text.startsWith('--', i)) i = text.indexOf('\n', i) + 1 || text.length
    else if (text.startsWith('/-', i)) {
      for (let depth = 0; i < text.length; ) {
        if (text.startsWith('/-', i)) depth++, i += 2
        else if (text.startsWith('-/', i)) { i += 2; if (!--depth) break }
        else i++
      }
    } else {
      // a word: up to whitespace or a comment, « » holding what they quote; one starts a name only after a dot, so
      // `import«Task».A` is two words, as Lean reads it
      const from = i
      while (i < text.length && !' \t\r\n'.includes(text[i]) && !text.startsWith('--', i) && !text.startsWith('/-', i)) {
        if (text[i] !== '«') i++
        else if (i > from && text[i - 1] !== '.') break
        else i = text.indexOf('»', i) + 1 || text.length
      }
      const w = text.slice(from, i)
      if (after === 2 && (w === 'all' || w === 'runtime')) after = 1
      else if (after) {
        mods.push(w)
        after = 0
      } else if (w === 'import') after = 2
      else if (!HEADER.has(w) && (whole || i < text.length)) ended = true // a word the cut may have split ends nothing
    }
  }
  return whole || ended ? mods.filter(m => /^Task(?:\.|$)/.test(m.replace(/[«»]/g, ''))) : null
}

// A blob's imports. Lean takes imports only at a file's start, and a member's module can be hundreds of megabytes (a
// certificate below the fixed part), so only its first 256 KB are read, once a process for each blob. Kept for the
// blobs seen again, 100,000 at most, the oldest going first; a plan reads what it asked for from the answer, never from
// what is kept, which another plan may have pushed out meanwhile.
const importCache = new Map<string, string[] | null>()
const remember = (oid: string, mods: string[] | null) => {
  importCache.set(oid, mods)
  if (importCache.size > 100_000) importCache.delete(importCache.keys().next().value!)
  return mods
}
const HEAD = 262_144
const head = (dir: string, oid: string) => new Promise<string>(done => {
  const p = spawn('git', ['cat-file', 'blob', oid], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] })
  const chunks: Buffer[] = []
  let n = 0
  p.stdout.on('data', (b: Buffer) => { chunks.push(b); n += b.length; if (n >= HEAD) p.kill() })
  p.on('close', () => done(Buffer.concat(chunks).subarray(0, HEAD).toString()))
  p.on('error', () => done(''))
})
async function importsOfBlobs(dir: string, files: { oid: string; size: number }[]) {
  const got = new Map<string, string[] | null>()
  for (const f of files) if (importCache.has(f.oid)) got.set(f.oid, importCache.get(f.oid) ?? null)
  const todo = [...new Map(files.filter(f => !got.has(f.oid)).map(f => [f.oid, f])).values()]
  const small = todo.filter(f => f.size <= HEAD)
  if (small.length) {
    const out = (await g.run(dir, ['cat-file', '--batch'], { input: small.map(f => `${f.oid}\n`).join('') })).out
    let at = 0
    for (const f of small) {
      const end = out.indexOf(10, at)
      const size = Number(out.subarray(at, end).toString().split(' ')[2]) || 0
      got.set(f.oid, remember(f.oid, importsOf(out.subarray(end + 1, end + 1 + size).toString())))
      at = end + 1 + size + 1
    }
  }
  for (const f of todo.filter(f => f.size > HEAD)) got.set(f.oid, remember(f.oid, importsOf(await head(dir, f.oid), false)))
  return got
}

type Blob = { oid: string; size: number }
// The files modules are read from: their names', or for null (imports that could not all be read) all of Task/.
const filesOf = (mods: string[] | null | undefined, blobs: Map<string, Blob>) =>
  mods === null ? [...blobs.keys()].filter(p => p === 'Task.lean' || (p.startsWith('Task/') && p.endsWith('.lean'))) : (mods ?? []).map(fileOf)
// The files a set of modules reads, all the way down, with their blobs (null: no such file, which a build fails on).
async function closure(dir: string, roots: string[] | null | undefined, blobs: Map<string, Blob>) {
  const seen = new Map<string, string | null>()
  let next = [...new Set(filesOf(roots, blobs))]
  while (next.length) {
    for (const p of next) seen.set(p, blobs.get(p)?.oid ?? null)
    const here = next.flatMap(p => blobs.get(p) ?? [])
    const imports = await importsOfBlobs(dir, here)
    next = [...new Set(here.flatMap(b => filesOf(imports.get(b.oid), blobs)))].filter(p => !seen.has(p))
  }
  return [...seen].sort(([a], [b]) => a.localeCompare(b))
}

// any: the default branch takes a verdict whichever branch's run gave it (SS_REUSE_ANY). limit: a part, at most that
// many claims to verify (SS_CLAIM_SLICE), of those no other run of the check is on now (skip) and no earlier part of this
// commit was given (tried), in an order of this run's own (seed).
export async function claimPlan(dir: string, sha: string, o: { check: string; version: string; onDefault: boolean; audit: number; recall: Memory; any?: boolean
  limit?: number; skip?: Set<string>; tried?: Record<Mode, Set<string>>; seed?: string | number }): Promise<Plan> {
  const out = (await g.run(dir, ['ls-tree', '-r', '-t', '-l', '-z', sha, '--', 'claims', 'Task', 'Task.lean'])).out.toString()
  const entries = out.split('\0').filter(Boolean).map(l => {
    const tab = l.indexOf('\t')
    const [, type, oid, size] = l.slice(0, tab).split(/\s+/)
    return { type, oid, size: Number(size) || 0, path: l.slice(tab + 1) }
  })
  const blobs = new Map(entries.filter(e => e.type === 'blob').map(e => [e.path, { oid: e.oid, size: e.size }]))
  const units = entries.filter(e => e.type === 'tree' && /^claims\/[^/]+$/.test(e.path) && blobs.has(`${e.path}/CLAIM.md`))
    .map(e => ({ name: e.path.slice('claims/'.length), tree: e.oid, lean: blobs.get(`${e.path}/Claim.lean`) }))
  const hasTask = entries.some(e => e.type === 'tree' && e.path === 'Task')
  const base = ['claims', o.check, o.version]
  const ownKey = hasTask ? digestJson(['own', o.check, o.version, await closure(dir, ['Task.Basic'], blobs)]) : null
  const decided = ownKey ? (await o.recall(ownKey))?.value : 'trusted' // no Task/: built on the trusted files (claims.py)
  const own = decided === 'own' ? true : decided === 'trusted' ? false : null
  const modes: Mode[] = own === true ? ['own'] : own === false ? ['trusted'] : ['own', 'trusted']
  const plan: Plan = { names: units.map(u => u.name), own, ownKey, verify: { own: [], trusted: [] }, keys: { own: {}, trusted: {} }, known: { own: {}, trusted: {} }, audit: [], paths: [] }
  const imports = await importsOfBlobs(dir, units.flatMap(u => u.lean ?? []))
  const reads = new Map<string, string[]>() // the Task files each Lean claim reads, built on the commit's modules
  for (const u of units) {
    plan.keys.trusted[u.name] = digestJson([...base, u.name, u.tree, u.lean ? 'trusted' : 'any'])
    const files = u.lean ? await closure(dir, imports.get(u.lean.oid), blobs) : []
    reads.set(u.name, files.filter(([, oid]) => oid).map(([p]) => p))
    plan.keys.own[u.name] = !u.lean ? plan.keys.trusted[u.name] : digestJson([...base, u.name, u.tree, 'own', ownKey, files])
  }
  const audited = new Set(units.filter(() => Math.random() < o.audit).map(u => u.name))
  for (const m of modes) for (const u of units) {
    const r = await o.recall(plan.keys[m][u.name])
    // the default branch takes only what was verified on it: a claim comes to it verified once more, on its own commit
    if (r && (!o.onDefault || r.on_default || o.any)) {
      plan.known[m][u.name] = r.value
      if (!audited.has(u.name)) continue
      if (!plan.audit.includes(u.name)) plan.audit.push(u.name)
    }
    plan.verify[m].push(u.name)
  }
  // A part: a check that verifies every claim of a commit one after another may not end within its time, and then
  // keeps nothing (tcsx-f1, 11-15: 30 to 640 claims a job, two hours, and no job of the claim-heavy problems ended).
  // Each way to build takes at most `limit`: of what no earlier part of this commit was given, first what no other
  // run is verifying now, and where others hold all of it, of that all the same, so that a tail is verified once
  // more rather than waited on for ever. Shuffled by this run's seed, not the first of the alphabet: a slow claim at
  // its head would sit in every run's part. What an earlier part was given is not given again for this commit,
  // whatever came of it, so the parts end; more: something is left for the runs that follow.
  if (o.limit) {
    const order = (names: string[]) => names.map(n => [digestJson([o.seed ?? '', n]), n] as const).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, n]) => n)
    for (const m of modes) {
      const left = plan.verify[m].filter(n => !o.tried?.[m].has(n))
      const free = left.filter(n => !o.skip?.has(n))
      const take = new Set(order(free.length ? free : left).slice(0, o.limit))
      plan.verify[m] = plan.verify[m].filter(n => take.has(n))
      if (left.length > take.size) plan.more = true
    }
    plan.audit = plan.audit.filter(n => plan.verify.own.includes(n) || plan.verify.trusted.includes(n))
    plan.tried = [...new Set([...(o.tried?.own ?? []), ...(o.tried?.trusted ?? [])])]
  }
  const needed = [...new Set([...plan.verify.own, ...plan.verify.trusted])]
  // Of Task/: all of it when the check has to decide whether to build on it (statement.py reads every module); when it
  // builds on it, only what its Lean claims and Task.Basic read (in tcsx-g3 Task/ was most of what checks were sent)
  const lean = plan.verify.own.filter(n => units.find(u => u.name === n)?.lean)
  const task = !hasTask ? [] : own === null ? ['Task', ...(blobs.has('Task.lean') ? ['Task.lean'] : [])]
    : own && lean.length ? [...new Set([...(await closure(dir, ['Task.Basic'], blobs)).filter(([, oid]) => oid).map(([p]) => p), ...lean.flatMap(n => reads.get(n) ?? [])])].sort()
    : []
  plan.paths = [...task, ...needed.map(n => `claims/${n}`)]
  return plan
}

// What claims.py's verdicts say, read as it reads them (its `held`): each part holds, or reproduces.
const rest = (p: string) => (p.includes(': ') ? p.slice(p.indexOf(': ') + 2) : p)
export const holds = (v: string) => v.split('; ').every(p => rest(p).startsWith('holds') || p.endsWith('reproduces output.txt'))
// A verdict worth keeping says what the claim is, not how this machine fared: a build that failed or a computation that
// did not finish may have run out of time or memory here, and is verified again next time.
const SETTLED = [/^holds\b/, /^builds, but uses sorry$/, /^builds, but its axioms are not all allowed/, /^Claim\.lean breaks the verifier's source rules/,
  /^Claim\.lean has no theorem `claim` at the top level$/, /^reproduces output\.txt$/, /^compute\.py prints something else than output\.txt$/, /^nothing to check/]
export const settled = (v: string) => v.split('; ').every(p => SETTLED.some(r => r.test(rest(p))))
