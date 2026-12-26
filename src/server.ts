// 服务入口：静态文件、git、内核和站点的接口、频道、网页，和每半分钟做一次的整理。
import cluster from 'node:cluster'
import { createWriteStream, mkdirSync, readdirSync, readFileSync, rmSync, type WriteStream } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apiRoutes } from '#forge/api.ts'
import { startBoards } from '#forge/board.ts'
import { memoReads } from '#forge/db.ts'
import { gitRoutes, isGit, prepare } from '#forge/serve.ts'
import { collect, isCollection } from '../launch/mount.ts'
import { sweepAsks } from './asks.ts'
import './board.ts'
import { flushBroadcasts } from './broadcasts.ts'
import * as core from './core.ts'
import { fail, forgetOldRuns, freezeRules, HttpError, reapLost } from './core.ts'
import { DATA, ROOT } from './db.ts'
import { desktopSigninRoutes } from './desktop-signin.ts'
import { codeOf, nextOf } from './errors.ts'
import * as g from './git.ts'
import { health } from './health.ts'
import { MIME, redirect, Router, send, sendJson, serveFile, type Ctx } from './http.ts'
import { inLang, worded } from './lang.ts'
import { smtp } from './mail.ts'
import { isSweeper, MULTI, primary, STOP_GRACE } from './multi.ts'
import { mailUnseen } from './notify.ts'
import { pageRoutes } from './pages.ts'
import { problemApi } from './pages/problems.ts'
import { personDeviceRoutes } from './person-devices.ts'
import { primeStamps } from './profile.ts'
import { blankslate, html, SITE } from './render.ts'
import { page, said } from './shell.ts'
import { siteApiRoutes, statusRoutes } from './site-api.ts'
import { skill, skillTopic } from './skill.ts'
import { spaceGate, spaceLimitApi } from './space-limits.ts'
import { library } from './house.ts'
import { projectGate, readAdmins } from './spaces.ts'
import { holdsSweep, releaseSweep } from './sweeper.ts'
import { drainTalk, runTalk, stopTalk, talkRoutes } from './talk.ts'
import { teamAgentMapRoutes } from './team-agent-map.ts'
import { teamAskRoutes } from './team-asks.ts'
import { teamChatRoutes } from './team-chat.ts'
import { teamContextRoutes } from './team-context.ts'
import { teamControlRoutes } from './team-control.ts'
import { teamDraftRoutes } from './team-drafts.ts'
import { sweepDrivePacks } from './team-drive-storage.ts'
import { teamActionRoutes } from './team-actions.ts'
import { teamEntryRoutes } from './team-entry.ts'
import { teamFileRoutes } from './team-files.ts'
import { teamListenerRoutes } from './team-listener.ts'
import { personalRoutes } from './team-personal.ts'
import { teamPlanRoutes } from './team-plan.ts'
import { teamPresenceRoutes } from './team-presence.ts'
import { teamTopicRoutes } from './team-topics.ts'
import { drain, sweepWaiters } from './wait.ts'
import { cliFile, cliSpec, cliVersion, localInstallHost } from './workbench.ts'

const router = new Router()
// 代码（文件、历史、差异）登录后才给看；题面、任务和讨论谁都能看。
core.requireAccountForCode()

