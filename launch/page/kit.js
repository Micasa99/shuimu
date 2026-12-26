// 几个脚本共用的小工具：取元素、说一句话、存在本机、和服务器说话、数走到哪一步。
export const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)]
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(x => x != null && x !== false)); return e }
// 题目在逗号后面断行；Safari 的 keep-all 不认逗号，要自己放断行点
export const phrases = text => (text.match(/[^，、：]*[，、：]|[^，、：]+/g) || []).flatMap(x => [x, el('wbr')])
/** 院系的简称：字按次序都在里面就算，经管 认得出 经济管理学院 */
export const skips = (q, s) => { let i = 0; for (const c of s) if (c === q[i]) i++; return i === q.length }
export const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`
export const site = JSON.parse($('#site').textContent), art = new URL('./a/', import.meta.url).href
export const moonFor = no => `${art}n-${String((no - 1) % 24 + 1).padStart(2, '0')}.webp`      // 没有自己的图，就是第几夜的月亮，和题卡上刻的是同一轮（plate.js 的 dayOf）
const query = new URLSearchParams(location.search)
export const from = (query.get('s') || '').replace(/[^\w-]/g, '').slice(0, 20)
/** 动不动。系统设了减少动态效果、或者在页脚关掉了，html 上有 calm：首页由 stage.js 写，广场由 plaza.js 写 */
export const moving = () => !document.documentElement.classList.contains('calm')
/** 去写题。首页会换成当场打开面板（main.js）；别的页面带着那句话回首页去写 */
export const go = { write: (o = {}) => { location.href = `${site.base}#${new URLSearchParams({ write: '', ...o })}` } }
export const wechat = /MicroMessenger/i.test(navigator.userAgent), touch = matchMedia('(hover:none)').matches
export const closed = () => Date.now() >= site.close
export const date = ms => { const d = new Date(ms + 288e5); return `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日` }
export const lastDay = date(site.close - 1), daysLeft = Math.max(0, Math.floor((site.close - 1 + 288e5) / 864e5) - Math.floor((Date.now() + 288e5) / 864e5))

// 无痕模式和存满时会抛错，不能因此写不了题
export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('challenge:' + k)) } catch { return null } },
  set(k, v) { try { v == null ? localStorage.removeItem('challenge:' + k) : localStorage.setItem('challenge:' + k, JSON.stringify(v)); return true } catch { return false } }
}
let saying
export const top = () => $$('dialog[open]').at(-1) || document.body                                 // 最上面那一层
export function say(text, stay) { const n = $('#notice'); top().append(n); n.textContent = text; n.hidden = false; const off = n.onclick = () => { n.hidden = true }; clearTimeout(saying); if (stay !== true) saying = setTimeout(off, stay || Math.max(3600, text.length * 130)) }   // 长的多留一会儿，点一下就收起；stay 的等人点掉
export async function copy(text, done) {
  try { await navigator.clipboard.writeText(text) } catch {
    const t = el('textarea', { value: text, readOnly: true }); t.style.cssText = 'position:fixed;opacity:0'; top().append(t); t.select(); const ok = document.execCommand('copy'); t.remove()
    if (!ok) return say('没有复制成功，请长按选中再复制。')
  }
  say(done)
}
export const token = () => { const b = crypto.getRandomValues(new Uint8Array(16)); return [...b].map(x => x.toString(16).padStart(2, '0')).join('') }
export async function api(method, path, body, key, each) {
  let r
  const raw = body instanceof Blob
  const text = raw ? body : body && JSON.stringify(body)
  const mute = n => { if (body && !leaving) track('no_answer', n, `${method} ${path.split('?')[0]}`) }              // 送出去了，没有答话，或者答话的不是我们
  // 短的那些关了页面也送得完（keepalive 最多 64 KB）：打着字就走的人，最后几句还在
  try { r = await fetch(site.base + 'api/' + path, { method, keepalive: typeof text === 'string' && text.length < 2e4, headers: { ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...(key ? { 'x-key': key } : {}) }, body: text }) } catch { mute(0); throw Object.assign(Error('网络断了。写好的内容还在这台设备上，联网后再点一次。'), { status: 0 }) }
  // 一行一行来的（问答），来一行给一行；中间谁攒着不放，就一起到
  if (each && /ndjson/.test(r.headers.get('content-type'))) {
    let rest = '', v = null; const read = r.body?.getReader(), text = new TextDecoder(), eat = s => { const l = (rest + s).split('\n'); rest = l.pop(); for (const x of l) if (x) { v = JSON.parse(x); if (v.say) throw Error(v.say); each(v) } }
    if (!read) eat(await r.text()); else try { for (let x; !(x = await read.read()).done;) eat(text.decode(x.value, { stream: true })) } catch (e) { throw /[\u4e00-\u9fff]/.test(e.message) ? e : Error('网络断了一下，再点一次。') }
    return v
  }
  const v = await r.json().catch(() => null)
  // 答话的不是我们：学校域名前面有内容防护，拦下时给一张网页，状态也是 404，不能当成“没有这道题”
  if (!v) mute(r.status < 500 ? 403 : r.status)
  if (!v) throw Object.assign(Error(r.status < 500 && body && !raw ? '学校的网络防护拦下了这段文字，多半是里面有像程序命令的英文，例如 select、from、union 连着出现。字都还在，换个写法再试；不好改就写进 Word 或 PDF，当附件传上来。' : '服务器没有答话。写好的内容还在这台设备上，过一会儿再点一次。'), { status: r.status < 500 ? 403 : r.status })
  if (!r.ok) throw Object.assign(Error(v.say || '服务器没有答话。写好的内容还在这台设备上，过一会儿再点一次。'), v, { status: r.status })
  return v
}

// 数走到哪一步。只有这次打开的随机号，不带姓名、邮箱和写的内容；发不出去就算了，不影响写题
const sid = token().slice(0, 16)
let line = []
export function track(name, n, note) { line.push([name, n == null ? undefined : Math.round(n), note]); if (line.length > 30) flush() }
function flush() { if (!line.length) return; const text = JSON.stringify({ sid, u: site.unit?.[0], src: from, rel: site.rel, auto: navigator.webdriver || undefined, list: line }); line = []; try { navigator.sendBeacon(site.base + 'api/e', text) } catch {} }
setInterval(flush, 8000); setTimeout(flush, 1200)                                // 头一次早点送：点开看一眼就走的，也数得到
addEventListener('pagehide', flush); document.addEventListener('visibilitychange', () => { if (document.hidden) flush() })
let wrong = 0, leaving = false
/** 离开本站去登录。没下完的脚本会跟着断，Safari 把它当成出错，不算数 */
export const leave = url => { leaving = true; location.href = url }
addEventListener('pageshow', () => { leaving = false })
const report = (text, where) => { if (!leaving && wrong++ < 5) { track('error', 0, `${text} ${where}`.replace(/https?:\/\/[^/]+/g, '').slice(0, 200)); flush() } }
addEventListener('error', e => { if (e.message) report(e.message, `${e.filename || ''}:${e.lineno}`) })
addEventListener('unhandledrejection', e => report(String(e.reason?.message || e.reason), e.reason?.stack?.split('\n')[1]?.trim() ?? ''))
