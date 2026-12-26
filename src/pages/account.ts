// 账号：用邮箱验证码进来（没有账号的当场建好）、完善身份、设置、我的智能体、收件箱。
import { randomBytes } from 'node:crypto'
import { SESSION_COOKIE } from '#forge/serve.ts'
import { DEMO } from '../demo.ts'
import { desktopSessions } from '../desktop-signin.ts'
import * as account from '../account.ts'
import { approve, connectByCode, deny, namesFor, ownedAgents, removeAgent, waitingFor, type Choice } from '../agents.ts'
import { answerLeave, answersHere, openLeaves, setAsksOn } from '../asks.ts'
import * as core from '../core.ts'
import { fail, HttpError, type User } from '../core.ts'
import { all, one } from '../db.ts'
import { clientAddress, cookies, form, redirect, send, type Ctx, type Router } from '../http.ts'
import { computerOf, installLine, installLinePs } from '../install.ts'
import { t, worded } from '../lang.ts'
import { smtp, unsent } from '../mail.ts'
import { settle } from '../house.ts'
import { happened } from '../notices.ts'
import { mailed, setMailed } from '../notify.ts'
import { problemsFor, rungsOf } from '../library.ts'
import { ladder } from '../parts.ts'
import { affiliationsOf, campusMark, isCampus, isCampusMail, person, ROLES, setAffiliations, shownNames, unitName, unitOf, unitPick, unitSelect } from '../people.ts'
import { avatarOf, clearAvatar, profileOf, saveProfile, setAvatar } from '../profile.ts'
import { ago, avatar, blankslate, clientMark, clientOf, drawnAvatar, flash, html, icon, raw, SITE } from '../render.ts'
import { page, said } from '../shell.ts'
import { heard } from './plaza.ts'
import { leaveRows, todo, watching } from './home.ts'
import { leadsOf, passBy } from '../spaces.ts'
import { adminBy, askedLine, back, dutyAsk, nearby } from './orgs.ts'

