// 科学问题：筛选、排序和搜索都是普通链接，这里取回同一个地址的页面，只换上变了的部分。没有图形能力时，直接读列表。
;(async () => {
  const main = document.querySelector('.collection'), v = main.dataset.v, $ = s => main.querySelector(s), find = $('.book-find input[type=search]')
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, narrow = matchMedia('(max-width: 940px)'), ids = () => [...main.querySelectorAll('.q')].map(x => x.dataset.id)
  let scene, asked = 0, pause
  const fold = () => { if (narrow.matches) for (const d of main.querySelectorAll('.book-group')) d.open = false }
  fold()
  async function go(href) {
    const mine = ++asked
    history.replaceState(null, '', href)
    const answer = await fetch(href).catch(() => null)
    if (!answer?.ok) return void (location.href = href)
    const next = new DOMParser().parseFromString(await answer.text(), 'text/html')
    if (mine !== asked) return
    for (const old of main.querySelectorAll('[data-swap]')) { const x = next.querySelector(`[data-swap="${old.dataset.swap}"]`); if (x) old.replaceWith(x) }
    fold()
    // 已经滚进列表里的，回到列表开头，不留在半空。桌面这时在窗口外面，高矮直接换，不然位置会按换到一半的高度算
    const place = () => [$('.book-sheet').getBoundingClientRect().top, $('.book-fields').getBoundingClientRect().bottom], [was, line] = place(), stage = $('.book-stage')
    if (stage) { stage.style.transition = was < line ? 'none' : ''; stage.className = next.querySelector('.book-stage').className }
    const [head, bar] = place()
    if (was < line) scrollTo({top: scrollY+head-bar+1, behavior: 'instant'})
    scene?.arrange(ids())
    main.dispatchEvent(new Event('swapped'))
  }
  main.addEventListener('click', e => {
    const a = e.target.closest('a[data-choice]')
    if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); go(a.href) }
  })
  const search = () => { const to = new URL(location.href), q = find.value.trim(); to.searchParams.delete('p'); q ? to.searchParams.set('q', q) : to.searchParams.delete('q'); go(to.href) }
  find.addEventListener('input', e => { clearTimeout(pause); if (!e.isComposing) pause = setTimeout(search, 180) }) // 拼音还没选字的时候不搜
  find.addEventListener('compositionend', search)
  find.form.addEventListener('submit', e => { e.preventDefault(); clearTimeout(pause); search() })
  // 关注就地变，不离开列表
  main.addEventListener('submit', async e => {
    if (!e.target.matches('.q-do form')) return
    e.preventDefault()
    const b = e.target.querySelector('button'), on = b.value === '1', n = b.querySelector('span')
    b.disabled = true
    const r = await fetch(e.target.action, {method: 'POST', body: new URLSearchParams({on: b.value})}).catch(() => null)
    b.disabled = false
    if (!r?.ok) return e.target.submit()
    b.value = on ? '0' : '1'; b.setAttribute('aria-pressed', on); n.textContent = Math.max(0, Number(n.textContent)+(on ? 1 : -1)) || ''
  })
  // 浮出来的筛选菜单一次开一个，点别处就收起
  document.addEventListener('click', e => { for (const d of main.querySelectorAll('.book-group[open]')) if (!d.contains(e.target) && ['absolute', 'fixed'].includes(getComputedStyle(d.lastElementChild).position)) d.open = false })

  if (v === 'a') {
    const canvas = $('.book-table'), flat = () => { scene = null; main.classList.add('flat'); for (const x of main.querySelectorAll('.q-plate')) x.style.visibility = '' }
    canvas.addEventListener('webglcontextlost', flat)
    const {table} = await import('./table.js').catch(() => ({}))
    scene = table?.(canvas, JSON.parse(canvas.dataset.plates), {stage: $('.book-stage'), sheet: $('.book-sheet'), top: () => $('.book-fields'), tip: $('.book-tip'), slot: id => document.getElementById('q-'+id)?.querySelector('.q-plate')})
    if (scene) { scene.arrange(ids(), true); scene.load() } else flat()
  }
  if (v === 'b') (await import('./folio.js')).folio(main, calm)
  if (v === 'c') (await import('./pile.js')).pile(main, calm)
})()
