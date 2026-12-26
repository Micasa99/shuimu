// 与工作台共用明暗偏好。
const root = document.documentElement
const choice = () => document.cookie.match(/(?:^|; *)theme=(light|dark)(?:;|$)/)?.[1]
function sync() { root.dataset.theme = choice() || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') }
sync()
addEventListener('pageshow', sync)
// 「本页为本机预览」只在本机地址上说
if (!/^(127\.|localhost$|\[::1\]$)/.test(location.hostname)) addEventListener('DOMContentLoaded', () => { for (const e of document.querySelectorAll('[data-local]')) e.remove() })
addEventListener('DOMContentLoaded', () => {
  document.querySelector('#theme').onclick = () => {
    const theme = root.dataset.theme === 'dark' ? 'light' : 'dark'
    root.dataset.theme = theme
    document.cookie = 'theme=' + theme + '; Path=/; SameSite=Lax; Max-Age=31536000'
  }
})

// 导览也可以在站内打开。两边的明暗按钮使用同一份偏好。
addEventListener('DOMContentLoaded', () => {
  const menu = document.querySelector('.tour-menu')
  document.addEventListener('click', e => {
    if (menu.open && (!menu.contains(e.target) || e.target.closest('a'))) menu.open = false
  })
  document.addEventListener('keydown',e => {
    if (e.key === 'Escape' && menu.open) {menu.open = false; menu.querySelector('summary').focus()}
  })
  if (window.top === window || !window.frameElement) return
  root.classList.add('framed')
  const host = parent.document.documentElement
  const follow = () => { if (host.dataset.theme) root.dataset.theme = host.dataset.theme }
  follow()
  const observer = new MutationObserver(follow)
  observer.observe(host,{attributes:true, attributeFilter:['data-theme']})
  addEventListener('pagehide',()=>observer.disconnect())
  document.querySelector('#theme').addEventListener('click', () => {
    host.dataset.theme = root.dataset.theme
    parent.document.querySelectorAll('[data-theme-set]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.themeSet===root.dataset.theme)))
  })
})
