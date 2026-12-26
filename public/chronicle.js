const strip = document.querySelector('.time-strip')
const active = strip.querySelector('[aria-current]')
strip.scrollLeft = active.offsetLeft - strip.clientWidth / 2 + active.offsetWidth / 2
document.addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.target.closest('input,textarea,select,[contenteditable]')) return
  const rel = {ArrowLeft:'prev', ArrowRight:'next'}[e.key]
  if (rel) { e.preventDefault(); document.querySelector('.plate-reader [rel=' + rel + ']').click() }
})
