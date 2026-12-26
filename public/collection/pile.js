// 一题一屏：往下滚，镜头向前走。读完的一张从身边过去，下一张从远处对上焦。
export function pile(main, calm) {
  let rows = [], shown = []
  const stage = Object.assign(document.createElement('div'), {className: 'pile'})
  stage.setAttribute('aria-hidden', 'true')
  function fill() {
    rows = [...main.querySelectorAll('.q')]
    main.querySelector('.book-in').prepend(stage)
    stage.replaceChildren(...rows.map(x => { const i = new Image(); i.dataset.stage = x.dataset.stage; i.alt = ''; i.dataset.src = x.querySelector('.q-plate img').dataset.art; return i }))
    shown = [...stage.children]; draw()
  }
  function draw() {
    if (!rows.length) return
    const mid = middle()
    const one = rows[0].offsetHeight || 1, first = rows[0].getBoundingClientRect(), raw = Math.max(0, Math.min(rows.length-1, (mid-(first.top+first.height/2))/one))
    // 停在一道题上的时间长，换到下一道只用中间一小段
    const whole = Math.floor(raw), part = Math.min(1, Math.max(0, (raw-whole-.3)/.4)), at = calm ? Math.round(raw) : whole+part*part*(3-2*part)
    shown.forEach((im, n) => {
      const d = n-at                                                    // 前面还有几张
      if (d < -.98 || d > 4.6) { if (im.style.display !== 'none') im.style.display = 'none'; return }
      if (!im.src && im.dataset.src) im.src = im.dataset.src
      // 每往后一张，远一步：小一圈，往右上让出一条边；过去的一张迎面放大，虚掉
      const size = d > 0 ? 1/(1+d*.22) : 1-d*.5, fade = d < 0 ? Math.max(0, 1+d*1.9) : Math.min(1, Math.max(0, 1.5-d*.34)), haze = calm ? 0 : d > 0 ? d*1.7 : -d*13
      im.style.cssText = `display:block;z-index:${200-n};opacity:${fade.toFixed(3)};transform:translate(${(d > 0 ? d*13.5 : d*20).toFixed(2)}%,${(d > 0 ? -d*16.5 : -d*10).toFixed(2)}%) scale(${size.toFixed(4)});filter:blur(${haze < .12 ? 0 : haze.toFixed(1)}px) grayscale(var(--k)) sepia(calc(var(--k)*.12)) contrast(calc(1 + var(--k)*.04))`
    })
    rows.forEach((x, n) => { x.style.setProperty('--on', Math.max(0, Math.min(1, 1.7-Math.abs(n-raw)*2.1)).toFixed(3)) })
  }
  addEventListener('scroll', () => requestAnimationFrame(draw), {passive: true}); addEventListener('resize', draw)
  const middle = () => innerWidth < 941 ? innerHeight*.5 : stage.getBoundingClientRect().top+stage.offsetWidth/2
  const front = () => Math.max(0, Math.min(rows.length-1, Math.round((middle()-rows[0].getBoundingClientRect().top)/rows[0].offsetHeight-.5)))
  stage.addEventListener('click', () => {
    const im = shown[front()]
    im.style.viewTransitionName = 'plate'; location.href = rows[front()].querySelector('h2 a').href
  })
  // 上下键一次走一道
  addEventListener('keydown', e => {
    if (stage.offsetWidth === 0 || e.metaKey || e.altKey || e.ctrlKey) return
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) || e.target.closest?.('input,summary,textarea,select,button,[contenteditable]')) return
    e.preventDefault()
    const to = rows[Math.max(0, Math.min(rows.length-1, front()+(e.key === 'ArrowDown' ? 1 : -1)))].getBoundingClientRect()
    scrollTo({top: scrollY+to.top+to.height/2-middle(), behavior: calm ? 'auto' : 'smooth'})
  })
  main.addEventListener('swapped', fill)
  fill()
}
