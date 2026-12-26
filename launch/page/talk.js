// 站里的帮手：它问一句，人答一句，答的话当场理进各栏，随时能改、能退回去。服务端是 ../talk.ts。
// 第一次用先说清楚内容会发到哪里，点了“开始”才发。发出去的只有题目和研究内容，不带姓名和联系方式。
import { api, el, icon, store, touch, track } from './kit.js'
import { labels, TALK } from './form.js'

const SEND = 'M12 20V5m-6.5 6L12 4.5 18.5 11'
let box = null
export const shut = () => { box?.remove(); box = null }
/** desk：write.js 给的几样，entry() 这道题、form() 写到哪了、mine() 哪几栏是他亲手写的、take(v) 填进去并返回怎么退、full() 该填的齐了没有、go(f) 跳到那一栏、sign() 去署名那一页 */
export function talk(after, desk) {
  if (box?.isConnected) return shut()
  const no = desk.entry().no, was = store.get('talk'), said = was?.no === no ? was.said : []
  let offers = [], now = was?.no === no ? was.ask : '', busy = false, queued = false, undo = null
  const q = el('p', { className: 't-ask', role: 'status' }), n = el('span'), did = el('span', { className: 't-did' }), row = el('div', { className: 't-say' }), pick = el('p', { className: 't-pick' }), foot = el('p', { className: 't-foot' })
  const input = el('textarea', { rows: 1, maxLength: 2000, ariaLabel: '你的回答', placeholder: '几个字也行，写好的一大段也可以整个贴进来', enterKeyHint: 'send' }), send = el('button', { type: 'button', className: 'primary', ariaLabel: '答好了', innerHTML: icon(SEND), onclick: () => answer(input.value.trim()) })
  const link = (textContent, onclick) => el('button', { type: 'button', className: 'link', textContent, onclick }), big = (textContent, onclick) => el('button', { type: 'button', className: 'primary', textContent, onclick })
  const fit = () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; send.disabled = !input.value.trim() }
  input.addEventListener('input', fit); input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); answer(input.value.trim()) } })
  const keep = () => store.set('talk', { no, said, ask: now })
  function show(state, text) {
    box.dataset.state = state; n.textContent = state === 'asked' || state === 'think' ? `第 ${said.length + 1} 问` : ''; q.textContent = text
    row.replaceChildren(...(state === 'asked' ? [input, send] : state === 'intro' ? [big('开始', () => { store.set('talk_ok', 1); next() })] : state === 'done' ? [big('去选署名授权', () => { shut(); desk.sign() })] : state === 'fail' ? [big('再试一次', () => next())] : []))
    pick.replaceChildren(...(state === 'asked' ? offers : []).map(x => el('button', { type: 'button', textContent: x, onclick: () => answer(x) })))
    foot.replaceChildren(...(state === 'think' ? (said.length ? [el('span', { className: 't-said', textContent: `你说：${said.at(-1).say}` })] : []) : state === 'intro' ? [el('span', { textContent: '题目和研究内容会发给校外的 GPT 服务，姓名、邮箱、电话会先去掉。涉密的、不想外传的不要写。' }), link('我自己写', () => { store.set('talk_no', 1); shut() })] : [did, ...(state === 'asked' ? [desk.full() ? link('该填的都有了，去选署名授权', () => { shut(); desk.sign() }) : link('说不上来，换一个', () => answer('这个说不上来'))]: [])]))
    if (state === 'asked') { fit(); if (!touch && document.activeElement !== input) input.focus({ preventScroll: true }) }
  }
  function took(v) {
    const keys = TALK.filter(f => v[f.key]?.length); if (!keys.length) { if (said.length) did.textContent = '这一句没有新内容进各栏。'; return }
    const text = Object.fromEntries(keys.map(f => [f.key, [v[f.key]].flat().join('、')])), brief = s => (s.length > 26 ? s.slice(0, 25) + '…' : s)
    undo = desk.take(v); did.replaceChildren('刚理进 ', ...keys.map(f => el('span', {}, link(labels[f.key], () => desk.go(f)), desk.here(f) ? null : el('q', { textContent: brief(text[f.key]) }))), el('button', { type: 'button', className: 'link undo', textContent: '退回去', onclick: () => { undo(); did.replaceChildren('退回去了。') } }))
  }
  function answer(text) { if (!text) return; if (busy) { queued = true; return } said.push({ ask: now, say: text }); input.value = ''; next() }
  async function next() {
    if (desk.entry()?.no !== no) return shut()                                 // 换了一道题，这一边的问答不能接着用
    busy = true; keep(); const last = said.at(-1), form = desk.form(); show('think', said.length ? '正在理进各栏，想下一个问题' : '正在看你写过的'); track('talk', said.length + 1)
    try {
      const v = await api('POST', 'talk', { form: Object.fromEntries(['title', ...TALK.map(f => f.key)].filter(k => form[k]?.length).map(k => [k, form[k]])), said, own: desk.mine() }, desk.entry().key, v => { if (!box || desk.entry()?.no !== no) return; if (v.ask && v.ask !== now) { now = v.ask; offers = []; show('asked', now) } if (v.choices?.length) { offers = v.choices; show('asked', now) } if (v.fields) { took(v.fields); if (now && desk.full()) show('asked', now) } })
      if (!box) return
      if (!v || v.done || !v.ask) { now = ''; show('done', '够清楚了。看一眼各栏对不对，再选好署名授权，就能开刻。') }
    } catch (e) { if (!box) return; if (last && said.at(-1) === last && last.say) { said.pop(); now = last.ask; input.value = last.say } show(now ? 'asked' : 'fail', now || e.message); if (now) did.textContent = e.message }
    finally { busy = false; keep(); if (queued) { queued = false; answer(input.value.trim()) } }
  }
  box = el('section', { className: 't-box', ariaLabel: 'AI 问，你答' }, el('p', { className: 't-head' }, el('b', { textContent: 'AI 问，你答' }), n, link('收起', shut)), q, row, pick, foot)
  after.after(box)
  if (now) show('asked', now); else if (store.get('talk_ok')) next(); else show('intro', '它先看你写过的，再一句一句问，一般四五句就够。答的话当场理进各栏；你自己写的，它一个字不动，只在后面接。')
}
