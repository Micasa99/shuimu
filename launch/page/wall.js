// 首页最后一段：早上的工作室，斜光照在白墙上，树影慢慢地动。从上到下挂着三样东西：
// 赞够了送的纪念品；点赞的榜（board.js）；所有的题卡，先是大家交来的，新挂的在前，后面接着 125 个院系各拟的一道，写明是示例。绳子怎么晃在 rope.js。
import { $, $$, api, art, closed, el, icon, moonFor, phrases, site, skips, store, track } from './kit.js'
import { units } from './questions.js'
import { board } from './board.js'
import { gifts, moments } from './gifts.js'
import { face, look, stamp } from './look.js'
import { Rope, still, wake, wall } from './rope.js'
import { write } from './main.js'

const FAR = ['012', '033', '098', '043', '010', '066', '035', '051', '044', '046'], FIRST = ['007', '062', '013', '077', '034', '115', '045', '011', '091', '050', '038', '125', '019', '070']
const host = $('.airing'), prizes = $('.prizes'), ropes = $('.ropes'), phone = matchMedia('(max-width:760px)')

/* ---------- 墙：光和树影会动，墙皮不动；窗棂那一道也不动 ---------- */
const VERT = '#version 300 es\nin vec2 p;out vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}'
const FRAG = `#version 300 es
precision highp float;in vec2 v;out vec4 o;uniform sampler2D T;uniform vec2 fit;uniform vec3 foot,bar;uniform float t,rooms;
float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){
  float y=(1.-v.y)*rooms;                                                             // 从上往下第几间：一间是一张光影图那么高，下一间倒过来接着，看不出缝
  vec2 u=vec2(1.-(1.-v.x)*fit.x,y*fit.y);                                             // 贴着右上角铺满，光从那边来
  float still=smoothstep(.0,.09,abs(u.x-bar.x-bar.y*u.y))*bar.z+1.-bar.z, gust=.6+.4*sin(t*.23)*sin(t*.11+1.);
  vec2 d=vec2(sin(t*.61+u.y*5.+u.x*2.),.7*sin(t*.47+u.x*6.))*.0042*gust*still*smoothstep(.98,.6,u.x-u.y*.1+.1);
  vec3 c=mix(textureLod(T,u+d,2.).rgb,vec3(1.,.992,.975),.26);                        // 比照片再亮一点，和上面的白纸接得上
  c+=(h(floor(gl_FragCoord.xy))-.5)*.016;                                             // 墙皮的细颗粒
  c=mix(c,foot,smoothstep(rooms-.3,rooms,y));
  float a=smoothstep(0.,.17,y+.02*sin(u.x*7.));                                       // 顶上是透的：上一段的窗光漫成白的时候，墙从白里显出来
  o=vec4(c*a,a);
}`
async function sun() {
  const c = $('.airing-wall'), tall = phone.matches, src = `${art}sun-${tall ? 'tall' : 'wide'}.webp`, g = c.getContext('webgl2', { antialias: false, powerPreference: 'low-power' })
  if (!g) { c.replaceWith(el('div', { className: 'airing-wall', style: `background:url(${src}) 100% 0/100% auto,var(--foot);-webkit-mask:linear-gradient(#0000,#000 240px);mask:linear-gradient(#0000,#000 240px)` })); return }
  const make = (k, text) => { const x = g.createShader(k); g.shaderSource(x, text); g.compileShader(x); return x }, p = g.createProgram(); g.attachShader(p, make(g.VERTEX_SHADER, VERT)); g.attachShader(p, make(g.FRAGMENT_SHADER, FRAG)); g.linkProgram(p); g.useProgram(p)
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); const a = g.getAttribLocation(p, 'p'); g.enableVertexAttribArray(a); g.vertexAttribPointer(a, 2, g.FLOAT, false, 0, 0)
  const pic = new Image(); pic.src = src; await pic.decode(); g.bindTexture(g.TEXTURE_2D, g.createTexture()); g.texImage2D(g.TEXTURE_2D, 0, g.RGB, g.RGB, g.UNSIGNED_BYTE, pic); g.generateMipmap(g.TEXTURE_2D)
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.MIRRORED_REPEAT); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR)
  const at = n => g.getUniformLocation(p, n), foot = getComputedStyle(host).getPropertyValue('--foot').trim().match(/\w\w/g).map(x => parseInt(x, 16) / 255)
  const shine = t => {
    // 光本来就是虚的，段落长了画布就画粗一点，不让它吃显卡
    const W = c.clientWidth, H = c.clientHeight, k = Math.min(1.5, devicePixelRatio || 1, Math.sqrt(2.4e6 / (W * H))), w = Math.round(W * k), h = Math.round(H * k), room = tall ? W * 2.6 : W * .72, r = W / room, i = pic.naturalWidth / pic.naturalHeight
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; g.viewport(0, 0, w, h) }
    g.uniform2f(at('fit'), Math.min(1, r / i), Math.min(1, i / r)); g.uniform1f(at('rooms'), H / room); g.uniform1f(at('t'), t)
    g.uniform3fv(at('foot'), foot); g.uniform3f(at('bar'), ...(tall ? [.39, .05, 1] : [.468, .137, 1])); g.drawArrays(g.TRIANGLES, 0, 3)
  }
  c.addEventListener('webglcontextlost', e => { e.preventDefault(); wall(null) }); wall(shine); shine(0)
}

