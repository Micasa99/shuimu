// 登录和写题是两件事。登录在右上角：首页和写题面板的页眉上各有一个按键（[data-me]），点开是同一张小卡。
// 不登录照样写、照样交。登录了，联系方式替你填好，换一台设备也在「你的题」里找得回来。服务端见 ../sso.ts
import { $, $$, api, el, from, leave, say, site, store, top, track } from './kit.js'

/** 登录有可能带回来的几栏，和它们的叫法 */
export const WHO = { contact: '姓名', role: '身份', department: '院系', email: '清华邮箱' }
/** 表上记着登录的人是代交人 */
export const isFor = (f, m = site.me) => !!m && !!f?.agent?.includes(m.contact)
const writer = () => import('./write.js').then(async m => (await m.dressed, m)), mine = () => store.get('mine') || [], nth = nos => `第\u00a0${nos.join('、')}\u00a0题`

/* ---------- 右上角 ---------- */
export function dress() {
  document.body.classList.toggle('in', !!site.me)
  for (const b of $$('[data-me]')) { b.hidden = !site.sso && !site.me; b.textContent = site.me?.contact ?? '登录'; b.classList.toggle('in', !!site.me); b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', String(!!card && by === b)) }
}
let card = null, by = null
/** 去 Shoal 的某一页。开了带身份的，登录过的带着身份去；不然就是普通链接 */
export const toShoal = path => { const to = path + '?ref=shuimu'; return site.shoal.at + (site.shoal.id && site.me ? '/login/shuimu?next=' + encodeURIComponent(to) : to) }
export const SHOAL = site.shoal && toShoal('/collections/shuimu')
const btn = (className, textContent, onclick) => el('button', { type: 'button', className, textContent, onclick }), p = (className, ...kids) => el('p', { className }, ...kids)
// 写题时会替他填上的：登录带回来的，加上他自己上回填过的
const info = () => { const m = site.me, was = store.get('me'); return was?.contact === m.contact ? { ...m, ...was } : m }
function draw() {
  const m = site.me, all = mine(), yours = all.length > 0 && btn('who-mine', `你的题　${all.length} 道${all.some(x => x.news) ? '，有新回复' : ''}`, () => { close(); writer().then(w => w.list()) })
  if (!m) return card.replaceChildren(...[el('h3', { textContent: '登录' }), p('', '换一台设备，也找得回你交过的题。'), p('', '姓名、院系、邮箱替你填好；不登录也能写、能交。'), btn('primary', '清华统一身份认证登录', () => signIn()), site.called && p('hint', `登录页上写“${site.called}”，没有走错。`), yours].filter(Boolean))
  const has = info(), rest = Object.keys(WHO).filter(k => !has[k]), took = (store.get('took') || []).filter(no => all.some(x => x.no === no && x.sso)), loose = all.filter(x => !x.sso)
  card.replaceChildren(...[el('h3', { textContent: m.contact }), p('hint', '已用清华统一身份认证登录'),
    el('dl', {}, ...Object.keys(WHO).filter(k => k !== 'contact' && has[k]).flatMap(k => [el('dt', { textContent: WHO[k] }), el('dd', { textContent: has[k] })])),
    p('hint', rest.length ? `${rest.map(k => WHO[k]).join('、')}还没有。写题时填一次，以后替你填好。` : '写题时替你填好，在「怎么联系你」里改。'), yours,
    ...(m.desk ? [['收件台', 'desk'], ['数据', 'desk/data']] : []).map(([textContent, to]) => el('a', { className: 'who-mine', style: 'text-decoration:none', href: site.base + to, textContent })),      // 组委会名单里的人（DESK_SSO）
    took.length > 0 && p('hint', `这台设备上的${nth(took)}也记到你名下了。`, btn('link', '取消', () => claim(took, true))),
    loose.length > 0 && p('hint', `这台设备上还有${nth(loose.map(x => x.no))}，不在你名下。`, btn('link', '也记到我名下', () => claim(loose.map(x => x.no)))),
    SHOAL && p('who-to', el('a', { href: SHOAL, textContent: '看大家公开的题', onclick: () => track('shoal', 1, 'card') }), site.shoal.on && el('small', {}, '清华身份已经带到 Shoal。', btn('link', '以后先问我', stopShare))),
    p('who-out', btn('link', '退出登录', signOut), el('small', { textContent: '公用的电脑，用完记得退出' }))].filter(Boolean))
}
/** 点开、收起那张小卡。b 是点的那个按键；不给就挂在右上角 */
export function toggle(b = $$('[data-me]').filter(x => x.offsetParent).at(-1)) {
  if (card) return close()
  by = b ?? null; card = el('div', { className: 'who-card', tabIndex: -1 }); card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', site.me ? '登录的人' : '登录'); draw(); top().append(card)
  const r = by?.getBoundingClientRect(); card.style.top = (r ? r.bottom + 6 : 56) + 'px'; card.style.right = Math.max(14, r ? innerWidth - r.right - 8 : 14) + 'px'
  dress(); card.focus({ preventScroll: true }); addEventListener('pointerdown', outside, true); addEventListener('keydown', escape, true); addEventListener('resize', close)
}
export function close() {
  if (!card) return
  const had = card.contains(document.activeElement); card.remove(); card = null; removeEventListener('pointerdown', outside, true); removeEventListener('keydown', escape, true); removeEventListener('resize', close)
  dress(); if (had) by?.focus({ preventScroll: true }); by = null
}
const outside = e => { if (!card.contains(e.target) && !e.target.closest?.('[data-me]')) close() }, escape = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }      // 面板开着时，Esc 先收小卡，不收面板

