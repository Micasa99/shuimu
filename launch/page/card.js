// 画两种图：交完题的题卡，和院系海报。微信里不能点一下就存图，所以都先显示出来，长按保存或直接转发。
// 图都用 data: 地址，不用 blob:，微信里长按才稳。
import { $, art, clamp, el, lastDay, site, touch } from './kit.js'
import { dayOf, plate, tips } from './plate.js'
import { typeset } from './type.js'
import { moving } from './stage.js'

const load = async src => { const i = new Image(); i.src = src; await i.decode(); return i }
const SERIF = '"Title Serif","Songti SC","Noto Serif CJK SC",serif', PURPLE = '#4c3f60', INK = '#1f1d1a', GREY = '#5f5b54'
// 用户写的字常常不在页面的字体子集里，这里等整套宋体；四秒等不到就用手机自己的字体
const ready = text => Promise.race([document.fonts.load(`400 60px "Title Serif"`, text), new Promise(r => setTimeout(r, 4000))]).catch(() => {})
function lines(g, text, width, most) {
  const out = ['']
  for (const c of text) { if (g.measureText(out.at(-1) + c).width > width && !/[，。、：；？！）」』]/.test(c)) out.push(''); out[out.length - 1] += c }
  if (out.length > most) { out.length = most; out[most - 1] = out[most - 1].slice(0, -1) + '…' }
  return out
}
// 先在逗号后面断，一句一行；字缩到最小还放不下，再从中间断
function fit(g, text, big, most, width = 920, small = 46) {
  const parts = text.match(/[^，、：；]*[，、：；]|[^，、：；]+/g) || [text]
  for (let size = big; size >= small; size -= 4) { g.font = `400 ${size}px ${SERIF}`; if (parts.length <= most && parts.every(x => g.measureText(x).width <= width)) return { size, text: parts } }
  for (let size = big; size >= small; size -= 4) { g.font = `400 ${size}px ${SERIF}`; const text2 = lines(g, text, width, 9); if (text2.length <= most && text2.at(-1).length > 3) return { size, text: text2 } }
  g.font = `400 ${small}px ${SERIF}`; return { size: small, text: lines(g, text, width, most + 1) }
}
async function sheet(height, paint) {
  const c = el('canvas', { width: 1080, height }), g = c.getContext('2d'), paper = await load(art + 'paper.webp')
  g.drawImage(paper, 0, 0, 1080, height)
  await paint(g, (text, x, y, font, color = INK, align = 'left') => { g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(text, x, y); g.textAlign = 'left' })
  return c.toDataURL('image/jpeg', .92)
}
function reveal(url, name, alt) {
  const top = el('dialog', { className: 'pic', ariaLabel: alt }, el('img', { src: url, alt }), el('p', { textContent: touch ? '长按图片，保存或转发' : '' }, !touch && el('a', { href: url, download: name, textContent: '保存图片' })), el('button', { type: 'button', className: 'quiet', textContent: '关上', onclick: () => top.close ? top.close() : top.remove() }))
  top.addEventListener('close', () => top.remove()); top.addEventListener('click', e => { if (e.target === top) top.close() })
  document.body.append(top); top.showModal ? top.showModal() : top.setAttribute('open', '')
}
const foot = async (g, put, y, code, words, w = 1080, m = 80) => {
  const [qr, logo] = await Promise.all([load(code), load(art + 'lockup.webp')]), k = (w - 2 * m) / 920, q = 164 * k * 1.12
  g.fillStyle = PURPLE; for (const i of [0, 1, 2]) g.fillRect(m + i * 309 * k, y, 301 * k, 4 * k)
  words.forEach(([t, size, color], i) => put(t, m, y + (66 + i * 44) * k, `400 ${size * k}px ${SERIF}`, color))
  g.drawImage(logo, m, y + 176 * k, 330 * k, 330 * k * logo.naturalHeight / logo.naturalWidth)
  g.fillStyle = '#fff'; g.fillRect(w - m - q, y + 34 * k, q, q); g.drawImage(qr, w - m - q, y + 34 * k, q, q)
}

