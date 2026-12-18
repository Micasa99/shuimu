const root = document.documentElement
try { if (localStorage.getItem('shuimu:theme') === 'dark') root.dataset.theme = 'dark' } catch {}
addEventListener('DOMContentLoaded', () => {
  document.querySelector('#theme').onclick = () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem('shuimu:theme', root.dataset.theme) } catch {}
  }
})
addEventListener('storage',e=>{
  if(e.key==='shuimu:theme')root.dataset.theme=e.newValue==='dark'?'dark':'light'
})
