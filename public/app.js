// 全站公用的小动作。页面不靠它也能读。
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)) }
  // 菜单：点外面或按 Esc 收起
  document.addEventListener('click', function (e) { $$('details.menu[open]').forEach(function (d) { if (!d.contains(e.target)) d.open = false }) })
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') $$('details.menu[open]').forEach(function (d) { d.open = false }) })
  // 侧栏收起、展开，记在 cookie 里，下一页服务器照样画
  $$('[data-fold]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (matchMedia('(max-width: 940px)').matches) { $('#nav').checked = false; return }
      var on = document.body.classList.toggle('folded')
      document.cookie = 'side=' + (on ? 'folded' : '') + '; Path=/; SameSite=Lax; Max-Age=' + (on ? 31536000 : 0)
    })
  })
  // 最左边那一列：拖着换次序；不用鼠标时，按住 Alt 再按上下键
  var rail = $('.rail-list'), held = null
  if (rail) {
    var now = $('[aria-current]', rail), low = now && now.offsetTop - rail.offsetTop // 东西多时，正在看的这一个要露出来
    if (now && low + now.offsetHeight > rail.clientHeight) rail.scrollTop = low - rail.clientHeight / 2
    var keep = function () { fetch('/pins/order', { method: 'POST', body: new URLSearchParams({ items: $$('[data-key]', rail).map(function (x) { return x.dataset.key }).join() }) }) }
    rail.addEventListener('dragstart', function (e) { held = e.target.closest('[data-key]'); if (held) { e.dataTransfer.effectAllowed = 'move'; held.classList.add('held') } })
    rail.addEventListener('dragover', function (e) {
      if (!held) return
      e.preventDefault()
      var to = e.target.closest('[data-key]'); if (!to || to === held) return
      var box = to.getBoundingClientRect(); rail.insertBefore(held, e.clientY < box.top + box.height / 2 ? to : to.nextSibling)
    })
    rail.addEventListener('drop', function (e) { e.preventDefault() })
    rail.addEventListener('dragend', function () { if (held) { held.classList.remove('held'); held = null; keep() } })
    rail.addEventListener('keydown', function (e) {
      var x = e.altKey && e.target.closest('[data-key]'), up = e.key === 'ArrowUp', to = x && (up ? x.previousElementSibling : e.key === 'ArrowDown' && x.nextElementSibling)
      if (!to) return
      e.preventDefault(); rail.insertBefore(x, up ? to : to.nextSibling); x.focus(); keep()
    })
  }
  // 「固定」：打开时取一份能放的，边打字边找；点一下放上去，再点一下拿下来
  var pick = $('[data-picker]')
  if (pick) {
    var ask = $('input', pick), list = $('.pin-list', pick), wait, moved
    var load = function () { fetch('/pins?part=1&q=' + encodeURIComponent(ask.value)).then(function (r) { return r.text() }).then(function (t) { list.innerHTML = t }) }
    pick.addEventListener('toggle', function () { if (pick.open) { load(); ask.focus() } else if (moved) location.reload() })
    ask.addEventListener('input', function () { clearTimeout(wait); wait = setTimeout(load, 160) })
    pick.addEventListener('submit', function (e) {
      var row = e.target.closest('.pin-list') && e.submitter; e.preventDefault(); if (!row) return
      var on = row.value === '1', key = new FormData(e.target).get('item'), at = document.body.dataset.at || ''
      fetch('/pins', { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams({ item: key, on: row.value, at: at }) }).then(function (r) { return r.ok && r.text() }).then(function (t) {
        if (!t && t !== '') return
        rail.innerHTML = t; if (key === at) moved = true // 正开着的这一样，侧栏的第二层也要跟着换，关上时重画
        load(); var x = on && $$('[data-key]', rail).filter(function (a) { return a.dataset.key === key })[0]; if (x) { x.classList.add('came'); x.scrollIntoView({ block: 'nearest' }) }
      })
    })
  }
  // ⌘K / Ctrl+K：到搜索框；面板收起来时去搜索页
  document.addEventListener('keydown', function (e) {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k' || !$('.app')) return
    e.preventDefault()
    var box = $$('.find input').filter(function (x) { return x.offsetParent && getComputedStyle(x).visibility !== 'hidden' })[0]
    if (box) box.select(); else location.href = '/search'
  })
  // 封面和头像（院系、团队、我自己的）：选一张，拖动、缩放，存框里的这一块
  $$('input[data-crop]').forEach(function (f) {
    f.addEventListener('change', function () {
      var file = f.files[0], cover = f.dataset.crop === 'cover', W = cover ? 1920 : 512, H = cover ? 480 : 512; f.value = ''
      if (!file) return
      createImageBitmap(file).then(function (img) {
        var d = document.createElement('dialog'), x = 0, y = 0, at = null
        d.className = 'crop' + (cover ? '' : ' square'); d.setAttribute('aria-label', cover ? '换封面' : '换头像')
        d.innerHTML = '<canvas tabindex="0" aria-label="拖动或用方向键移动"></canvas><div class="crop-bar"><input type="range" min="1" max="3" step="0.01" value="1" aria-label="缩放"><button class="btn sm" type="button">取消</button><button class="btn sm primary" type="button">保存</button></div>'
        var cv = $('canvas', d), z = $('input', d), b = $$('button', d), g = cv.getContext('2d'); cv.width = W; cv.height = H
        function draw() {
          var k = Math.max(W / img.width, H / img.height) * z.value, w = img.width * k, h = img.height * k, mx = (w - W) / 2, my = (h - H) / 2
          x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y))
          g.clearRect(0, 0, W, H); g.drawImage(img, (W - w) / 2 + x, (H - h) / 2 + y, w, h)
        }
        z.addEventListener('input', draw)
        cv.addEventListener('pointerdown', function (e) { cv.setPointerCapture(e.pointerId); at = [e.clientX, e.clientY] })
        cv.addEventListener('pointermove', function (e) { if (!at) return; var k = W / cv.clientWidth; x += (e.clientX - at[0]) * k; y += (e.clientY - at[1]) * k; at = [e.clientX, e.clientY]; draw() })
        ;['pointerup', 'pointercancel'].forEach(function (n) { cv.addEventListener(n, function () { at = null }) })
        cv.addEventListener('keydown', function (e) { var m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!m) return; e.preventDefault(); x += m[0] * W / 40; y += m[1] * H / 20; draw() })
        b[0].addEventListener('click', function () { d.close() })
        b[1].addEventListener('click', function () {
          var data = cv.toDataURL('image/webp', 0.86); if (data.indexOf('data:image/webp')) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); data = cv.toDataURL('image/jpeg', 0.88); g.globalCompositeOperation = 'source-over' } // Safari 不会写 WebP；JPEG 没有透明，底下先铺白
          b[1].disabled = true
          fetch(f.dataset.to, { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams({ what: f.dataset.crop, image: data }) }).then(function (r) {
            if (r.ok) return location.reload()
            return r.json().then(function (j) { throw j })
          }).catch(function (j) { b[1].disabled = false; var n = $('.note', d) || d.appendChild(document.createElement('div')); n.className = 'note note-error'; n.textContent = j instanceof Error ? '没有传上去，请再试一次。' : j.message })
        })
        d.addEventListener('close', function () { d.remove() })
        document.body.appendChild(d); draw(); d.showModal()
      }, function () { alert('这张图片打不开，请换一张 PNG、JPEG 或 WebP。') })
    })
  })
  // 改名称和介绍时，上面的页头跟着变
  $$('[data-mirror]').forEach(function (i) { i.addEventListener('input', function () { var t = $(i.dataset.mirror); if (t) t.textContent = i.value }) })
  // 没保存的字：换了封面、走开又回来，填过的还在；存了就清掉
  $$('form[data-keep]').forEach(function (f) {
    var key = 'keep:' + location.pathname + location.search, was = null
    try { was = JSON.parse(sessionStorage.getItem(key)) } catch (e) {}
    if (was) {
      var back = Object.keys(was).filter(function (k) { var i = f.elements[k]; if (!i || i.value === was[k]) return false; i.value = was[k]; i.dispatchEvent && i.dispatchEvent(new Event('input')); return true })
      if (back.length) { var n = document.createElement('span'); n.className = 'meta'; n.textContent = '刚才填的还没保存'; $('.form-end', f).appendChild(n) }
    }
    f.addEventListener('input', function () { sessionStorage.setItem(key, JSON.stringify(Object.fromEntries(new FormData(f)))) })
    f.addEventListener('submit', function () { sessionStorage.removeItem(key) })
  })
  // 外观
  $$('[data-theme-set]').forEach(function (b) {
    b.addEventListener('click', function () {
      var to = b.dataset.themeSet, body = new URLSearchParams({ theme: to })
      document.documentElement.dataset.theme = to === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : to
      $$('[data-theme-set]').forEach(function (x) { x.setAttribute('aria-pressed', x === b) })
      fetch('/settings/theme', { method: 'POST', body: body })
    })
  })
  // 复制
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-copy]'); if (!b) return
    var from = b.dataset.from && $(b.dataset.from), t = b.dataset.copy || (from.value === undefined ? from.innerText : from.value)
    navigator.clipboard.writeText(t).then(function () { var was = b.innerHTML; b.textContent = '已复制'; setTimeout(function () { b.innerHTML = was }, 1400) })
  })
  // 手机上栏目一行放不下：正在看的那一栏滚进来
  $$('.tabs').forEach(function (t) { var a = $('[aria-current]', t); if (a && t.scrollWidth > t.clientWidth) t.scrollLeft = a.offsetLeft - (t.clientWidth - a.offsetWidth) / 2 })
  // 一个勾，换掉旁边那行命令（data-other 是另一种写法）
  $$('[data-swap]').forEach(function (i) { i.addEventListener('change', function () { var l = $(i.dataset.swap), t = l.textContent; l.textContent = l.dataset.other; l.dataset.other = t }) })
  // 做不可撤回的事之前问一句
  document.addEventListener('submit', function (e) { var q = (e.submitter && e.submitter.dataset.confirm) || (e.target.dataset && e.target.dataset.confirm); if (q && !confirm(q)) e.preventDefault() })
  // 选了就提交的筛选
  document.addEventListener('change', function (e) { if (e.target.form && e.target.form.matches('.filter[data-auto]')) e.target.form.requestSubmit() })
  // 一组选项决定另一段是否显示：<x data-when="sees=team">
  var sync = function (form) {
    $$('[data-when]', form).forEach(function (el) {
      var kv = el.dataset.when.split('='), f = form.elements[kv[0]], v = f && (f.value !== undefined ? f.value : '')
      el.hidden = !(kv[1] === '*' ? v : kv[1].split('|').indexOf(v) >= 0)
    })
  }
  $$('form').forEach(function (f) { if ($('[data-when]', f)) { sync(f); f.addEventListener('change', function () { sync(f) }) } })
  // 找院系：打几个字，对得上的排到最前（名字开头、简称在前，包含的在后，最后是跳着字对上的：美院、叉院）。回车选第一个，选定就收成一行
  var skips = function (q, s) { for (var i = 0, j = 0; j < s.length && i < q.length; j++) if (s[j] === q[i]) i++; return i === q.length }
  $$('[data-units]').forEach(function (box) {
    var ask = $('input[type=search]', box), rows = $$('label', box), none = $('p', box), list = $('.unit-list', box)
    var far = function (r) { var q = ask.value.trim().toLowerCase().replace(/[\s']/g, ''), f = r.dataset.find.split(' '), at = r.dataset.find.indexOf(q)
      return !q ? 0 : !f[0] ? 9 : f[0].indexOf(q) === 0 || f.indexOf(q) >= 0 ? 0 : f[0].indexOf(q) > 0 ? 1 : at >= 0 ? 2 : /[^\x00-\x7f]/.test(q) && skips(q, f[0] + f[1]) ? 3 : 9 }
    var got = function () { var i = $(':checked', box); box.classList.toggle('got', !!i); if (i) $('.unit-got b', box).textContent = i.parentNode.textContent }
    var look = function () { rows.forEach(function (r) { var n = far(r); r.hidden = n === 9; r.style.order = n }); none.hidden = rows.some(function (r) { return !r.hidden }); box.classList.toggle('asking', !!ask.value.trim()); list.scrollTop = 0 }
    ask.addEventListener('input', look)
    ask.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.isComposing) return
      e.preventDefault(); var one = rows.filter(function (r) { return !r.hidden }).sort(function (a, b) { return a.style.order - b.style.order })[0]
      if (one && ask.value.trim()) { $('input', one).checked = true; got(); var next = $$('input:not([type=radio],[type=search]), button:not([type=button])', box.closest('form')).filter(function (x) { return x.offsetParent && box.compareDocumentPosition(x) & 4 })[0]; if (next) next.focus() }
    })
    // 用方向键在单子里走时先不收，点了才收
    list.addEventListener('click', function (e) { if (e.detail && e.target.closest('label')) setTimeout(got) })
    $('.unit-got button', box).addEventListener('click', function () { box.classList.remove('got'); ask.value = ''; look(); ask.focus() })
    got()
  })
  // 侧栏里指着一行停一下，旁边说一句它是做什么的（data-say）。单子自己会滚动，所以提示画在外面
  var tip, hush
  var say = function (e) {
    var a = e.target.closest && e.target.closest('[data-say]:not([aria-current])'); clearTimeout(hush); if (tip) tip.remove(); if (!a || e.type === 'click' || (e.type === 'focusin' && !a.matches(':focus-visible'))) return
    hush = setTimeout(function () {
      var r = a.getBoundingClientRect(); tip = document.createElement('div'); tip.className = 'say-tip'; tip.setAttribute('role', 'tooltip'); tip.textContent = a.dataset.say
      tip.style.left = r.right + 14 + 'px'; tip.style.top = r.top + r.height / 2 + 'px'; document.body.appendChild(tip)
    }, 420)
  }
  if (matchMedia('(hover: hover) and (min-width: 941px)').matches) ['mouseover', 'focusin', 'click'].forEach(function (n) { document.addEventListener(n, say) })
  // 认识一下界面：自己点了才开始，一次只亮一处。文字在帮助菜单里，服务器写好的；Esc 或点暗处随时停
  var stops = $$('.tour-stops>li')
  var tour = function () {
    var small = matchMedia('(max-width: 940px)').matches, body = document.body, folded = body.classList.contains('folded'), d = document.createElement('dialog'), i = 0
    document.cookie = 'toured=1; Path=/; SameSite=Lax; Max-Age=31536000'
    $$('details.menu[open]').forEach(function (x) { x.open = false }); body.classList.remove('folded'); if (small) $('#nav').checked = true
    d.className = 'tour'; d.setAttribute('aria-labelledby', 'tour-name')
    d.innerHTML = '<i class="tour-hole"></i><div class="tour-tip"><div aria-live="polite"><b id="tour-name"></b><p></p></div><footer><span></span><button class="act" type="button">上一处</button><button class="btn sm primary" type="button"></button></footer></div>'
    var hole = $('.tour-hole', d), box = $('.tour-tip', d), b = $$('button', d)
    var put = function () {
      var r = $$(stops[i].dataset.at).map(function (x) { return x.getBoundingClientRect() }), pad = 6, W = innerWidth, H = innerHeight
      var l = Math.max(0, Math.min.apply(0, r.map(function (x) { return x.left })) - pad), t = Math.max(0, Math.min.apply(0, r.map(function (x) { return x.top })) - pad), e = Math.max.apply(0, r.map(function (x) { return x.right })) + pad, f = Math.min(H, Math.max.apply(0, r.map(function (x) { return x.bottom })) + pad)
      hole.style.cssText = 'left:' + l + 'px;top:' + t + 'px;width:' + (e - l) + 'px;height:' + (f - t) + 'px'
      box.style.cssText = small ? (t > H / 2 ? 'left:16px;right:16px;top:16px' : 'left:16px;right:16px;bottom:16px') : 'left:' + (e + 20) + 'px;top:' + Math.max(16, Math.min(t, H - box.offsetHeight - 60)) + 'px'
    }
    var go = function (n) {
      i = n; $('b', d).textContent = $('b', stops[i]).textContent; $('p', d).textContent = $('p', stops[i]).textContent + (!small && $('i', stops[i]) ? $('i', stops[i]).textContent : ''); $('footer span', d).textContent = i + 1 + ' / ' + stops.length
      b[0].hidden = !i; b[1].textContent = i === stops.length - 1 ? '好了' : '下一处'; put(); b[1].focus()
    }
    b[0].addEventListener('click', function () { go(i - 1) }); b[1].addEventListener('click', function () { if (i === stops.length - 1) d.close(); else go(i + 1) })
    d.addEventListener('keydown', function (e) { if (e.key === 'ArrowRight' && i < stops.length - 1) go(i + 1); if (e.key === 'ArrowLeft' && i) go(i - 1) })
    d.addEventListener('click', function (e) { if (e.target === d) d.close() })
    d.addEventListener('close', function () { removeEventListener('resize', put); d.remove(); if (folded) body.classList.add('folded'); if (small) $('#nav').checked = false; $$('.desk-hello [data-tour]').forEach(function (x) { x.remove() }) })
    body.appendChild(d); d.showModal(); addEventListener('resize', put); setTimeout(function () { go(0); d.classList.add('on') }, small ? 260 : 0)
  }
  $$('[data-tour]').forEach(function (a) { a.addEventListener('click', function (e) { if (location.pathname === '/') { e.preventDefault(); tour() } }) })
  if (stops.length && location.pathname === '/' && /[?&]tour=1/.test(location.search)) { history.replaceState(0, '', '/'); tour() }
  // 问号：打开帮助
  document.addEventListener('keydown', function (e) { var h = $('.rail-help'); if (e.key === '?' && h && !e.target.closest('input, textarea, select, [contenteditable]')) { h.open = !h.open; if (h.open) $('summary', h).focus() } })
  // 把文件拖到框里，选中的名字写出来
  $$('[data-drop]').forEach(function (d) {
    var f = $('input[type=file]', d), say = $('[data-picked]', d), was = say.textContent
    f.addEventListener('change', function () { say.textContent = f.files.length ? [].map.call(f.files, function (x) { return x.name }).join('、') : was })
    d.addEventListener('dragover', function (e) { e.preventDefault(); d.classList.add('over') })
    d.addEventListener('dragleave', function () { d.classList.remove('over') })
    d.addEventListener('drop', function (e) { e.preventDefault(); d.classList.remove('over'); f.files = e.dataTransfer.files; f.dispatchEvent(new Event('change')) })
  })
  $$('[data-print]').forEach(function (b) { b.addEventListener('click', function () { print() }) })
  // 等着变化的地方，每隔几秒问一次：<x data-poll="/地址" data-every="4000">，回来的不是 204 就刷新
  $$('[data-poll]').forEach(function (el) {
    setInterval(function () { if (!document.hidden) fetch(el.dataset.poll).then(function (r) { if (r.status === 200) location.reload() }) }, Number(el.dataset.every || 4000))
  })
})()