/* ---------- 交完那张卡：刻的过程、进度、最后存下来的图，都是这一张画布 ---------- */
export const W = 1200, H = 1740, P = 91, S = W - 2 * P, LINE = 1420
const GROUND = '#fbf8f1', ease = t => 1 - (1 - t) ** 3, nap = ms => new Promise(r => setTimeout(r, ms))
const frames = (ms, f, alive) => new Promise(ok => { const t0 = performance.now(), run = now => { if (!alive()) return ok(false); const t = clamp((now - t0) / ms); f(t); t < 1 ? requestAnimationFrame(run) : ok(true) }; requestAnimationFrame(run) })
/** 一张活的题卡。fresh：刚交，要当场刻；from：接着上次刻到的地方。on(状态, 进度)：hold 停着等人写、cut 在刻、print 上色、done 刻好了。
    hold：题还没写完整，刻到几成就停住；feed 往前推一点，release 是写完了，接着刻完。
    配图服务在画的时候，刻得快慢跟着它估计还要多久；图到了先按那张图刻线，再上色。没接服务就几秒刻完这轮月亮。 */
export function live(x, { fresh = false, from = 0, hold = null, on = () => {} } = {}) {
  const c = el('canvas', { width: W, height: H, ariaHidden: 'true' }), top = el('canvas', { className: 'tips', width: 700, height: 700, ariaHidden: 'true' }), g = c.getContext('2d'), t2 = top.getContext('2d')
  const bar = el('div', { className: 'live-bar', innerHTML: '<i></i><i></i><i></i><p><span></span><b></b></p>' }), [words, count] = bar.querySelectorAll('span,b')
  bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', '刻题卡')
  const box = el('figure', { className: 'live' }, c, hold != null && el('img', { className: 'ghost', src: art + 'moon-1.webp', alt: '' }), top, bar), still = !moving() || matchMedia('(prefers-reduced-motion:reduce)').matches
  let alive = true, p = 0, arrived = null, want = hold, wake = () => {}
  const picture = src => { arrived = src; wake() }
  const tell = (state, q) => { p = q; box.dataset.state = state; box.style.setProperty('--p', q.toFixed(4)); const n = Math.min(99, Math.floor(q * 100)); if (state === 'hold') { words.textContent = '写清楚了，就开刻'; return on(state, q) } if (count.textContent !== n + '%') { count.textContent = n + '%'; bar.setAttribute('aria-valuenow', n) } const say = state === 'print' ? '正在上色' : x.art?.making || arrived ? '正在为你刻图' : '正在为你刻题卡'; if (words.textContent !== say) words.textContent = say; on(state, q) }
  const run = async () => {
    const f = x.form, sign = () => [x.form.open === '公开姓名' && x.form.contact, x.form.department].filter(Boolean).join('　')
    const [paper, moon] = await Promise.all([load(art + 'paper.webp'), load(art + 'moon-tone.webp'), ready(f.title + f.contact + f.department)])
    const put = (text, a, b, font, color = INK, align = 'left') => { g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(text, a, b); g.textAlign = 'left' }
    const blank = () => { g.fillStyle = GROUND; g.fillRect(P, P, S, S) }
    g.drawImage(paper, 0, 0, W, H); blank(); g.strokeStyle = '#493c3630'; g.lineWidth = 2; g.strokeRect(P - 1, P - 1, S + 2, S + 2)
    const caption = () => { const y = 1116, h = 76; g.drawImage(paper, 0, paper.naturalHeight * y / H, paper.naturalWidth, paper.naturalHeight * h / H, 0, y, W, h); put(`第 ${x.no} 题`, P, 1172, `400 36px ${SERIF}`, PURPLE); put(sign(), W - P, 1172, `400 36px ${SERIF}`, PURPLE, 'right') }
    caption()
    const set = typeset(f.title)                                                 // 和写的时候同一个排法，交的那一下字不动
    set.lines.forEach((t, i) => put(t, P - 3, set.top + i * set.size * 1.34, `400 ${set.size}px ${SERIF}`))
    const cutter = (pic, o) => { const to = plate(g, S, pic, { ground: GROUND, ...o }); return q => { g.save(); g.translate(P, P); const list = to(q); g.restore(); if (!still) tips(t2, 700, list.map(([a, b]) => [a / S * 700, b / S * 700])) } }
    const print = async src => load(site.base + src).catch(() => null)
    let go = null; const moonly = lanes => (go ??= cutter(moon, { moon: true, day: dayOf(x.no), lanes }))
    if (want != null) {
      moonly(16); tell('hold', 0)
      while (alive && want != null) if (p < want - .0005) { p = still ? want : Math.min(want, p + Math.max(.0007, (want - p) * .045)); go(p); tell('hold', p); await new Promise(requestAnimationFrame) } else await new Promise(ok => { wake = ok })
      if (!alive) return
      caption(); from = p; fresh = true                                         // 署不署名是最后才选的
    }
    const final = x.art?.src && !fresh ? await print(x.art.src) : null
    if (final) { g.drawImage(final, P, P, S, S); return end() }
    if (still || (!fresh && !x.art?.making)) { moonly(14)(1); if (x.art?.making) await new Promise(ok => { wake = ok; if (arrived !== null) ok() }) }
    else if (x.art?.making) {
      // 估着刻：到平常要的时间刻到八成多，再往后越来越慢，图到了才收尾
      moonly(8); const t0 = performance.now() - (x.art.ago || 0), usual = Math.max(12e3, x.art.usual || 6e4), at = () => from + (.94 - from) * (1 - Math.exp(-2.3 * (performance.now() - t0) / usual))
      while (alive && arrived === null) { const q = Math.max(p, at()); go(q); tell('cut', Math.max(from, q * .8)); await new Promise(requestAnimationFrame) }
      const q0 = Math.max(p / .8, .01); await frames(900, t => { go(q0 + (1 - q0) * t); tell('cut', .8 * (q0 + (1 - q0) * t)) }, () => alive)
    } else {
      moonly(16)(from)
      if (!await frames(Math.max(from && 2600, 7200 * (1 - from)), t => { const q = from + (1 - from) * t; go(q); tell('cut', q) }, () => alive)) return
    }
    if (!alive) return
    if (arrived) {
      const pic = await print(arrived)
      if (pic && !still) {
        const go = cutter(pic, { over: true, lanes: 20 })
        await frames(3000, t => { go(t); tell('cut', .8 + .1 * t) }, () => alive)
        // 上色：从下往上一条一条压上去，每条压几遍，边就是软的
        const bands = 48, h = S / bands
        await frames(1700, t => { const top_ = Math.floor(t * (bands + 12)); g.save(); g.beginPath(); g.rect(P, P, S, S); g.clip(); g.globalAlpha = .2; for (let i = Math.max(0, top_ - 12); i <= Math.min(bands - 1, top_); i++) g.drawImage(pic, 0, pic.naturalHeight * (1 - (i + 1) / bands), pic.naturalWidth, pic.naturalHeight / bands, P, P + S - (i + 1) * h, S, h + 1); g.restore(); tell('print', .9 + .1 * t) }, () => alive)
      }
      if (pic) g.drawImage(pic, P, P, S, S)
    }
    if (alive) end()
    async function end() {
      // 先让“正在刻”退场，再印页脚，不叠字
      t2.clearRect(0, 0, 700, 700); if (!still && bar.isConnected) { bar.classList.add('off'); await nap(260) }
      await foot(g, put, LINE, `${site.base}qr/q/${x.share.code}.svg?s=c`, [[site.contest + ' · 征题', 32, INK], [`扫码给这道题点个赞，也写下你的。${lastDay}截止。`, 24, GREY]], W, P)
      const shot = el('img', { className: 'shot', alt: `题卡：${f.title}`, src: c.toDataURL('image/jpeg', .9) }); await shot.decode().catch(() => {})
      if (!alive) return
      box.append(shot); tell('done', 1); await nap(700); c.remove(); top.remove(); bar.remove()
    }
  }
  run().catch(e => { console.error(e); box.dataset.state = 'failed'; on('failed', 1) })
  return { el: box, picture, feed(q) { if (want != null && q > want) { want = q; wake() } }, release(now) { x = now; want = null; wake() }, get held() { return want != null }, get p() { return p }, get src() { return box.querySelector('.shot')?.src }, stop() { alive = false; wake() } }
}
export async function poster(n, name, title) {
  await ready(title + name)
  const url = await sheet(1620, async (g, put) => {
    g.drawImage(await load(`${art}p-${n}.webp`), 80, 80, 920, 920)
    put('拟题示例', 80, 1076, `400 30px ${SERIF}`, PURPLE); put(name, 1000, 1076, `400 30px ${SERIF}`, PURPLE, 'right')
    const { size, text } = fit(g, title, 76, 2)
    text.forEach((t, i) => put(t, 78, 1184 + i * size * 1.34, `400 ${size}px ${SERIF}`))
    await foot(g, put, 1382, `${site.base}qr/${n}.svg?s=h`, [['你真正想问的是什么？', 34, INK], [`${site.contest}正在征题`, 24, GREY], [`${lastDay}以前，从一句话写起。这道是拟题示例，未经院系审定`, 20, GREY]])
  })
  reveal(url, `征题海报-${name}.jpg`, `${name}征题海报`)
}
