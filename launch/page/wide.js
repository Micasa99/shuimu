// 电脑上才有的几件事，手机不取这个文件：页眉接着用、Tab 和回车走得顺、卡上边写边签名、刻的时候线跑出卡外。
import { $, $$, art, el, site, store, touch } from './kit.js'
import { goTo } from './main.js'
import { word } from './write.js'
import { moving } from './stage.js'
import { typeset } from './type.js'

const w = $('#w'), big = matchMedia('(min-width:761px)'), q = s => $(s, w), who = q('.step[data-key=who]'), next = q('.next'), ask = q('#f-title'), way = $$('.q-way li', w)

/* ---------- 页眉：和页面上是同一条，点哪一节就收起面板走过去 ---------- */
// 收起走的是浏览器的后退，它随后会把页面放回原来的位置，等它放完再滚
const leave = then => { addEventListener('challenge:closed', () => setTimeout(then, 80), { once: true }); q('.w-x').click() }, go = to => leave(() => goTo(to))
// 只接管页内跳转。问题广场沿用页眉的链接，在新标签页打开，写到一半的题留在原处。
const links = $$('.mast nav a').map(a => {
  const link = a.cloneNode(true)
  if (link.matches('[href^="#"]') && link.hash) link.onclick = e => {
    const section = document.getElementById(link.hash.slice(1))
    if (section) { e.preventDefault(); go(section) }
  }
  return link
})
q('.w-kept').after(el('nav', { className: 'w-links', ariaLabel: '本页' }, ...links))
q('.w-home').onclick = e => { e.preventDefault(); go(document.body) }

/* ---------- 位置：手机号挪到最后一行，主按键排在前面；看到的顺序就是 Tab 的顺序 ---------- */
const box = k => q('#f-' + k).closest('.f')
function arrange() { if (big.matches) { box('email').after(box('phone')); q('.w-acts').prepend(next) } else { q('.pair').append(box('phone')); q('.w-acts').append(next) } }
arrange(); big.addEventListener('change', arrange)

/* ---------- 卡上：写的时候就是印出来的排法；名字写到哪儿，卡上就签到哪儿 ---------- */
const face = q('.q-face'), title = q('.q h3')
const cap = q('.q-cap small'), pic = q('.q-art img'), picSrc = pic.src
function setTitle(text) {
  // 正在写时下面地方大，字放大些；写完就照印出来的样子排
  const { size, lines, top } = typeset(text || '写下你的科学问题', w.dataset.step === 'ask' ? 1500 : undefined)
  face.style.setProperty('--t', (size / 12).toFixed(3)); face.style.setProperty('--b', (top / 12).toFixed(3))
  title.replaceChildren(...lines.map(x => el('span', { textContent: x }))); title.classList.toggle('empty', !text)
}
function sync() {
  if (!big.matches || !/write|review/.test(w.dataset.view)) return
  setTitle(ask.value); ask.style.height = 'auto'; ask.style.height = ask.scrollHeight + 'px'
  if (pic.classList.contains('full')) { pic.src = picSrc; pic.classList.remove('full') }
  way[1].textContent = q('#f-contact').value.trim() || '留名字'
}
for (const on of ['input', 'change', 'click']) w.addEventListener(on, sync)
document.fonts.addEventListener?.('loadingdone', () => stepped())   // 字体到了，宽窄会变

/* ---------- 键盘 ---------- */
w.addEventListener('keydown', e => {
  if (!big.matches || e.isComposing) return
  const t = e.target, list = t.id === 'f-department' ? $$('.finds button', who) : []
  if (list.length && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); const i = list.findIndex(b => b.classList.contains('on')), j = (i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + list.length) % list.length; list.forEach((b, k) => b.classList.toggle('on', k === j)); return }
  if (e.key !== 'Enter') return
  const on = list.find(b => b.classList.contains('on'))
  if (on) { e.preventDefault(); on.click() } else if (t.matches('.w-body input:not([type=checkbox],[type=radio],[type=file])') || (t.matches('.w-body textarea') && (e.metaKey || e.ctrlKey))) { e.preventDefault(); next.click() }
})
q('.eggs').addEventListener('click', e => { for (const b of $$('.eggs button', w)) b.setAttribute('aria-pressed', String(b === e.target)); sync() })

