// 没选过外观的，跟随系统；在样式之前执行，页面不会先白后黑。
(function () {
  var d = document.documentElement, m = matchMedia('(prefers-color-scheme: dark)')
  if (d.dataset.theme) return
  var set = function () { d.dataset.theme = m.matches ? 'dark' : 'light' }
  set()
  m.addEventListener('change', set)
})()
