// 写题。三块东西：那张卡（.w-card）、卡旁边的话和栏目（.w-talk）、按键（.w-acts）。
// 这里只管写什么、存什么、交到哪一步。手机怎么摆在 phone.css，电脑怎么摆在 wide.css，两边是分开设计的，不是一套拉宽。
// 走法：在卡上写一句 → 留名字，这道题先记下，走开也不丢 → 照提交表说清楚四块 → 都有了，同一张卡才开刻。
// 说清楚的那几块，电脑上摊成工作台（.bench）：左边写，右边是正在刻的卡和还差的几处；手机上一屏一块，起手句跟着键盘走。
//       或者下载提交表，在 Word 里填好传回来，核对一下就交；正写着的题，表里的内容接到它上面。
import { $, $$, api, art, clamp, closed, copy, date, daysLeft, el, from, icon, lastDay, phrases, say, site, store, token, touch, track, wechat } from './kit.js'
import { TALK, asked, check, errorOf, fields, gap, kindOf, labels, limits, many, isOut, nameOf, needs, openUp, options, parts, pics, refuse, steps, upload, ways } from './form.js'
import { caption, gifts as all_, moments as shot_ } from './gifts.js'
import { rail, units } from './questions.js'
import { images, shrink, square, zoom } from './pics.js'
import { live } from './card.js'
import { WHO, dress as dressCorner, isFor, signIn, toggle, toShoal } from './me.js'
import { moving } from './stage.js'

if (site.open) openUp()
const HAND_IN = '提交，刻题卡'
const gifts = site.gifts ? all_ : [], moments = site.gifts ? shot_ : null
const w = $('#w'), body = document.body, all = [...steps, ...parts], roomy = matchMedia('(min-width:761px)')
let unlisted = false, tellAgree = () => {}                                      // 这道题本人说先不公开；同意那一行的话跟着变
const short = { '单个智能体能力不足': '一个 AI 做不来', '多个智能体协作不畅': '几个 AI 配合不好', '计算或推理出错': '算错、推错', '结果难以复现': '换一次结果就变', '同意将未入选题目存入内部题库': '可以存', '不同意': '不要存', '公开姓名': '写上', '不公开姓名': '不写', '申请实验室冠名': '实验室、课题组冠名', '申请院系冠名': '院系冠名', '我直接邀请': '我来邀请', '我推荐人选，请组委会邀请': '我推荐，组委会邀请', '同意组委会就全国赛评审事宜与我联系': '可以就全国赛评审联系我' }
const X = 'M6 6l12 12M18 6 6 18', ARROW = 'M3 12h18m-7-7 7 7-7 7', DOWN = 'M12 4v12m-6-6 6 6 6-6M5 20h14', CLIP = 'M20 11.5 12 19.4a5 5 0 0 1-7-7l8.3-8.3a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4', UP = 'M12 16V4m-6 6 6-6 6 6M5 20h14'
// 空的那几块（null、false）跳过，不然会被印成字
const fillPanel = (...kids) => panel.replaceChildren(...kids.filter(Boolean))
let form = {}, idem = '', editing = null, reviewing = null, files = [], at = 'ask', dirty = new Set(), working = false, opened = false, ownDomain = false

// 面板的样子单独两份，按屏幕取一份；取到了才打开，免得先闪一下没样式的
export const dressed = Promise.all([['phone', '(max-width:760px)'], ['wide', '(min-width:761px)']].map(([name, media]) => new Promise(ok => { const l = el('link', { rel: 'stylesheet', href: new URL(`./${name}.css`, import.meta.url).href, media, onload: ok, onerror: ok }); document.head.append(l); if (!matchMedia(media).matches) ok() })).concat(import('./phone.js')))

/* ---------- 骨架 ---------- */
w.innerHTML = `<header class="w-top"><a class="w-home" href="${site.base}" aria-label="回到征题页">${$('.mast .home').innerHTML}</a>
  <p class="w-nav" aria-hidden="true"><i></i><i></i><i></i></p><span class="w-kept" role="status"></span><button type="button" class="who" data-me hidden></button><button type="button" class="w-x" aria-label="收起，写好的会留着">${icon(X)}</button></header>
<div class="w-main"><div class="w-card"><div class="q blank"><div class="q-face"><div class="q-art"><img src="${art}moon-1.webp" alt=""></div>
  <p class="q-cap"><small>${daysLeft ? `下一道　还有 ${daysLeft} 天截止` : '下一道　今天截止'}</small><span></span></p><div class="q-ask"></div><h3></h3>
  <ol class="q-way" aria-hidden="true"><li>写问题</li><li>留名字</li><li>说清楚</li></ol></div></div></div>
  <div class="w-talk"><form class="w-body" novalidate autocomplete="on"></form><section class="w-page" tabindex="-1" hidden></section>
  <footer class="w-acts"><button type="button" class="quiet prev">上一步</button><button type="button" class="primary next"></button></footer><div class="w-word"></div></div></div>`
const main = $('.w-main', w), holder = $('.w-card', w), sheet = $('.w-body', w), panel = $('.w-page', w), acts = $('.w-acts', w), next = $('.next', w), back = $('.prev', w), kept = $('.w-kept', w)

const boxes = {}
function fieldOf(f, onChange, told) {
  const id = 'f-' + f.key, box = el('div', { className: `f${f.bare ? ' bare' : ''}${f.pick ? ' pick' : ''}` }), name = f.ask || labels[f.key], into = told ? el('div', { className: 'in' }) : box
  const head = el(f.pick ? 'p' : 'label', { className: 'name', id: id + '-name' }, name, f.opt && el('small', { textContent: '选填' }))
  if (!f.pick) head.htmlFor = id
  box.append(head)
  if (f.help) box.append(el('p', { className: 'help', textContent: f.help }))
  if (told) box.append(into)
  let get, set
  if (f.pick) {
    const several = many.includes(f.key), row = el('div', { className: 'picks' })
    row.setAttribute('role', several ? 'group' : 'radiogroup'); row.setAttribute('aria-labelledby', id + '-name')
    row.append(...options[f.key].map(o => el('label', {}, el('input', { type: several ? 'checkbox' : 'radio', name: f.key, value: o }), el('span', { textContent: short[o] || o }))))
    get = () => { const on = $$('input:checked', row).map(x => x.value); return several ? on : on[0] || '' }
    set = v => { for (const x of $$('input', row)) x.checked = [v].flat().includes(x.value) }
    row.addEventListener('change', () => onChange(get()))
    into.append(row)
  } else if (f.key === 'email') {
    const input = el('input', { id, type: 'text', inputMode: 'email', autocomplete: 'email', autocapitalize: 'off', spellcheck: false, placeholder: '@ 前面的部分', maxLength: limits.email }), pick = el('select', { ariaLabel: '邮箱后缀' })
    const add = d => { if (![...pick.options].some(o => o.value === d)) pick.append(el('option', { value: d, textContent: '@' + d })) }
    for (const d of ['mails.tsinghua.edu.cn', 'mail.tsinghua.edu.cn', 'tsinghua.edu.cn']) add(d)
    get = () => { const v = input.value.trim(); return !v || v.includes('@') || pick.hidden ? v : `${v}@${pick.value}` }
    set = v => { const [a, d] = String(v || '').split('@'); if (d && /(^|\.)tsinghua\.edu\.cn$/i.test(d)) { add(d.toLowerCase()); pick.value = d.toLowerCase(); input.value = a; ownDomain = true } else input.value = v || '' }
    input.addEventListener('input', () => onChange(get())); input.addEventListener('blur', () => { if (!input.value.includes('@')) return; const was = get(); set(input.value.trim()); if (get() !== was) onChange(get()) })   // 没变就不报“改了”，不然刚标出来的错会被抹掉
    pick.addEventListener('change', () => { ownDomain = true; onChange(get()) })
    // 校外的人不挑后缀，写整个邮箱
    box.follow = role => { const out = isOut(role); pick.hidden = out; input.placeholder = out ? 'name@example.com' : '@ 前面的部分'; if (out) return; if (!ownDomain) { pick.value = role === '教师' ? 'tsinghua.edu.cn' : role === '博士后' ? 'mail.tsinghua.edu.cn' : 'mails.tsinghua.edu.cn'; if (input.value) onChange(get()) } }
    box.append(el('div', { className: 'mailbox' }, input, pick))
  } else {
    const t = el(f.rows ? 'textarea' : 'input', { id, placeholder: f.hint || '', maxLength: limits[f.key] + 200 })
    if (f.rows) t.rows = f.rows; else t.type = 'text'
    if (f.auto) t.autocomplete = f.auto
    if (f.key === 'title') t.enterKeyHint = 'next'
    box.input = t
    const fit = () => { if (f.rows) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px' } }
    get = () => t.value; set = v => { t.value = v || ''; fit() }
    t.addEventListener('input', () => { fit(); onChange(t.value) }); box.fit = fit
    into.append(t)
    // 起手句：点一下接在后面，光标跟过去接着写。用过的收起来，留下的就是还没说到的
    const chip = (textContent, className, onclick) => el('button', { type: 'button', textContent, className, onclick, tabIndex: -1, onmousedown: e => e.preventDefault() })
    const add = x => { const v = t.value.trimEnd(); set(v && v !== '无' ? v + '\n' + x : x); onChange(t.value); t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length) }
    if (f.start) {
      const row = el('p', { className: 'starts' }, ...f.start.map(x => Object.assign(chip(x.replace('：', ''), '', () => add(x)), { word: x })), f.none && chip(f.none, 'none', () => { set('无'); onChange('无') }))
      if (told && pics.fields.includes(f.key)) row.prepend(chip('加图', 'add-pic', () => pickPics(f.key)))
      const left = () => { for (const b of row.children) if (b.className !== 'add-pic') b.hidden = b.word ? t.value.length > 60 || t.value.includes(b.word) : !!t.value.trim() }, put = set
      set = v => { put(v); left() }; t.addEventListener('input', left); into.append(row)
    }
    if (f.list === 'units') box.append(finder(t, onChange))
    if (told && pics.fields.includes(f.key)) { into.append(box.pix = el('div', { className: 'pix', hidden: true })); takePics(f.key, t, into) }
  }
  const wrong = el('p', { className: 'wrong', id: id + '-wrong', hidden: true }); wrong.setAttribute('role', 'alert'); into.append(wrong)
  Object.assign(box, { get, set, say(text) { wrong.textContent = text || ''; wrong.hidden = !text; box.classList.toggle('bad', !!text); for (const x of $$('input,textarea', box)) { x.setAttribute('aria-invalid', String(!!text)); if (text) x.setAttribute('aria-describedby', wrong.id); else x.removeAttribute('aria-describedby') } } })
  return box
}
/* ---------- 写在各栏里的图：点「加图」、粘贴、拖进来都行。先在页面上压小，传着的时候就看得到 ---------- */
let sending = []
// 看大图、写图说、拿掉、拿去做题卡：写题的时候和交完以后是同一套
const seePics = (x, list, i) => zoom(list, i, { base: site.base, edit: {
  drop: async p => { try { gotPics(x.no, (await api('DELETE', 'pic?id=' + p.id, {}, x.key)).pics) } catch (e) { say(e.message) } },
  say: async (p, words) => { try { gotPics(x.no, (await api('PUT', 'pic?id=' + p.id, { say: words }, x.key)).pics) } catch (e) { say(e.message) } },
  card: closed() || x.lacking.length ? null : async p => { try { const b = await square(site.base + p.src); if (!b) throw Error('这张图打不开，换一张再试。'); const now = await api('POST', 'art?own=1', b, x.key); remember(now); track('card', 1, 'own'); if (editing?.no === x.no) editing.art = now.art; if (w.dataset.view === 'card') { current = now; offStage(); onStage(now, true); tellCard() } else say('题卡换成这张图了，保存以后就看得到。') } catch (e) { say(e.message) } } } })
