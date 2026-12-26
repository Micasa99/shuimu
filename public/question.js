// 题目的几页：栏目贴到顶上以后有了底，题名站到它的末尾；图版在镜头下；题面、现场、检验就地翻；题卡随指针轻轻侧过来，能存成图片。
// 页面不靠它也能读：三份题面各有自己的地址，图版是普通图片。
;(function () {
  const $ = s => document.querySelector(s), page = $('.problem-page')
  if (!page) return
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, tabs = page.querySelector(':scope>.tabs'), again = $('.again')
  const gone = (from, to, name) => from && to && new IntersectionObserver(([e]) => to.classList.toggle(name, !e.isIntersecting)).observe(from)
  gone($('.problem-page>.crumb'), tabs, 'stuck'); gone($('.question h1') ?? $('.problem-page>.crumb'), again, 'on')

  // 图版：进展决定颜色，近处和远处随指针错开
  const plates = [...document.querySelectorAll('.plate,.paper-art')].filter(x => x.querySelector('img').dataset.depth && x.offsetWidth > 200)
  if (plates.length && !calm) import('./collection/lens.js').then(({lens}) => plates.forEach(async plate => {
    const img = plate.querySelector('img'), glass = lens(plate.querySelector('canvas'), {held: plate.closest('.paper') ?? page}), k = {idea: 1, open: 1, work: .45}[plate.dataset.stage] ?? 0
    if (!glass || !await glass.show({art: img.src, depth: img.dataset.depth, k})) return
    const seen = on => plate.classList.toggle('clear', on)
    seen(true); addEventListener('pageswap', () => seen(false)); addEventListener('pageshow', () => seen(true)) // 换页的过渡拍到的画布是黑的，走的时候换回图片
    if (plate.matches('.plate')) addEventListener('scroll', () => glass.lean(Math.min(1, scrollY/700)), {passive: true})
  })).catch(() => {})

  // 题面、现场、检验
  const texts = [...document.querySelectorAll('.leaf-text')], part = a => new URL(a.href).searchParams.get('part') ?? 'question'
  const turn = key => {
    for (const t of texts) t.id === key ? t.removeAttribute('hidden') : t.setAttribute('hidden', 'until-found')
    for (const a of document.querySelectorAll('.problem-parts a')) part(a) === key ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')
  }
  for (const t of texts) t.addEventListener('beforematch', () => turn(t.id)) // 浏览器自己的查找找到了收着的那一份
  if (texts.length) document.addEventListener('click', e => {
    const a = e.target.closest('.problem-parts a,.leaf-text>.go')
    if (!a || new URL(a.href).pathname !== location.pathname || e.metaKey || e.ctrlKey || e.shiftKey) return
    e.preventDefault(); turn(part(a)); history.replaceState(null, '', a.href); if (scrollY > tabs.offsetTop) scrollTo({top: tabs.offsetTop, behavior: 'instant'})
  })

  const card = $('.paper')
  if (!card) return
  const tilt = (x, y) => { card.style.setProperty('--x', x); card.style.setProperty('--y', y) }
  card.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { const r = card.getBoundingClientRect(); tilt((e.clientX-r.left)/r.width-.5, (e.clientY-r.top)/r.height-.5) } })
  card.addEventListener('pointerleave', () => tilt(0, 0))
  const save = $('[data-poster]')
  if (!save) return
  const note = $('[data-poster-note]'), local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
  if (local) note.textContent = '演示站的链接和二维码只在本机有效。'
  save.hidden = false
  const load = src => { const i = new Image(); i.src = src; return i.decode().then(() => i) }
  save.onclick = async () => {
    save.disabled = true
    try {
      const said = s => card.querySelector(s)?.textContent.trim() ?? '', art = card.querySelector('.paper-art img'), code = card.querySelector('.qr'), serif = '"Noto Serif SC Variable","Songti SC",serif', sans = getComputedStyle(document.body).fontFamily
      const title = said('h2'), drawn = code && Object.assign(code.cloneNode(true)); drawn?.setAttribute('width', 178); drawn?.setAttribute('height', 178)
      const [paper, relief, logo, plate, qr] = await Promise.all([load('/static/challenge/assets/paper.jpg'), load('/static/challenge/assets/relief.png'), load('/static/challenge/assets/lockup-tsinghua.svg'), load(art.src), drawn && load('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(drawn))),
        document.fonts.load(`500 60px ${serif}`, title), document.fonts.load('600 85px "Cormorant Garamond"', 'XVIII'), document.fonts.ready])
      const canvas = Object.assign(document.createElement('canvas'), {width: 1200, height: 1740}), g = canvas.getContext('2d'), violet = '#4c3f60'
      const text = (s, x, y, max, size, color, font = sans, right = false) => { do g.font = `${size}px ${font}`; while (g.measureText(s).width > max && --size > 16); g.textAlign = right ? 'right' : 'left'; g.fillStyle = color; g.fillText(s, x, y, max) }
      g.drawImage(paper, 0, 0, 1200, 1740); g.drawImage(relief, 65, 65, 1070, 1070)
      const side = Math.min(plate.naturalWidth, plate.naturalHeight); g.drawImage(plate, (plate.naturalWidth-side)/2, (plate.naturalHeight-side)/2, side, side, 92, 92, 1016, 1016)
      g.strokeStyle = '#493c3638'; g.lineWidth = 3; g.strokeRect(93, 93, 1014, 1014)
      g.font = '600 85px "Cormorant Garamond",serif'; g.textAlign = 'left'; g.fillStyle = violet; g.fillText('XVIII', 86, 1200)
      text(said('.paper-top small'), 328, 1196, 220, 29, '#72695d'); text(said('.paper-top span'), 1106, 1198, 522, 34, violet, serif, true)
      // 题目排成最多三行：先按标点和字宽断行，放不下就小一号
      let size = 67, lines = []
      const wrap = () => { lines = ['']; for (const ch of title) { const s = lines.at(-1); if (s && g.measureText(s+ch).width > 1008 && !/[，。！？：、”）』」；,.!?)]/.test(ch)) lines.push(ch); else lines[lines.length-1] = s+ch } }
      for (; size >= 26; size--) { g.font = `500 ${size}px ${serif}`; wrap(); if (lines.length*size*1.33 <= 213) break }
      const cut = title.search(/[，、？。；]/)
      if (lines.length === 2 && [...lines[1]].length <= 4 && cut > 3 && cut < title.length-4 && g.measureText(title.slice(0, cut+1)).width < 1008) lines = [title.slice(0, cut+1), title.slice(cut+1)]
      g.fillStyle = '#241f1a'; g.textAlign = 'left'; const top = 1335-(lines.length-1)*size*.665+size*.35
      lines.forEach((s, i) => g.fillText(s, 89, top+i*size*1.33, 1014))
      g.strokeStyle = violet; g.lineWidth = 4; for (const x of [92, 433, 774]) { g.beginPath(); g.moveTo(x, 1461); g.lineTo(x+334, 1461); g.stroke() }
      text(said('.paper-by'), 93, 1532, 751, 34, '#312936', serif); g.drawImage(logo, 93, 1586, 387, 387*logo.naturalHeight/logo.naturalWidth)
      if (qr) { text(local ? '本机演示' : '扫码读题', 876, 1629, 351, 28, violet, sans, true); g.imageSmoothingEnabled = false; g.drawImage(qr, 928, 1489, 178, 178) }
      const a = Object.assign(document.createElement('a'), {href: URL.createObjectURL(await new Promise(done => canvas.toBlob(done, 'image/png'))), download: title.slice(0, 40)+'-水木研智.png'})
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    } catch { note.textContent = '题卡没有生成，可以先复制链接。' }
    finally { save.disabled = false }
  }
})()
