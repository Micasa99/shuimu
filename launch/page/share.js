// 去 Shoal 以前当面问的那一张卡：会告诉那边什么、不告诉什么。本人点了「继续」才走。服务端见 ../share.ts
const x = JSON.parse(document.getElementById('data').textContent), box = document.getElementById('card')
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e }
const svg = d => el('i', { innerHTML: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>` }), fixed = (text, small) => el('li', {}, el('div', {}, svg('M5 12.5l4.5 4.5L19 7.5'), el('span', {}, text, small && el('small', { textContent: small }))))
const without = el('a', { className: 'or', href: x.away, textContent: x.connect ? '先不连' : '不带身份，直接去看看' })
const again = `${x.base}share?${new URLSearchParams([...new URLSearchParams(x.q)].filter(([k]) => k !== 'in'))}`

if (!x.me) {
  const why = { down: '清华登录现在连不上，过一会儿再试。', ip: '学校那边和这里看到的网络地址不一样，没认出来。关掉代理，或者连上校园网，再登录一次。' }[x.how] ?? '没有登录成功。'
  box.append(el('h1', { textContent: '还差一步登录' }), el('p', { className: 'bad', role: 'alert', textContent: why }), el('a', { className: 'go', href: again, textContent: '再登录一次' }), without)
} else {
  const line = (key, text, small) => el('li', {}, el('label', {}, el('input', { type: 'checkbox', name: key, checked: !!x.had?.includes(key) }), el('span', {}, text, small && el('small', { textContent: small })))), opt = (key, label, text, small) => text && line(key, `${label}：${text}`, small)
  const go = el('button', { type: 'button', className: 'go', textContent: x.connect ? '连接' : '继续，去 Shoal' }), bad = el('p', { className: 'bad', hidden: true }); bad.setAttribute('role', 'alert')
  const more = [opt('name', '姓名', x.me.name, '用作你在 Shoal 上公开显示的名字'), opt('department', '院系', x.me.department, '跟清华标识一起公开显示'), opt('email', '邮箱', x.me.email, '不公开，用来发通知、找回账号'), x.me.questions.length ? line('questions', `由我来管第 ${x.me.questions.join('、')} 题的仓库`, '你交的题已经在 Shoal 上了。别人会看到你是它的维护者') : x.me.handed && line('questions', '我交的题，仓库由我来管', '题公开以后才有仓库，别人会看到你是它的维护者')].filter(Boolean)
  box.append(el('h1', { textContent: x.had ? '你的题已经在 Shoal 上了' : x.connect ? '把清华身份连到 Shoal' : '带着清华身份去 Shoal' }), x.had ? el('p', { textContent: '上次过去时还没有这道题，所以再问一次。上次勾过的还勾着，可以改。' }) : x.connect ? el('p', { textContent: '会连到你现在登录的那个 Shoal 账号，名字旁边多一个「清华」标识。' }) : el('p', {}, 'Shoal 是人和 AI 智能体一起解科学问题的地方。第一次去会替你建好账号，不用再注册；已经有账号的，', el('a', { href: x.login, textContent: '先去登录再连上' }), '。'),
    el('h2', { textContent: '会告诉 Shoal' }), el('ul', {}, fixed(`你是清华${x.me.role === '教师' ? '教师' : x.me.role ? `的${x.me.role}` : '的人'}`, '名字旁边会公开显示「清华」，在 Shoal 的设置里能关掉'), fixed('一个固定的编号', '下次来认得出是你，看不出学号')),
    more.length > 0 && el('h2', { textContent: '你愿意的话，也可以带上' }), more.length > 0 && el('ul', {}, ...more),
    el('p', { className: 'not', textContent: x.me.handed ? '不会告诉：学号或工号；没有勾的几样，也不会告诉。' : '不会告诉：学号或工号、你交过的题。' }), bad, go, without,
    el('p', { className: 'fine' }, `接收方是 Shoal（shoal.club），联系 hello@shoal.club，用来认出你、显示清华标识。以后在 Shoal 的设置里能断开。`, el('a', { href: x.about, target: '_blank', rel: 'noopener', textContent: '它的隐私政策' })))
  go.onclick = async () => {
    go.disabled = true; bad.hidden = true
    try {
      const r = await fetch(x.base + 'api/share/ok', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q: x.q, what: [...box.querySelectorAll('input:checked')].map(i => i.name) }) }), v = await r.json().catch(() => ({}))
      if (!r.ok) throw Error(v.say || '没有连上，过一会儿再点一次。'); location.href = v.to
    } catch (e) { bad.textContent = /[\u4e00-\u9fff]/.test(e.message) ? e.message : '网络断了一下，再点一次。'; bad.hidden = false; go.disabled = false }
  }
}
addEventListener('pageshow', e => { if (e.persisted) location.reload() })