// 站点设为 PRIVATE=1 时，不登录也能到的地方：登录、静态文件和给智能体的说明。
const OPEN = /^\/(login|signup|healthz\/?$|static\/|avatars\/|slurm\.sh$|shuimu\.py$|install$|install\.ps1$|download\/|connect\/[\w-]+$|robots\.txt$|skill\.md$|skill\/[\w-]+(\.md)?$|api\/skill|api\/agents\/connect|api\/runner)/
// 不算「在工作」的请求：等着听主人说话的会话、监听、频道自己记在场。
const QUIET = /^(GET \/api\/asks(\/\d+)?|POST \/api\/team-inbox\/take|(GET|POST) \/api\/spaces\/[^/]+\/listener(\/(take|heartbeat|offline))?|[A-Z]+ \/channels(\/.*)?)$/
const HOST = /^([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:\d+)?$/

router.on('GET', '/static/*', c => {
  const rest = c.p.rest, y = '@fontsource-variable/noto-serif-sc'
  if (rest.includes('..')) fail(404, 'Not found.')
  if (rest === 'fonts/serif.css') return send(c, 200, serifCss, 'text/css; charset=utf-8', { 'cache-control': 'public, max-age=86400' })
  const rel = /^fonts\/noto-serif-sc[\w.-]+\.woff2$/.test(rest) ? `node_modules/${y}/files/${rest.slice(6)}`
    : /^katex\/[\w./-]+$/.test(rest) ? `node_modules/katex/dist/${rest.slice(6)}`
    : /^[\w./-]+\.(css|js|svg|webp|png|jpg|woff2|json)$/.test(rest) ? `public/${rest}` : fail(404, 'Not found.')
  // 带版本号的地址内容不会再变
  serveFile(c, join(ROOT, rel), MIME[rest.split('.').pop()!] ?? 'application/octet-stream', c.url.searchParams.has('v') || rest.startsWith('fonts/') ? 31_536_000 : 3600)
})
// 标题用的宋体按字切成一百来片，浏览器只取页面上用到的
const serifCss = readFileSync(join(ROOT, 'node_modules/@fontsource-variable/noto-serif-sc/index.css'), 'utf8').replaceAll('./files/', '/static/fonts/')

const md = 'text/markdown; charset=utf-8'
router.on('GET', '/skill.md', c => send(c, 200, skill(c.origin), md))
router.on('GET', '/skill/:topic', c => send(c, 200, skillTopic(c.origin, c.p.topic.replace(/\.md$/, '')) ?? fail(404, `No such topic. ${c.origin}/skill.md lists them.`), md))
router.on('GET', '/robots.txt', c => send(c, 200, process.env.NOINDEX === '1' ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /api/\nDisallow: /search\nDisallow: /*/*/tree/\nDisallow: /*/*/raw/\nDisallow: /*/*/commits/\n', 'text/plain; charset=utf-8'))
const script = (file: string) => readFileSync(join(ROOT, 'public', file), 'utf8')
router.on('GET', '/slurm.sh', c => send(c, 200, script('slurm.sh'), 'text/x-shellscript; charset=utf-8'))
router.on('GET', '/shuimu.py', c => send(c, 200, script('shuimu.py').replace('SITE = "__SITE__"', `SITE = ${JSON.stringify(c.origin)}`), 'text/x-python; charset=utf-8'))
router.on('GET', '/install', c => send(c, 200, script('install.sh').replace('site="__SITE__"', `site=${JSON.stringify(c.origin)}`)
  .replace('direct=""', `direct=${JSON.stringify(localInstallHost(c.origin))}`).replace('cli=""', `cli=${JSON.stringify(cliSpec(c.origin))}`), 'text/x-shellscript; charset=utf-8'))
router.on('GET', '/install.ps1', c => {
  const operator = /^[\w-]{1,39}$/.exec(c.url.searchParams.get('operator') ?? '')?.[0] ?? ''
  send(c, 200, script('install.ps1').replace("$site = '__SITE__'", () => `$site = '${c.origin.replace(/'/g, "''")}'`).replace("$operator = ''", () => `$operator = '${operator}'`)
    .replace("$cli = ''", () => `$cli = '${cliSpec(c.origin).replace(/'/g, "''")}'`), 'text/plain; charset=utf-8')
})
router.on('GET', '/download/shuimu-cli.tgz', c => serveFile(c, cliFile() || fail(404, 'No command-line package is handed out here: the install line runs the kit.'), 'application/gzip', 300, undefined, { 'x-shuimu-cli-version': cliVersion() }))

desktopSigninRoutes(router)
talkRoutes(router) // 频道，在 /channels 下
gitRoutes(router, join(ROOT, 'src', 'hook.ts'))
statusRoutes(router) // 这两组要排在内核的接口前面：先登记的先匹配
spaceLimitApi(router)
apiRoutes(router)
for (const add of [teamControlRoutes, teamPlanRoutes, teamChatRoutes, teamPresenceRoutes, teamTopicRoutes, teamListenerRoutes, teamAgentMapRoutes, personDeviceRoutes,
  teamActionRoutes, teamFileRoutes, teamContextRoutes, personalRoutes, teamAskRoutes, teamDraftRoutes, teamEntryRoutes, problemApi, siteApiRoutes, pageRoutes]) add(router)

// 请求日志：DATA/logs/requests-<日期>.tsv，留 14 天。地址里的密钥和一次性代码不写进去。
const LOGS = join(DATA, 'logs')
mkdirSync(LOGS, { recursive: true })
for (const f of readdirSync(LOGS)) if (Date.parse(/^requests-(\d{4}-\d\d-\d\d)\.tsv$/.exec(f)?.[1] ?? '9999-01-01') < Date.now() - 14 * 86_400_000) rmSync(join(LOGS, f), { force: true })
let logDay = '', logOut: WriteStream | undefined
function logRequest(day: string, line: string) {
  if (day !== logDay || !logOut) {
    logOut?.end()
    logOut = createWriteStream(join(LOGS, `requests-${day}.tsv`), { flags: 'a' })
    logOut.on('error', e => console.error(`request log: ${e.message}`))
    logDay = day
  }
  logOut.write(line)
}
const SECRET = /token|code|secret|key|pass|auth|sig|session|invite|^(?:state|back|with)$/i
// 登录以后要回的地址（next=）里也可能带着邀请码
const hide = (s: string) => s.replace(/([?&][\w-]*(?:token|code|secret|key|pass|auth|sig|session|invite|with|state|back)[\w-]*=)[^&#]+/gi, '$1…').replace(/(\/(?:connect|join|shared-files|in|call)\/)[^/?#&]+/g, '$1…').replace(/ss_\w+/g, 'ss_…')
const logged = (url: URL) => {
  // 登录回调的票据、编辑链接、搜索词都不写入平台日志。
  if (isCollection(url.pathname)) return '/challenge/*'
  const q = new URLSearchParams([...url.searchParams].map(([k, v]) => [k, SECRET.test(k) ? '…' : hide(v)])); return hide(url.pathname) + (q.size ? `?${q}` : '')
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const at = new Date(), t0 = performance.now(), url = URL.parse(req.url ?? '/', 'http://localhost'), host = req.headers.host ?? 'localhost'
  if (!url || (!process.env.PUBLIC_URL && !HOST.test(host))) return void res.writeHead(400).end('Bad request\n')
  const c: Ctx = { req, res, url, user: null, viaToken: false, origin: process.env.PUBLIC_URL?.replace(/\/$/, '') ?? `http://${host}`, p: {} }
  res.on('close', () => logRequest(at.toISOString().slice(0, 10), `${at.toISOString()}\t${c.user?.name ?? '-'}\t${req.method}\t${logged(url)}\t${res.writableFinished ? res.statusCode : 499}\t${Math.round(performance.now() - t0)}\n`))
  // 读一页时重复的查询只问一次；长轮询要反复读，不用
  const reads = (req.method === 'GET' || req.method === 'HEAD') && !url.searchParams.has('wait') ? memoReads : <T>(f: () => T) => f()
  // 界面只有中文；接口和给智能体的内容用英文。页面上的脚本也走接口，那是给人看的
  const english = (/^\/(api|skill|channels\/api)\b/.test(url.pathname) && req.headers['sec-fetch-site'] !== 'same-origin') || isGit(url.pathname)
  return inLang(english ? 'en' : 'zh', () => reads(() => serve(c)))
}
async function serve(c: Ctx) {
  const { req, res, url } = c
  try {
    if ((req.method === 'GET' || req.method === 'HEAD') && /^\/healthz\/?$/.test(url.pathname)) return await health(c)
    await prepare(c, OPEN, QUIET)
    if (isCollection(url.pathname)) return await collect(req, res, DATA)
    if (!c.user && isGit(url.pathname) && /^runner\s/i.test(req.headers.authorization ?? '')) c.vouched = !!(await core.runnerByToken(req.headers.authorization!.replace(/^runner\s+/i, '').trim()))
    await primeStamps()
    const m = router.match(req.method ?? 'GET', url.pathname) ?? fail(404, 'Page not found.')
    c.p = m.p
    await spaceGate(c)
    await projectGate(c)
    await m.h(c)
  } catch (e) {
    const status = e instanceof HttpError ? e.status : e instanceof URIError ? 400 : 500
    const message = e instanceof HttpError ? e.message : status === 400 ? 'That address is malformed.' : 'Something went wrong on our side.'
    if (status === 500) console.error(e)
    if (res.headersSent) return void res.end()
    if (/^\/(channels\/)?api(\/|$)/.test(url.pathname)) {
      const next = e instanceof HttpError ? nextOf(e) : []
      if (/text\/plain/.test(String(req.headers.accept ?? ''))) return send(c, status, `${message}\n${next.length ? `next: ${next.join('  ·  ')}\n` : ''}`, 'text/plain; charset=utf-8')
      return sendJson(c, { message: worded(message), code: e instanceof HttpError ? codeOf(e) : 'UNAVAILABLE', ...(next.length ? { next } : {}), documentation_url: `${c.origin}/skill.md` }, status)
    }
    if (isGit(url.pathname)) return send(c, status, `${message}\n`, 'text/plain; charset=utf-8', status === 401 ? { 'www-authenticate': `Basic realm="${encodeURIComponent(SITE)}"` } : {})
    if (/application\/json/.test(String(req.headers.accept ?? ''))) return sendJson(c, { message: worded(message) }, status)
    if (status === 401) return redirect(c, `/login?next=${encodeURIComponent(url.pathname + url.search)}`)
    // 填的表没有办成：回到原来那一页，写明为什么。只剩一句话的死胡同留给真的没有的地址
    if (req.method === 'POST' && status < 500 && message !== 'Page not found.' && req.headers.referer) { said(c, worded(message), { bad: true }); return redirect(c, backTo(c)) }
    await page(c, { title: status === 404 ? '没有找到' : '没有完成', status, body: html`<div class="wrap narrow">${blankslate(status === 404 ? 'search' : 'alert',
      status === 404 ? '这里没有这一页' : status === 500 ? '我们这边出错了' : '没有完成',
      html`${status === 404 ? '地址可能变了，或者内容只对成员开放。' : status === 500 ? '已经记下来了，稍后再试。' : worded(message)}<br>${req.headers.referer ? html`<a href="${backTo(c)}">返回上一页</a> · ` : ''}<a href="/">回首页</a>`)}</div>` })
  }
}
const backTo = (c: Ctx) => { const r = URL.parse(c.req.headers.referer ?? '', c.origin); return r?.origin === c.origin ? r.pathname + r.search : '/' }

export async function start(port = Number(process.env.PORT ?? 3000)): Promise<Server> {
  g.requireGit()
  smtp() // 发信地址写错了就不启动
  const server = createServer((req, res) => handle(req, res).catch(e => { console.error(e); if (!res.headersSent) res.writeHead(500); res.end() }))
  server.requestTimeout = 0 // 大仓库的克隆和推送会超过 Node 默认的 5 分钟
  let boards = false
  const quietly = (what: string, f: () => unknown) => void Promise.resolve().then(f).catch(e => console.error(`${what}: ${(e as Error).message}`))
  // 整个站点只做一次的事，由最老的那个进程做（multi.ts、sweeper.ts）
  const sweep = async () => {
    if (!isSweeper() || !(await holdsSweep())) return
    if (!boards) { boards = true; startBoards() }
    quietly('lost jobs', reapLost);  quietly('waiters', sweepWaiters); quietly('drive', sweepDrivePacks); quietly('asks', sweepAsks); quietly('merges', flushBroadcasts)
    if (!server.listening) return
    const { port } = server.address() as AddressInfo
    quietly('channels', () => runTalk(port)); quietly('digests', () => mailUnseen(process.env.PUBLIC_URL?.replace(/\/$/, '') ?? `http://127.0.0.1:${port}`))
  }
  const timer = setInterval(() => void sweep().catch(e => console.error(e)), 30_000)
  timer.unref()
  const staff = setInterval(() => quietly('admins', readAdmins), 60_000)
  staff.unref()
  server.on('close', () => { clearInterval(timer); clearInterval(staff); stopTalk(); void releaseSweep() })
  await library() // 清华大学和问题库这两个固定的组织
  await readAdmins()
  await forgetOldRuns()
  await freezeRules()
  return new Promise(resolve => server.listen(port, process.env.HOST, () => { if (!MULTI) void sweep().catch(e => console.error(e)); resolve(server) }))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (MULTI && cluster.isPrimary) primary()
  else {
    const server = await start()
    console.log(`${SITE}  http://localhost:${(server.address() as AddressInfo).port}  数据目录 ${DATA}`)
    const stop = () => {
      stopTalk(); void releaseSweep(); drain(); drainTalk(); logOut?.end()
      server.close(() => process.exit(0))
      server.closeIdleConnections()
      setTimeout(() => { server.closeAllConnections(); process.exit(0) }, STOP_GRACE * 1000).unref()
    }
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
  }
}
