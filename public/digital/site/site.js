/* Theme, the portal's plates, the list of questions, the challenge's stage. Every page reads without it. */
(function () {
  var root = document.documentElement, $ = function (s, c) { return (c || document).querySelector(s) }, $$ = function (s, c) { return [].slice.call((c || document).querySelectorAll(s)) }
  $$('.theme').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = root.dataset.theme === 'dark' ? 'light' : 'dark'
      root.dataset.theme = t
      try { localStorage.setItem('theme', t) } catch (e) {}
    })
  })
  var data = window.PLATES || []
  // portal: a plate under the pointer speaks in the empty one
  var wheel = $('.wheel')
  if (wheel) {
    var tell = $('.tell', wheel)
    $$('.pl', wheel).forEach(function (a) {
      var p = data[+a.dataset.i - 1]
      function on() {
        $('.num', tell).textContent = p.n; $('.yr', tell).textContent = p.year
        $('.q', tell).innerHTML = p.q.replace('，', '<span class="pz">，</span>'); $('.a', tell).textContent = p.a
        $('.src', tell).textContent = (p.licence === 'CC BY 4.0' ? p.short + ' · ' + p.manner_zh + ' · ' + p.credit + ', CC BY 4.0' : p.zh + ' · ' + p.manner_zh)
        $$('.pl.hot', wheel).forEach(function (x) { x.classList.remove('hot') })
        a.classList.add('hot'); wheel.dataset.on = p.i
      }
      a.addEventListener('pointerenter', on); a.addEventListener('focus', on)
    })
    function off() { delete wheel.dataset.on; $$('.pl.hot', wheel).forEach(function (x) { x.classList.remove('hot') }) }
    wheel.addEventListener('pointerleave', off); $('.hole', wheel).addEventListener('pointerenter', off)
    wheel.addEventListener('focusout', function (e) { if (!wheel.contains(e.relatedTarget)) off() })
  }
  // the list: the plate on the left follows the question in hand
  var big = $('.qs .big')
  if (big) $$('.qs li[data-i]').forEach(function (li) {
    function show(e) {
      var p = data[+li.dataset.i - 1]
      $$('.qs li.on').forEach(function (x) { x.classList.remove('on') }); li.classList.add('on')
      $('img', big).src = 'img/' + p.file; $('img', big).alt = p.short
      $('.num', big).textContent = p.n; $('.yr', big).textContent = p.year; $('.ma', big).textContent = p.manner_zh
      $('.ti', big).textContent = p.short; $('.an', big).textContent = p.a; $('.cr', big).textContent = p.kind === 'empty' ? '' : p.credit + (p.licence === 'CC BY 4.0' ? ', CC BY 4.0' : p.licence === '—' ? '，示意' : '，公有领域')
    }
    li.addEventListener('pointerenter', show); $('a', li).addEventListener('focus', show)
    $('a', li).addEventListener('click', function (e) { if (!li.classList.contains('next')) { e.preventDefault(); show() } })
  })
  // the challenge page changes with its stage; ?stage=2 shows it after the release
  var st = new URLSearchParams(location.search).get('stage')
  if (st && document.body.dataset.stage) document.body.dataset.stage = st === '2' ? '2' : '1'
  $$('[data-to-stage]').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); document.body.dataset.stage = a.dataset.toStage; scrollTo(0, 0) }) })
})()