/* ---------- 纪念品：晾在绳上，越往上赞越多，价签上写着几个赞；点一下看大图 ---------- */
const all_ = site.gifts ? [...gifts, ...(moments ? [{ ...moments, far: true }] : [])] : [], many = g => `${g.far ? '朋友圈 ' : ''}${g.at} 个赞`
function show(g) {
  const top = el('dialog', { className: 'pic look gift', ariaLabel: g.name }, el('img', { src: `${art}view-${g.kind}.webp`, alt: g.name }), el('h3', { textContent: g.name }),
    el('p', {}, ...phrases(`${g.far ? `把自己的题卡发到朋友圈，满 ${g.at} 个赞，凭截图领。` : `你的题在网站上满 ${g.at} 个赞，就送。`}${site.gift || '在哪里领，定了写在这里。'}数量有限，图是设计稿。`)), el('button', { type: 'button', className: 'quiet', textContent: '关上', onclick: () => top.close() }))
  top.addEventListener('close', () => top.remove()); top.addEventListener('click', e => { if (e.target === top) top.close() }); document.body.append(top); top.showModal(); track('gift', g.at, g.kind)
}
function prize(g) {
  const pic = className => el('img', { className, src: `${art}prize-${g.kind}.webp`, alt: '', draggable: false })
  return { card: el('button', { type: 'button', className: `prize g-${g.kind}`, ariaLabel: `${many(g)}，送${g.name}，看大图`, onclick: () => show(g) }, g.kind !== 'tshirt' && el('i', { className: 'clip' }), pic('thing'), el('span', { className: 'price' }, el('span', { className: 'tag' }, el('b', { textContent: g.at }), el('i', { textContent: '个赞' })), el('span', { className: 'what', textContent: g.name }))), cast: pic(`cast g-${g.kind}`) }
}
let shelf = null
function treat() {
  const small = phone.matches, up = all_.filter(g => !g.far), extra = $('.extra'); shelf?.end(); shelf = null; host.classList.toggle('bare', !all_.length); if (!all_.length) return
  const at = small ? [.16, .43, .775] : [.5, .655, .84]
  shelf = new Rope(prizes, up.map(prize), { still: true, light: .5, lean: .03, off: [.09, .12], u: r => r.host.clientHeight, a: small ? .13 : 1.05, b: small ? .03 : .05, sag: .1, at: () => at })
  // 朋友圈的赞是另一种，单放一处，不和这三样排高低
  const g = all_.find(g => g.far); extra.hidden = !g; if (g) { extra.replaceChildren(el('img', { src: `${art}prize-${g.kind}.webp`, alt: '' }), el('span', {}, el('b', { textContent: many(g) }), `${g.name}，凭截图领`)); extra.onclick = () => show(g) }
}
// 自己的题攒到哪儿了，再来几个送什么
function mineSoFar() {
  const best = (store.get('mine') || []).filter(m => !m.lacking?.length).map(m => ({ no: m.no, n: Math.max(m.likes || 0, known.get(m.no)?.likes ?? 0) })).sort((a, b) => b.n - a.n)[0], next = best && gifts.find(g => g.at > best.n), line = $('.yours')
  line.hidden = !(site.gifts && next); if (!line.hidden) line.textContent = best.n ? `你的第 ${best.no} 题有 ${best.n} 个赞，再来 ${next.at - best.n} 个，送你${next.name}` : `你的第 ${best.no} 题还没有赞，满 ${next.at} 个送你${next.name}`
}

