// 写题的一页：三段并排切换，排版、示例、预览，导入提交表，附件，保存。
// 栏目的定义和换算在 form.js，服务端用同一份。不开脚本时三段一起摆出来，照样能写、能存、能带附件。
;(async function () {
  const f = document.querySelector('form.writing[data-draft]')
  if (!f) return
  const { sections, fields, limits, many, signature, maxFile, written, compose, store, recall } = await import('./form.js')
  const $ = (s, at = f) => at.querySelector(s), $$ = (s, at = f) => [...at.querySelectorAll(s)], el = k => f.elements.namedItem(k)
  const get = k => { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }, set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch { return false } }, drop = k => { try { localStorage.removeItem(k) } catch {} }
  const me = document.body.dataset.me || 'guest', inside = f.hasAttribute('data-in'), resume = f.dataset.draft === 'new' && inside ? new URLSearchParams(location.search).get('resume') : null
  const keyOf = (who, id) => `draft:${who}:${id}`, say = $('[data-saved]'), clock = () => new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  let id = f.dataset.draft, key = keyOf(resume ? 'guest' : me, id), at = Number(f.dataset.at), timer, busy = false, left = false

  // ---- 栏目 ---------------------------------------------------------------------
  // values 是各栏原样；now 是平台存的写法，自动保存、本机草稿和提交都用它
  const box = k => $('#f-' + k), picks = k => $$(`[name="f-${k}"]:checked`).map(i => i.value), line = k => el(k).value.replace(/\s+/g, ' ').trim()
  const values = () => Object.assign({ title: line('title'), domain: line('field') }, ...fields.map(x => ({ ...x.rows && { [x.key]: box(x.key).value }, ...x.pick && { [x.pick]: many.includes(x.pick) ? picks(x.pick) : picks(x.pick)[0] || '' } })))
  const now = () => { const v = values(); return { title: v.title, field: v.domain, ...Object.fromEntries(['unit', 'org'].flatMap(k => el(k) ? [[k, el(k).value]] : [])), ...store(v) } }
  const has = p => ['title', 'question', 'background', 'materials', 'verify'].some(k => p?.[k]?.trim())
  // 只动给到的栏目
  function put(v) {
    if ('title' in v) el('title').value = v.title || ''
    if ('domain' in v) el('field').value = v.domain || ''
    for (const x of fields) {
      if (x.rows && x.key in v) box(x.key).value = v[x.key] || ''
      if (x.pick && x.pick in v) for (const i of $$(`[name="f-${x.pick}"]`)) i.checked = [v[x.pick] || []].flat().includes(i.value)
    }
  }
  const blank = Object.fromEntries(fields.flatMap(x => [x.key, x.pick]).filter(Boolean).map(k => [k, '']))
  function load(p) {
    put({ ...blank, ...recall(p), title: p.title, domain: p.field })
    for (const k of ['unit', 'org']) if (el(k) && p[k]) el(k).value = p[k]
  }

  // ---- 样子跟着写 -----------------------------------------------------------------
  const tabs = $$('[role=tab]'), parts = $$('.w-part'), card = $('[data-card]'), grows = !CSS.supports('field-sizing', 'content')
  let on = 0, last = null
  const fit = () => { if (grows) for (const t of $$('textarea')) if (t.getClientRects().length) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px' } }
  function paint() {
    const v = values(), done = sections.map(s => written(s, v)), rest = sections.filter((_, i) => !done[i]), unit = el('unit').value && el('unit').selectedOptions[0].textContent, by = [f.dataset.name, unit].filter(Boolean).join('　·　')
    tabs.forEach((t, i) => { t.classList.toggle('done', done[i]); t.tabIndex = i === on ? 0 : -1; t.setAttribute('aria-selected', String(i === on)); t.setAttribute('aria-label', sections[i].heading + (done[i] ? '，已写齐' : '，还没写齐')) })
    $('[data-by]').textContent = by || '署名在提交前再填'
    $('.w-by b').textContent = by ? '修改署名' : '现在填写'
    const name = v.title || '留给下一次发现', moon = `/static/challenge/assets/ld-moon-${1 + !!v.title + 3 - rest.length}.png`, img = $('.paper-art img', card)
    $('h2', card).textContent = name; $('.paper', card).style.setProperty('--n', Math.max(12, [...name].length))
    $('.paper-top span', card).textContent = v.domain; $('.paper-by', card).textContent = by || '你的署名'
    if (img.getAttribute('src') !== moon) img.src = moon
    $$('.paper-cuts i', card).forEach((x, i) => x.classList.toggle('cut', done[i]))
    $('[data-left]').textContent = !v.title ? '先写一句问题' : rest.length ? `还差${rest.map(s => s.heading).join('、')}` : '写完了，可以预览'
    for (const x of fields) if (x.rows) { const over = v[x.key].length - limits[x.key], n = $(`[data-count="${x.key}"]`); n.textContent = over > 0 ? `超出 ${over} 字` : over > -limits[x.key] * .1 ? `还能写 ${-over} 字` : ''; n.classList.toggle('over', over > 0) }
    const next = $('[data-next]'); next.hidden = on === parts.length - 1; $('span', next).textContent = `下一步：${sections[on + 1]?.heading}`
    f.classList.toggle('last', on === parts.length - 1)
    fit()
  }
  function go(i, into) {
    const bar = $('.w-bar'), top = parseFloat(getComputedStyle(bar).top) || 0, stuck = bar.getBoundingClientRect().top <= top + 1
    on = i; parts.forEach((x, n) => { x.hidden = n !== i }); last = $('textarea', parts[i])
    paint(); if (f.classList.contains('eg')) example(true)
    // 标签粘在页顶时，回到这一段自己的开头
    if (stuck) scrollTo(0, scrollY + parts[i].getBoundingClientRect().top - bar.offsetHeight - top)
    else if (bar.getBoundingClientRect().bottom > innerHeight * .55) bar.scrollIntoView({ block: 'start' })
    ;(into && matchMedia('(hover:hover)').matches && !f.classList.contains('peek') ? $('textarea', parts[i]) : tabs[i]).focus({ preventScroll: true })
  }
  tabs.forEach((t, i) => { t.onclick = e => { e.preventDefault(); go(i) } })
  $('[role=tablist]').onkeydown = e => { const n = tabs.length, to = { ArrowRight: (on + 1) % n, ArrowLeft: (on + n - 1) % n, Home: 0, End: n - 1, ' ': on, Enter: on }[e.key]; if (to !== undefined) { e.preventDefault(); go(to) } }
  $('[data-next]').onclick = () => go(on + 1, true)
  // 从草稿页点「去写」过来的，直接落在那一栏
  function arrive() { const to = /^#[\w-]+$/.test(location.hash) ? $(location.hash) : null, i = parts.findIndex(x => to && x.contains(to)); if (i < 0) return; go(i); if (to !== parts[i]) { to.focus({ preventScroll: true }); (to.closest('.w-row') || to).scrollIntoView({ block: 'center' }) } }

  // ---- 排版、示例、预览 --------------------------------------------------------------
  f.addEventListener('focusin', e => { if (e.target.matches('.w-part textarea')) last = e.target })
  function format(kind) {
    if (f.classList.contains('peek')) peek(false)
    const t = last || $('textarea', parts[on]), a = t.selectionStart, b = t.selectionEnd, picked = t.value.slice(a, b)
    const [pre, sample, post] = { bold: ['**', '加粗文字', '**'], italic: ['_', '斜体文字', '_'], heading: ['#### ', '小标题', ''], bullet: ['- ', '列表项', ''], math: ['$', 'E=mc^2', '$'], code: ['`', '代码', '`'], link: ['[', '链接文字', '](https://)'] }[kind]
    const whole = kind === 'heading' || kind === 'bullet', from = whole ? t.value.slice(0, a).lastIndexOf('\n') + 1 : a, middle = whole ? (t.value.slice(from, b) || sample).replaceAll('\n', '\n' + pre) : picked || sample
    t.focus(); t.setSelectionRange(from, b)
    // 走浏览器的输入命令，⌘Z 才退得回来
    if (!document.execCommand('insertText', false, pre + middle + post)) { t.setRangeText(pre + middle + post, from, b, 'end'); t.dispatchEvent(new Event('input', { bubbles: true })) }
    const start = from + pre.length
    if (kind === 'link' && picked) t.setSelectionRange(start + middle.length + 2, start + middle.length + 10); else t.setSelectionRange(start, start + middle.length)
  }
  $$('[data-format]').forEach(b => { b.onclick = () => format(b.dataset.format) })
  f.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.target === el('title') && e.key === 'Enter') { e.preventDefault(); return void $('textarea', parts[on]).focus() }
    const kind = (e.metaKey || e.ctrlKey) && e.target.matches('.w-part textarea') && { b: 'bold', i: 'italic', k: 'link' }[e.key.toLowerCase()]
    if (kind) { e.preventDefault(); format(kind) }
  })
  // 示例放在题卡的位置，和正在写的这一段并排，换段时跟着换
  function example(open) {
    const eg = $('.w-eg'), narrow = open && getComputedStyle($('.w-side')).position === 'absolute'
    f.classList.toggle('eg', open); eg.hidden = !open; card.hidden = open && !narrow
    if (narrow) { eg.popover = 'manual'; eg.showPopover() } else eg.removeAttribute('popover') // 窄屏没有右栏，从下面升起来
    $('.w-tools [data-example]').setAttribute('aria-expanded', String(open))
    for (const x of $$('[data-eg]')) { x.hidden = x.dataset.eg !== sections[on].key; if (!x.hidden) $('.w-eg h2').textContent = x.dataset.title }
  }
  $$('[data-example]').forEach(b => { b.onclick = () => example(!f.classList.contains('eg')) })
  // 预览交给站点去排，和开放以后的题面一个样
  async function peek(open) {
    f.classList.toggle('peek', open)
    for (const b of $$('[data-read]')) { b.setAttribute('aria-pressed', String(open)); $('span', b).textContent = open ? '接着写' : '预览' }
    parts.forEach(x => { $('.w-rows', x).hidden = open; $('.w-read', x).hidden = !open })
    if (!open) return fit()
    const p = now(), text = { problem: [p.question, p.background].filter(Boolean).join('\n\n'), context: p.materials, checks: p.verify }
    await Promise.all(parts.map(async x => { const t = text[x.dataset.key], r = t && await fetch('/api/markdown', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t }) }).catch(() => null)
      $('.w-read', x).innerHTML = !t ? '<p class="empty slim">这一段还没有写。</p>' : r?.ok ? await r.text() : '<p class="empty slim">现在连不上站点，预览不了。写的内容都还在。</p>' }))
  }
  $$('[data-read]').forEach(b => { b.onclick = () => peek(!f.classList.contains('peek')) })

  // ---- 保存 ---------------------------------------------------------------------
  // 登录了、已经有草稿的：停笔两秒存到站上。没登录或还没提交过的：存在这台设备上
  let quiet
  function note(text, undo) {
    const n = $('[data-note]'); n.textContent = text; n.showPopover?.(); clearTimeout(quiet); quiet = setTimeout(() => n.hidePopover?.(), undo ? 20000 : 7000)
    if (undo) { const b = document.createElement('button'); b.type = 'button'; b.className = 'act'; b.textContent = '撤销'; b.onclick = () => { undo(); note('已经恢复成原来写的。') }; n.append(b) }
  }
  const post = async (url, method, body) => { const r = await fetch(url, body instanceof FormData ? { method, body } : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), b = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error((b.message || '没有保存成功').replace(/。$/, '')), { stale: r.status === 409 }); return b }
  async function save() {
    if (busy) return void (left = true)
    busy = true; say.textContent = '正在保存…'
    try { const b = await post('/api/problems/' + id, 'PATCH', { ...now(), updated_at: at }); at = el('base').value = b.updated_at; say.textContent = `${clock()} 已保存`; drop(key) }
    catch (e) {
      say.textContent = '没有存上，写的还在这台设备上'; note(e.message + '。')
      if (e.stale) { const a = Object.assign(document.createElement('a'), { className: 'link', href: '/problems/' + id, target: '_blank', textContent: '打开最新的版本' }); $('[data-note]').append(a) }
    }
    busy = false; if (left) { left = false; save() }
  }
  function touched() { paint(); const ok = set(key, { at: Date.now(), v: now() }); if (inside && id !== 'new') { clearTimeout(timer); timer = setTimeout(save, 2000) } else say.textContent = ok ? `${clock()} 已存在这台设备` : '这台设备上存不下，请先提交'; others() }
  f.addEventListener('input', e => { if (e.target.type !== 'file') touched() })
  f.addEventListener('submit', () => { clearTimeout(timer); if (inside) drop(key); else set(key, { at: Date.now(), v: now() }) })
  // 换一道题写时，没写完的那份另存着，随时换回来
  const kept = () => { const l = get(key + ':kept'); return Array.isArray(l) ? l : [] }
  function others() {
    const l = kept(), at = $('[data-others]'); at.replaceChildren(...l.map((p, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'act'; b.textContent = `换成「${p.title || '还没写标题的一份'}」`; b.onclick = () => { const mine = now(); set(key + ':kept', [...l.filter((_, j) => j !== i), ...has(mine) ? [mine] : []]); load(p); touched(); $('[data-kept]').open = false }; return b }))
    $('[data-clear]').hidden = id !== 'new' || !has(now())
  }
  $('[data-clear]').onclick = () => { const was = now(); load({}); drop(key); paint(); others(); $('[data-kept]').open = false; say.textContent = '本机草稿'; note('清空了。', () => { load(was); touched() }) }

  const old = get(key), first = now()
  if (resume) { // 登录之前写的，跟着人进来：resume=1 接着提交，resume=edit 接着写
    drop(key); key = keyOf(me, id)
    if (old?.v) { load(old.v); if (resume !== 'edit') return f.requestSubmit(); touched(); say.textContent = '接着登录前写的' }
  } else if (old?.v && has(old.v)) {
    if (id !== 'new' ? old.at > at + 3000 : !has(first)) { load(old.v); say.textContent = '接着上次写的'; if (id !== 'new') touched() }
    else if (id === 'new' && old.v.title !== first.title) { set(key + ':kept', [...kept(), old.v]); drop(key); say.textContent = '上一份草稿另存着' }
  }

  // ---- 附件 ---------------------------------------------------------------------
  // 选了就传。还没有草稿的先存成草稿，这样附件和正文都不会丢
  let list = $$('.w-file').map(x => { const [part, ...name] = $('button', x).value.split('/'); return { part, name: name.join('/'), node: x } })
  const size = n => n < 1048576 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
  function shelf() {
    for (const s of sections) $(`[data-files="${s.key}"]`).replaceChildren(...list.filter(x => x.part === s.key).map(x => {
      const row = x.node?.cloneNode(true) ?? Object.assign(document.createElement('div'), { className: 'w-file' })
      if (!x.node) { const a = document.createElement('a'), n = document.createElement('small'), b = document.createElement('button'); a.textContent = x.name; a.href = `/problems/${id}/files/${x.part}/${encodeURIComponent(x.name)}`; n.textContent = size(x.size); b.setAttribute('aria-label', '移除 ' + x.name); b.textContent = '×'; row.append(a, n, b) }
      $('button', row).type = 'button'; $('button', row).onclick = () => files(s.key, [], x.name)
      return row
    }))
  }
  async function files(part, chosen, gone) {
    if (chosen.some(x => !x.size || x.size > maxFile)) return note('请选择非空的文件，每件不超过 20 MB。')
    try {
      if (id === 'new') {
        const b = await post('/api/problems', 'POST', { ...now(), idea: el('idea')?.value }); drop(key)
        id = f.dataset.draft = b.id; key = keyOf(me, id); at = el('base').value = b.updated_at; f.action = `/problems/${id}/edit`; el('idea')?.remove(); history.replaceState(null, '', f.action)
      }
      const body = new FormData(); for (const x of chosen) body.append('file-' + part, x); if (gone) body.append('drop', part + '/' + gone)
      if (chosen.length) note(`正在传${chosen.length > 1 ? ` ${chosen.length} 件` : `「${chosen[0].name}」`}…`)
      list = await post(`/api/problems/${id}/files`, 'POST', body); shelf(); note(gone ? `「${gone}」移除了。` : '附件存好了。')
    } catch (e) { note(e.message + '。') }
  }
  shelf()
  const bring = async (part, chosen) => { for (const x of chosen) if (/\.docx$/i.test(x.name) && await word(x).catch(() => false)) chosen = chosen.filter(y => y !== x); if (chosen.length) files(part, chosen) }
  $$('.w-pick input').forEach(i => { i.onchange = () => { const l = [...i.files]; i.value = ''; bring(i.name.slice(5), l) } })
  const doc = $('.w-doc'), carries = e => inside && e.dataTransfer.types.includes('Files')
  doc.ondragover = e => { if (carries(e)) { e.preventDefault(); f.classList.add('over') } }
  doc.ondragleave = e => { if (!doc.contains(e.relatedTarget)) f.classList.remove('over') }
  doc.ondrop = e => { f.classList.remove('over'); if (carries(e)) { e.preventDefault(); bring(sections[on].key, [...e.dataTransfer.files]) } }
  for (const k of ['dragover', 'drop']) addEventListener(k, e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() })

  // ---- 填好的 Word 提交表。不是这张表返回 false。姓名电话这些只存在这台设备上，送去参加那一页再带出来 --------------
  async function word(file) {
    const { readForm } = await import('./word.js'), got = file.size <= maxFile && await readForm(file)
    if (!got) return false
    const { lost, ...v } = got, was = now(), signs = signature.flatMap(g => g.fields.map(x => x.key)), mine = Object.fromEntries(Object.entries(v).filter(([k]) => signs.includes(k))), n = Object.keys(v).length
    if (!n) return note('这份提交表还没有填写。'), true
    if (Object.keys(mine).length) set('byline:' + me, mine)
    put(v); if (f.classList.contains('peek')) peek(false); touched()
    const next = sections.findIndex(s => !written(s, values())); if (next >= 0) go(next)
    note(`已填入 ${n} 栏。${lost ? lost + '没有带进来，请补上。' : ''}`, has(was) && (() => { load(was); touched() }))
    return true
  }
  $('[data-import]').onchange = async e => { const [x] = e.target.files; e.target.value = ''; if (x && !await word(x).catch(() => false)) note('没认出这份文件。请选填好的《先导赛题目提交表》，存成 .docx。') }

  // ---- 材料包：三个目录，留一份在自己电脑上 --------------------------------------------------
  $('[data-zip]').onclick = async () => {
    const v = values(); if (!v.title) return note('先写下题目，再下载材料包。')
    try {
      const { makePackage } = await import('./package.js'), got = await Promise.all(list.map(async x => ({ part: x.part, file: new File([await (await fetch(`/problems/${id}/files/${x.part}/${encodeURIComponent(x.name)}`)).blob()], x.name) })))
      const pack = await makePackage({ ...v, ...Object.fromEntries(sections.map(s => [s.key, compose(s, v)])) }, Object.fromEntries(sections.map(s => [s.files, got.filter(x => x.part === s.key).map(x => x.file)])))
      const a = Object.assign(document.createElement('a'), { download: pack.name, href: URL.createObjectURL(pack.blob) }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000)
      note(`材料包下载好了，三个目录，${got.length} 件附件。`)
    } catch { note('没有打包成功，请再试一次。') }
  }

  for (const x of $$('[data-word],.w-tools,[data-zip],[data-read],.w-drag')) x.hidden = false
  parts.forEach((x, i) => { x.hidden = i !== on })
  paint(); others(); addEventListener('resize', fit); document.fonts.ready.then(fit); arrive(); addEventListener('hashchange', arrive)
})()
