{
  const f = document.querySelector('[data-midterm]'), key = 'shuimu:midterm:ai4s-2027:' + (document.body.dataset.me || 'guest')
  const fields = Array.from(f.querySelectorAll('textarea')), note = f.querySelector('[role=status]')
  try {
    const old = JSON.parse(localStorage.getItem(key) || '{}')
    fields.forEach(t => { t.value = old[t.name] || '' })
  } catch {}
  const render = () => {
    fields.forEach(t => { t.nextElementSibling.textContent = t.value || '—' })
    const n = fields.filter(t => t.value.trim()).length
    document.querySelector('.midterm header img').src = '/static/challenge/assets/ld-moon-' + Math.max(1, n) + '.png'
  }
  f.oninput = () => {
    render()
    try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(new FormData(f)))); note.textContent = '已保存在本机' }
    catch { note.textContent = '无法保存，请先复制文字。' }
  }
  render()
  const print = f.querySelector('[data-print]')
  print.disabled = false
  print.onclick = () => window.print()
}