/* ---------- 题卡 ---------- */
const known = new Map(), once = (key, make) => known.get(key) ?? (known.set(key, make()), known.get(key))           // 同一张卡在榜上、绳上是同一个东西，赞数一处变处处变
const example = u => once(u[0], () => ({ n: u[0], title: u[2], from: u[1], src: `${art}s-${u[0]}.webp`, big: `${art}p-${u[0]}.webp`, likes: 0 })), byNo = n => units.find(u => u[0] === n)
const hang = (x, kind = '', far = false) => {
  const name = x.empty ? '写下你的问题' : `${x.no ? `第 ${x.no} 题` : '拟题示例'}：${x.title}，${x.from}`
  const open = el('button', { type: 'button', className: 'open', tabIndex: -1, ariaLabel: name }, x.empty ? el('span', { className: 'q' }, el('span', { className: 'q-face' }, el('span', { textContent: '这个夹子空着，' }), el('span', { textContent: '等你的' }), el('span', { innerHTML: icon('M3 12h18m-7-7 7 7-7 7') }))) : face(x))
  open.onclick = () => { x.empty ? write() : look(x, { among: main_.cards.map(c => c.x).filter(x => x.n || x.code), turned: x => main_.to(main_.cards.findIndex(c => c.x === x)) }) }
  return { card: el('div', { className: `hang ${kind}`, role: 'group', ariaLabel: name }, el('i', { className: 'clip' }), open, !far && (x.n || x.code) && stamp(x)), cast: el('i'), x, src: far ? `${art}w-${x.n}.webp` : x.src }
}
const LAY = { far: { a: 2.5, b: -.1, sag: .34, off: [.07, .1], run: .4, gap: 1.46, from: -.5, slip: .34 }, mid: { a: 1.02, b: .66, sag: .42, off: [.2, .26], run: 1, gap: 1.26, from: .5, slip: .14 } }, SMALL = { far: { a: .9, b: .1, sag: .3 }, mid: { a: .42, b: .5, sag: .34, gap: 1.16, from: -.66 } }
const lay = name => ({ name, steady: name === 'mid', loop: true, vary: .08, ...LAY[name], ...(phone.matches ? SMALL[name] : {}) })
let lines = [], main_ = null, hung = ''
const asked = () => JSON.stringify((store.get('mine') || []).map(m => [m.no, m.wall]))
async function dress() {
  hung = asked()
  const got = await api('GET', 'wall').catch(() => ({ list: [], n: 0, units: {} })), real = got.list.map(x => Object.assign(once(x.no, () => ({})), x, { src: x.src ? site.base + x.src : moonFor(x.no) }))
  for (const u of units) example(u).likes = got.units[u[0]] ?? 0
  // 这台设备上刚说要挂、还没看过的那张，先只给自己看
  const mine = (await Promise.all((store.get('mine') || []).filter(m => m.wall === 'asked' && !real.some(r => r.no === m.no)).map(async m => { const r = await fetch(`${site.base}api/wall/mine`, { headers: { 'x-key': m.key } }).catch(() => null); return r?.ok ? { no: m.no, title: m.title, from: '组委会看过就挂出来', src: URL.createObjectURL(await r.blob()) } : null }))).filter(Boolean)
  // 新交来的挂在前面，刚挂出来的才有人看见；谁的赞多，看榜。从海报来的，本系那张排在最前；其余先挂颜色好看的一批，再接着编号
  const order = [site.unit?.[0], ...FIRST, ...units.map(u => u[0])].filter((n, i, all) => n && all.indexOf(n) === i).map(n => example(byNo(n)))
  for (const r of lines) r.end()
  const far = new Rope(ropes, FAR.map(n => hang(example(byNo(n)), 'far', true)), lay('far')), mid = new Rope(ropes, [...(closed() ? [] : [hang({ empty: true }, 'empty')]), ...mine.map(x => hang(x, 'own')), ...[...real].sort((a, b) => b.at - a.at).map(x => hang(x)), ...order.map(x => hang(x))], lay('mid'))
  far.box.inert = true; mid.with = [far]; lines = [far, mid]; main_ = mid; mid.cards[0].card.querySelector('.open').tabIndex = 0
  treat(); mineSoFar()
  $('.airing-count').textContent = got.n ? `已经收到 ${got.n} 道题。` : ''
  board(real, order); still()
}

/* ---------- 找到你的院系 ---------- */
const like = q => units.filter(u => skips(q, u[1])).sort((a, b) => b[1].startsWith(q) - a[1].startsWith(q) || b[1].includes(q) - a[1].includes(q) || a[1].length - b[1].length)
function reach(i) { main_.cards.forEach((c, k) => { c.card.classList.toggle('here', k === i); c.card.querySelector('.open').tabIndex = k === i ? 0 : -1 }); main_.to(i) }
export async function showUnit(n) { await ready; const i = main_.cards.findIndex(c => c.x.n === n); if (i >= 0) reach(i) }
const find = $('#find'); let soon = 0
find.oninput = () => { const q = find.value.trim(), u = q && like(q)[0]; $('#found').textContent = !q ? '' : u ? u[1] : '没有找到，换几个字试试'; clearTimeout(soon); if (u) soon = setTimeout(showUnit, 260, u[0]) }
$('.find').onsubmit = e => { e.preventDefault(); find.blur(); ropes.scrollIntoView({ block: 'center', behavior: 'smooth' }) }
for (const b of $$('.way')) b.onclick = () => main_.turn(+b.dataset.way * Math.max(1, Math.floor(ropes.clientWidth / main_.gap) - 1))
ropes.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key], n = main_.cards.length, was = main_.cards.findIndex(c => c.card.contains(document.activeElement)); if (!d || was < 0) return; e.preventDefault(); const i = (was + d + n) % n; reach(i); main_.cards[i].card.querySelector('.open').focus({ preventScroll: true }) })

/* ---------- 开场 ---------- */
const room = $('.airing-room'); room.addEventListener('scroll', () => { room.scrollLeft = 0 })             // 点到边上的卡时，浏览器会想把它滚进来
// 不用顶层 await，旧一点的 iPhone 读不懂那种写法
export const ready = Promise.all([dress(), sun().catch(e => console.error(e))]).then(() => wake(host, [prizes, $('.strips'), ropes]))
phone.addEventListener('change', () => { dress() }); addEventListener('challenge:mine', () => { const now = asked(); if (now !== hung) dress(); else mineSoFar() })      // 写题的面板一关就来问一次：自己的题没有新的、没有挂上挂下，绳子就不动
