// 署名页：问到哪几栏跟着身份走。从 Word 提交表带来的姓名电话只存在这台设备上，补进空着的栏目，交出去以后就清掉。
;(async function () {
  const f = document.querySelector('form[data-sign]')
  if (!f) return
  const { signature, asked, many } = await import('./form.js'), all = signature.flatMap(g => g.fields), keys = ['byline:' + document.body.dataset.me, 'byline:guest'] // 登录之前导入的也算
  const on = k => [...f.querySelectorAll(`[name="s-${k}"]`)].filter(i => i.checked).map(i => i.value)
  const value = x => x.pick ? (many.includes(x.pick) ? on(x.pick) : on(x.pick)[0] || '') : f.elements.namedItem('s-' + x.key).value
  const show = () => { const need = asked(Object.fromEntries(all.map(x => [x.key, value(x)]))); for (const [k, yes] of Object.entries(need)) f.querySelector(`[data-row="${k}"]`).hidden = !yes }
  let kept = {}
  try { for (const k of keys) kept = { ...JSON.parse(localStorage.getItem(k)), ...kept } } catch {}
  for (const x of all) if (x.key in kept) {
    if (x.pick) { if (!value(x).length) for (const i of f.querySelectorAll(`[name="s-${x.pick}"]`)) i.checked = [kept[x.key]].flat().includes(i.value) }
    else { const i = f.elements.namedItem('s-' + x.key); i.value ||= kept[x.key] }
  }
  show()
  f.addEventListener('input', e => { show(); e.target.closest('.w-row')?.querySelector('.w-bad')?.remove(); e.target.removeAttribute('aria-invalid') })
  f.addEventListener('submit', () => { try { keys.forEach(k => localStorage.removeItem(k)) } catch {} })
  f.querySelector('.w-bad')?.closest('.w-row').scrollIntoView({ block: 'center' })
})()
