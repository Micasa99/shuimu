// npm test [文件或通配符…]：站点、内核（swarmforge/）和命令行（cli/）的测试。
// 自己起一个临时的 PostgreSQL，跑完删掉；每个测试文件用自己的一份表、数据目录和主目录，互不影响，也不碰这台电脑上的东西。PG_TEST_URL 可以指定现成的测试库（要有 citext）。
import { spawn } from 'node:child_process'
import { closeSync, globSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import postgres from 'postgres'
import { DDL, pgAt } from './pg.ts'

const ROOT = join(import.meta.dirname, '..'), AT_ONCE = 4 // 再多只是互相挤
const asked = process.argv.slice(2), files = globSync(asked.length ? asked : ['test/*.test.ts', 'swarmforge/test/*.test.ts', 'cli/test/*.test.js'], { cwd: ROOT }).sort((a, b) => weight(b) - weight(a))
function weight(f: string) { return statSync(join(ROOT, f)).size }
if (!files.length) { console.error('没有找到测试文件。'); process.exit(1) }

const free = () => new Promise<number>(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)) }) })
const tmp = mkdtempSync(join(tmpdir(), 'shuimu-test-')), pg = process.env.PG_TEST_URL ? null : pgAt(join(tmp, 'pg'), await free(), '-c fsync=off -c synchronous_commit=off -c full_page_writes=off')
pg?.up(); pg?.psql('shuimu', '-c', 'CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public')
const url = process.env.PG_TEST_URL ?? pg!.url, admin = postgres(url, { max: AT_ONCE, onnotice: () => {} }), ddl = DDL.map(f => readFileSync(f, 'utf8')).join('\n').replace(/^CREATE EXTENSION\b[^;]*;\s*/gm, '')
const over = () => { try { pg?.down() } catch {} rmSync(tmp, { recursive: true, force: true }) }
process.once('SIGINT', () => { over(); process.exit(130) }).once('SIGTERM', () => { over(); process.exit(143) })

const failed: string[] = []; let next = 0
async function one(file: string, n: number) {
  const schema = `t${n}_${basename(tmp).replace(/\W/g, '').toLowerCase()}`, log = join(tmp, `${n}.tap`), at = Date.now(), mine = new URL(url)
  await admin.begin(async tx => { await tx`CREATE SCHEMA ${tx(schema)}`; await tx`SET LOCAL search_path TO ${tx(schema)}, public`; await tx.unsafe(ddl) })
  mine.searchParams.set('options', `-c search_path=${schema},public`)
  const home = join(tmp, `home${n}`); mkdirSync(home) // 命令行会读写主目录里的 ~/.shuimu、~/.claude、~/.codex，不能是开发者自己的那个
  const fd = openSync(log, 'w'), code = await new Promise(ok => spawn(process.execPath, ['--test', '--test-force-exit', '--test-reporter=tap', file], {
    cwd: ROOT, stdio: ['ignore', fd, fd], env: { ...process.env, HOME: home, USERPROFILE: home, DATABASE_URL: mine.toString(), DATA_DIR: join(tmp, `data${n}`), PG_TEST_SCHEMA: schema, PG_POOL: '4', SITE_RULES_MS: '0', TMPDIR: tmp, NODE_NO_WARNINGS: '1', HEALTHZ_DISK_FREE: '0.01' } }).once('close', ok))
  closeSync(fd)
  await admin`DROP SCHEMA ${admin(schema)} CASCADE`
  const tap = readFileSync(log, 'utf8'), n_ = (k: string) => Number(new RegExp(`^# ${k} (\\d+)`, 'm').exec(tap)?.[1] ?? 0)
  console.log(`${code ? '没过' : '通过'}  ${file}  ${n_('pass')}/${n_('tests')}${n_('skipped') ? `，跳过 ${n_('skipped')}` : ''}  ${((Date.now() - at) / 1000).toFixed(1)} 秒`)
  if (code) failed.push(`\n==== ${file}\n${[...tap.matchAll(/^ *not ok .*\n(?: +.*\n)*?(?= +(?:code|stack): |^\S)/gm)].map(([m]) => m.split('\n').filter(l => !/^ +(---|duration_ms|type|failureType):?/.test(l)).slice(0, 40).join('\n')).join('\n') || tap.slice(-3000)}`)
}
try { await Promise.all(Array.from({ length: Math.min(AT_ONCE, files.length) }, async () => { while (next < files.length) { const n = next++; await one(files[n], n) } })) }
finally { await admin.end({ timeout: 5 }); over() }
console.log(failed.join('\n') + `\n${files.length - failed.length}/${files.length} 个文件通过`)
process.exitCode = Number(failed.length > 0)
