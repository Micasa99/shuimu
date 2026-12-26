// 平台自带的题：每道题的检验程序放在它自己的样例上，该过的要过，该拦的要拦。和检验机器一样：在获批的那份题目里运行，交上来的只有路线文件夹。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const DIR = join(import.meta.dirname, '../seeds/problems')
for (const p of readdirSync(DIR).filter(p => existsSync(join(DIR, p, 'scienceslack.json')))) {
  const rules = JSON.parse(readFileSync(join(DIR, p, 'scienceslack.json'), 'utf8')) as { checks: Record<string, { path?: string; run?: string }> }
  for (const [name, c] of Object.entries(rules.checks)) if (c.path && (c.run ?? 'program') === 'program') test(`${p} · ${name}`, () => {
    const at = mkdtempSync(join(tmpdir(), 'verify-')); let n = 0
    cpSync(join(DIR, p), at, { recursive: true })
    for (const [kind, code] of [['accept', 0], ['reject', 1]] as const) for (const s of readdirSync(join(DIR, p, 'samples', kind))) {
      const r = spawnSync('bash', [c.path!], { cwd: at, encoding: 'utf8', timeout: 120_000, env: { ...process.env, SS_INPUT: at, SS_ROUTE_DIR: `samples/${kind}/${s}`, SS_ROUTE: s } })
      assert.equal(r.status, code, `${kind}/${s}\n${r.stdout}\n${r.stderr}`); n++
    }
    assert.ok(n >= 2, '至少一个该过的和一个该拦的')
  })
}
