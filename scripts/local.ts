// 一条命令在本机起一个演示站：自己的 PostgreSQL、平台自带的内容、示例人员、一台检验机器。
//   npm run demo              打开 http://127.0.0.1:4300，按 Ctrl-C 全部停下
//   npm run demo -- --fresh   先清掉上次留在 data/ 里的本机数据
// 端口用 PORT 和 PGPORT 换。数据都在 data/，删掉就干净了；不碰本机别的 PostgreSQL。
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { demoLogin, sampleQuestions } from './collection-demo.ts'
import { DDL, pgAt } from './pg.ts'

const ROOT = join(import.meta.dirname, '..'), DATA = join(ROOT, 'data'), PORT = process.env.PORT ?? '4300', base = `http://127.0.0.1:${PORT}`, pg = pgAt(join(DATA, 'pg'), process.env.PGPORT ?? '55560')
function stop(why: string): never { console.error(why); process.exit(1) }

// 第二份会和正在开着的那一份抢同一个数据库，--fresh 还会清掉它的数据
if (await fetch(`${base}/healthz`).then(r => r.ok, () => false)) stop(`${base} 已经开着了，直接打开就行。要重新来，先停下那一份；想另开一份，换 PORT 和 PGPORT，并在另一个克隆里跑。`)
if (process.argv.includes('--fresh')) { pg.down(); for (const d of ['pg', 'site']) rmSync(join(DATA, d), { recursive: true, force: true }) }
mkdirSync(DATA, { recursive: true })
for (const f of pg.up() ? DDL : DDL.slice(1)) pg.psql( // 后两份可以重复执行：旧的数据补上后来加的表和列
  'shuimu', '-c', 'SET client_min_messages = warning', '-f', f)

const env = { ...process.env, DATABASE_URL: pg.url, DATA_DIR: join(DATA, 'site'), HOST: '127.0.0.1', PORT, DEMO: '1', ADMINS: 'demo-admin', HEALTHZ_DISK_FREE: '0.01', NODE_NO_WARNINGS: '1' }
const node = (f: string, args: string[] = [], more = {}) => spawn(process.execPath, [join(ROOT, f), ...args], { env: { ...env, ...more }, stdio: ['ignore', 'inherit', 'inherit'], cwd: ROOT })
const running: ChildProcess[] = []
const quit = (n = 0) => { for (const p of running) p.kill(); pg.down(); process.exit(n) }
process.on('SIGINT', () => quit()).on('SIGTERM', () => quit())
const done = (p: ChildProcess, what: string) => new Promise<void>(ok => p.on('exit', n => { if (n) { console.error(`${what}这一步没有完成。`); quit(1) } else ok() }))

await done(node('scripts/seed.ts'), '灌入平台内容')
await done(node('scripts/runner-token.ts', [join(DATA, 'runner.token')]), '登记检验机器')
running.push(node('src/server.ts', [], process.env.CHALLENGE_SSO_APP || process.env.CHALLENGE_SSO_KEY ? {} : await demoLogin(base)))
for (let i = 0; !await fetch(`${base}/healthz`).then(r => r.ok, () => false); i++) { if (i > 80) stop(`站点没有起来，看看端口 ${PORT} 是不是被占用了。`); await new Promise(r => setTimeout(r, 250)) }
try { await sampleQuestions(base, env.DATA_DIR) } catch (e) { console.error(e); quit(1) }
// 写进 ADMINS 的名字不能再注册，所以建账号的这一步不带它
await done(node('scripts/demo.ts', [base], { ADMINS: '' }), '示例数据')
// 有 Docker 就在容器里跑检验；没有就直接跑，只适合本机自己看
const docker = spawnSync('docker', ['version'], { stdio: 'ignore', timeout: 8000 }).status === 0
running.push(node('runner/runner.ts', ['--server', base, '--token', existsSync(join(DATA, 'runner.token')) ? readFileSync(join(DATA, 'runner.token'), 'utf8').trim() : '', '--name', 'judge-1', '--sandbox', docker ? 'docker' : 'none', '--batch', '0']))
console.log(`\n打开 ${base} ，页面最底下一行可以换身份。按 Ctrl-C 停下。\n`)