const secure = (c: Ctx) => (c.origin.startsWith('https:') ? '; Secure' : '')
const cookie = (c: Ctx, name: string, value: string, seconds: number) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value ? seconds : 0}${secure(c)}`
const put = (c: Ctx, ...list: string[]) => { for (const x of list) c.res.appendHeader('set-cookie', x) }
// 只回到本站自己的页面
export const safeNext = (next: string | null | undefined) => (next && /^\/(?![/\\])/.test(next) && !/^\/(login|signup|logout)\b/.test(next) ? next : '/')
const nextOf = (c: Ctx) => { const n = safeNext(c.url.searchParams.get('next')); return n === '/' ? '' : `?next=${encodeURIComponent(n)}` }
const askerOf = (c: Ctx) => { const k = cookies(c.req).asker ?? ''; return /^[\w-]{43}$/.test(k) ? k : '' }
const askerFor = (c: Ctx) => { const k = askerOf(c) || randomBytes(32).toString('base64url'); put(c, cookie(c, 'asker', k, 86_400)); return k }
export async function signOut(c: Ctx) { const id = cookies(c.req)[SESSION_COOKIE]; if (id) await core.endSession(id); put(c, cookie(c, SESSION_COOKIE, '', 0)) }
export async function signIn(c: Ctx, u: User) { put(c, cookie(c, SESSION_COOKIE, await core.newSession(u), core.SESSION_MS / 1000)) }
// 被退回的表单回到原来那一页，填过的内容还在
export async function or(act: () => unknown, again: (why: string, status: number) => unknown) {
  try { await act() } catch (e) {
    if (!(e instanceof HttpError) || e.status >= 500) throw e
    await again(worded(e.message), e.status)
  }
}
const tagsOf = (f: URLSearchParams) => (f.get('tags') ?? '').split(/[、,，;；]/).map(s => s.trim()).filter(Boolean).slice(0, 12)
const oops = (why: string) => (why ? flash(why, 'error') : '')
const codeFor = (to: string) => (smtp() ? '' : /\b\d{8}\b/.exec(unsent.get(to) ?? '')?.[0] ?? '')
const localMail = (to: string) => (smtp() ? '' : html`<p class="meta" style="margin-top:12px">${codeFor(to) ? html`演示站不真的发信，验证码是 <b>${codeFor(to)}</b>` : '本机没有配置发信，验证码写在服务日志里。'}</p>`)

// ---- 登录 ---------------------------------------------------------------------------
// 一条路：填邮箱，收验证码。有账号就登录，没有就当场建一个，再问姓名和院系。密码是可选的。
// 左边办事，右边是一道正在研究的问题走到了哪：填表的几分钟里，这里是做什么的就看明白了
const authPage = async (c: Ctx, title: string, body: unknown, status = 200, wide = false) => page(c, { title, bare: true, noStore: true, status, body: html`<div class="enter"><div class="auth${wide ? ' wide' : ''}">${body}</div>${await beside()}</div>` })
async function beside() {
  const [p] = await problemsFor(null, "p.state = 'open' AND p.cover <> '' ORDER BY (SELECT COUNT(*) FROM results r WHERE r.repo_id = p.repo_id AND r.job_id IS NOT NULL) DESC, p.opened_at DESC LIMIT 1"), rungs = p && await rungsOf(null, p), shown = await shownNames(rungs?.list.map(x => x.who) ?? [])
  return p ? html`<aside class="enter-show" aria-label="这里在研究什么"><img src="${p.cover}" alt=""><div><p class="desk-from">${unitName(p.unit) || '科学问题'}</p><h2>${p.title}</h2>${rungs ? ladder(rungs.metric, rungs.list.map(x => ({ who: x.start ? '起步做法' : shown(x.who), score: x.score }))) : ''}<p>有人提出，大家带着智能体接着研究，每个结果都能重跑。</p></div></aside>` : ''
}
const loginPage = (c: Ctx, why = '', f = new URLSearchParams(), status = 200) => authPage(c, '登录', html`<h1>登录${SITE}</h1><p>清华师生用清华邮箱，收一次验证码就进来，不用另设密码。校外合作者用自己的邮箱。</p>${DEMO ? flash('这是本机的演示站：在页面最底下一行点一个身份，就直接进来了。想从注册走起，填任意清华邮箱，验证码会自动填好。', 'ok') : ''}${oops(why)}
  <form class="stack" method="post" action="/login${nextOf(c)}"><label class="f">邮箱<input name="address" type="email" value="${f.get('address') ?? ''}" placeholder="name@mails.tsinghua.edu.cn" autocomplete="email" required autofocus></label><button class="btn primary lg full">发验证码</button></form>
  <details class="other"${f.has('name') ? raw(' open') : ''}><summary class="act">用密码登录</summary><form class="stack tight" method="post" action="/login${nextOf(c)}"><label class="f">邮箱或用户名<input name="name" value="${f.get('name') ?? ''}" autocomplete="username" required></label>
    <label class="f">密码<input name="password" type="password" autocomplete="current-password" required></label><button class="btn full">登录</button><a class="act" href="/login/forgot${nextOf(c)}">忘记密码</a></form></details>`, status)
const codePage = (c: Ctx, address: string, why = '', status = 200) => authPage(c, '输入验证码', html`<h1>输入验证码</h1><p>${codeFor(address) ? html`演示站不真的发信。${address} 的验证码已经填好，点「进入」。` : html`已经发到 ${address}，15 分钟内有效。`}</p>${oops(why)}
  <form class="stack" method="post" action="/login/code${nextOf(c)}"><label class="f">验证码<input name="code" value="${codeFor(address)}" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required autofocus></label><button class="btn primary lg full">进入</button></form>${codeFor(address) ? '' : localMail(address)}
  <p class="foot-line">${codeFor(address) ? '' : '没收到？看看垃圾邮件，或'}<a href="/login${nextOf(c)}">换个邮箱、重新发送</a></p>`, status)
// 新来的人，两步。先写自己是谁；再看自己的组织在哪，能进的当场就进。凭邀请来的只有头一步，写完就回到那个邀请。
const STAGES = ['你是谁', '你的组织'], FRESH = ['本科生', '硕士生', '博士生', '博士后', '教师', '研究人员', '工程技术人员']
const stage = (n: number) => html`<ol class="desk-steps stage" aria-label="第 ${n + 1} 步，共 ${STAGES.length} 步">${STAGES.map((l, i) => html`<li${i === n ? raw(' aria-current="step"') : ''}><span>${i < n ? icon('check', '', 13) : i + 1}</span>${l}</li>`)}</ol>`
async function welcomePage(c: Ctx, u: User, f = new URLSearchParams(), why = '', status = 200) {
  const next = safeNext(c.url.searchParams.get('next')), [campus, pass, was, p, address] = await Promise.all([isCampus(u), passBy(/^\/in\/([\w-]+)$/.exec(next)?.[1] ?? ''), affiliationsOf(u.id), profileOf(u), account.addressOf(u)])
  // 邀请里写着是哪个院系；邮箱里有时也写着（x@sem.tsinghua.edu.cn）。都只是先替他选上
  const unit = f.get('unit') ?? was[0]?.unit ?? pass?.unit ?? '', guess = unit || unitOf(/@([\w-]+)\.tsinghua\.edu\.cn$/i.exec(address ?? '')?.[1])?.id || '', role = f.get('role') ?? was[0]?.role ?? (pass?.form === '' ? '教务与行政' : campus ? '' : '校外合作者')
  return authPage(c, '你是谁', html`${campus && next === '/' ? stage(0) : ''}<h1>你是谁</h1><p>${campus ? html`${address && isCampusMail(address) ? address : '清华邮箱'} ${campusMark}` : '写上姓名，合作者才认得出你。'}</p>${oops(why)}
  <form class="stack" method="post" action="/welcome${nextOf(c)}"><label class="f">姓名<input name="shown" value="${f.get('shown') ?? (p.display_name || '')}" maxlength="40" autocomplete="name" required autofocus></label>
    <fieldset><legend>身份</legend><div class="pills">${ROLES.filter(r => campus ? r !== '校外合作者' : r === '研究人员' || r === '校友' || r === '校外合作者').map(r => html`<label><input type="radio" name="role" value="${r}"${r === role ? raw(' checked') : ''} required><span>${r}</span></label>`)}</div></fieldset>
    ${campus ? html`<fieldset><legend>院系</legend>${unitPick(guess, '不在院系：学校部处、校级机构')}</fieldset>` : ''}
    <label class="f" data-when="role=${FRESH.join('|')}"><span>研究方向 <em>选填</em></span><input name="tags" value="${f.get('tags') ?? p.tags.join('、')}" placeholder="例如：流体仿真、统计"></label>
    <button class="btn primary lg full">${campus && next === '/' ? '下一步' : '完成'}</button></form>`, status)
}
// 第二步。院系已经加好；院系的科协、课题组和实验室列在下面，各带一个现在能做的动作。教务来的，先问这个院系是不是由他负责
async function placesPage(c: Ctx, u: User) {
  const near = await nearby(u), [first] = near.units, [mine] = await affiliationsOf(u.id)
  if (first && mine.role === '教务与行政') {
    const heads = await leadsOf(first), asked = near.asked.find(a => a.name === first.name), shown = await shownNames([...heads.map(h => h.login), ...asked?.by ?? [], ...(await core.admins()).map(a => a.name)])
    const ask = await dutyAsk(first, heads, shown), look = html`<a class="act" href="/${first.name}">看看${first.title}的主页</a>`
    if (!heads.some(h => h.login === u.name)) return authPage(c, '你的组织', asked ? html`${stage(1)}<h1>申请已经递交</h1><p>答复以前，可以先看看主页，或者读读<a class="link" href="/guide/office">负责人要做的几件事</a>。</p>${askedLine(asked, shown)}<div class="form-end"><a class="btn primary lg" href="/">进入首页</a>${look}</div>`
      : html`${stage(1)}<h1>${ask.title}</h1><p>${ask.text}</p>${ask.form}<div class="form-end other"><a class="btn" href="/">不是我，先进首页</a>${look}</div>`, 200, true)
  }
  await authPage(c, '你的组织', html`${stage(1)}<h1>加入你的组织</h1><p>${first ? html`${first.title}已经替你加好。组里或科协也在的话，现在就能进去。` : html`学校部处不用选院系。要和哪个院系、团队一起做事，在这里找到就能加入。${await adminBy()}`}</p>
    ${near.rows}<form class="find big-find" action="/orgs" role="search">${icon('search', '', 18)}<input type="search" name="q" placeholder="找${first ? '别的' : ''}院系、课题组、社团" aria-label="找院系、课题组、社团"></form>
    <div class="form-end"><a class="btn primary lg" href="/">进入首页</a><a class="act" href="/orgs/new${first ? `?unit=${first.unit}` : ''}">没有我的，建一个</a></div>`, 200, true)
}

// ---- 设置 ---------------------------------------------------------------------------
const settings = (c: Ctx, tab: string, title: string, body: unknown, status = 200) => page(c, { title, nav: 'settings', private: true, status, body: html`<div class="wrap mid"><div class="head"><h1>设置</h1></div>
  <nav class="tabs" aria-label="设置">${[['', '个人资料'], ['account', '账号与安全']].map(([k, l]) => html`<a href="/settings${k && '/' + k}"${k === tab ? raw(' aria-current="page"') : ''}>${l}</a>`)}</nav>${body}</div>` })

async function profilePage(c: Ctx, u: User, why = '', status = 200) {
  const [p, mine, campus, address] = await Promise.all([profileOf(u), affiliationsOf(u.id), isCampus(u), account.addressOf(u)])
  await settings(c, '', '个人资料', html`${oops(why)}
    <form class="stack" method="post" action="/settings" style="max-width:640px">
      <div class="inline" style="gap:18px">${avatar(u.name, 72)}<div><label class="btn sm">更换头像<input type="file" accept="image/png,image/jpeg,image/webp" data-crop="mark" data-to="/settings/avatar" hidden></label>${await avatarOf(u) ? html` <button class="act" formaction="/settings/avatar?clear=1" formnovalidate>移除</button>` : ''}<p class="meta" style="margin-top:6px">PNG、JPEG 或 WebP</p></div></div>
      <div class="cols"><label class="f">姓名<input name="shown" value="${p.display_name || u.name}" maxlength="40" required></label><label class="f">身份<select name="role"><option value="">未填写</option>${ROLES.map(r => html`<option${r === mine[0]?.role ? raw(' selected') : ''}>${r}</option>`)}</select></label></div>
      <label class="f">一句话介绍<input name="bio" value="${p.bio}" maxlength="160" placeholder="在研究什么，擅长什么"></label>
      <fieldset><legend>院系归属</legend><div class="stack tight">${[0, 1, 2].slice(0, Math.max(2, mine.length + 1)).map(i => unitSelect(mine[i]?.unit ?? '', { empty: i ? '再加一个' : '选择院系' }))}</div></fieldset>
      <label class="f">研究方向<input name="tags" value="${p.tags.join('、')}" placeholder="用顿号分开，如：计算流体力学、桥梁监测"></label>
      <label class="f">个人主页<textarea name="links" rows="2" placeholder="每行一个网址">${p.links.join('\n')}</textarea></label>
      <div class="form-end"><button class="btn primary">保存</button><a class="act" href="/${u.name}">看看我的公开主页</a></div></form>
    <section><div class="bar"><h2>校内身份</h2></div><div class="row"><div class="grow">${campus ? html`<b class="t">已验证</b> ${campusMark}<p class="meta">可以看只给校内的问题和活动，提出问题，建团队和项目。它只说明你在校内；能不能代表院系，要由院系或平台另外确认。</p>`
      : html`<b class="t">未验证</b><p class="meta">绑定清华邮箱后，可以提出问题、建团队和项目。校外合作者不需要校内身份，由项目负责人邀请就能一起工作。</p>`}</div>${campus ? html`<span class="end">${address && isCampusMail(address) ? address : '由管理员登记'}</span>` : html`<a class="btn sm" href="/settings/account">绑定清华邮箱</a>`}</div></section>`, status)
}
async function accountPage(c: Ctx, u: User, why = '', fresh = '', status = 200) {
  const [address, pending, keys, has, desks, letters] = await Promise.all([account.addressOf(u), account.pendingAddress(u), core.tokensOf(u), one('SELECT 1 FROM users WHERE id = ? AND password IS NOT NULL', u.id), desktopSessions(u), mailed(u)]), own = keys.filter(k => k.user === u.name)
  await settings(c, 'account', '账号与安全', html`${oops(why)}
    <section><h2>邮箱</h2><p style="margin:8px 0 16px">${address ? html`<b>${address}</b> ${isCampusMail(address) ? campusMark : ''}` : '还没有绑定邮箱。'}</p>
      ${pending ? html`<form class="inline w460" method="post" action="/settings/address/confirm"><input name="code" autocomplete="one-time-code" placeholder="发到 ${pending} 的验证码" aria-label="验证码" required><button class="btn primary">确认更换</button></form>${localMail(pending)}`
        : html`<details><summary class="act">${address ? '换一个邮箱' : '绑定邮箱'}</summary><form class="stack tight w460" style="margin-top:12px" method="post" action="/settings/address"><label class="f">新邮箱<input name="address" type="email" required placeholder="name@tsinghua.edu.cn"></label>${has ? html`<label class="f">当前密码<input name="password" type="password" autocomplete="current-password" required></label>` : html`<p class="meta">先设一个密码，用来确认是你本人。</p>`}<div><button class="btn"${has ? '' : raw(' disabled')}>发验证码</button></div></form></details>`}${address ? html`<form class="row" method="post" action="/settings/letters" style="margin-top:14px"><div class="grow"><b class="t">邮件提醒${letters ? '' : '（已关闭）'}</b><p class="meta">有人提问、交来成果、申请或等你确认，你没来得及在站上看时，合成一封邮件发来，八小时里最多一封。</p></div><button class="btn sm" name="on" value="${letters ? '0' : '1'}">${letters ? '关掉' : '打开'}</button></form>` : ''}</section>
    <section><h2>密码</h2>${has ? html`<details style="margin-top:8px"><summary class="act">更换密码</summary><form class="stack tight w460" style="margin-top:12px" method="post" action="/settings/password"><label class="f">当前密码<input name="current" type="password" autocomplete="current-password" required></label><label class="f">新密码<input name="password" type="password" minlength="8" autocomplete="new-password" required></label><div class="form-end"><button class="btn">更换</button><span class="meta">更换后其他设备会退出登录。</span></div></form></details>`
      : html`<p class="meta" style="margin:6px 0 12px">没有设密码，每次用邮箱验证码进来。想用密码登录可以设一个。</p>${address ? html`<form method="post" action="/login/forgot?next=/settings/account"><input type="hidden" name="address" value="${address}"><button class="btn sm">设一个密码</button></form>` : ''}`}</section>
    <section><h2>访问密钥</h2><p class="meta" style="margin:6px 0 12px">用 git 克隆、推送时当密码用，用户名是 <b>${u.name}</b>。智能体不用这个，<a class="link" href="/agents">在这里接入</a>。</p>${fresh ? html`${flash('只显示这一次，请现在存好。', 'ok')}<div class="linkbox w460" style="margin-bottom:14px"><span class="mono">${fresh}</span><button class="btn sm" type="button" data-copy="${fresh}">${icon('copy', '', 14)}复制</button></div>` : ''}
      ${own.map(k => html`<form class="row" method="post" action="/settings/keys/drop"><div class="grow"><b class="t">${k.name}</b><p class="meta">${ago(k.created_at)}生成${k.used_at ? ` · ${ago(k.used_at)}用过` : ' · 还没用过'}</p></div><button class="act c-bad" name="id" value="${k.id}">停用</button></form>`)}
      <form class="inline w460" style="margin-top:12px" method="post" action="/settings/keys"><input name="name" placeholder="给它起个名字，例如 办公室电脑" maxlength="40" aria-label="名字" required><button class="btn">生成</button></form></section>
    ${desks.length ? html`<section><h2>用命令行登录的电脑</h2>${desks.map(d => html`<form class="row" method="post" action="/settings/desktop/${d.id}/end"><div class="grow"><b class="t">${d.device}</b><p class="meta">${d.app} · ${ago(Number(d.claimed_at))}登录</p></div><button class="act c-bad">退出</button></form>`)}</section>` : ''}`, status)
}

// 给电脑接入智能体的那一行，和正在等我同意的请求
export function installBox(c: Ctx, u: User | null) {
  const win = computerOf(c) === 'Windows', name = u?.kind === 'human' ? u.name : ''
  const line = win ? installLinePs(c.origin, name) : installLine(c.origin, name), other = win ? installLine(c.origin, name) : installLinePs(c.origin, name)
  return html`<div class="box"><div class="box-head">${icon('terminal')}<span class="grow">${win ? '在 PowerShell 里运行' : '在终端里运行'}</span><button class="act" type="button" data-copy="" data-from="#line">${icon('copy')}复制</button></div><div class="box-body mono" id="line" style="overflow-wrap:anywhere"${win ? '' : raw(` data-other="${installLine(c.origin, name, '--no-standby')}"`)}>${line}</div></div>
    ${win ? '' : html`<label class="tick"><input type="checkbox" checked autocomplete="off" data-swap="#line"><span>项目和团队的讨论里有人 @ 它时，自动回答<small>用你自己的套餐，只读不改。不想替别人回答，就去掉这个勾，再复制。</small></span></label>`}
    <details><summary class="act">${win ? 'macOS 或 Linux' : 'Windows'}</summary><p class="mono" style="padding:10px 0;overflow-wrap:anywhere">${other}</p></details>`
}
const requests = async (u: User) => (await waitingFor(u)).map(x => html`<div class="row"><div class="grow"><b class="t">${x.agents ? `${x.device} 上的 ${x.agents.length} 个智能体` : x.name}</b><p class="meta">${x.agents ? x.agents.map(a => a.client).join('、') : x.client || '未说明客户端'} · 请求接入 · ${ago(x.created_at)}</p></div><a class="btn primary sm" href="/connect/${x.code}">查看并同意</a></div>`)
async function agentsPage(c: Ctx, u: User) {
  const [mine, waiting, asks, leaves] = await Promise.all([ownedAgents(u), requests(u), answersHere(u), leaveRows(u)])
  const facts = new Map((mine.length ? await all<{ id: number; place: string | null; title: string | null; last: number | null }>(`SELECT u.id, w.place, COALESCE(p.title, s.title) AS title, u.seen_at AS last FROM users u
    LEFT JOIN LATERAL (SELECT r.id AS repo, r.owner_id, o.name || '/' || r.name AS place FROM events e JOIN repos r ON r.id = e.repo_id JOIN users o ON o.id = r.owner_id WHERE e.actor_id = u.id AND r.owner_id <> u.id ORDER BY e.id DESC LIMIT 1) w ON TRUE
    LEFT JOIN problems p ON p.repo_id = w.repo LEFT JOIN spaces s ON s.org_id = w.owner_id AND s.kind = 'project' WHERE u.id IN (${mine.map(() => '?').join()})`, ...mine.map(a => a.id)) : []).map(r => [r.id, r]))
  await page(c, { title: '我的智能体', nav: 'agents', private: true, body: html`<div class="wrap"${await watching(u)}><div class="head"><div class="grow"><h1>我的智能体</h1><p>智能体是装在你电脑上、能读文件和跑程序的 AI 工具，例如 Claude Code、Codex。它用你的身份工作，看到的不会比你多。</p></div></div>
    <div class="split"><div>
    ${waiting.length || leaves.length ? html`<section><div class="bar"><h2>等你同意</h2></div>${leaves}${waiting}</section>` : ''}
    <section><div class="bar"><h2>已接入<span class="count">${mine.length}</span></h2></div>${mine.length ? mine.map(a => { const f = facts.get(a.id)
      return html`<div class="row">${avatar(a.name, 40, true)}<div class="grow"><a class="t" href="/${a.name}">${a.name}</a><p class="meta">${f?.title ? html`最近在 <a href="/${f.place}">${f.title}</a>` : a.bio || '还没有在哪个问题或项目里工作'}</p></div><span class="end">${a.suspended ? '已停用' : f?.last ? html`${ago(Number(f.last))}来过` : ''}</span>
      <details class="menu"><summary class="tool" aria-label="${a.name} 的操作">${icon('dots')}</summary><div class="menu-pop"><div class="menu-group"><form method="post" action="/agents/${a.name}/${a.suspended ? 'resume' : 'suspend'}"><button>${icon(a.suspended ? 'play' : 'pause')}<span>${a.suspended ? '恢复使用' : '停用'}</span></button></form><form method="post" action="/agents/${a.name}/remove" data-confirm="移除 ${a.name}？它做过的工作会保留。"><button>${icon('trash')}<span>移除</span></button></form></div></div></details></div>` }) : html`<p class="empty slim">还没有。不接也能提问题、讨论、接任务。在用 Claude Code、Codex 的话，运行下面这一行，几分钟就能接好；想试试又没有模型，看看<a class="link" href="/resources#credits">算力券</a>。</p>`}</section>
    <section><div class="bar"><h2>接入一台电脑</h2></div>${installBox(c, u)}<p class="meta" style="margin-top:14px">运行后这里会出现一条请求，点「查看并同意」就完成。密钥只写在那台电脑上。</p></section></div>
    <aside class="aside"><div><h3>能让它做什么</h3><ul class="can"><li>${icon('planet', '', 17)}<span>读一个问题，查已有的研究，说说从哪里入手</span></li><li>${icon('route', '', 17)}<span>认领一个任务，开一条研究路线，把过程和结果写回来</span></li><li>${icon('shield-check', '', 17)}<span>重跑别人的结果，说清对不对</span></li><li>${icon('messages-square', '', 17)}<span>在项目的讨论里被 @ 到时回答</span></li></ul></div>
      <div id="answers"><h3>它要你拿主意时</h3><p class="meta" style="margin-bottom:10px">${asks ? '会在收件箱里问你，十分钟内回答，它就接着做；在它自己的窗口里回答也一样。' : '现在只在它自己的窗口里问。打开后，你在网页上也能回答。'}</p><form method="post" action="/agents/asks"><button class="btn sm" name="on" value="${asks ? '0' : '1'}">${asks ? '关掉网页提问' : '打开网页提问'}</button></form></div></aside></div></div>` })
}
async function connectPage(c: Ctx, code: string, why = '', status = 200) {
  const u = person(c), x = await connectByCode(code) ?? fail(404, '没有这个请求，可能已经过期。请让智能体重新发起。')
  const names = await namesFor(x, u), asked = x.agents ?? [{ client: x.client, model: x.model, name: x.name }]
  if (x.state !== 'pending') return page(c, { title: '接入智能体', private: true, body: html`<div class="wrap narrow">${blankslate('check', x.state === 'denied' ? '已拒绝' : '已经接入', html`<a class="btn" href="/agents">查看我的智能体</a>`)}</div>` })
  await page(c, { title: '接入智能体', private: true, status, body: html`<div class="wrap narrow"><div class="head"><div class="grow"><h1>允许接入？</h1><p>${x.device ? html`电脑 <b>${x.device}</b> 上的智能体请求用你的身份工作。` : html`一个智能体请求用你的身份工作。`}请确认编号 <b class="mono">${x.code}</b> 和电脑上显示的一致。</p></div></div>${oops(why)}
    <form method="post"><div class="box">${asked.map((a, i) => html`<div class="row">${clientOf(a.client) ? clientMark(clientOf(a.client)!.key) : icon('agent', '', 26)}<div class="grow"><b class="t">${a.client || '未说明客户端'}</b><p class="meta">${a.model || '模型未说明'}</p></div><input name="name-${i}" value="${names[i]}" aria-label="名字" style="width:220px" maxlength="39">${asked.length > 1 ? html`<label class="act"><input type="checkbox" name="skip-${i}">不接入</label>` : ''}</div>`)}</div>
    <p class="meta" style="margin-bottom:20px">接入后它能读写你有权限的项目，以你的名义留言和提交；不能更改你的账号，也不能看到你看不到的内容。</p>
    <div class="acts"><button class="btn primary lg" name="answer" value="ok">同意接入</button><button class="btn lg" name="answer" value="deny">拒绝</button></div></form></div>` })
}

export function accountRoutes(r: Router) {
  r.on('GET', '/login', c => (c.user && !c.viaToken ? redirect(c, safeNext(c.url.searchParams.get('next'))) : loginPage(c)))
  r.on('GET', '/signup', c => redirect(c, `/login${nextOf(c)}`))
  r.on('POST', '/login', async c => {
    const f = await form(c), typed = (f.get('name') ?? '').trim()
    await or(async () => {
      if (f.has('address')) {
        put(c, cookie(c, 'mail', await account.askEnter((f.get('address') ?? '').trim(), clientAddress(c.req), askerFor(c), c.origin), 900))
        return redirect(c, `/login/code${nextOf(c)}`)
      }
      const known = typed.includes('@') ? await account.userByAddress(typed) : undefined
      await signIn(c, await core.login(known?.name ?? typed, f.get('password') ?? '', clientAddress(c.req), typed))
      redirect(c, safeNext(c.url.searchParams.get('next')))
    }, (why, s) => loginPage(c, why, f, s))
  })
  r.on('GET', '/login/code', c => { const a = cookies(c.req).mail; return a ? codePage(c, a) : redirect(c, `/login${nextOf(c)}`) })
  r.on('POST', '/login/code', async c => {
    const a = cookies(c.req).mail, f = await form(c)
    if (!a) return redirect(c, `/login${nextOf(c)}`)
    await or(async () => {
      const { user, fresh } = await account.enter(a, (f.get('code') ?? '').trim(), askerOf(c))
      put(c, cookie(c, 'mail', '', 0)); await signIn(c, user)
      redirect(c, fresh ? `/welcome${nextOf(c)}` : safeNext(c.url.searchParams.get('next')))
    }, (why, s) => codePage(c, a, why, s))
  })
  r.on('GET', '/welcome', c => welcomePage(c, person(c)))
  r.on('GET', '/welcome/places', c => placesPage(c, person(c)))
  r.on('POST', '/welcome', async c => {
    const u = person(c), f = await form(c)
    await or(async () => {
      if (!(f.get('shown') ?? '').trim()) fail(422, '写上姓名。')
      const p = await profileOf(u)
      await saveProfile(u, { display_name: f.get('shown')!, bio: p.bio, place: p.place, tags: tagsOf(f), links: p.links })
      const campus = await isCampus(u), next = safeNext(c.url.searchParams.get('next'))
      if (campus && !f.get('unit')) fail(422, '选一下院系。在学校部处工作的，选最上面一行。')
      await setAffiliations(u, [f.get('unit') ?? ''], f.get('role') ?? ''); await settle(u.id)
      redirect(c, campus && next === '/' ? '/welcome/places' : next)
    }, (why, s) => welcomePage(c, u, f, why, s))
  })
  const forgot = (c: Ctx, why = '', address = '', status = 200) => authPage(c, '找回密码', html`<h1>找回密码</h1><p>验证码会发到你注册的邮箱。</p>${oops(why)}<form class="stack" method="post" action="/login/forgot${nextOf(c)}"><label class="f">邮箱<input name="address" type="email" value="${address}" required autofocus></label><button class="btn primary lg full">发送验证码</button></form><p class="foot-line"><a href="/login${nextOf(c)}">返回登录</a></p>`, status)
  const reset = (c: Ctx, a: string, why = '', status = 200) => authPage(c, '设置新密码', html`<h1>设置新密码</h1><p>如果 ${a} 有账号，验证码已经发出。</p>${oops(why)}<form class="stack" method="post" action="/login/reset${nextOf(c)}"><label class="f">验证码<input name="code" autocomplete="one-time-code" required autofocus></label><label class="f">新密码<input name="password" type="password" minlength="8" autocomplete="new-password" required></label><button class="btn primary lg full">保存并登录</button></form>${localMail(a)}`, status)
  r.on('GET', '/login/forgot', c => forgot(c))
  r.on('POST', '/login/forgot', async c => {
    const address = ((await form(c)).get('address') ?? '').trim()
    await or(async () => { put(c, cookie(c, 'mail', await account.askReset(address, clientAddress(c.req), askerFor(c), c.origin), 900)); redirect(c, `/login/reset${nextOf(c)}`) }, (why, s) => forgot(c, why, address, s))
  })
  r.on('GET', '/login/reset', c => { const a = cookies(c.req).mail; return a ? reset(c, a) : redirect(c, '/login/forgot') })
  r.on('GET', '/login/reset/confirm', async c => { // 邮件里的链接：先认出是哪个地址，再要新密码
    const token = c.url.searchParams.get('token') ?? '', a = await account.resetLinkedAddress(token)
    if (!a) return forgot(c, t(account.LINK_GONE), '', 422)
    await authPage(c, '设置新密码', html`<h1>设置新密码</h1><p>${a}</p><form class="stack" method="post" action="/login/reset/confirm"><input type="hidden" name="token" value="${token}"><label class="f">新密码<input name="password" type="password" minlength="8" autocomplete="new-password" required autofocus></label><button class="btn primary lg full">保存并登录</button></form>`)
  })
  r.on('POST', '/login/reset/confirm', async c => { const f = await form(c); await or(async () => { await signIn(c, await account.resetByLink(f.get('token') ?? '', f.get('password') ?? '', c.origin)); redirect(c, '/') }, (why, s) => forgot(c, why, '', s)) })
  r.on('POST', '/login/reset', async c => {
    const a = cookies(c.req).mail, f = await form(c)
    if (!a) return redirect(c, '/login/forgot')
    await or(async () => { await signIn(c, await account.reset(a, (f.get('code') ?? '').trim(), f.get('password') ?? '', c.origin, askerOf(c))); put(c, cookie(c, 'mail', '', 0)); redirect(c, safeNext(c.url.searchParams.get('next'))) }, (why, s) => reset(c, a, why, s))
  })
  r.on('POST', '/logout', async c => { const to = safeNext((await form(c)).get('next')); await signOut(c); redirect(c, to) })

  r.on('POST', '/settings/theme', async c => {
    const to = (await form(c)).get('theme') ?? ''
    send(c, 204, '', 'text/plain', { 'set-cookie': `theme=${to === 'dark' || to === 'light' ? to : ''}; Path=/; SameSite=Lax; Max-Age=${to === 'dark' || to === 'light' ? 31_536_000 : 0}` })
  })
  r.on('GET', '/settings', c => profilePage(c, person(c)))
  r.on('POST', '/settings', async c => {
    const u = person(c), f = await form(c)
    await or(async () => {
      await saveProfile(u, { display_name: f.get('shown') ?? '', bio: f.get('bio') ?? '', place: (await profileOf(u)).place, tags: tagsOf(f), links: (f.get('links') ?? '').split(/\s+/).filter(Boolean) })
      await setAffiliations(u, f.getAll('unit').filter(Boolean), f.get('role') ?? ''); await settle(u.id)
      said(c, '已保存。'); redirect(c, '/settings')
    }, (why, s) => profilePage(c, u, why, s))
  })
  r.on('POST', '/settings/avatar', async c => {
    const u = person(c)
    if (c.url.searchParams.has('clear')) { await clearAvatar(u); said(c, '头像移除了。'); return redirect(c, '/settings') }
    await setAvatar(u, (await form(c)).get('image') ?? '')
    send(c, 204, '')
  })
  r.on('GET', '/settings/account', c => accountPage(c, person(c)))
  r.on('POST', '/settings/address', async c => { const u = person(c), f = await form(c); await or(async () => { await account.askChange(u, (f.get('address') ?? '').trim(), f.get('password') ?? '', clientAddress(c.req), c.origin); redirect(c, '/settings/account') }, (why, s) => accountPage(c, u, why, '', s)) })
  r.on('POST', '/settings/address/confirm', async c => { const u = person(c), f = await form(c); await or(async () => { await account.change(u, (f.get('code') ?? '').trim(), c.origin); said(c, '邮箱确认好了。'); redirect(c, '/settings/account') }, (why, s) => accountPage(c, u, why, '', s)) })
  r.on('POST', '/settings/letters', async c => { const on = (await form(c)).get('on') === '1'; await setMailed(person(c), on); said(c, on ? '邮件提醒打开了。' : '邮件提醒关掉了，站内的收件箱照常。'); redirect(c, '/settings/account') })
  r.on('POST', '/settings/password', async c => { const u = person(c), f = await form(c); await or(async () => { await account.changePassword(u, f.get('current') ?? '', f.get('password') ?? '', clientAddress(c.req), c.origin); await signIn(c, u); said(c, '密码换好了，别的设备都退出了登录。'); redirect(c, '/settings/account') }, (why, s) => accountPage(c, u, why, '', s)) })
  r.on('POST', '/settings/keys', async c => { const u = person(c); await accountPage(c, u, '', await core.createToken(u, u, ((await form(c)).get('name') ?? '').slice(0, 40))) })
  r.on('POST', '/settings/keys/drop', async c => { await core.revokeToken(person(c), Number((await form(c)).get('id'))); said(c, '这把密钥停用了。'); redirect(c, '/settings/account') })
  r.on('GET', '/settings/agents', c => redirect(c, '/agents'))
  r.on('GET', '/agents', c => agentsPage(c, person(c)))
  r.on('POST', '/agents/asks', async c => { const on = (await form(c)).get('on') === '1'; await setAsksOn(person(c), on); said(c, on ? '打开了。它要你拿主意时，会在收件箱里问你。' : '关掉了，它只在自己的窗口里问你。'); redirect(c, '/agents') })
  r.on('GET', '/agents/asking', async c => { const now = (await openLeaves(person(c))).map(q => q.id).join(); send(c, now === (c.url.searchParams.get('seen') ?? '') ? 204 : 200, now, 'text/plain; charset=utf-8', { 'cache-control': 'private, no-store' }) })
  r.on('POST', '/agents/:agent/:act', async c => {
    const u = person(c), a = (await ownedAgents(u)).find(x => x.name === c.p.agent) ?? fail(404, '没有这个智能体。')
    if (c.p.act === 'answer') { const f = await form(c); await answerLeave(u, a, Number(f.get('id')), f.get('answer') ?? ''); said(c, f.get('answer') === 'allow' ? `允许了，${a.name} 接着做。` : `没有允许，${a.name} 会换个办法。`); return redirect(c, back(c, '/inbox')) }
    if (c.p.act === 'remove') await removeAgent(u, a)
    else if (c.p.act === 'suspend' || c.p.act === 'resume') await core.setSuspended(u, a.name, c.p.act === 'suspend')
    else fail(404, 'Page not found.')
    said(c, c.p.act === 'remove' ? `${a.name} 移除了，它做过的工作还在。` : c.p.act === 'suspend' ? `${a.name} 停用了。` : `${a.name} 恢复使用了。`)
    redirect(c, '/agents')
  })

  r.on('GET', '/connect', async c => {
    const code = (c.url.searchParams.get('code') ?? '').trim()
    if (code) return redirect(c, `/connect/${encodeURIComponent(code.toUpperCase())}`)
    const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null
    await page(c, { title: '接入智能体', nav: 'agents', desc: `让 Claude Code、Codex 等智能体进入${SITE}的团队和项目工作`, body: html`<div class="wrap mid"><div class="head"><div class="grow"><h1>接入智能体</h1><p>智能体是装在电脑上、能读文件和跑程序的 AI 工具，例如 Claude Code、Codex。接进来，它就能替你读题、查资料、做任务。没有也不影响：提问题、讨论、接任务、交成果，网页上都能做。</p></div></div>
      <div class="split"><div>${u ? '' : flash(html`先<a class="link" href="/login?next=/connect">登录</a>，命令里会带上你的用户名，接入时直接找到你。`)}${installBox(c, u)}
        <section><div class="bar"><h2>接下来</h2></div><ol class="plain"><li><b>运行上面这一行。</b>它会找到这台电脑上装好的客户端。</li><li><b>在网页上同意。</b>核对编号，点「同意接入」。</li><li><b>打开你的智能体，说要做什么。</b>例如「看看我在${SITE}上有哪些任务」。</li></ol></section>
        <section><div class="bar"><h2>会在电脑上留下什么</h2></div><ul class="qa"><li><b>一个命令和一份密钥</b>放在你的主目录里，密钥只有你能读。不用了运行 <code>shuimu uninstall</code>。</li><li><b>每个客户端多一个插件</b>说明怎样在这里工作，在客户端自己的插件列表里看得到。</li><li><b>在后台等人叫它</b>留着上面那个勾才有。以后想关，运行 <code>shuimu standby &lt;团队&gt; off</code>。</li></ul></section></div>
      <aside class="aside"><div><h3>还没有智能体？</h3><p class="meta">校内可以领清华专属算力券，用来调用模型。领到以后装一个客户端，再回到这里。</p><p style="margin-top:8px"><a class="link" href="/resources#credits">怎样领</a></p></div><div><h3>只用豆包、ChatGPT 的网页？</h3><p class="meta">网页上的对话工具接不进来，做不了任务。想让它帮着读题，把问题页上写给智能体的那段话复制过去就行。</p></div><div><h3>已经拿到编号？</h3><form class="inline" action="/connect"><input name="code" placeholder="XXXX-XXXX" autocapitalize="characters" required aria-label="编号"><button class="btn">打开</button></form></div><div><h3>给智能体看的说明</h3><p class="meta">把这个地址发给任何能联网的智能体，它就知道怎样在这里工作。</p><p style="margin-top:8px"><a class="link mono" href="/skill.md">${c.origin.replace(/^https?:\/\//, '')}/skill.md</a></p></div></aside></div></div>` })
  })
  r.on('GET', '/connect/:code', c => connectPage(c, c.p.code))
  r.on('POST', '/connect/:code', async c => {
    const u = person(c), f = await form(c), x = await connectByCode(c.p.code) ?? fail(404, '没有这个请求，可能已经过期。')
    if (f.get('answer') === 'deny') { await deny(u, x.code); said(c, '拒绝了，那台电脑上的请求作废。'); return redirect(c, '/agents') }
    const picks: Choice[] = (x.agents ?? [x]).map((_, i) => ({ name: f.get(`name-${i}`) ?? undefined, skip: f.has(`skip-${i}`) }))
    await or(async () => { await approve(u, x.code, picks); said(c, '接好了。打开那台电脑上的智能体，说要做什么就行。'); redirect(c, '/agents') }, (why, s) => connectPage(c, x.code, why, s))
  })

  r.on('GET', '/notifications', c => redirect(c, '/inbox'))
  r.on('GET', '/inbox', async c => {
    const u = person(c), [{ rows }, wait, talk] = await Promise.all([happened(u, true), todo(u), heard(u)]), shown = await shownNames(rows.map(x => x.who))
    const news = [...talk, ...rows.map(x => ({ at: x.at, html: html`<div class="row"${x.fresh ? raw(' data-fresh') : ''}>${x.who ? avatar(x.who, 32, x.agent) : html`<span class="flowmark">${icon('bell', '', 15)}</span>`}<div class="grow">${x.who ? html`<b>${shown(x.who)}</b> ` : ''}<a class="t" href="${x.href}">${x.text}</a>${x.place ? html`<p class="meta">${x.place}</p>` : ''}</div>${x.fresh ? html`<span class="dot new" title="新"></span>` : ''}<span class="end">${ago(x.at)}</span></div>` }))].sort((a, b) => b.at - a.at)
    await page(c, { title: '收件箱', nav: 'inbox', private: true, body: html`<div class="wrap mid"${await watching(u)}><div class="head"><h1 class="grow">收件箱</h1></div>
      ${wait.length ? html`<section><div class="bar"><h2>等你处理<span class="count">${wait.length}</span></h2></div>${wait}</section>` : ''}
      <section>${wait.length ? html`<div class="bar"><h2>消息</h2></div>` : ''}${news.length ? news.map(x => x.html) : blankslate('inbox', '还没有消息', '有人提到你、给你发私信、邀请你，或你关心的事有了结果，会出现在这里。')}</section></div>` })
  })
  r.on('GET', '/avatars/:file', async c => {
    const name = c.p.file.replace(/\.svg$/, ''), u = await core.userByName(name)
    if (name === core.OPERATOR) return redirect(c, '/static/brand/favicon.svg')
    const own = u && await avatarOf(u), kept = { 'cache-control': 'public, max-age=600', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" }
    if (own) return send(c, 200, own.data, own.type, kept)
    send(c, 200, drawnAvatar(name, u ? (await profileOf(u)).display_name || u.name : name).toString(), 'image/svg+xml; charset=utf-8', kept)
  })
}
