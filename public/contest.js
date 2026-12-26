// 只在有侧栏的竞赛页使用。同源导览自己处理键盘、滚动、触摸与放映。
{
  const film = document.querySelector('.contest-film')
  const focus = () => {
    if (document.activeElement === document.body) film.focus({preventScroll:true})
  }
  film.addEventListener('load',focus)
  if (film.contentDocument?.readyState === 'complete') focus()
  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || !['ArrowLeft','ArrowRight'].includes(e.key)) return
    if (e.target.closest('input,textarea,select,[contenteditable],dialog,[role=dialog]')) return
    e.preventDefault()
    film.contentWindow.dispatchEvent(new KeyboardEvent('keydown',{key:e.key,bubbles:true,cancelable:true}))
  })
}
