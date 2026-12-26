// 埋点里和写题无关的几样：从哪来、第几天来、看到哪一段、待了多久、点了页眉和二维码。数到哪儿、回答什么问题，见 ../README.md 的表。
// 不带编号、不带完整网址，也不带写的内容；「第一次是哪天来的」只记在这台设备上，送出去的只有隔了几天、第几天来。
import { $, $$, site, store, track } from './kit.js'

// 从哪来：对方网站的域名；微信转发时自己在网址后面加的 from= 也认；信里的私人链接记成 link。登录回来的、本站里跳转的不算
const query = new URLSearchParams(location.search), hash = new URLSearchParams(location.hash.slice(1)); let host = ''
try { host = new URL(document.referrer).hostname } catch {}
const from = hash.has('k') ? 'link' : hash.has('in') || host === location.hostname ? '' : /^(singlemessage|groupmessage|timeline)$/.exec(query.get('from'))?.[0] ?? host.slice(0, 60)
if (from) track('from', null, from)

// 隔天又来的：第几天来、离第一次隔了几天
const today = Math.floor((Date.now() + 288e5) / 864e5), was = store.get('came') ?? { first: today, last: today, n: 1 }, now = was.last === today ? was : { ...was, last: today, n: was.n + 1 }
store.set('came', now); if (now.n > 1) track('again', now.n, String(today - now.first))

// 看到了哪一段：往下第一次看到才记
const PARTS = [['#path', 'path'], ['#wall', 'wall'], ['.join', 'join'], ['#faq', 'faq']]; let far = 0
if ('IntersectionObserver' in window) { const eye = new IntersectionObserver(list => { for (const x of list) { const k = PARTS.findIndex(([s]) => x.target.matches(s)) + 1; if (x.isIntersecting && k > far) { far = k; track('seen', k, PARTS[k - 1][1]) } } }, { rootMargin: '0px 0px -35% 0px' }); for (const [s] of PARTS) if ($(s)) eye.observe($(s)) }

// 待了多久：只算页面在眼前的时间，跨过一档记一下。不等到离开才记：微信里关掉页面，常常来不及送
let on = 0; setInterval(() => { if (!document.hidden && [10, 30, 60, 180, 600].includes(++on)) track('stay', on) }, 1000)

document.addEventListener('click', e => {
  const a = e.target.closest?.('a'); if (!a) return
  if (a.closest('.mast nav,.w-links')) track('nav', null, a.hash.slice(1) || a.pathname.split('/').pop()); else if (site.groupLink && a.getAttribute('href') === site.groupLink) track('group', null, a.closest('#meet') ? 'meet' : 'join')
}, true)
// 手机上长按二维码半秒，微信就会来认它。扫没扫、关没关注，网页不知道，这是最接近的一个数
let press = 0; const codes = $$('.join img,#meet img')
for (const i of codes) { i.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') press = setTimeout(() => track('hold', null, i.closest('#join,[data-group]') ? 'group' : 'gzh'), 450) }); for (const off of ['pointerup', 'pointercancel']) i.addEventListener(off, () => clearTimeout(press)) }