const drawPix = () => { for (const k of pics.fields) dressPix(k) }, gotPics = (no, list) => { for (const x of [editing, current]) if (x?.no === no) x.pics = list; drawPix() }
// 选图的那个框一直留在页面里：iPhone 上临时造一个，选完常常收不到回话
const album = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true }); let into_ = ''; w.append(album); album.onchange = () => { const l = [...album.files]; album.value = ''; addPics(into_, l) }
function pickPics(k) { if (!editing) return say('先留下名字、把题记下，再加图。'); into_ = k; album.click() }
function takePics(k, t, box) {
  t.addEventListener('paste', e => { const l = images(e.clipboardData); if (l.length && editing) { e.preventDefault(); addPics(k, l) } })
  const some = e => editing && [...e.dataTransfer?.items ?? []].some(i => /^image\//.test(i.type)), over = on => box.classList.toggle('drop', on)
  box.addEventListener('dragover', e => { if (some(e)) { e.preventDefault(); e.stopPropagation(); over(true) } }); box.addEventListener('dragleave', () => over(false))
  box.addEventListener('drop', e => { over(false); const l = images(e.dataTransfer); if (l.length && editing) { e.preventDefault(); e.stopPropagation(); addPics(k, l) } })
}
async function addPics(k, list) {
  const x = editing, room = pics.most - (x.pics ?? []).length - sending.length
  if (list.length > room) say(`每道题最多 ${pics.most} 张图${room > 0 ? `，先放前 ${room} 张` : ''}。`)
  const jobs = list.slice(0, Math.max(0, room)).map(f => ({ k, no: x.no, key: x.key, f, url: URL.createObjectURL(f) })); sending.push(...jobs); dressPix(k); for (const j of jobs) await sendPic(j)
}
const letPic = j => { sending = sending.filter(y => y !== j); URL.revokeObjectURL(j.url) }
async function sendPic(j) {
  j.bad = ''; dressPix(j.k)
  try {
    j.out ??= await shrink(j.f, pics); if (!j.out) throw Object.assign(Error(), { say: '这张图打不开，换成 JPG 或 PNG 再试。', gone: true })
    const got = await api('POST', `pic?field=${j.k}&w=${j.out.w}&h=${j.out.h}`, j.out.blob, j.key); letPic(j); track('pic', j.out.blob.size / 1024, j.k); gotPics(j.no, got.pics)
  } catch (e) { track('fail', e.status, 'pic'); if (e.say) say(e.say); if (e.gone) letPic(j); else j.bad = '没传上，点一下再试'; dressPix(j.k) }
}
function dressPix(k) {
  const box = boxes[k]?.pix; if (!box) return
  const mine = (editing?.pics ?? []).filter(p => p.field === k), wait = sending.filter(j => j.k === k && j.no === editing?.no), x = editing, drop = async p => { try { gotPics(x.no, (await api('DELETE', 'pic?id=' + p.id, {}, x.key)).pics) } catch (e) { say(e.message) } }, see = i => seePics(x, mine, i)
  box.hidden = !mine.length && !wait.length; if (box.hidden) return box.replaceChildren()
  box.replaceChildren(...mine.map((p, i) => el('figure', {}, el('button', { type: 'button', ariaLabel: '看大图，写图说', onclick: () => see(i) }, el('img', { src: site.base + p.src, alt: p.say })), el('button', { type: 'button', className: 'x', ariaLabel: '拿掉这张图', innerHTML: icon(X), onclick: () => drop(p) }), el('button', { type: 'button', className: p.say ? 'cap' : 'cap no', textContent: p.say || '写图说', onclick: () => see(i) }))),
    ...wait.map(j => el('figure', { className: j.bad ? 'bad' : 'wait' }, el('button', { type: 'button', ariaLabel: j.bad || '正在传', onclick: () => j.bad && sendPic(j) }, el('img', { src: j.url, alt: '' })), j.bad && el('button', { type: 'button', className: 'x', ariaLabel: '不要这张了', innerHTML: icon(X), onclick: () => { letPic(j); dressPix(k) } }), el('span', { className: 'cap no', textContent: j.bad || '正在传' }))),
    mine.length + sending.length < pics.most && el('button', { type: 'button', className: 'more-pic', ariaLabel: '再加图', onclick: () => pickPics(k) }), el('p', { className: 'hint', textContent: site.show && editing?.agreed !== false ? '看过没有问题，图就跟着题面一起公开。别放人脸、证件和没有授权的图。' : '图和题面一样，只有组委会看得到。' }))
}
// 一百多个院系不靠翻：打几个字就找得到，跳着字的叫法（叉院、美院、计算机系）也认。不在表里的照样能写
function finder(input, onChange) {
  const list = el('div', { className: 'finds' }), skips = (q, s) => { let i = 0; for (const c of s) if (c === q[i]) i++; return i === q.length }
  const look = () => {
    const q = input.value.trim(), hit = q && !isOut(form.role) && !units.some(u => u[1] === q) ? units.filter(u => skips(q, u[1])).sort((a, b) => b[1].startsWith(q) - a[1].startsWith(q) || b[1].includes(q) - a[1].includes(q) || a[1].length - b[1].length).slice(0, 5) : []
    list.replaceChildren(...hit.map(u => el('button', { type: 'button', textContent: u[1], onclick: () => { input.value = u[1]; onChange(u[1]); list.replaceChildren(); const m = $('#f-email'); if (m && !m.value && !touch) m.focus() } })))
  }
  input.addEventListener('input', look); input.addEventListener('blur', () => setTimeout(() => list.replaceChildren(), 200)); input.addEventListener('focus', look)
  return list
}
let saver = 0
function changed(k, v) {
  if (v.length) form[k] = v; else delete form[k]
  dirty.add(k); boxes[k].say('')
  if (k === 'role') whoAmI(v)
  dress(); clearTimeout(saver); saver = setTimeout(save, 260)
}
function save(quiet) {
  clearTimeout(saver)
  // 交过的题正在补的那几栏，按“保存”以前也存在这台设备上
  const ok = editing ? store.set('half', dirty.size ? { no: editing.no, form: Object.fromEntries([...dirty].map(k => [k, form[k] ?? ''])) } : null) : store.set('draft', Object.keys(form).length ? { idem, form, at, u: site.unit?.[0] ?? '' } : null)
  if (!editing) store.set('me', Object.fromEntries(['contact', 'role', 'department', 'email', 'phone', 'agent'].filter(k => form[k]).map(k => [k, form[k]])))
  if (!quiet) { kept.textContent = ok ? '已存在这台设备上' : '这个浏览器存不住草稿，请一次写完'; kept.classList.remove('on'); void kept.offsetWidth; kept.classList.add('on') }
}
// 只收清华师生的时候，校外的人在这里才发现走错了门：带着写好的那句话去 Shoal 的专栏
const wrongDoor = () => { const box = $('.wrong', boxes.email); if (site.other && /清华邮箱/.test(box.textContent)) box.append('。', el('a', { href: `${site.other}#q=${encodeURIComponent(form.title || '')}`, target: '_blank', rel: 'noopener', textContent: '校外人士可以带着这句话从 Shoal 提' })) }
// 身份定了，院系和邮箱那两栏的叫法、规矩跟着变
function whoAmI(role) {
  boxes.email.follow(role)
  for (const k of ['department', 'email']) $('.name', boxes[k]).textContent = nameOf(k, role)
  $('.fold summary', w).textContent = boxes.advisor.hidden ? '补上实验室，或者是替别人交（选填）' : '补上实验室、指导教师，或者是替别人交（选填）'
  if (!site.me) meLine.hidden = !site.sso || isOut(role)                       // 校外人士没有清华账号，不叫他登录
  boxes.department.input.placeholder = isOut(role) ? '例如 某某医院、某某公司；没有就写“个人”' : '打几个字就能找到'
}

/* ---------- 几页栏目：写问题、留名字，再是照提交表要说清楚的五页 ---------- */
// 接了图像服务才有这一行；题目会离开本站，所以摆在明处，不想要可以去掉
// 「怎么联系你」最上面那一行：没登录的只有很轻的一句；登录了，说清哪几栏填好了、哪几栏要自己填。登录本身在右上角（me.js）
const meLine = el('p', { className: 'sso' }), tapWord = (textContent, onclick) => el('button', { type: 'button', className: 'link', textContent, onclick })
function dressMe() {
  const m = site.me, names = keys => keys.map(k => WHO[k]).join('、'), got = Object.keys(WHO).filter(k => m?.[k] && form[k] === m[k]), rest = Object.keys(WHO).filter(k => !form[k]?.length)
  meLine.hidden = !m && (!site.sso || isOut(form.role))
  meLine.replaceChildren(...(!m ? [tapWord('登录，自动填好', () => signIn())] : isFor(form) ? [`${m.contact}，已登录，记作代交人。`, el('b', { textContent: '下面填出题人。' })]
    : [`${m.contact}，已登录${got.length ? `，${names(got)}替你填好了` : ''}。`, ...(rest.length ? [el('b', { textContent: `${names(rest)}请自己填。` })] : ['不对就改。']), tapWord('替别人交', forOther), '　', tapWord('不是你？', () => toggle())]))
}
// 秘书、学生替老师交：登录的人记成代交人，出题人那几栏空出来
function forOther() {
  const m = site.me; for (const k in WHO) if (m[k] && form[k] === m[k]) delete form[k]
  ownDomain = false; form.agent = [m.contact, m.email].filter(Boolean).join(' '); fill(); save(true); show('who', false); boxes.contact.input.focus()
}
const draw = site.art && el('label', { className: 'draw' }, el('input', { type: 'checkbox', id: 'draw', checked: true }), el('span', {}, '配一张插图', el('small', { textContent: '题目和关键词会发给校外的图像服务，不带姓名' })))
const long_ = el('button', { type: 'button', className: 'soft long', hidden: true, textContent: '这段太长，整段放进「具体问题」' })
const eggs = [['组里最近卡在哪一步？', '隔着一条江，能看清桥在抖吗？'], ['哪个大家都信的结论，你一直不放心？', '空气变清了，微塑料也少了吗？'], ['身边哪件事，明明有数据却没人算过？', '地铁停了，哪座公交站最先挤满？']]
const pages = Object.fromEntries(all.map(s => {
  const nth = parts.indexOf(s), page = el('section', { className: nth < 0 ? 'step' : 'step told', hidden: true }); page.dataset.key = s.key
  if (s.key === 'ask') {
    // 第一句直接写在卡上，这一页只有旁边的话
    boxes.title = fieldOf(s.fields[0], v => changed('title', v)); $('.q-ask', w).append(boxes.title)
    const ask = boxes.title.input
    ask.placeholder = '写下你的科学问题'; ask.ariaLabel = '你的科学问题'
    boxes.title.append(el('p', { className: 'count', ariaHidden: 'true' }))
    long_.onclick = () => { const all = [form.title, form.problem].filter(Boolean).join('\n'); boxes.problem.set(all); changed('problem', all); boxes.title.set(''); changed('title', ''); ask.focus(); say('整段放进「具体问题」了，下一步就看得到。这里再写一句问题。') }
    ask.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); onward() } })
    page.append(el('h2', { innerHTML: '下一道题，<br>写你的。' }), el('p', { className: 'say', textContent: `先写一句话，像问身边的人那样问。再说清难在哪里、试过什么、怎样才算解决，就能提交，当场刻出你的题卡。${lastDay}以前都能回来改。` }),
      el('div', { className: 'eggs' }, el('p', { textContent: '一时想不起来，从这里想' }), ...eggs.map(([q, eg]) => el('button', { type: 'button', textContent: q, onclick: () => { ask.placeholder = '例如：' + eg; ask.focus() } }))), long_, el('div', { className: 'files' }))
  } else {
    const say_ = s.say ?? (touch && nth === 0 && '打字累的话，用输入法上的话筒说。'); page.append(el('h2', { textContent: s.head }), ...(say_ ? [el('p', { className: 'say', textContent: say_ })] : []))
    for (const f of s.fields) page.append(boxes[f.key] = fieldOf(f, v => changed(f.key, v), nth >= 0))
    for (const f of s.fields) if (f.inside) { boxes[f.key].classList.add('inside'); $('.in', boxes[f.inside]).prepend(boxes[f.key]) }
    if (s.eg) boxes[s.fields[0].key].before(example(s))
  }
  if (s.key === 'sign') boxes.help.before(el('h4', { textContent: '下面几项可以不选' }))
  if (s.key === 'scene') page.append(el('div', { className: 'f' }, el('p', { className: 'name', textContent: '附件' }, el('small', { textContent: '选填' })), el('p', { className: 'help', textContent: `论文、数据样本、图，已经获得授权的。只有组委会看得到，每份 ${upload.each / 1024 ** 2} MB 以内` }), el('div', { className: 'in' }, el('div', { className: 'files' }), chooser('加一份附件', add))))
  if (s.key === 'who') { $('.say', page).after(meLine, el('div', { className: 'pair' }, boxes.contact, boxes.phone)); page.append(el('details', { className: 'fold' }, el('summary', { textContent: '补上实验室（选填）' }), ...s.fields.filter(f => f.fold).map(f => boxes[f.key])), agreement()) }
  return [s.key, page]
}))
sheet.append(...Object.values(pages))
// 示例：首屏那二十四道写全了的拟题，取对应的那一段；点“换一道”看下一道。先看本系的，本科生先看两道日常的，再是学科相近的
const KIND = [/文|史|哲|语|社|法|经|金融|管|美术|艺|设计|新闻|传播|马克思|教育|国际|书院|竹书|出土/, /医|药|生命|生物|护理|健康/, /物理|化学|数学|天文|地球|统计|力学/], kind = name => { const i = KIND.findIndex(r => r.test(name)); return i < 0 ? 9 : i }, DAILY = ['交通工程系', '海洋工程系', '人文学院']
const nearest = f => { const d = f.department || site.unit?.[1] || '', far = q => (q.unit === d ? 0 : f.role === '本科生' && DAILY.includes(q.unit) ? 1 + DAILY.indexOf(q.unit) / 9 : kind(q.unit) === kind(d) ? 2 : 3); return [...rail].sort((a, b) => far(a) - far(b)) }
function example(s) {
  let i = 0, list = null; const text = el('p'), from = el('p', { className: 'eg-from' }), box = el('div', { className: 'eg', hidden: true }, text, from)
  const turn = k => { i = k % list.length; const q = list[i]; text.textContent = q[s.eg]; from.replaceChildren(el('span', { textContent: `拟题示例　${q.unit}　${q.title}` }), el('button', { type: 'button', className: 'link', textContent: '换一道', onclick: () => turn(i + 1) })) }
  box.toggle = () => { if (!list) { list = nearest(form); turn(0) } box.hidden = !box.hidden }
  return box
}
// 页签和几样帮手：看个例子、让 AI 帮忙理（配了模型才有）、整个读一遍
const BOOK = 'M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13', SPARK = 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z', READ = 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z'
const helper = (mark, text, onclick, className = '') => el('button', { type: 'button', className, innerHTML: icon(mark), onclick }, text)
const tabs = parts.map(s => el('button', { type: 'button', onclick: () => { if (at !== s.key || w.dataset.view !== 'write') { tuck(); show(s.key) } } }, el('span', { innerHTML: icon('M5 12.5 10 17.5 19 7') }), el('b', { textContent: s.tab }), el('i', { textContent: s.brief })))
let ai_
const see = helper(BOOK, '看个例子', () => { const e = $('.eg', pages[at]); e.toggle(); dress(); if (!e.hidden) e.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, 'see')
sheet.before(el('div', { className: 'w-bar' }, el('nav', { className: 'w-tabs', ariaLabel: '要说清楚的几块' }, ...tabs), el('p', { className: 'w-help' }, see,
  ai_ = helper(SPARK, '让 AI 帮你理', () => askMe()), helper(READ, '通读', () => review()))))
const askMe = () => import('./talk.js').then(m => m.talk($('.w-bar', w), { entry: () => editing, form: () => form, mine: () => TALK.map(f => f.key).filter(k => typeof form[k] === 'string' && form[k].trim() && form[k] !== theirs[k]), full: () => !Object.keys(needs(form)).some(k => TALK.some(f => f.key === k)), take, go: goField, here: f => part(at)?.fields.includes(f), sign: () => { tuck(); show('sign') } }))
// 手机上打字累，本科生不知道从哪写起：一栏都还没写时，先把“它问你答”摆出来。只是摆着，点了开始才发；说了自己写，就不再摆
const offer = () => { if (site.ai && editing && at === parts[0].key && (!roomy.matches || form.role === '本科生') && !store.get('talk_no') && !$('.t-box', w) && !TALK.some(f => form[f.key]?.length)) askMe() }
// 工作台上面那几行：题目当场能改，名字和单位点得回去
const top_ = el('textarea', { className: 'w-title', rows: 1, maxLength: limits.title, ariaLabel: '你的科学问题', spellcheck: false }), eye_ = el('b'), by = el('span')
top_.addEventListener('input', () => { boxes.title.set(top_.value); changed('title', top_.value); grow() })
top_.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); top_.blur() } })
const grow = () => { top_.style.height = 'auto'; top_.style.height = top_.scrollHeight + 'px' }, getForm = () => el('a', { href: art + 'form-v5-2.docx', download: '先导赛题目提交表.docx', innerHTML: icon(DOWN) + '下载提交表', onclick: () => track('word_get') })
sheet.parentNode.prepend(el('header', { className: 'w-head' }, el('div', { className: 'w-eye' }, el('p', {}, eye_, '先导赛题目提交表'), el('p', {}, getForm(), chooser('导入 Word 提交表', list => word(list[0]), false, UP))), top_, el('p', { className: 'w-by' }, by, el('button', { type: 'button', className: 'link', textContent: '改联系人', onclick: () => { tuck(); show('who') } }))))
// 卡下面：还差哪几处，点一下就到；都有了就是“提交，刻题卡”
const goCut = el('button', { type: 'button', className: 'primary', onclick: () => next.click() }), left = el('p', { className: 'w-left' })
holder.append(el('div', { className: 'w-side' }, left, goCut))
const goField = f => { show(all.find(s => s.fields.includes(f)).key, false); const box = boxes[f.key]; box.closest('details')?.setAttribute('open', ''); $('input,textarea', box)?.focus({ preventScroll: true }); box.scrollIntoView({ block: 'center' }) }
// 用 Word 填：下载、填好、传回来。第一页和“难在哪里”那页都有，写到这里才发现要写不少字的人，也还来得及换
$('.w-word', w).append(el('p', {}, el('b', { textContent: '也可以用 Word 填' }), '下载提交表，填好传回来，各栏会自动读出来，核对一下就能交。'), el('div', {},
  getForm(), chooser('传填好的表', list => word(list[0]), false, UP)), ...(wechat ? [el('p', { className: 'hint', textContent: '微信里打不开这份表的话，请在电脑上打开这一页。' })] : []))