/* ---------- 页面最后一幕：和面板第一步摆成同一幅 ---------- */
const last = $('.last'), first = $('#ask')
$('.q-cap', last).replaceChildren(el('small', { textContent: cap.dataset.first }), el('span')); $('.q-by', last).replaceWith(q('.q-way').cloneNode(true))
q('.step .say').textContent = $('.side p', last).textContent = q('.step .say').textContent.replace(/(\d) (?=[月日])|(月) (?=\d)/g, '$1$2\u00a0')   // 日期不从中间断行
$('.side .primary', last).firstChild.data = '下一步'; $('.side .primary', last).before(q('.eggs').cloneNode(true))
$$('.eggs button', last).forEach((b, i) => { b.onclick = () => { $$('.eggs button', w)[i].click(); first.placeholder = ask.placeholder; first.focus() } })

/* ---------- 填好的表直接拖进来 ---------- */
let over = 0
const dropping = on => { clearTimeout(over); (w.open ? w : last).classList.toggle('drop', on) }
addEventListener('dragover', e => { if (!big.matches || ![...e.dataTransfer?.types ?? []].includes('Files')) return; e.preventDefault(); dropping(true); over = setTimeout(dropping, 180, false) })
addEventListener('drop', e => { const f = e.dataTransfer?.files[0]; if (!f || !big.matches) return; e.preventDefault(); dropping(false); word(f) })

/* ---------- 换步 ---------- */
let where = ''
function stepped() {
  if (!w.open) where = ''
  if (!big.matches || !w.open) return
  // 看交过的题时，垫在下面的这张也写上那道题的号和题目，免得先闪一下空卡
  const no = w.dataset.view === 'card' && +/\d+/.exec(q('.no')?.textContent ?? '')?.[0], x = no && (store.get('mine') || []).find(y => y.no === no)
  if (x) { setTitle(x.title); pic.src = picSrc; pic.classList.remove('full'); cap.textContent = `第 ${no} 题`; q('.q-cap span').textContent = ask.value.trim() === x.title ? q('#f-department').value : '' } else sync()
  if (w.dataset.view === 'list' && q('.row')) peek(q('.row'))
  if (document.activeElement === q('.w-home')) q('.w-page').focus({ preventScroll: true })
  // 只在换步的那一下放焦点，别在人家打字时抢
  const now = w.dataset.view + w.dataset.step, moved = now !== where; where = now
  if (moved && !touch && w.dataset.step === 'who') { const empty = $$('.f', who).find(f => !$('input[type=radio]', f) ? !$('input', f).value && $('input', f).id !== 'f-phone' : !$('input:checked', f)); ($('input', empty) ?? q('#agree') ?? next).focus({ preventScroll: true }) }
}

/* ---------- 交完以后那一列：要紧的留在外面，其余收进一行 ---------- */
let restOpen = false
function tidy() {
  if (!big.matches || w.dataset.view !== 'card') return
  const page = q('.w-page'), share = $('.p-share', page), shot = q('.shot')
  if (!$('.p-rest', page)) {
    const rest = el('details', { className: 'p-rest', open: restOpen, ontoggle: () => { restOpen = rest.open } }, el('summary', { textContent: $('.p-gifts', page) ? '接着改、附件、撤回' : '附件、修改、撤回' }), ...$$(($('.p-gifts', page) ? '.p-parts,' : '') + '.p-files,.do,.more', page))
    // 私人链接是在别处找回这道题的唯一凭据，不收起来
    const copy = $$('.do button', rest).find(b => b.textContent === '复制修改链接')
    if (copy) { copy.className = 'link'; $('.line', page).append(copy) }
    page.append(rest)
  }
  // 电脑上最顺手的是复制了去微信、邮件里粘贴；浏览器不给复制图片的，就让“保存图片”站前面
  if (share && shot && !$('.primary', share)) {
    const save = $('a[download]', share)
    if (window.ClipboardItem && navigator.clipboard?.write) share.prepend(el('button', { type: 'button', className: 'primary', textContent: '复制图片', onclick: async e => {
      const b = e.currentTarget, png = new Promise((ok, no) => { const c = el('canvas', { width: shot.naturalWidth, height: shot.naturalHeight }); c.getContext('2d').drawImage(shot, 0, 0); c.toBlob(x => (x ? ok(x) : no()), 'image/png') })
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); b.textContent = '复制好了，去粘贴吧'; setTimeout(() => { b.textContent = '复制图片' }, 2600) } catch { b.remove(); save?.classList.add('primary') }
    } }))
    else save?.classList.add('primary')
  }
}
/* ---------- 你的题：指到哪一道，左边就摆出哪一张 ---------- */
function peek(row) {
  const x = (store.get('mine') || [])[$$('.row', w).indexOf(row)]
  if (!x) return
  setTitle(x.title); cap.textContent = $('small', row).textContent; q('.q-cap span').textContent = ''
  pic.src = x.art ? site.base + x.art : art + 'moon-sky.webp'; pic.classList.add('full')
}
for (const on of ['mouseover', 'focusin']) w.addEventListener(on, e => { const row = big.matches && w.dataset.view === 'list' && e.target.closest?.('.row'); if (row) peek(row) })

