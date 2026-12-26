// 换做法不重新打开整页：几种都放在同一个框里，点哪种显示哪种。
{
  const at = document.querySelector('.comparison'), key = 'sm_' + at.dataset.group, $ = s => at.querySelector(s), chips = [...at.querySelectorAll('[data-show]')], frames = [...at.querySelectorAll('iframe')], pick = $('[data-pick]')
  const load = f => { if (f?.dataset.src) { f.src = f.dataset.src; delete f.dataset.src } }
  const shown = () => $('[data-show][aria-current]').dataset.show
  const say = () => { const on = pick.dataset.pick === shown(); pick.textContent = on ? '正在用这一种' : '就用这一种'; pick.classList.toggle('primary', !on); pick.setAttribute('aria-pressed', String(on)) }
  const show = a => {
    for (const x of chips) x === a ? x.setAttribute('aria-current', 'true') : x.removeAttribute('aria-current')
    for (const f of frames) { if (f.dataset.id === a.dataset.show) load(f); f.hidden = f.dataset.id !== a.dataset.show }
    $('[data-says]').textContent = a.dataset.say; $('[data-open]').href = a.dataset.url
    const v = new URL($('[data-view]').href); v.searchParams.set('show', a.dataset.show); $('[data-view]').href = v
    history.replaceState(null, '', a.href); say()
  }
  for (const a of chips) a.onclick = e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); show(a) }
  // 眼前这一种开好了，再把其余的开出来，换过去就不用等
  const now = frames.find(f => !f.hidden); if (now) now.addEventListener('load', () => setTimeout(() => frames.forEach(load), 400), { once: true })
  pick.onclick = () => { const on = pick.dataset.pick === shown(); document.cookie = `${key}=${on ? '' : shown()}; Path=/; SameSite=Lax; Max-Age=${on ? 0 : 2592000}`; location.reload() }
  say()
}
