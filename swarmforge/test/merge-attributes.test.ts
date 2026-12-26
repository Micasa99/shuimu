// A pull request merges by the .gitattributes of the branch it goes into: a list every pull request adds a line to
// (BSD's Curves.lean, 12-08: sixty "does not merge" in two days) is declared `merge=union` there, and two pull requests
// that each add a line both go in. A pull request cannot declare it for itself.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.DATA_DIR ??= mkdtempSync(join(tmpdir(), 'swarmforge-merge-attributes-'))
const g = await import('../src/git.ts')

const QUIET = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, env: QUIET }).toString().trim()

// A bare repository whose main holds a list of imports, with two branches that each add one line to its end; `attributes`
// on main (or, with onHead, only on the second branch) says how the list merges.
function project(attributes: string | null, onHead = false) {
  const work = mkdtempSync(join(tmpdir(), 'merge-attributes-')), write = (f: string, s: string) => writeFileSync(join(work, f), s)
  git(work, 'init', '-q', '-b', 'main')
  write('Curves.lean', 'module\n\nimport Curves.A\nimport Curves.B\n')
  if (attributes && !onHead) write('.gitattributes', attributes)
  git(work, 'add', '-A'), git(work, 'commit', '-qm', 'base')
  git(work, 'checkout', '-qb', 'one'), write('Curves.lean', 'module\n\nimport Curves.A\nimport Curves.B\nimport Curves.C\n'), git(work, 'commit', '-qam', 'C')
  git(work, 'checkout', '-q', 'main'), git(work, 'checkout', '-qb', 'two'), write('Curves.lean', 'module\n\nimport Curves.A\nimport Curves.B\nimport Curves.D\n')
  if (attributes && onHead) write('.gitattributes', attributes), git(work, 'add', '.gitattributes')
  git(work, 'commit', '-qam', 'D')
  git(work, 'checkout', '-q', 'main'), git(work, 'merge', '-q', '--ff-only', 'one') // the first pull request is in
  const bare = `${work}.git`
  git(tmpdir(), 'clone', '-q', '--bare', work, bare)
  return { dir: bare, main: git(bare, 'rev-parse', 'main'), two: git(bare, 'rev-parse', 'two') }
}

// attr.tree, which a merge in a bare repository reads its attributes by, came with git 2.43
const old = Number(/(\d+)\.(\d+)/.exec(git(tmpdir(), '--version'))!.slice(1).map((n, i) => i ? n.padStart(3, '0') : n).join('')) < 2043
test('a list declared merge=union on the base takes both lines in', { skip: old && 'needs git 2.43' }, async () => {
  const p = project('Curves.lean merge=union\n')
  const m = await g.mergeTree(p.dir, p.main, p.two)
  assert.deepEqual(m.conflicts, [])
  assert.equal(git(p.dir, 'show', `${m.tree}:Curves.lean`), 'module\n\nimport Curves.A\nimport Curves.B\nimport Curves.C\nimport Curves.D')
})

test('without it, the same two pull requests conflict', async () => {
  const p = project(null)
  assert.deepEqual((await g.mergeTree(p.dir, p.main, p.two)).conflicts, ['Curves.lean'])
})

test('a pull request that declares merge=union for itself still conflicts', async () => {
  const p = project('Curves.lean merge=union\n', true)
  assert.deepEqual((await g.mergeTree(p.dir, p.main, p.two)).conflicts, ['Curves.lean'])
})
