// 写在各栏里的图。写题的页面、自己的题、问题广场、收件台，四处用的是这一份：压小、排版、点开看大图。
// 不引 kit.js：收件台那一页没有它要的东西。样子在 pics.css。
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(x => x != null && x !== false)); return e }
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`

/** 压小：长边最多 side，转正，铺白底，重新画一遍。拍摄的地点、时间、机型都写在原文件里，画过一遍就没有了。打不开的回 null */
export async function shrink(file, { side = 2000, each = 9e5 } = {}) {
  const url = URL.createObjectURL(file), img = new Image(); img.src = url
  try { await img.decode() } catch { return null } finally { setTimeout(() => URL.revokeObjectURL(url), 1000) }
  // 截图、曲线图要字和线清楚，先按最好的来；一次只能送不到 1 MB，太大了才降一点，再不行就缩小
  for (const [s, q] of [[side, .9], [side, .8], [side * .8, .8], [side * .64, .76], [side * .5, .7]]) {
    const k = Math.min(1, s / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k)), c = el('canvas', { width: w, height: h }), g = c.getContext('2d')
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h)
    const out = type => new Promise(ok => c.toBlob(ok, type, q)); let b = await out('image/webp'); if (b?.type !== 'image/webp') b = await out('image/jpeg')      // Safari 不会写 WebP，给的是 PNG
    if (b && b.size <= each) return { blob: b, w, h }
  }
  return null
}
/** 裁成方的，给题卡用。差不多方的取中间一块；很宽很长的图（曲线、截图）整张放进去，两边留白，不切掉坐标轴 */
export async function square(src, side = 1200) {
  const img = new Image(); img.src = src; try { await img.decode() } catch { return null }
  const w = img.naturalWidth, h = img.naturalHeight, r = w / h, whole = r > 1.65 || r < .62, k = (whole ? Math.min : Math.max)(side / w, side / h), c = el('canvas', { width: side, height: side }), g = c.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, side, side); g.imageSmoothingQuality = 'high'; g.drawImage(img, (side - w * k) / 2, (side - h * k) / 2, w * k, h * k)
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', .88))
}
/** 粘贴、拖进来的东西里有哪些是图 */
export const images = data => [...data?.files ?? []].filter(f => /^image\//.test(f.type))

/** 一组图：每行自己排齐，一张的不撑满，很长的截图先露上半截。list 是 { src, w, h, say } */
export function figures(list, base = '') {
  const box = el('div', { className: 'figs' })
  box.append(...list.map((p, i) => {
    const r = Math.min(3.2, Math.max(.7, p.w / p.h)), f = el('figure', {}, el('button', { type: 'button', ariaLabel: `看大图${p.say ? '：' + p.say : ''}`, onclick: () => zoom(list, i, { base }) }, el('img', { src: base + p.src, alt: p.say || '', loading: 'lazy', decoding: 'async', width: p.w, height: p.h })), p.say && el('figcaption', { textContent: p.say }))
    f.style.setProperty('--r', r.toFixed(3)); if (p.w / p.h < .7) f.classList.add('tall'); return f
  }))
  return box
}

/** 大图。左右滑、方向键翻；edit 是本人在看：能写图说、能拿掉、能拿去做题卡。edit = { say(p, text), drop(p), card(p) } */
export function zoom(list, at = 0, { base = '', edit } = {}) {
  const track = el('div', { className: 'zoom-in' }), n = el('span', { className: 'zoom-n' }), close = el('button', { type: 'button', className: 'zoom-x', ariaLabel: '关上', innerHTML: svg('M6 6l12 12M18 6 6 18') })
  const go = (k, smooth = true) => track.scrollTo({ left: k * track.clientWidth, behavior: smooth ? 'smooth' : 'instant' }), arrow = (d, k, label) => el('button', { type: 'button', className: 'zoom-go ' + (k < 0 ? 'prev' : 'next'), ariaLabel: label, innerHTML: svg(d), onclick: () => go(at + k) })
  const prev = arrow('M15 5l-7 7 7 7', -1, '上一张'), next = arrow('M9 5l7 7-7 7', 1, '下一张'), d = el('dialog', { className: 'zoom', ariaLabel: '大图' }, track, el('div', { className: 'zoom-top' }, n, close), prev, next)
  track.append(...list.map(p => {
    const words = edit ? el('input', { value: p.say || '', maxLength: 120, placeholder: '写一句图说，选填', ariaLabel: '图说', enterKeyHint: 'done' }) : p.say && el('p', { textContent: p.say })
    if (edit) { words.onchange = () => edit.say(p, words.value.trim()); words.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) words.blur(); e.stopPropagation() } }
    // 很长的截图铺满宽度，上下滑着看，不缩成一条
    return el('figure', { className: p.h / p.w > 1.7 ? 'long' : '' }, el('img', { src: base + p.src, alt: p.say || '', width: p.w, height: p.h }), el('figcaption', {}, words, edit?.card && el('button', { type: 'button', className: 'zoom-drop', textContent: '用作题卡的图', onclick: () => { d.close(); edit.card(p) } }), edit && el('button', { type: 'button', className: 'zoom-drop', textContent: '拿掉这张', onclick: () => { d.close(); edit.drop(p) } })))
  }))
  const tell = () => { n.textContent = list.length > 1 ? `${at + 1} / ${list.length}` : ''; prev.hidden = at < 1; next.hidden = at > list.length - 2 }
  track.onscroll = () => { const k = Math.round(track.scrollLeft / track.clientWidth); if (k !== at) { at = k; tell() } }
  close.onclick = () => d.close(); track.onclick = e => { if (!e.target.closest('img,figcaption')) d.close() }
  d.onkeydown = e => { if (e.key === 'ArrowLeft') go(at - 1); else if (e.key === 'ArrowRight') go(at + 1); else return; e.preventDefault(); e.stopPropagation() }
  // 手机上看大图，顺手就按返回：先关这一张，不让写题的页面跟着收起来
  let back = true; history.pushState({ ...history.state, zoom: 1 }, ''); const gone = () => { removeEventListener('popstate', gone); back = false; if (d.open) setTimeout(() => d.close()) }; addEventListener('popstate', gone)
  d.addEventListener('close', () => { removeEventListener('resize', keep); if (edit && document.activeElement?.matches?.('.zoom input')) document.activeElement.blur(); if (back) history.back(); setTimeout(() => d.remove(), 60) })
  const keep = () => go(at, false); addEventListener('resize', keep)
  document.body.append(d); d.showModal(); go(at, false); tell(); d.tabIndex = -1; d.focus({ preventScroll: true })
}
