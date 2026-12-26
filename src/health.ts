// The load balancer's check (docs/product/launch-huxing.md): the four things the site cannot work without, answered in
// one request. ALB asks every five seconds and takes this machine out of the rotation on the third failure, so a check
// that fails answers 503 at once rather than timing out.
import { execFileSync } from 'node:child_process'
import { statfsSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import postgres from 'postgres'
import { DATA } from './db.ts'
import { sendJson, type Ctx } from './http.ts'

// The site's own connection may be held by a hung query, and asking it would make the check wait for that query too: a
// short-lived connection of its own answers whether the database itself can be read, and catches the pool being exhausted.
async function database() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')
  const probe = postgres(process.env.DATABASE_URL, { max: 1, connect_timeout: 5, connection: { statement_timeout: 5000 }, onnotice: () => {} })
  try { await probe`SELECT 1 FROM users LIMIT 1` } finally { await probe.end({ timeout: 5 }) }
}
// A full disk makes writes fail where nothing checks them, so a file is written and removed.
function writable() {
  const file = join(DATA, `.healthz-${process.pid}`)
  writeFileSync(file, '')
  unlinkSync(file)
}
function git() { execFileSync('git', ['--version'], { stdio: 'ignore', timeout: 5_000 }) }
// Below a tenth of the disk left, the next push or backup is the one that fails: out of the rotation before that.
// HEALTHZ_DISK_FREE (a fraction, 0.1 by default) is for a machine whose disk is shared and fuller by design, and for tests.
function disk() {
  const { bavail, blocks } = statfsSync(DATA), least = Number(process.env.HEALTHZ_DISK_FREE ?? 0.1)
  if (bavail / blocks <= least) throw new Error(`no more than ${Math.round(least * 100)}% of ${DATA}'s disk is free (${Math.round((bavail / blocks) * 100)}%)`)
}

const CHECKS = { database, writable, git, disk }

export async function health(c: Ctx) {
  const checks: Record<string, string> = {}
  for (const [name, check] of Object.entries(CHECKS)) {
    // the page is open to anyone (server.ts OPEN): it says which check failed, and the log says why (paths, errors)
    try { await check(); checks[name] = 'ok' } catch (e) { checks[name] = 'failed'; console.error(`healthz: ${name}: ${(e as Error).message}`) }
  }
  const ok = Object.values(checks).every(said => said === 'ok')
  sendJson(c, { ok, checks }, ok ? 200 : 503)
}