function chooser(text, done, multiple = true, mark = CLIP) {
  const input = el('input', { type: 'file', multiple, accept: upload.kinds.map(x => '.' + x).join() })
  input.addEventListener('change', () => { const list = [...input.files]; input.value = ''; if (list.length) done(list) })
  return el('label', { className: 'choose' }, input, el('span', { innerHTML: icon(mark) }), text)
}
function agreement() {
  const tick = el('input', { type: 'checkbox', id: 'agree' })
  tick.addEventListener('change', () => { box.classList.remove('bad') })
  // 写完整的题会自动公开展示：写明在这一个勾选里，不多一步；不想公开的，旁边点一下。选了什么跟着这道题记着，刷新也不变
  const text = el('span'), out = el('p', { className: 'agree-out' })
  tellAgree = () => {
    text.textContent = site.show && !unlisted ? '同意组委会使用以上信息；题目写完整后公开展示，不带姓名和联系方式' : '同意组委会为这次征题使用以上信息'
    out.hidden = !site.show; out.replaceChildren(unlisted ? '这道题先不公开，只有组委会看得到。' : site.helper ? 'AI 助手会先看一遍、给你回复，用的是校外的 GPT 服务。' : '', el('button', { type: 'button', className: 'link', textContent: unlisted ? '还是公开' : '这道题先不公开', onclick: () => { unlisted = !unlisted; store.set('unlisted', unlisted ? idem : null); tellAgree() } }))
  }
  const box = el('div', { className: 'agree' }, el('label', {}, tick, text), out, el('details', {}, el('summary', { textContent: '怎么用这些信息' }), el('p', { textContent: `${site.show ? '联系方式只给组委会看，用来和你联系。题目写完整后公开展示，让更多人看到、一起解：这个网站和合作的科研协作平台上，都看得到题面、试过的办法、检验方式、院系和身份类别；写在各栏里的图，看过没有问题才跟着题面公开。姓名、联系方式和附件不公开。交完随时能收回，别人已经看到、下载的收不回来。' : '题目和联系方式只给组委会看，用来筛选题目、和你联系。'}${site.sso ? '登录后交的，还会记下登录的人的学号或工号。' : ''}${site.show ? '选成赛题发榜以前' : '对外发布题面和署名以前'}，会先找你确认${site.show ? '题面和署名' : ''}。你可以随时用自己的链接修改或撤回，撤回后，内容和联系方式马上从系统里删掉，每天的备份里最多再留两周。${site.art ? '勾了「配一张插图」的，题目和关键词会发给校外的图像服务，不带姓名和其他内容。' : ''}${site.helper && site.show ? '写完整、同意公开的题，AI 助手先看文字和图，给你写回复，用的是校外的 GPT 服务，不带姓名、单位和联系方式；拿不准的由组委会的人看。选了先不公开的，不给它看。' : ''}${site.ai ? '用了「让 AI 帮你理」的，题目和研究内容会发给校外的 GPT 服务，不带姓名和联系方式。' : ''}请不要写涉密内容、他人隐私和没有授权的材料。${site.contact ? `有疑问请联系 ${site.contact}。` : ''}` })))
  box.id = 'agree-box'; tellAgree()
  return box
}
function add(list) {
  for (const f of list) { const why = files.length >= upload.most ? `每道题最多 ${upload.most} 份附件` : files.reduce((n, x) => n + x.size, f.size) > upload.all ? `附件加起来最多 ${upload.all / 1024 ** 2} MB` : refuse(f.name, f.size); if (why) { say(why); continue } files.push(f) }
  dressFiles()
}
const size = n => (n > 1e6 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB')
function dressFiles() { for (const box of $$('.step .files', w)) box.replaceChildren(...files.map(f => el('p', {}, el('span', { textContent: f.name }), el('small', { textContent: size(f.size) }), el('button', { type: 'button', ariaLabel: '去掉 ' + f.name, innerHTML: icon(X), onclick: () => { files = files.filter(x => x !== f); dressFiles() } })))); dress() }


const cap = $('.q-cap small', w), capFirst = cap.dataset.first = cap.textContent, cardTitle = $('.q h3', w), way = $$('.q-way li', w), has = k => !!form[k]?.length
function dress() {
  const n = (form.title || '').length, count = $('.count', w), who = ['contact', 'role', 'department', 'email'].filter(has).length / 4
  // 三段线就是进度：写问题、留名字、说清楚。电脑上左边那张卡跟着第三段刻
  const q = editing || reviewing ? told() : 0; w.classList.toggle('flow', flowing()); for (const f of all.flatMap(s => s.fields)) boxes[f.key].hidden = !asked(f, form)
  w.style.setProperty('--s1', clamp(n / 8).toFixed(3)); w.style.setProperty('--s2', (w.dataset.step === 'ask' && !editing ? 0 : who).toFixed(3)); if (w.dataset.view !== 'card') w.style.setProperty('--s3', q.toFixed(3))
  way.forEach((li, i) => li.classList.toggle('done', [n > 0, who === 1, q > 0 && !gap(form)][i])); card?.view.feed(q * full(editing ?? current))
  long_.hidden = !(n > limits.title && w.dataset.step === 'ask')
  count.textContent = n > limits.title - 25 ? `${n} / ${limits.title}` : ''; count.classList.toggle('over', n > limits.title)
  // 最长的那半句正好放得下一行
  cardTitle.style.fontSize = clamp(83 / Math.max(...(form.title || '').split(/[，、：]/).map(x => x.length + 1), 1), 4.4, 6.35) + 'cqw'
  cardTitle.replaceChildren(...phrases(form.title || '写下你的科学问题')); cardTitle.classList.toggle('empty', !form.title)
  $('.q-cap span', w).textContent = [form.open === '公开姓名' && form.contact, form.department].filter(Boolean).join('　')      // 选了公开姓名，卡上马上署上
  if (/write|review/.test(w.dataset.view)) cap.textContent = editing ? `第 ${editing.no} 题` : capFirst
  const miss = needs(form); tabs.forEach((b, i) => { const s = parts[i]; b.setAttribute('aria-current', String(s.key === at && w.dataset.view === 'write')); b.classList.toggle('done', s.fields.some(f => form[f.key]?.length) && !s.fields.some(f => miss[f.key])) })
  eye_.textContent = editing ? `第 ${editing.no} 题` : '征题'; by.textContent = [form.contact, form.department, form.lab].filter(Boolean).join('　·　'); if (top_ !== document.activeElement) { top_.value = form.title || ''; grow() }
  const on = flowing(), to = on && part(after(at, form)), end = on && !to, lost = parts.flatMap(s => s.fields).filter(f => miss[f.key])
  left.replaceChildren(...(lost.length ? [el('b', { textContent: `还差 ${lost.length} 处，写完就能提交` }), ...lost.map(f => el('button', { type: 'button', className: 'link', textContent: labels[f.key], onclick: () => goField(f) }))] : [on || !editing || editing.lacking.length ? `都写好了。提交就刻出你的题卡，${lastDay}以前还能改。` : '改好了点保存，组委会看最新的一版。']))
  goCut.hidden = lost.length > 0
  if (w.dataset.view !== 'write') return
  const eg = $('.eg', pages[at]); see.hidden = !eg; ai_.hidden = !site.ai || !editing || at === 'sign'; if (eg) see.setAttribute('aria-pressed', String(!eg.hidden))
  goCut.textContent = on ? HAND_IN : reviewing ? '改好了' : '保存'
  boxes.method.input.placeholder = ways[form.verify?.at(-1)] || part('solved').fields.find(f => f.key === 'method').hint
  if (draw) draw.hidden = roomy.matches ? !on : !end
  next.classList.toggle('dup', end)
  next.replaceChildren(...(reviewing ? ['改好了'] : end ? [HAND_IN] : editing && !on ? ['保存'] : [to ? `下一步：${roomy.matches ? to.tab : to.brief}` : '下一步', el('span', { innerHTML: icon(ARROW) })]))
  back.textContent = on && at === parts[0].key ? '以后再写' : on || !editing ? '上一步' : '不改了'; back.hidden = !!reviewing || (!editing && at === 'ask')
}
// 还没写完整的题，照提交表一页接一页往下走，写完就开刻
const part = key => parts.find(s => s.key === key), flowing = () => !!editing?.lacking.length && !reviewing && w.dataset.view === 'write' && !!part(at)
// 这一块写好了去哪一块：先往后找还差的，再回头找；都有了就是空的，该开刻了
function after(key, f) { const n = needs(f), keys = parts.map(s => s.key), i = keys.indexOf(key); return [...keys.slice(i + 1), ...keys.slice(0, i)].find(k => part(k).fields.some(x => n[x.key])) ?? '' }
// 说清楚了几成，电脑上左边那张卡就刻几成：每页占一份，正在写的看字数，写过的算满；选填的写了也算
const GAUGE = [['hard', .36, { problem: 40, domain: 4 }], ['scene', .2, { tried: 14, data: 14 }], ['solved', .3, { goal: 20, method: 14 }], ['sign', .14, { open: 1, naming: 1, archive: 1 }]]
const told = () => GAUGE.reduce((sum, [key, share, want]) => { const l = Object.entries(want).map(([k, n]) => { const v = form[k] || (k === 'tried' && form.stuck) || (k === 'data' && form.power) || ''; return !v.length ? 0 : Array.isArray(v) || w.dataset.step !== key ? 1 : clamp(v.length / n) }); return sum + share * l.reduce((a, b) => a + b) / l.length }, 0)
const full = x => (x?.art.on ? .5 : .86)
function show(key, focus = true) {
  const was = w.classList.contains('bench'); at = key; if (key === 'who') { dressMe(); if (['lab', 'advisor', 'agent'].some(has)) $('.fold', w).open = true } view('write', key); w.dataset.way = key === 'ask' ? 'back' : 'on'
  for (const k in pages) pages[k].hidden = k !== key
  const head = $('.w-head', w), stuck = was && w.classList.contains('bench') && roomy.matches ? head.offsetTop + head.offsetHeight + 18 : 0; for (const f of all.find(s => s.key === key).fields) boxes[f.key].fit?.(); main.scrollTop = Math.min(main.scrollTop, stuck)
  tabs[parts.findIndex(s => s.key === key)]?.classList.remove('new')
  if (draw && part(key)) roomy.matches ? left.after(draw) : pages[key].append(draw)
  dress(); if (!editing && !reviewing) { save(true); track('step', key === 'ask' ? 1 : 2) }
  const first = key === 'ask' ? boxes.title.input : key !== 'who' && $('textarea', pages[key])
  if (focus && first) first.focus({ preventScroll: true }); else if (document.activeElement && w.contains(document.activeElement)) document.activeElement.blur()
}
function pageOk() {
  const miss = flowing() ? needs(form) : {}, bad = all.find(s => s.key === at).fields.filter(f => { const e = asked(f, form) && (errorOf(f.key, form[f.key], form.role) || miss[f.key]) || ''; boxes[f.key].say(e); if (f.key === 'email') wrongDoor(); return e })
  if (bad.length) { const box = boxes[bad[0].key]; box.scrollIntoView({ block: 'center' }); $('input,textarea', box).focus({ preventScroll: true }) }
  return !bad.length
}
function onward() { if (editing && !form.title?.trim()) { top_.focus(); return say('先把问题写上。') } if (!pageOk()) return; if (reviewing) return review(...reviewing); if (editing) return keep(); at === 'who' ? submit() : show('who') }
// 往回走：一页退一页；“以后再写”把写了一半的留着；“不改了”才是真的不要
function backward() {
  if (!editing) return show('ask')
  const i = parts.findIndex(s => s.key === at)
  if (!editing.lacking.length) { dirty.clear(); save(true); return finish(editing) }
  if (i > 0) return show(parts[i - 1].key)
  // 没写完整的题，在署名那一页点“不改了”：只退这一页，别的几块写了一半的还在
  if (i < 0) { for (const f of all.find(s => s.key === at).fields) { if (editing.form[f.key]) form[f.key] = editing.form[f.key]; else delete form[f.key]; dirty.delete(f.key) } fill(); save(true); return show(gap(form) || parts[0].key) }
  save(true); tuck(); finish(editing)
}
// 手机键盘右下角那个键：还有空着的就跳到下一栏，都填了才往下走
sheet.append(el('button', { type: 'submit', className: 'go', tabIndex: -1, ariaHidden: 'true' }))
sheet.onsubmit = e => { e.preventDefault(); const list = $$('input:not([type=radio],[type=checkbox],[type=file])', pages[at]), empty = list.slice(list.indexOf(document.activeElement) + 1).find(x => !x.value && !x.hidden); empty ? empty.focus() : onward() }
// 卡上那句话随时点得回去
cardTitle.onclick = () => { if (w.dataset.view === 'write' && at === 'who' && !editing) show('ask') }

/* ---------- 交 ---------- */
function toErrors(errors) {
  const s = all.find(s => s.fields.some(f => errors[f.key]))
  if (!s) return
  show(s.key, false); for (const f of s.fields) boxes[f.key].say(errors[f.key] || '')
}
function busy(on, text) { working = on; w.classList.toggle('working', on); next.disabled = on; if (on) next.textContent = text }
async function submit() {
  if (working) return
  const { errors } = check(form)
  if (Object.keys(errors).length) return toErrors(errors)
  const agree = $('#agree')
  if (!agree.checked) { $('#agree-box').classList.add('bad'); agree.focus(); return say('请先勾选「同意组委会使用以上信息」。') }
  save(true); busy(true, '正在交……')
  try {
    const entry = await api('POST', 'entry', { idem, form: check(form).form, agree: true, open: !!site.show && !unlisted, art: !!draw && $('input', draw).checked, u: site.unit?.[0] ?? '', src: from, via: store.get('via') })
    track('sent'); remember(entry); store.set('draft', null); busy(false)
    const waiting = files; files = []; dressFiles()
    if (gap(entry.form)) { edit(entry, gap(entry.form)); offer(); say(`第 ${entry.no} 题，先记下了。`) } else { track('whole'); finish(entry, { fresh: true }) }
    await send(entry, waiting)
  } catch (e) { track('fail', e.status); if (e.errors) toErrors(e.errors); say(e.message) } finally { busy(false); dress() }
}
// 两处同时改：以别处的新版为底，把这里动过的几栏盖上去再交一次。每一版服务器都留着
async function put(entry, changes, more) {
  const go = x => api('PUT', 'entry', { version: x.version, form: { ...x.form, ...changes }, ...more }, entry.key)
  const now = await go(entry).catch(e => { if (e.status !== 409) throw e; const both = Object.keys(changes).filter(k => JSON.stringify(e.now.form[k] ?? '') !== JSON.stringify(entry.form[k] ?? '')); if (both.length) setTimeout(() => say(`「${both.map(k => labels[k]).join('」「')}」在别处也改过，现在以你这里写的为准。别处那一版组委会还留着。`), 900); return go(e.now) })
  remember(now); return now
}
async function keep() {
  if (working) return
  const first = editing.lacking.length > 0, was = editing.open, here = at, on = flowing(), read = !!reviewing; save(true); busy(true, '正在保存……')
  try {
    const now = await put(editing, Object.fromEntries([...dirty].map(k => [k, form[k] ?? ''])), first && draw ? { art: $('input', draw).checked } : {}), waiting = files, whole = !now.lacking.length, to = on ? after(here, now.form) : read || first ? gap(now.form) : ''
    files = []; dirty.clear(); store.set('half', null); dressFiles(); busy(false); if (part(here)) track('more', parts.length - now.lacking.length)
    // 还差就接着写，齐了就开刻
    if (to) edit(now, to); else { if (first && whole) track('whole'); finish(now, { fresh: first && whole, back: !!part(here) && !(first && whole) }); if (!(first && whole)) say(was !== 'on' && now.open === 'on' ? '改好了，题目已经公开。' : was !== 'login' && now.open === 'login' ? '改好了。登录一下，确认是你交的，就公开展示。' : '记下了') }
    await send(now, waiting)
  } catch (e) { if (e.errors) toErrors(e.errors); say(e.message) } finally { busy(false); dress() }
}
// 换一块、收起来的时候，写好的先送去服务器，不用等到点“下一步”；送不到也不打扰，这台设备上还有。写完整的那一下留给本人点
async function tuck() {
  if (!editing || reviewing || working || !dirty.size || !gap(form)) return
  const x = editing, sent = Object.fromEntries([...dirty].map(k => [k, form[k] ?? ''])), same = k => JSON.stringify(form[k] ?? '') === JSON.stringify(sent[k])
  const now = await put(x, sent).catch(() => null); if (!now || editing !== x) return
  editing = current = now; for (const k in sent) if (same(k)) dirty.delete(k); save(true)
}
const wait = ms => new Promise(r => setTimeout(r, ms))
const alive = () => fetch(site.base + 'healthz', { cache: 'no-store' }).then(r => r.ok, () => false)
// 先把这一块读出来再送：选好以后挪走了、改过了，或者还压在别的压缩包里，浏览器就读不到，和断网不是一回事
const readOut = part => new Response(part).arrayBuffer().then(b => new Blob([b]), () => { throw Object.assign(Error(), { gone: true }) })
// 没传上的那几份：别的传好了、换了一屏，它们还在清单里，不会悄悄没了
let stuck = []
async function send(entry, list) {
  for (const f of list) {
    stuck = stuck.filter(x => x.no !== entry.no || x.f.name !== f.name); if (current?.no === entry.no) drawFiles(current)
    const row = el('p', { className: 'going' }, el('span', { textContent: f.name }), el('small', { textContent: '0%' })); let id, got = 0
    $('.w-page .files', w)?.append(row)
    try {
      ({ id, got } = await api('POST', 'file', { name: f.name, size: f.size }, entry.key))
      while (got < f.size) {
        const piece = await readOut(f.slice(got, got + upload.piece))
        // 断了多等几次。网是通的，偏偏这一块三次都送不出去，就不等了，多半是被拦下的
        for (let n = 0; ; n++) try { ({ got } = await api('PUT', `file?id=${id}&at=${got}`, piece, entry.key)); break } catch (e) { if (n > 4 || (e.status && e.status < 500 && e.status !== 429)) throw e; if (n > 1 && !e.status && await alive()) throw Object.assign(e, { held: true }); await wait(700 * 2 ** n) }
        $('small', row).textContent = Math.floor(got / f.size * 100) + '%'; row.style.setProperty('--p', got / f.size)
      }
      track('file', f.size / 1024)
    } catch (e) {
      const held = e.held || (e.status === 403 && !e.say)                      // 答话的不是我们
      track('fail', e.status, e.gone ? 'file_gone' : held ? 'file_held' : 'file'); if (id && !got) api('DELETE', 'file?id=' + id, {}, entry.key).catch(() => {})
      stuck.push({ no: entry.no, entry, f, why: e.gone ? '读不到这个文件了：可能移动过、改过，或者是从另一个压缩包里直接选的。把它放到桌面上，重新选一次。' : held ? '网是通的，这个文件却送不过去，多半是被学校的网络防护拦了，再传大概还是一样。可以换成 PDF 或 Word，或者放到清华云盘，把分享链接写进「数据与文献」。' : e.say || '', gone: e.gone })
      row.remove(); if (current?.no === entry.no) drawFiles(current); say(`「${f.name}」没有传上，往下看「附件」。`, 8000); continue
    }
    const now = await api('GET', 'entry', undefined, entry.key).catch(() => null)
    if (now) { remember(now); if (current?.no === now.no) { current = now; if (w.dataset.view === 'card') { row.remove(); drawFiles(now) } } }
  }
}
// 这台设备交过的题。seen 是已经看着刻好的那张图，新图第一次打开时再刻一遍给人看
export function remember(x, more = {}) {
  const list = store.get('mine') || [], was = list.find(y => y.no === x.no)
  store.set('mine', [...list.filter(y => y.no !== x.no), { no: x.no, key: x.key, title: x.form.title, who: x.form.contact, lacking: x.lacking, sso: x.sso, art: x.art.src, wall: x.wall, likes: x.share.likes, news: !!x.said?.some(r => r.fresh), seen: was?.seen, ...more }].sort((a, b) => a.no - b.no)); dispatchEvent(new Event('challenge:mine'))
}
const forget = no => { if (store.get('half')?.no === no) store.set('half', null); store.set('mine', (store.get('mine') || []).filter(y => y.no !== no)); dispatchEvent(new Event('challenge:mine')) }

/* ---------- 用 Word 表 ---------- */
export async function word(file) {
  if (!file) return
  const got = kindOf(file.name) === 'docx' ? await import('./word.js').then(m => m.readForm(file)).catch(() => null) : null
  // 接到哪道题上：正写着的这一道；没有的话，这台设备上同名、还没写完的那一道。都没有才算新的
  let into = opened && editing?.lacking.length ? editing : null
  const same = !into && got?.title && (store.get('mine') || []).find(m => m.lacking?.length && m.title === got.title)
  if (same) into = await api('GET', 'entry', undefined, same.key).catch(() => null)
  if (into && into !== editing) { editing = current = into; reviewing = null; form = JSON.parse(JSON.stringify(into.form)); dirty = new Set() } else if (!into && (!opened || editing)) begin()
  if (!into && got?.contact) for (const f of steps[1].fields) delete form[f.key]                       // 表里是谁就是谁，上一位的电话、邮箱不带过来
  if (!opened) open_()
  if (got) {
    const { lost, ...v } = got, { form: clean } = check({ ...form, ...v })
    for (const k in v) if (fields.some(f => f.key === k) && v[k]?.length) { form[k] = clean[k] ?? v[k]; dirty.add(k) }
    files = [file, ...files.filter(f => f.name !== file.name)].slice(0, upload.most); fill(); dressFiles(); save(true); track('word', Object.keys(v).length)
    return review(file.name, lost)
  }
  const why = refuse(file.name, file.size)
  if (why) { if (!w.dataset.view) show('ask', false); return say(why) }
  add([file]); track('word', 0); show(editing ? gap(form) || parts[0].key : 'ask', false)
  say(/^(doc|wps)$/.test(kindOf(file.name)) ? '这是旧格式的文档，读不出各栏。在 Word 里另存为 .docx 再传一次，就会自动填好。这一份先当附件收着。' : '没有读出表格里的内容。这一份先当附件收着，请在这里补上。', true)
}
// 帮手理好的几栏：填上，亮一下，悄悄存好；返回的是怎么退回去。theirs 记着它写成什么样：和现在不一样的，就是本人动过笔，只在后面接，不替换
let theirs = {}
function take(v) {
  for (const k in v) { const old = form[k]; if (typeof v[k] === 'string' && old?.trim() && old !== theirs[k]) { if (old.includes(v[k])) delete v[k]; else v[k] = old.trimEnd() + '\n' + v[k] } else if (Array.isArray(v[k]) && old?.length) v[k] = [...new Set([...old, ...v[k]])]; if (v[k]) theirs[k] = v[k] }
  const was = Object.fromEntries(Object.keys(v).map(k => [k, form[k]])), lay_ = x => { for (const k in x) { if (x[k]?.length) form[k] = x[k]; else delete form[k]; dirty.add(k); boxes[k].set(form[k]); boxes[k].say('') } dress(); save(true); tuck() }
  lay_(v); for (const k in v) { const b = boxes[k]; b.classList.remove('fresh'); void b.offsetWidth; b.classList.add('fresh') }
  parts.forEach((s, i) => { if (s.key !== at && s.fields.some(f => v[f.key])) tabs[i].classList.add('new') }); return () => lay_(was)
}
// 照提交表的次序列一遍：读到了什么、哪里还空着，每一栏都能当场改。name 是读的那份 Word；没有就是整个看一遍
export function review(name, lost) {
  reviewing = [name, lost]
  if (draw) draw.hidden = false
  const { errors } = check(form), miss = needs(form), groups = [['题目', steps[0].fields], ['出题人', steps[1].fields], ...parts.map(s => [s.tab, s.fields])].map(([t, list]) => [t, list.filter(f => asked(f, form) && (form[f.key]?.length || f.must || miss[f.key]))]).filter(([, list]) => list.length)
  const shown = groups.flatMap(([, list]) => list), bad = shown.filter(f => errors[f.key]), blank = shown.filter(f => miss[f.key] && !errors[f.key])
  view('review'); dress()
  fillPanel(el('h2', { textContent: bad.length ? `还差 ${bad.length} 处，补上就能交` : blank.length ? `${name ? '读好了，' : ''}还有 ${blank.length} 处空着` : '核对一下，就可以交了' }), el('p', { className: 'say', textContent: `${name ? `从《${name}》里读到 ${shown.filter(f => form[f.key]?.length).length} 栏。${lost ? `${lost}读不出来，原文件会一起交给组委会。` : '原文件会一起交，以网页上填的为准。'}` : '一共就这些，每一栏都能当场改。'}${blank.length && !bad.length ? '空着的可以现在补，也可以先记下，以后再写。' : ''}` }),
    ...groups.flatMap(([t, list]) => [el('h4', { textContent: t }), el('dl', { className: 'sum' }, ...list.map(f => {
      const wrong = errors[f.key], v = [form[f.key] ?? ''].flat().map(o => (name ? o : short[o] || o)).join('、')                    // 读 Word 时照表上的原话念，不换说法
      return el('div', { className: wrong ? 'bad' : miss[f.key] ? 'blank' : '' }, el('dt', { textContent: labels[f.key] }), el('dd', { textContent: v || '还没填' }), (editing?.pics ?? []).some(p => p.field === f.key) && el('dd', { className: 'sum-pics' }, ...editing.pics.filter(p => p.field === f.key).map(p => el('img', { src: site.base + p.src, alt: p.say || '图' }))), wrong && el('dd', { className: 'wrong', textContent: wrong }), el('button', { type: 'button', textContent: v ? '改' : '填', ariaLabel: '改' + labels[f.key], onclick: () => goField(f) }))
    }))]), !blank.length && !bad.length && draw, !editing && $('#agree-box'))
  main.scrollTop = 0; back.hidden = false; back.textContent = '继续改'; next.textContent = goCut.textContent = bad.length ? '去补上' : blank.length ? '先记下，接着写' : !editing || editing.lacking.length ? HAND_IN : '保存'; if (bad.length) goCut.hidden = false
  back.onclick = () => { reviewing = null; show(editing ? gap(form) || parts[0].key : 'ask') }; next.onclick = () => (bad.length ? toErrors(errors) : editing ? keep() : submit())
}

/* ---------- 交完以后，也是「我的题」 ---------- */
let current = null, card = null, watch = 0
function drawFiles(x) {
  const box = $('.files', panel), fold = box?.closest('details'); if (fold && stuck.some(y => y.no === x.no)) fold.open = true      // 电脑上附件折着，有没传上的要摊开
  if (box) box.replaceChildren(...x.files.map(f => el('p', {}, el('span', { textContent: f.name }), el('small', { textContent: size(f.size) }), !closed() && el('button', { type: 'button', ariaLabel: '删掉 ' + f.name, innerHTML: icon(X), onclick: async () => { try { const now = await api('DELETE', 'file?id=' + f.id, {}, x.key); remember(now); drawFiles(now) } catch (e) { say(e.message) } } }))), ...$$('.going', box),
    ...stuck.filter(y => y.no === x.no).map(y => el('p', { className: 'bad' }, el('span', { textContent: y.f.name }), el('small', {}, y.gone ? '没传上' : el('button', { type: 'button', textContent: '没传上，再试一次', onclick: () => send(y.entry, [y.f]) })), y.why && el('i', { textContent: y.why }))))
}
// 台上的那张活卡。没写完整的，刻到写清楚的地方就停住；写完了接着刻完。换一栏不重刻；题目或署名改了，照刻到的地方重画一张
function onStage(x, fresh) {
  const sign = [x.no, x.form.title, x.form.department, x.form.open === '公开姓名' && x.form.contact].join('|'), seen = (store.get('mine') || []).find(y => y.no === x.no)?.seen, news = x.art.src && seen !== x.art.src
  const half = x.lacking.length > 0
  if (card?.sign === sign && !(news && card.done) && half === card.view.held) return look(x)
  // 写完了：电脑上一直看着它刻到这里，接着刻完；手机上前面看不到大图，从头刻一遍
  if (card?.no === x.no && card.title === x.form.title && !half && card.view.held && roomy.matches) { card.sign = sign; card.view.release(x); return look(x) }
  const from = card?.no === x.no && !news && !half && !card.view.held ? card.view.p : 0
  offStage()
  const on = (state, p) => { w.dataset.card = state; w.style.setProperty('--s3', p.toFixed(4)); if (card) card.done = state === 'done'; if (state === 'done') { if (current?.no === x.no && current.art.src) remember(current, { seen: current.art.src }); navigator.vibrate?.(12) } if (state !== on.last) { on.last = state; tellCard() } }
  w.dataset.card = half ? 'hold' : 'cut'
  card = { no: x.no, title: x.form.title, sign, done: false, view: live(news ? { ...x, art: { ...x.art, src: '', making: true, ago: 9e5 } } : x, { fresh: fresh || news || (from > 0 && from < 1), from, on, hold: half ? told() * full(x) : null }) }
  if (news) card.view.picture(x.art.src)
  holder.append(card.view.el); look(x)
}
function offStage() { clearTimeout(watch); w.style.setProperty('--s3', 0); delete w.dataset.card; card?.view.stop(); card?.view.el.remove(); card = null }
function look(x) {
  clearTimeout(watch); let n = 0
  const ask = async () => {
    const now = document.hidden ? null : await api('GET', 'entry', undefined, x.key).catch(() => null), a = now?.art
    if (current?.no !== x.no || !card) return
    if (a && !a.making && !a.later) { current = now; remember(now); if (a.src) { track('art'); if (now.hall) $('.p-gifts', w)?.replaceWith(giftsOf(now)) } if (card.done) onStage(now); else card.view.picture(a.src || ''); return tellCard() }
    if (a?.later && !card.done) { current = now; card.view.picture(''); tellCard() }                // 一时画不出来：先用月亮刻完，图来了再换上
    if (n++ < 150) watch = setTimeout(ask, a?.later ? 2e4 : 4000); else if (!card.done) card.view.picture('')
  }
  if (x.art.making || x.art.later) watch = setTimeout(ask, x.art.later ? 2e4 : 4000)
}
// 标题下面那句话跟着卡走：正在刻、刻好了可以怎么发
const share = () => { const f = new File([Uint8Array.from(atob(card.view.src.split(',')[1]), c => c.charCodeAt(0))], `题卡-${card.no}.jpg`, { type: 'image/jpeg' }); return navigator.canShare?.({ files: [f] }) ? f : null }
function tellCard() {
  const box = $$('.p-now', w).at(-1), x = current
  if (!box || !x) return
  w.dataset.art = x.art.making ? 'on' : ''
  const to = gap(x.form)
  if (to) return box.replaceChildren(el('p', { className: 'say', textContent: x.lacking.length > 2 ? `还差 ${x.lacking.length} 段` : `还差「${x.lacking.join('」和「')}」` }), closed() ? '' : el('button', { type: 'button', className: 'primary', textContent: '接着写', onclick: () => edit(x, to) }))
  const done = card?.done, again = done && x.art.on && x.art.left && !x.art.later && !closed(), wait_ = done && x.art.later ? '插图还在排队，画好了会换上来。' : ''
  box.replaceChildren(...[el('p', { className: 'say', textContent: done ? wait_ || (touch ? '长按卡片，可以保存，也可以直接发给朋友。' : roomy.matches && soon(x) ? '题卡刻好了，发给同行看看；一天之内，在这里回复你。' : '题卡刻好了，发给同学、同行看看。') : x.art.making ? `正在照着你的题目画图，大约${(x.art.usual ?? 6e4) < 4e4 ? '半' : '一'}分钟。不用等，画好了会放在「你的题」里。` : '正在刻你的题卡。' }),
    done && el('div', { className: 'p-share' }, touch && !wechat && share() ? el('button', { type: 'button', textContent: '发给朋友', onclick: () => { navigator.share({ files: [share()], title: x.form.title }).catch(() => {}); track('card', 1, 'share') } }) : null, !touch && el('a', { href: card.view.src, download: `题卡-${x.no}.jpg`, textContent: '保存图片', onclick: () => track('card', 1, 'save') }),
      (() => { const b = el('button', { type: 'button', textContent: site.helper ? (site.wx ? '加微信聊聊' : '进群聊聊') : site.wx ? '加微信，等反馈' : '进群等消息' }); b.dataset.meet = ''; return b })(),
      done && !closed() && x.pics?.length > 0 && el('button', { type: 'button', textContent: '用我的图', onclick: () => seePics(x, x.pics, 0) }),
      again && el('button', { type: 'button', textContent: x.art.src ? '换一张图' : '配一张图', onclick: async () => { try { const now = await api('POST', 'art', {}, x.key); current = now; offStage(); onStage(now, true); tellCard() } catch (e) { say(e.message) } } }))].filter(Boolean))
}
// 挂到首页最底下的画廊：本人点一下，组委会看过就出现。送去的是卡面那张小图
const CHECK = 'M5 12.5 10 17.5 19 7'
async function hang(on) {
  if (on && !card?.done) return say('等题卡刻好，就能挂了。')
  try {
    let pic = {}
    if (on) { const i = new Image(), c = el('canvas', { width: 440, height: 440 }); i.src = card.view.src; await i.decode(); c.getContext('2d').drawImage(i, 91, 91, 1018, 1018, 0, 0, 440, 440); pic = await new Promise(ok => c.toBlob(ok, 'image/jpeg', .8)) }
    current = await api(on ? 'POST' : 'DELETE', 'wall', pic, current.key); remember(current); track('hang', +on); $('.p-gifts', w).replaceWith(giftsOf(current)); say(current.hall ? (on ? '组委会看过以后，就换上你的图。' : '换回月亮了。') : on ? '组委会看过以后，就晾在首页的画廊里了。' : '撤下来了。')
  } catch (e) { say(e.message) }
}
const hangButton = () => el('button', { type: 'button', className: (current.wall || current.hall ? 'quiet' : 'primary') + ' hang-up', textContent: current.hall ? (current.wall ? '换回月亮' : '换上我的图') : current.wall ? '撤下来' : '挂出去', onclick: () => hang(!current.wall) })
// 两种赞，分开算。网站的赞自动数，三段线和卡上的是同一种，满一段送一样；朋友圈的赞凭截图领，这里给好文案
function giftsOf(x) {
  const { likes: n, brought, given } = x.share, next = gifts.find(g => g.at > n), got = gifts.some(g => g.at <= n), asked = !!x.wall, pic = g => el('img', { src: art + g.pic, alt: '', loading: 'lazy' })
  const head = !n && x.hall ? '题目公开了，首页的画廊里就有，请大家来点赞' : !asked && !n ? '挂到首页的画廊，请大家来点赞' : !gifts.length ? (n ? `已经有 ${n} 个赞` : '请大家来点赞') : next ? (n ? `网站上有 ${n} 个赞，再来 ${next.at - n} 个，送你${next.name}` : `网站上满 ${next.at} 个赞，送你${next.name}`) : `网站上有 ${n} 个赞，三样都是你的了`
  const link = () => el('button', { type: 'button', className: asked || x.hall ? 'primary' : 'quiet', textContent: '复制点赞链接', onclick: () => { copy(`${x.form.title} 来给这道题点个赞：${site.home}q/${x.share.code}?s=g`, '已复制，可以直接粘到群里。'); track('copy', 1, 'card') } }), own = !!x.art?.src, hang_ = !closed() && (!x.hall || asked || own) && hangButton()      // 公开了的题画廊里已经有；没有自己的图，就没有什么可换的
  const words = caption({ title: x.form.title, until: lastDay })
  return el('section', { className: 'p-gifts' }, el('h4', { textContent: head }),
    gifts.length ? el('ol', {}, ...gifts.map((g, i) => { const was = gifts[i - 1]?.at ?? 0, li = el('li', { className: n >= g.at ? 'got' : '' }, pic(g), el('b', { textContent: `${g.at} 个赞` }), el('span', { textContent: given >= g.at ? `${g.name}，已领` : g.name })); li.style.setProperty('--k', clamp((n - was) / (g.at - was)).toFixed(3)); return li })) : null,
    el('div', { className: 'p-hang' }, ...(asked || x.hall ? [link(), hang_] : [hang_, link()]).filter(Boolean)),
    el('p', { className: 'hint' }, x.why && el('b', { textContent: `这次没有挂出来：${x.why}` }), `${x.why ? '改好了再点「挂出去」，组委会会重新看。' : x.hall ? (x.wall === 'up' ? '首页的画廊里，用的是你题卡上的图。' : asked ? '首页的画廊里先画着一轮月亮；组委会看过，就换上你题卡上的图。' : !own ? '题目公开了，首页的画廊里就有，扫题卡上的码也能点赞。' : '题目公开了，首页的画廊里就有，先画着一轮月亮；想用题卡上的图，点「换上我的图」，组委会看过就换。') : asked ? (x.wall === 'up' ? '已经挂在首页的画廊里，扫题卡上的码也能点赞。' : '组委会看过，就出现在首页的画廊里；赞现在就能点。') : '公开题目、图和院系，不公开名字；组委会看过才出现。'}${brought ? `有 ${brought} 个人看了你的题卡，也写了一道。` : ''}`),
    !closed() && el('div', { className: 'p-moments' }, moments ? pic(moments) : null, el('div', {}, el('b', { textContent: moments ? `朋友圈满 ${moments.at} 个赞，凭截图领${moments.name}${x.share.moments ? '，已领' : ''}` : '发到朋友圈' }), el('details', { className: 'p-words', open: !roomy.matches }, el('summary', { textContent: '看看配的那几句话' }), el('p', { textContent: words })),
      el('button', { type: 'button', className: 'soft', textContent: '复制这几句', onclick: () => { copy(words, '复制好了，存下题卡，配着发出去。'); track('copy', 1, 'moments') } }))),
    gifts.length ? el('p', { className: 'hint', textContent: `满一档送一样。${x.hall ? '' : '不挂出去，'}扫卡上的码点的赞也算。数量有限，图是设计稿；${site.gift || '在哪里领，定了写在这里。'}` }) : null)
}
// 组委会的回复：人写的落「组委会」，程序写的落「AI 助手」，新的在上。都是纯文本，换行分段。摆到眼前就算看过，首页上的提示跟着收
// 还没有回复的，先说什么时候、在哪里会有；值守程序在跑，这句才说得出口。手机上占白纸最上面那一格，电脑上并进标题下面那一句，一屏还放得下
const soon = x => site.helper && !x.said?.length && !x.lacking.length && !closed()
function saidTo(x) {
  const all = x.said ?? [], list = all.filter(r => !r.state).reverse()
  if (all.some(r => r.fresh)) api('PUT', 'said', { at: Math.max(...all.map(r => r.at)) }, x.key).then(() => { for (const r of x.said) r.fresh = false; remember(x) }, () => {})
  if (!list.length) return soon(x) && !roomy.matches ? el('section', { className: 'p-said' }, el('h4', { textContent: '回复' }), el('p', { className: 'hint', textContent: `AI 助手先看，一天之内写在这里${site.mail ? '，也寄到你的邮箱' : ''}。` })) : null
  return el('section', { className: 'p-said' }, el('h4', { textContent: list.some(r => r.by === '组委会') ? '组委会回复' : 'AI 助手的回复' }), ...list.flatMap(r => [el('p', { className: 'by', textContent: `${r.by}　${date(r.at)} ${new Date(r.at + 288e5).toISOString().slice(11, 16)}` }), ...r.text.split(/\n+/).map(t => el('p', {}, ...linked(x, t)))]))
}
// 话里提到的页签和栏名点得开，直接去那一页改
const pageOf = name => parts.find(s => s.tab === name || s.fields.some(f => labels[f.key] === name))?.key
const linked = (x, text) => text.split(/(「[^」]{2,12}」)/).map(t => { const key = !closed() && /^「/.test(t) && pageOf(t.slice(1, -1)); return key ? tapWord(t, () => edit(x, key)) : t })
// 写完整的题自动公开展示。这里说一句现在怎么样，有仓库的点过去就是；不想公开的，随时收回
function openTo(x) {
  if (!site.show || x.lacking.length) return null
  const box = el('section', { className: 'p-open' }), here = `/collections/shuimu/q/${x.no}`, link = (text, on) => el('button', { type: 'button', className: 'link', textContent: text, onclick: () => set(on) }), say_ = (...kids) => el('span', {}, ...kids)
  const set = async (on, sure) => { try { Object.assign(x, await api(on ? 'POST' : 'DELETE', sure ? 'open?sure=1' : 'open', {}, x.key)); draw(); if (!on) say('收回来了，十分钟内就看不到题面了。别人已经看到、下载的收不回来。'); track('open', on ? 1 : 0) } catch (e) { say(e.message) } }
  const draw = () => box.replaceChildren(el('div', {}, ...({
    on: () => [el('a', { href: `${site.base}questions/${x.no}`, target: '_blank', textContent: '题目已经公开，去广场看看' }), site.shoal && el('a', { href: toShoal(here), textContent: '看看仓库', onclick: () => track('shoal', 1, 'repo') }), link('收回', false)],
    login: () => [say_(tapWord('登录', () => signIn()), '一下，确认是你交的，这道题就公开展示'), link('不公开', false)],
    ask: () => [say_('题面里提到还没发表，或者不能公开。这道题可以公开展示吗？'), el('button', { type: 'button', className: 'link', textContent: '可以公开', onclick: () => set(true, true) }), link('先不公开', false)],
    // 他自己删得掉的，带他过去删，别让他干等；别的才等人看
    wait: () => [/手机|编号|联系方式/.test(x.openWhy) && x.openIn ? say_('还没公开：', ...linked(x, `「${labels[x.openIn]}」`), `里${x.openWhy}。`, tapWord('去删掉', () => edit(x, pageOf(labels[x.openIn]) ?? 'ask')), `，${x.openLogin ? '再登录一下，' : ''}就公开展示`) : say_('还没公开：', ...linked(x, `${x.openIn ? `「${labels[x.openIn]}」里` : ''}${x.openWhy}`), '，组委会看过再放'), link('不公开', false)],
    no: () => [say_('还没公开：', ...linked(x, x.openWhy), '。改好保存，就会重新看')]
  }[x.open] ?? (() => [say_('这道题没有公开，只有组委会看得到'), link('公开展示', true)]))()), x.open === 'on' && (x.pics ?? []).some(p => !p.ok) ? el('p', { className: 'hint', textContent: '文字已经看得到了；图看过没有问题，就一起出现。' }) : x.open ? '' : el('p', { className: 'hint', textContent: '公开的是题面、试过的办法、检验方式、院系和身份类别，没有姓名、联系方式和附件。' }))
  draw(); return box
}
function finish(x, { fresh = false, note = '', back: toParts = false } = {}) {
  clearTimeout(saver); editing = null; reviewing = null; current = x; const whole = !x.lacking.length; w.dataset.fresh = fresh && whole ? 1 : ''; pages.who.append($('#agree-box')); next.onclick = onward; back.onclick = backward; form = JSON.parse(JSON.stringify(x.form)); view('card')
  const shots = s => (x.pics ?? []).filter(p => s.fields.some(f => f.key === p.field)).length
  const open = !closed(), link = `${site.home}#k=${x.key}`, line = text => el('p', { className: 'line', textContent: text })
  const offer = site.sso && !site.me && !x.sso && !isOut(x.form.role), miss = needs(x.form), told_ = s => s.fields.filter(f => x.form[f.key]?.length).map(f => [x.form[f.key]].flat().map(o => short[o] || o).join('、')), sum = s => (s.key === 'sign' ? told_(s).join('，') : told_(s)[0]) ?? ''
  fillPanel(el('header', { className: 'p-head' }, el('p', { className: 'no', textContent: `第 ${x.no} 题　${date(x.made)}` }), el('h2', { textContent: note || (!whole ? '先记下了' : fresh || (site.mail && !x.checked) ? '收到了' : '你的题') }), el('div', { className: 'p-now', role: 'status' }), open && whole && el('button', { type: 'button', className: 'link p-again', textContent: '再写一道', onclick: () => { begin(true); show('ask') } })), openTo(x), saidTo(x),
    whole ? giftsOf(x) : null,
    open ? el('section', { className: 'p-parts' }, el('h4', { textContent: whole ? '接着改' : '要说清楚的' }), ...parts.map(s => { const t = sum(s), ok = t && !s.fields.some(f => miss[f.key]); return el('button', { type: 'button', className: ok ? 'part done' : 'part', onclick: () => edit(x, s.key) }, el('b', { textContent: s.tab }), el('small', { textContent: (t || s.say || s.fields[0].help) + (shots(s) ? `　图 ${shots(s)}` : '') }), el('span', { innerHTML: icon(ok ? CHECK : 'M9 5l7 7-7 7') })) })) : null,
    x.sso ? line('已通过清华统一身份认证。换一台设备登录，就能找回这道题。') : x.checked ? line(`已经确认是你的邮箱 ${x.email}。`) : !site.mail && offer ? el('p', { className: 'line' }, '换设备改题，要用你自己的链接；', tapWord('登录', () => signIn()), '以后就不用记链接。') : line(site.mail ? (whole ? `确认信发到了 ${x.email}，点开信里的链接就算确认了身份，以后也从那里回来改。` : `现在走开也行，过一会儿把接着写的链接发到 ${x.email}。`) : `换设备改题，要用你自己的链接。`),
    offer && (site.mail || x.checked) && el('p', { className: 'line' }, tapWord('登录', () => signIn()), '以后，换一台设备也在「你的题」里找得到。'),
    el('section', { className: 'p-files' }, el('h4', { textContent: '附件' }), el('div', { className: 'files' }), open ? chooser('加一份附件', list => { const ok = list.filter(f => { const why = refuse(f.name, f.size); if (why) say(why); return !why }); send(current, ok) }) : null),
    el('div', { className: 'do' }, open && el('button', { type: 'button', textContent: '改问题', onclick: () => edit(x, 'ask') }), open && el('button', { type: 'button', textContent: '改联系方式', onclick: () => edit(x, 'who') }),
      el('button', { type: 'button', textContent: '复制修改链接', onclick: () => { copy(`第 ${x.no} 题《${x.form.title}》（${x.form.contact}）的修改链接，打开就能看和改：${link}`, '复制好了。拿到链接的人能看到和修改全部内容，只发给出题人和一起写的人。'); track('copy', 1, 'mine') } }), open && !whole && el('button', { type: 'button', textContent: '再写一道', onclick: () => { begin(true); show('ask') } })),
    open ? el('details', { className: 'more' }, el('summary', { textContent: '撤回这道题' }), el('p', { className: 'hint', textContent: '撤回以后，题目、联系方式和附件马上从系统里删掉，不能恢复；每天的备份里最多再留两周。' }), el('button', { type: 'button', className: 'quiet danger', textContent: '确定撤回', onclick: async () => { try { await api('DELETE', 'entry', {}, x.key); forget(x.no); hide('已经撤回，内容从系统里删掉了，备份里的两周内清掉。') } catch (e) { say(e.message) } } })) : null)
  drawFiles(x); onStage(x, fresh); tellCard(); main.scrollTop = panel.scrollTop = 0; panel.focus({ preventScroll: true })
  if (toParts) $('.p-parts', panel)?.scrollIntoView({ block: 'center' })
  else if (!roomy.matches && x.said?.some(r => r.fresh)) setTimeout(() => $('.p-said', w)?.scrollIntoView({ block: 'center', behavior: moving() ? 'smooth' : 'auto' }), 900)      // 手机上回复在白纸最上面，只露出一截：等卡落定，把它推上来
}
function edit(x, key) {
  if (editing?.no !== x.no && current?.no !== x.no) { theirs = {}; import('./talk.js').then(m => m.shut()) }   // 换了一道题，帮手不跟过来
  editing = current = x; reviewing = null; form = JSON.parse(JSON.stringify(x.form)); dirty = new Set()
  const half = store.get('half'); if (half?.no === x.no) { Object.assign(form, half.form); dirty = new Set(Object.keys(half.form)) }   // 上回写到一半的
  fill(); show(key); if (roomy.matches && x.lacking.length) onStage(x)
}

/* ---------- 开、关 ---------- */
// 工作台：说清楚的几块、通读，和那时候改名字，都在这一摆法里。写第一句和刻好以后，卡是主角，回到左边
const bench = () => w.dataset.view === 'review' || (w.dataset.view === 'write' && at !== 'ask' && (!!part(at) || !!editing || !!reviewing))
function lay() {
  const on = bench(), spot = () => $('.q', w).getBoundingClientRect(); if (w.classList.contains('bench') === on) return
  const a = spot(); w.classList.toggle('bench', on)
  if (!roomy.matches || !opened || !a.width || !moving() || matchMedia('(prefers-reduced-motion:reduce)').matches) return
  const b = spot(), h = holder.getBoundingClientRect(), transformOrigin = `${b.x - h.x}px ${b.y - h.y}px`
  holder.animate([{ transformOrigin, transform: `translate(${a.x - b.x}px,${a.y - b.y}px) scale(${a.width / b.width})` }, { transformOrigin, transform: 'none' }], { duration: 760, easing: 'cubic-bezier(.22,.8,.24,1)' })
}
function view(name, step = '') { $('#notice').hidden = true; w.dataset.view = name; w.dataset.step = step; w.toggleAttribute('data-told', !!part(step)); w.classList.toggle('editing', !!editing); sheet.hidden = name !== 'write'; panel.hidden = name === 'write'; acts.hidden = !['write', 'review'].includes(name); kept.classList.remove('on'); if (name === 'write') { next.onclick = onward; back.onclick = backward; if (!pages.who.contains($('#agree-box'))) pages.who.append($('#agree-box')) } if (name !== 'card' && !editing) offStage(); lay() }
function fill() { drawPix(); for (const f of all.flatMap(s => s.fields)) { boxes[f.key].set(form[f.key]); boxes[f.key].say('') } whoAmI(form.role); boxes.email.set(form.email); dress() }
function begin(blank) {
  const d = !blank && store.get('draft'), me = store.get('me') || {}
  editing = null; reviewing = null; dirty = new Set(); idem = d?.idem || token(); form = { ...me, ...d?.form }; at = d?.at === 'who' ? 'who' : 'ask'
  if (!isFor(form)) for (const k in WHO) if (site.me?.[k] && !form[k]) form[k] = site.me[k]                       // 登录带回来的，空着的几栏先填好
  if (!form.department && site.unit && !isOut(form.role)) form.department = site.unit[1]
  if (blank) $('#agree').checked = false
  unlisted = store.get('unlisted') === idem; tellAgree()
  fill()
}
// 键盘弹出来时，面板跟着看得见的那一块走，按键就一直在键盘上面
const eye = window.visualViewport
function fitEye() { if (!opened || !eye || eye.scale > 1.05) return; w.style.setProperty('--h', eye.height + 'px'); w.style.setProperty('--y', eye.offsetTop + 'px'); const on = innerHeight - eye.height > 120 || eye.height < 460; if (on && !w.classList.contains('typing')) requestAnimationFrame(inSight); w.classList.toggle('typing', on) }
// 键盘弹出来以后，正在写的那一栏要还在眼前
function inSight() { const e = document.activeElement, b = main.contains(e) && e.getBoundingClientRect(); if (b && (b.top < 48 || b.bottom > acts.getBoundingClientRect().top)) e.scrollIntoView({ block: 'nearest' }) }
// 打着字就关页、切走：最后几个字也要存下
const flush = () => { if (opened && /write|review/.test(w.dataset.view)) save(true) }
addEventListener('pagehide', flush); document.addEventListener('visibilitychange', () => { if (document.hidden) { flush(); tuck() } })
eye?.addEventListener('resize', fitEye); eye?.addEventListener('scroll', fitEye)
function open_() {
  if (opened) return
  opened = true; body.classList.add('writing'); document.documentElement.classList.add('locked')
  w.showModal ? w.showModal() : w.setAttribute('open', ''); if (!panel.hidden) panel.focus({ preventScroll: true }); main.scrollTop = 0       // 浏览器会记着上次滚到哪儿，重新打开要从头看
  history.pushState({ write: 1 }, ''); fitEye(); track('write')
}
// 提示要等面板收起以后再说，不然跟着面板一起没了
function hide(text) { if (text) addEventListener('challenge:closed', () => say(text), { once: true }); if (opened) history.back() }
// 点开又收起、一个字没写的，多半是一时没想好：留一句，进群的小窗就在手边。一天只说一次
function later() {
  const today = new Date(Date.now() + 288e5).toISOString().slice(0, 10); if (closed() || store.get('later') === today) return
  store.set('later', today); say(`想到了再来，${lastDay.replaceAll(' ', '\u00a0')}截止。`, 9000); const b = el('button', { type: 'button', textContent: '进群聊聊' }); b.dataset.meet = ''; $('#notice').append(b)
}
addEventListener('popstate', () => {
  if (!opened || $('.zoom')) return                                              // 大图开着，这一下只关大图（pics.js）
  const idle = w.dataset.view === 'write' && !editing && !form.title?.trim() && !(store.get('mine') || []).length
  if (w.dataset.view === 'write' || w.dataset.view === 'review') { save(true); tuck() }
  opened = false; offStage(); w.close ? w.close() : w.removeAttribute('open'); body.classList.remove('writing'); document.documentElement.classList.remove('locked'); dispatchEvent(new Event('challenge:closed')); dispatchEvent(new Event('challenge:mine')); if (idle) later()
})
w.addEventListener('cancel', e => { e.preventDefault(); hide() })
$('.w-x', w).onclick = () => { const text = w.dataset.view !== 'write' ? '' : flowing() ? `第 ${editing.no} 题先记下了，写了一半的也留着，下次接着写。` : !editing && form.title ? '已经存在这台设备上，下次打开接着写。' : ''; hide(text) }

export function write({ title, like, unit } = {}) {
  begin()
  if (unit && (!form.department || form.department === site.unit?.[1])) { form.department = unit; fill() }
  if (title) { form.title = title; fill() }
  boxes.title.input.placeholder = like ? '例如：' + like : '写下你的科学问题'
  open_(); show(title && at === 'ask' ? 'who' : at)
  if (site.pause) say(site.pause)                                               // 换一屏会把提示收走，所以最后说
}
/* ---------- 登录要用到的几件事，见 me.js ---------- */
const PERSON = steps[1].fields.map(f => f.key), keepDraft = (d, drop) => { for (const k of drop) delete d.form[k]; store.set('draft', Object.keys(d.form).length ? d : null) }
/** 要离开一会儿：写着的存好，说清楚回来接哪里。typed 是这一回亲手填过的几栏。手上有没传的附件就走不开 */
export function hold() {
  if (files.length) return void say('附件还没有传，离开就没有了。先把这道题交上，再登录。')
  const x = editing ?? (w.dataset.view === 'card' ? current : null); if (/write|review/.test(w.dataset.view)) { save(true); tuck() }
  return x ? { to: 'edit', key: x.key } : w.dataset.view === 'list' ? { to: 'mine' } : { to: 'write', typed: [...dirty] }
}
/** 回来了，接着写刚才那道 */
export function resume() { begin(); open_(); show(at) }
/** 登录的是 m：这台设备上别人留下的联系方式不带给他，亲手填过的不动；按海报先填上的院系，让给登录带回来的。写了一半的那句话留着 */
export function tidy(m, typed = []) {
  const d = store.get('draft'), other = f => f?.contact && f.contact !== m.contact && !isFor(f, m) && !typed.includes('contact')
  if (other(store.get('me'))) store.set('me', null)
  if (d && other(d.form)) keepDraft(d, PERSON.filter(k => !typed.includes(k)))
  if (!m.department || !site.unit || typed.includes('department')) return
  const was = store.get('me'); if (was?.department === site.unit[1]) { delete was.department; store.set('me', was) }
  if (d?.form.department === site.unit[1]) keepDraft(d, ['department'])
}
/** 退出的是 m：他的联系方式从这台设备上收走。正写着新题的人就在眼前，只收回登录替他填的；开着他名下那道题、那份清单的，面板收起来 */
export function wipe(m) {
  const d = store.get('draft'); store.set('me', null)
  if (opened && w.dataset.view === 'write' && !editing) { for (const k in WHO) if (m[k] && form[k] === m[k]) delete form[k]; if (isFor(form, m)) delete form.agent; fill(); save(true); return show(at) }
  if (d) keepDraft(d, PERSON)
  if (opened && ((editing ?? current)?.sso || w.dataset.view === 'list')) { addEventListener('challenge:closed', () => store.set('half', null), { once: true }); history.back() }
}
export async function mine(key, m) {
  try { const x = await api(m ? 'POST' : 'GET', m ? 'confirm' : 'entry', m ? { m } : undefined, key); remember(x); if (x.lacking.length && !m && !closed() && !x.said?.some(r => r.fresh)) { open_(); edit(x, gap(x.form)) } else { finish(x, { note: m && x.checked ? '邮箱确认好了' : '' }); open_() } }
  catch (e) { if (e.status === 404) forget(Number(key.split('.')[0])); say(e.message) }
}
export function list() {
  const all = store.get('mine') || []
  if (all.length === 1) return mine(all[0].key)
  begin(); view('list')
  fillPanel(el('h2', { textContent: '你的题' }), !all.length && el('p', { className: 'say', textContent: site.me ? '你名下还没有题。没登录时在别处交的，从自己的链接打开，再在右上角记到名下。' : '这台设备上还没有交过的题。' }), ...all.map(x => el('button', { type: 'button', className: 'row', onclick: () => mine(x.key) }, el('span', { textContent: x.title }), el('small', { textContent: [x.news && '有新回复', `第 ${x.no} 题`, x.who, x.lacking?.length ? `还差${x.lacking.join('、')}` : '交齐了', x.likes && `${x.likes} 个赞`].filter(Boolean).join('　') }))),
    el('div', { className: 'p-hang' }, !closed() && el('button', { type: 'button', className: 'quiet', textContent: '再写一道', onclick: () => { begin(true); show('ask') } }), el('button', { type: 'button', className: 'quiet', textContent: '复制这份清单', onclick: () => copy(all.map(x => `第 ${x.no} 题　${x.title}　${x.who ?? ''}　${x.lacking?.length ? `还差${x.lacking.join('、')}` : '交齐了'}　${site.home}#k=${x.key}`).join('\n'), '复制好了。每行末尾是那道题的修改链接，只发给出题人。') })), ...lost())
  open_()
}
// 在别的设备上交过的：登录后交的，登录就找得到；留邮箱交的，把链接寄过去
const lost = () => [site.sso && !site.me && el('div', { className: 'finding' }, el('p', { textContent: '登录后交的题，在哪台设备上登录都找得回来。' }), el('button', { type: 'button', className: 'soft', textContent: '清华统一身份认证登录', onclick: () => signIn('mine') })), site.mail && finding()]
function finding() {
  const input = el('input', { type: 'text', inputMode: 'email', autocomplete: 'email', placeholder: site.open ? '你的邮箱' : '你的清华邮箱', ariaLabel: '邮箱' })
  return el('form', { className: 'finding', noValidate: true, onsubmit: async e => { e.preventDefault(); try { await api('POST', 'find', { email: input.value.trim() }); say('如果这个邮箱交过题，链接已经发过去了。'); track('find') } catch (x) { say(x.message) } } }, el('p', { textContent: '在别的设备上交过？填邮箱，把链接发给你。' }), el('div', { className: 'mailbox' }, input, el('button', { className: 'quiet', textContent: '发给我' })))
}
export function find() { if (site.me) return list(); view('list'); fillPanel(el('h2', { textContent: '找回我交过的题' }), ...lost()); open_() }

dressCorner()                                                                  // 面板页眉上的那个按键刚造出来，跟上现在的样子
// 电脑上多出来的几件事另放一个文件，手机不取
const dressWide = () => { if (roomy.matches) import('./wide.js') }
dressWide(); roomy.addEventListener('change', dressWide)