async function stopShare() { try { await api('DELETE', 'share', {}); site.shoal.on = false; draw(); say('好，下次再去会先问你。已经在 Shoal 的那一份，在那边的设置里断开。') } catch (e) { say(e.message) } }

/* ---------- 去、回、退出 ---------- */
/** 去登录。在写题就回到写的地方，在首页就回首页 */
export async function signIn(to) {
  const at = $('#w').open ? (await writer()).hold() : { to: 'home' }
  if (!at) return
  close(); try { sessionStorage.setItem('challenge:went', JSON.stringify({ ...at, ...(to && { to }), at: Date.now() })) } catch {}
  say(`正在去清华登录页。${site.called ? `上面写的是“${site.called}”，没有走错。` : ''}`); track('sso')
  leave(`${site.base}sso/go?${new URLSearchParams({ u: site.unit?.[0] ?? '', s: from })}`)
}
const went = () => { try { const x = JSON.parse(sessionStorage.getItem('challenge:went')); sessionStorage.removeItem('challenge:went'); return x && Date.now() - x.at < 18e5 ? x : {} } catch { return {} } }
/** 从登录页回来。how：ok 登录好了，no 没登录成，ip 两边看到的网络地址不一样，down 那边连不上；不给就是自己退回来的。从哪儿去的，回到哪儿 */
export async function back(how) {
  const m = site.me, was = went(); let text = ''
  if (how && !(how === 'ok' && m)) text = ({ down: '清华登录现在连不上，过一会儿再试。', ip: '学校那边和这里看到的网络地址不一样，没认出来。关掉代理，或者连上校园网，再登录一次。' }[how] ?? '没有登录成功。') + '不登录也能写、能交。'      // 说是好了却没认出是谁（比如浏览器不收 cookie），也算没成
  else if (how) text = `${m.contact}，登录好了。${await settle(m, was.typed)}`
  if (was.to === 'write') (await writer()).resume(); else if (was.to === 'edit') await (await writer()).mine(was.key); else if (was.to === 'mine') (await writer()).list()
  dress(); if (text) say(text)
}
// 登录好了，先收拾这台设备：公用的电脑上，前一个人的题和联系方式不带给他；他以前没登录时在这里用同一个名字交的，记到他名下（能取消，取消过的不再自动记）
async function settle(m, typed) {
  const w = await writer(), had = mine(), apart = store.get('apart') || []; w.tidy(m, typed)
  const r = await api('POST', 'mine', { keys: had.filter(x => !x.sso && !apart.includes(x.no)).map(x => x.key), same: true }).catch(() => null)
  if (!r) return ''                                                             // 一时找不回以前的，不耽误写新的
  store.set('mine', had.filter(x => !x.sso || r.list.some(y => y.no === x.no))); r.list.forEach(x => w.remember(x)); store.set('took', r.took); dispatchEvent(new Event('challenge:mine'))
  const found = r.list.filter(x => !had.some(y => y.no === x.no)).length, out = site.show ? r.list.filter(x => r.took.includes(x.no) && x.open === 'on').map(x => x.no) : []
  return (found ? `你在别处交过的 ${found} 道题也找回来了。` : '') + (r.took.length ? `这台设备上的${nth(r.took)}也记到你名下了。` : '') + (out.length ? `${nth(out)}已经公开。` : '')
}
async function claim(nos, drop = false) {
  const keys = mine().filter(x => nos.includes(x.no)).map(x => x.key), w = await writer()
  try { const r = await api('POST', 'mine', { keys, drop }); store.set('mine', mine().map(x => (r.took.includes(x.no) ? { ...x, sso: !drop } : x))); r.list.forEach(x => w.remember(x)) } catch (e) { return say(e.message) }
  const rest = (store.get('apart') || []).filter(no => !nos.includes(no)); store.set('apart', drop ? [...rest, ...nos] : rest); store.set('took', drop ? null : nos); if (card) draw()
}
/** 退出。记在他名下的题、他的联系方式都从这台设备上收走；题还在，登录就回来 */
export async function signOut() {
  try { await api('POST', 'sso/out', {}) } catch (e) { return say(e.message) }
  const m = site.me, had = mine(), left = had.filter(x => !x.sso); close(); site.me = null; store.set('took', null); store.set('mine', left); (await writer()).wipe(m)
  dispatchEvent(new Event('challenge:mine')); dress(); say(`已经退出。${had.length > left.length ? '记在你名下的题从这台设备上收走了，登录就回来。' : ''}`)
}
