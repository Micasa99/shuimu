// 讨论：新消息自己接上来，回车发送，@ 出名单；团队文件柜：上传和新建文件夹。
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s) }
  var say = function (r) { return r.json().then(function (j) { return j.message }, function () { return '' }).then(function (m) { alert(m || '没有成功，请再试一次。') }) }

  // 项目里的讨论、广场、私信都用这一段。三个地址写在 #stream 上：取新行（data-lines）、等新消息（data-next）、发出去（data-send）
  var box = $('#stream'), form = $('#composer')
  if (box) {
    var o = box.dataset, reply = null, last = Number(o.last), at = function (url, more) { return url + (url.indexOf('?') < 0 ? '?' : '&') + more }
    var bottom = function () { box.scrollTop = box.scrollHeight }
    var near = function () { return box.scrollHeight - box.scrollTop - box.clientHeight < 160 }
    var here = location.hash && document.getElementById(location.hash.slice(1))
    // 链接指向更早的一句：翻到它那一页
    var old = !here && !o.old && /^#msg-(\d+)$/.exec(location.hash); if (old) location.replace(at(o.home, 'before=' + (Number(old[1]) + 10)) + location.hash)
    if (here) here.scrollIntoView({ block: 'center' }); else if (o.old || o.thread) box.scrollTop = 0; else bottom()
    var made = function (h) { var t = document.createElement('template'); t.innerHTML = h; return t.content }
    var get = function (more) { return fetch(at(o.lines, more)).then(function (r) { return r.ok ? r.text() : '' }) }
    var pull = function () {
      var days = box.querySelectorAll('[data-day]'), d = days.length ? days[days.length - 1].dataset.day : ''
      return get('after=' + last + '&day=' + encodeURIComponent(d)).then(function (h) {
        if (!h.trim()) return
        var c = made(h), stay = near(), empty = $('.empty', box)
        ;[].forEach.call(c.querySelectorAll('.line'), function (x) { if (document.getElementById(x.id)) x.remove(); else last = Math.max(last, Number(x.dataset.id)) })
        if (empty) empty.remove()
        box.append(c); if (stay) bottom()
      })
    }
    // 一行有了变化（赞、删除、多了一条回复），单把它换掉
    var renew = function (id) {
      var x = document.getElementById('m' + id)
      return x ? get('id=' + id).then(function (h) { var y = $('.line', made(h)); if (y) x.replaceWith(y); else x.remove() }) : Promise.resolve()
    }
    // 等「有没有新的」，有了才去取；关着页面不问。项目里问到的是最新一条的编号，广场问到的是一串事情
    var cursor = Number(o.cursor || last), told = function (j) {
      if (j.latest !== undefined) { if (j.latest > cursor) { cursor = j.latest; return pull() } return }
      cursor = j.cursor
      var mine = j.events.filter(function (e) { return e.message && e.channel === o.channel }), fresh = false, ids = {}
      mine.forEach(function (e) {
        var m = e.message, under = m.thread && !o.thread
        if (o.thread && String(m.thread || m.id) !== o.thread) return
        if (under || document.getElementById('m' + m.id)) ids[under ? m.thread : m.id] = 1; else fresh = true
      })
      return Promise.all(Object.keys(ids).map(renew).concat(fresh ? [pull()] : []))
    }
    var wait = function () {
      if (document.hidden) return void document.addEventListener('visibilitychange', wait, { once: true })
      fetch(at(o.next, 'after=' + cursor)).then(function (r) { if (!r.ok) throw 0; return r.json() }).then(told).then(wait, function () { setTimeout(wait, 5000) })
    }
    if (!o.old) wait()
    // 广场里一行上的动作
    var act = function (id, method, path, body) {
      return fetch('/channels/api/messages/' + id + path, { method: method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then(function (r) { if (!r.ok) return say(r); return renew(id).then(function () { return true }) }, function () { alert('网络断了，请再试一次。') })
    }
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button'), line = b && b.closest('.line'); if (!line) return
      var id = line.dataset.id
      if (b.dataset.like !== undefined) act(id, b.dataset.like ? 'PUT' : 'DELETE', '/reactions/+1')
      else if ('remove' in b.dataset) { if (confirm('删除这条消息？')) act(id, 'DELETE', '') }
      else if ('report' in b.dataset) { var why = prompt('哪里不妥？管理员会看到这条消息和你写的话。'); if (why && why.trim()) act(id, 'POST', '/report', { reason: why }).then(function (ok) { if (ok) alert('已经交给管理员。') }) }
    })
  }
  if (box && form) {
    var text = form.elements.text
    var grow = function () { text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight, 220) + 'px' }
    var bar = $('.replying', form), quit = function () { reply = null; if (bar) bar.hidden = true }
    if (bar) $('button', bar).addEventListener('click', quit)
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-reply]'); if (!b) return
      reply = b.dataset.reply; $('span', bar).textContent = '回复 ' + b.dataset.who + '：' + b.dataset.text; bar.hidden = false; text.focus()
    })
    var pick = form.elements.files, picked = $('[data-picked]', form), chosen = function () { return pick ? [].slice.call(pick.files) : [] }
    if (pick) pick.addEventListener('change', function () { picked.textContent = chosen().map(function (f) { return f.name }).join('、') })

    // @：按名字找，上下键选，回车或点一下填进去
    var given = JSON.parse(form.dataset.names || '[]'), pop = $('.names', form), sel = 0, hits = []
    // 名单是页面给的成员，加上屏幕上说过话的人
    var known = function () {
      var seen = {}; given.forEach(function (x) { seen[x.n] = x })
      ;[].forEach.call(box.querySelectorAll('.line a.name'), function (a) { var n = a.getAttribute('href').slice(1); if (!seen[n] && n !== document.body.dataset.me) seen[n] = { n: n, l: a.textContent, a: !!$('.tag.work', a.parentNode) } })
      return Object.keys(seen).map(function (n) { return seen[n] })
    }
    var word = function () { var m = /(?:^|\s)@([^\s@]{0,20})$/.exec(text.value.slice(0, text.selectionStart)); return m ? m[1].toLowerCase() : null }
    var draw = function () {
      var w = word(); hits = w === null ? [] : known().filter(function (x) { return (x.n + x.l).toLowerCase().indexOf(w) >= 0 }).slice(0, 7); sel = 0; pop.hidden = !hits.length
      pop.replaceChildren.apply(pop, hits.map(function (x, i) { var b = document.createElement('button'), s = document.createElement('small'); b.type = 'button'; b.textContent = x.l; s.textContent = x.a ? '智能体' : x.n === x.l ? '' : '@' + x.n; b.append(s); b.setAttribute('aria-selected', i === sel); b.addEventListener('mousedown', function (e) { e.preventDefault(); take(i) }); return b }))
    }
    var take = function (i) {
      var p = text.selectionStart, head = text.value.slice(0, p).replace(/@[^\s@]*$/, '@' + hits[i].n + ' '), rest = text.value.slice(p)
      text.value = head + rest; text.selectionStart = text.selectionEnd = head.length; pop.hidden = true; hits = []; text.focus()
    }
    text.addEventListener('input', function () { grow(); draw() })
    text.addEventListener('blur', function () { pop.hidden = true })
    text.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return
      if (hits.length && !pop.hidden) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; [].forEach.call(pop.children, function (b, i) { b.setAttribute('aria-selected', i === sel) }); return }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return take(sel) }
        if (e.key === 'Escape') { pop.hidden = true; return }
      }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit() }
    })
    var busy = false
    form.addEventListener('submit', function (e) {
      e.preventDefault()
      var files = chosen(), decision = form.elements.decision, said = { text: text.value }
      if (busy || (!text.value.trim() && !files.length)) return
      busy = true
      if (o.thread) said.thread = Number(o.thread)
      if (reply) said.reply_to = Number(reply)
      if (decision && decision.checked) said.decision = true
      var d = new FormData()
      if (files.length) { Object.keys(said).forEach(function (k) { d.append(k, said[k]) }); files.forEach(function (f) { d.append('file', f) }) }
      fetch(o.send, files.length ? { method: 'POST', body: d } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(said) }).then(function (r) {
        if (!r.ok) return say(r)
        form.reset(); if (picked) picked.textContent = ''; quit(); grow()
        if (o.old) return void location.replace(o.home || location.pathname)
        return pull().then(bottom)
      }, function () { alert('网络断了，这句话还在输入框里。') }).then(function () { busy = false })
    })
  }

  // ---- 文件柜
  var drive = $('#drive')
  if (drive) {
    var api = '/api/spaces/' + drive.dataset.space + '/team-files', folder = drive.dataset.folderAt, join = function (n) { return folder ? folder + '/' + n : n }
    drive.addEventListener('submit', function (e) {
      e.preventDefault()
      var base = drive.dataset.sha, list = [].slice.call(drive.elements.files.files), next = function () {
        var f = list.shift(); if (!f) return location.reload()
        return fetch(api + '?name=' + encodeURIComponent(join(f.name.replace(/^[.-]+/, ''))) + '&base=' + base, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: f }).then(function (r) { if (!r.ok) return say(r); return r.json().then(function (j) { base = j.sha; return next() }) })
      }
      next()
    })
    $('[data-folder]').addEventListener('submit', function (e) {
      e.preventDefault()
      fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder: join(e.target.elements.name.value.trim()), base: drive.dataset.sha }) }).then(function (r) { return r.ok ? location.reload() : say(r) })
    })
  }
})()