/* ---------- 刻夜空的线从卡里跑出来，铺到左边的白纸上，和首屏的黑线是一种笔触；刻好了收回去 ---------- */
const rays = el('canvas', { className: 'rays', width: 0, height: 0, ariaHidden: 'true' }); q('.w-card').prepend(rays)
const noise = n => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x) }, ROWS = 66
// 第 i 行夜空（从下往上数）刻到版的左边，是整块版刻到几成的时候。次序和 plate.js 排刀的一样：夜空和月面按高低混着刻
const turn = Array.from({ length: ROWS }, (_, i) => { const y = 1 - (i + .5) / ROWS; let n = i; for (let k = 0; k < 58; k++) { const m = -1 + (k + .5) / 29; if (.5 - .4 * (m * .955 - Math.sqrt(1 - m * m) * .296) > y) n++ } return (n + 12 + noise(i) * 8) / 158 })
let raf = 0, back = 0
function fly() {
  const live = q('.live')
  if (raf || !live || !big.matches || !moving() || matchMedia('(prefers-reduced-motion:reduce)').matches) return
  const C = live.offsetWidth, S = C * .8483, W = live.getBoundingClientRect().left + 6, pitch = S / ROWS, dpr = Math.min(2, devicePixelRatio), pad = pitch, g = rays.getContext('2d')
  if (W < 96) return                                                          // 竖着拿的平板左边没有白，线伸不开就不画
  rays.width = W * dpr; rays.height = (S + 2 * pad) * dpr; rays.style.cssText = `width:${W}px;height:${S + 2 * pad}px;top:${live.offsetTop + C * .0758 - pad}px`
  const scale = /刻图/.test(live.textContent) ? .8 : 1, born = [], pen = getComputedStyle(w).color, edge = C * .0758
  const reach = turn.map((_, i) => W * Math.min(1.25, .2 + .5 * noise(i * 3 + 1) + .75 * noise(i * 7 + 5) ** 3))
  back = 0
  const frame = now => {
    raf = 0
    const p = parseFloat(w.style.getPropertyValue('--s3') || 0) / scale, home = back ? (now - back) / 900 : 0
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, S + 2 * pad); g.fillStyle = pen
    if (!live.isConnected || home > 1.6) return void (rays.width = 0)
    turn.forEach((at, i) => {
      if (p < at) return
      const t = Math.min(1, (now - (born[i] ??= now)) / 1300), out = 1 - (1 - t) ** 3, r = Math.min(1, Math.max(0, home * 1.25 - noise(i + 40) * .5)), len = reach[i] * out * (1 - r * r * (3 - 2 * r))
      if (len < 2) return
      const y0 = S - (i + .5) * pitch, h = pitch * .35, y = x => pad + y0 + (Math.sin(x / S * 9 + y0 / S * 12.2) * .1 + Math.sin(x / S * 23 + i) * .03) * pitch, thick = x => h * Math.min(1, ((len + x) / (len * .62)) ** .8)
      g.beginPath()
      for (let x = 0; x >= -len; x -= 9) g.lineTo(W + x, y(x - edge) - thick(x))
      g.lineTo(W - len, y(-len - edge))
      for (let x = -Math.floor(len / 9) * 9; x <= 0; x += 9) g.lineTo(W + x, y(x - edge) + thick(x))
      g.fill()
    })
    raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)
}
function sky() { const s = w.dataset.card; if (s === 'cut') fly(); else if (raf && !back) back = performance.now() }

new MutationObserver(tidy).observe(q('.w-page'), { childList: true, subtree: true })
new MutationObserver(() => { stepped(); tidy(); sky() }).observe(w, { attributes: true, attributeFilter: ['open', 'class', 'data-step', 'data-view', 'data-card'] })
stepped()
