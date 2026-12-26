// 桌面：全部题目的图版斜铺在一张桌上，用镜头的景深看。
// 三件事各有一个意思：颜色是进展，清楚与模糊是合不合筛选（和指针在看哪儿），滚动是从全部走到一道一道。
// 坐标用相机的：x 向右，y 向上，z 向远，长度以图版边长计；px = 焦点上一张图版的像素宽。
const VERT = `#version 300 es
in vec2 p; in vec4 at; in vec4 way; in vec4 look;      // 中心与边长；倾角 转角 不透明 颜色；层 虚化 影子 桌上
uniform vec4 view; uniform vec4 lens;                  // 宽 高 中心x 中心y；焦距px 焦点z 光圈 -
out vec2 uv; out float soft; flat out vec4 l; flat out vec2 k;
void main(){
  float r = min(abs(at.z-lens.y)/lens.y*lens.z*look.y/at.w, .42);
  vec2 q = p*(1.+2.2*max(r,look.z*.12)+.03);
  float s = sin(way.y), c = cos(way.y);
  vec2 e = mat2(c,s,-s,c)*q*at.w*.5;
  vec3 w = at.xyz+vec3(e.x, e.y*cos(way.x), e.y*sin(way.x));
  soft = max(min(abs(w.z-lens.y)/lens.y*lens.z*look.y/at.w, .42), look.z*.1);
  gl_Position = vec4((w.x*lens.x+(view.z-view.x*.5)*w.z)*2./view.x, (w.y*lens.x-(view.w-view.y*.5)*w.z)*2./view.y, 0., w.z);
  uv = vec2(q.x,-q.y)*.5+.5; l = look; k = way.zw;
}`
const FRAG = `#version 300 es
precision highp float; precision highp sampler2DArray;
in vec2 uv; in float soft; flat in vec4 l; flat in vec2 k; out vec4 o;
uniform sampler2DArray art; uniform vec4 view; uniform vec3 edge; uniform float dpr;   // 上缘 下缘 夜
const vec2 TAPS[13] = vec2[13](vec2(0),vec2(.53,.1),vec2(-.4,.35),vec2(.1,-.55),vec2(-.35,-.38),vec2(.35,.5),vec2(-.62,-.02),vec2(.9,.25),vec2(-.15,.95),vec2(-.85,.45),vec2(-.7,-.65),vec2(.2,-.95),vec2(.78,-.58));
// 和 open.css 里图片的 filter 同一套算法：grayscale、sepia、contrast
vec3 tone(vec3 x, float n){
  x = mix(x, vec3(dot(x,vec3(.2126,.7152,.0722))), n);
  x = mix(x, vec3(dot(x,vec3(.393,.769,.189)),dot(x,vec3(.349,.686,.168)),dot(x,vec3(.272,.534,.131))), n*.12);
  return clamp((x-.5)*(1.+.04*n)+.5, 0., 1.);
}
void main(){
  vec2 e = abs(uv-.5)-.39;                                // 圆角是边长的 11%，同 open.css 的 .q-plate img
  float far = length(max(e,0.))+min(max(e.x,e.y),0.)-.11, y = view.y-gl_FragCoord.y/dpr, on = (1.-smoothstep(-soft-.004,soft+.004,far))*k.x;
  if(l.w>.5) on *= smoothstep(edge.x,edge.x+110.,y)*(1.-smoothstep(edge.y-150.,edge.y-6.,y));
  if(on<.003) discard;
  if(l.z>.5){ o = vec4(0.,0.,0.,on*.2); return; }
  float size = float(textureSize(art,0).x), base = .5*log2(max(max(dot(dFdx(uv),dFdx(uv)),dot(dFdy(uv),dFdy(uv)))*size*size,1.));
  float lod = max(base-.35, log2(max(soft*size*.5,1.))); vec3 c = vec3(0);
  for(int i=0;i<13;i++) c += textureLod(art,vec3(clamp(uv+TAPS[i]*soft*.9,.01,.99),l.x),lod).rgb;
  c = tone(c/13., 1.-k.y); c *= mix(1.,.86,edge.z);
  o = vec4(c,1.)*on;
}`
const TILT = 58*Math.PI/180, Z = 13.5, GAP = 1.2, LAYER = 256, MOST = 160   // ponytail: 前 160 道上桌，再多先换成分页的纹理
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), ease = t => t*t*(3-2*t), mix = (a, b, t) => a+(b-a)*t
const noise = i => { const x = Math.sin(i*127.1+3.3)*43758.5453; return x-Math.floor(x) }
export const COLOUR = {open: 0, work: .5, done: 1}

// n 道题各放哪一格 [列, 排]：0 排在焦点上，负的近，正的远。题多时 lead 那一列从远到近放最前面几道，
// 往下滚这一列立起来，正好成为列表的图版列，路上不挡字；其余从焦点那一排的中间往外、往前后铺开。
export const STAND = 6
export function cells(n, cols, lead) {
  const out = [], rows = n <= cols ? [0] : [0, -1, 1, -2, 2, ...Array.from({length: Math.ceil(n/cols)+2}, (_, i) => i+3)]
  const stand = n >= cols*2
  if (stand) for (let k = 0; k < STAND; k++) out.push([lead, STAND-3-k])
  const width = n <= cols ? n : cols, mid = n <= cols ? (n-1)/2 : (cols-1)/2
  const across = Array.from({length: width}, (_, i) => i).sort((a, b) => Math.abs(a-mid)-Math.abs(b-mid) || a-b)
  for (const r of rows) for (const c of across) if (out.length < n && !(stand && c === lead && r <= STAND-3)) out.push([n <= cols ? c+(cols-n)/2 : c, r])
  return {at: out, stand}
}

export function table(canvas, list, {stage, sheet, top, tip, slot}) {
  const gl = canvas.getContext('webgl2', {alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'high-performance'})
  if (!gl || !list.length) return null
  list = list.slice(0, MOST)
  const make = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s }
  const pr = gl.createProgram(), frag = make(gl.FRAGMENT_SHADER, FRAG), vert = make(gl.VERTEX_SHADER, VERT)
  gl.attachShader(pr, vert); gl.attachShader(pr, frag)
  ;['p', 'at', 'way', 'look'].forEach((n, i) => gl.bindAttribLocation(pr, i, n))
  gl.linkProgram(pr)
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { console.error(gl.getShaderInfoLog(vert), gl.getShaderInfoLog(frag), gl.getProgramInfoLog(pr)); return null }
  gl.useProgram(pr)
  const U = Object.fromEntries(['view', 'lens', 'edge', 'dpr'].map(n => [n, gl.getUniformLocation(pr, n)]))
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  const each = new Float32Array((list.length*2+2)*12), feed = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, feed); gl.bufferData(gl.ARRAY_BUFFER, each.byteLength, gl.DYNAMIC_DRAW)
  for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i+1); gl.vertexAttribPointer(i+1, 4, gl.FLOAT, false, 48, i*16); gl.vertexAttribDivisor(i+1, 1) }
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture())
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(LAYER)+1, gl.RGBA8, LAYER, LAYER, list.length)
  for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, x)

  // 每张图版：现在在哪儿，要去哪儿
  const plates = list.map(([id, state, src, title, note, href], i) => ({id, state, src, title, note, href, layer: i, ready: 0, x: 0, v: 9, a: 0, lift: 0, c: COLOUR[state], roll: (noise(i+77)-.5)*.032, jx: (noise(i)-.5)*.05, jv: (noise(i+9)-.5)*.05, b: 1, to: {x: 0, v: 9, a: 1, b: 1}, wait: 0, slot: null}))
  const byId = new Map(plates.map(p => [p.id, p]))
  let W = 0, H = 0, dpr = 1, px = 120, cx = 0, cy = 0, cols = 9, held = null, yaw = 0, nod = 0, aim = [0, 0], focus = Z, open = calm.matches ? 1 : 2.6, last = 0, busy = false, fresh = [], order = [], stands = false

  function measure() {
    W = document.documentElement.clientWidth; H = innerHeight; dpr = Math.min(2, devicePixelRatio || 1)
    if (canvas.width !== Math.round(W*dpr) || canvas.height !== Math.round(H*dpr)) { canvas.width = Math.round(W*dpr); canvas.height = Math.round(H*dpr) }
    gl.viewport(0, 0, canvas.width, canvas.height)
    // 题少的时候图版大一些，桌子仍然铺满
    px = clamp(W/12.4, 92, 170)*clamp(Math.sqrt(60/Math.max(list.length, 14)), 1, 1.5)
    cols = Math.max(3, Math.min(Math.ceil(W/(px*GAP))+2, Math.ceil(Math.sqrt(list.length*2.6))))
    place(); wake()
  }
  // 符合条件的摆在焦点前后，都看得清；其余的退到远处，虚下去
  function place(delay = 0) {
    const all = order.map(id => byId.get(id)).filter(Boolean), on = new Set(all), rest = plates.filter(p => !on.has(p)), some = rest.length > 0
    // 桌子的列对着列表的图版列
    const el = all[0] && slot(all[0].id)?.getBoundingClientRect(), want = el ? (el.left+el.width/2-stage.getBoundingClientRect().left-stage.offsetWidth/2)/(px*GAP) : 0
    const lead = clamp(Math.round(want+(cols-1)/2), 0, cols-1), shift = el ? want-(lead-(cols-1)/2) : 0
    const spot = cells(all.length, cols, lead), put = (p, [c, r]) => { p.to.x = (c-(cols-1)/2+shift)*GAP; p.to.v = r*GAP }
    stands = spot.stand
    all.forEach((p, n) => { put(p, spot.at[n]); p.to.a = 1; p.to.b = some ? .3 : 1; p.wait = Math.min(n, 60)*delay; p.rank = n })
    const far = Math.max(0, ...spot.at.map(x => x[1]))+1.4
    rest.forEach((p, n) => { put(p, [n%cols, far+Math.floor(n/cols)]); p.to.a = .4; p.to.b = 2.4; p.wait = Math.min(n, 60)*delay*.4; p.rank = 1e3+n })
  }
  // 一张图版在相机坐标里的位置；往下滚时离开桌面，落到列表里自己那一行
  function pose(p) {
    const s = Math.sin(TILT+nod), c = Math.cos(TILT+nod), v = p.v+p.jv, dz = v*s, x0 = p.x+p.jx
    let x = x0*Math.cos(yaw)+dz*Math.sin(yaw), y = v*c, z = Z+dz*Math.cos(yaw)-x0*Math.sin(yaw), tilt = TILT+nod, blur = p.b, roll = p.roll, drift = 1, size = 1
    y += p.lift*.34; z -= p.lift*2.5; tilt = mix(tilt, .16, p.lift); roll *= 1-p.lift; blur *= 1-p.lift
    const t = p.fly || 0
    if (t > 0 && p.box) {
      const ez = px*Z/p.box.size, k = ease(t)
      x = mix(x, (p.box.x-cx)*ez/(px*Z), k); y = mix(y, (cy-p.box.y)*ez/(px*Z), k); z = mix(z, ez, k)-Math.sin(Math.PI*k)*.7
      tilt *= 1-k; roll *= 1-k; blur *= 1-k; drift = 0
    }
    return {x, y, z, tilt, roll, blur, drift, size}
  }
  const shot = (x, y, z) => [cx+x*px*Z/z, cy-y*px*Z/z]
  function corners(q) {
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const s = Math.sin(q.roll), c = Math.cos(q.roll), u = (a*c-b*s)*.5, w = (a*s+b*c)*.5; return shot(q.x+u, q.y+w*Math.cos(q.tilt), q.z+w*Math.sin(q.tilt)) })
  }
  const inside = (pts, x, y) => pts.reduce((n, [ax, ay], i) => { const [bx, by] = pts[(i+1)%4]; return n+(((bx-ax)*(y-ay)-(by-ay)*(x-ax)) > 0 ? 1 : -1) }, 0)

  function frame(now) {
    const dt = Math.min(.05, (now-last)/1000 || .016), at = scrollY; last = now
    const box = stage.getBoundingClientRect(), under = sheet.getBoundingClientRect().top, sky = top().getBoundingClientRect().bottom, run = box.bottom+at
    if (under < 0 && !plates.some(p => p.fly && p.fly < 1)) { gl.clear(gl.COLOR_BUFFER_BIT); land(true); busy = false; return }
    let moving = fresh.length > 0
    const near = (a, b, tau) => { const d = b-a; if (Math.abs(d) < 5e-4) return b; moving = true; return calm.matches ? b : a+d*(1-Math.exp(-dt/tau)) }
    if (fresh.length) {
      for (const [p, image] of fresh.splice(0, 24)) { gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, p.layer, LAYER, LAYER, 1, gl.RGBA, gl.UNSIGNED_BYTE, image); image.close(); p.ready = 1 }
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
    }
    cx = box.left+box.width/2; cy = box.top+at+box.height*(W < 700 ? .56 : .6)-at*.45
    yaw = near(yaw, aim[0]*.05, .22); nod = near(nod, aim[1]*.03, .22); open = near(open, 1, .5)
    // 往下滚：靠前的几行依次离开桌面
    plates.forEach(p => {
      const el = stands && p.rank < STAND && !calm.matches ? slot(p.id) : null
      p.fly = el ? clamp((at-run*(.06+p.rank*.03))/(run*.52)) : 0
      if (el && p.fly > 0) { const r = el.getBoundingClientRect(); p.box = {x: r.left+r.width/2, y: r.top+r.height/2, size: r.width} }
      if (el) el.style.visibility = p.fly < 1 && p.ready ? 'hidden' : ''
      p.slot = el
      if (p.wait > 0) { p.wait -= dt; moving = true } else { p.x = near(p.x, p.to.x, .16); p.v = near(p.v, p.to.v, .16) }
      p.a = near(p.a, p.ready ? p.to.a : 0, .22); p.b = near(p.b, p.to.b, .2)
      p.lift = near(p.lift, p === held ? 1 : 0, .09)
      p.c = near(p.c, p === held ? 1 : COLOUR[p.state], .12)
    })
    focus = near(focus, held ? Z+held.v*Math.sin(TILT) : Z, .16)
    const show = plates.filter(p => p.a > .01 && !(p.fly >= 1)).map(p => [p, pose(p)]).sort((a, b) => a[0].lift-b[0].lift > .02 ? 1 : b[0].lift-a[0].lift > .02 ? -1 : (a[0].fly > 0) - (b[0].fly > 0) || b[1].z-a[1].z)
    let n = 0
    const put = (...x) => { each.set(x, n*12); n++ }
    for (const [p, q] of show) {
      const high = p.lift*.5+(p.fly ? Math.sin(Math.PI*p.fly)*.4 : 0)
      put(q.x+.02+high*.12, q.y-.035-high*.3, q.z+.02+high, 1, q.tilt, q.roll, p.a*(1-(p.fly || 0)*.8), 0, 0, 1+high*2, 1, q.drift)
      put(q.x, q.y, q.z, 1, q.tilt, q.roll, p.a, p.c, p.layer, q.blur, 0, q.drift)
    }
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform4f(U.view, W, H, cx, cy); gl.uniform4f(U.lens, px*Z, focus, .72*open, 0)
    gl.uniform3f(U.edge, sky, under, document.documentElement.dataset.theme === 'dark' ? 1 : 0); gl.uniform1f(U.dpr, canvas.width/W)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, each, 0, n*12); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n)
    say()
    if (moving) requestAnimationFrame(frame); else busy = false
  }
  const land = all => { for (const p of plates) if (p.slot && all) p.slot.style.visibility = '' }
  function wake() { if (!busy) { busy = true; last = performance.now(); requestAnimationFrame(frame) } }
  function say() {
    const show = held && !held.fly && scrollY < stage.offsetHeight*.5
    tip.hidden = !show
    if (!show) return
    const pts = corners(pose(held)), x = pts.reduce((a, b) => a+b[0], 0)/4, low = Math.max(...pts.map(b => b[1]))
    tip.firstElementChild.textContent = held.title; tip.lastElementChild.textContent = held.note
    const wide = tip.offsetWidth/2+16
    tip.style.transform = `translate(${Math.round(clamp(x, wide, W-wide))}px,${Math.round(low+14)}px) translateX(-50%)`
  }
  function under(x, y) {
    const hit = plates.filter(p => p.to.a === 1 && p.a > .5 && !p.fly).map(p => [p, pose(p)]).sort((a, b) => a[1].z-b[1].z)
    if (held && Math.abs(inside(corners(pose(held)), x, y)) === 4) return held
    return hit.find(([, q]) => Math.abs(inside(corners(q), x, y)) === 4)?.[0] ?? null
  }
  const hold = p => { if (p !== held) { held = p; stage.style.cursor = p ? 'pointer' : ''; wake() } }

  stage.addEventListener('pointermove', e => { if (e.pointerType === 'touch') return; aim = calm.matches ? [0, 0] : [e.clientX/W*2-1, e.clientY/H*2-1]; hold(under(e.clientX, e.clientY)); wake() })
  stage.addEventListener('pointerleave', () => { aim = [0, 0]; hold(null); wake() })
  stage.addEventListener('click', e => {
    const p = under(e.clientX, e.clientY)
    if (!p) return
    // 手指先拿起来看题目，再点一次才进去
    if (e.pointerType === 'touch' && p !== held) return hold(p)
    if (e.metaKey || e.ctrlKey) return void window.open(p.href)
    // 换页时图版从桌上长到题目页：在它的位置放一张真图片，交给浏览器的换页动画
    const pts = corners(pose(p)), xs = pts.map(q => q[0]), ys = pts.map(q => q[1]), img = Object.assign(new Image(), {src: p.src, className: 'leaving'})
    Object.assign(img.style, {left: Math.min(...xs)+'px', top: Math.min(...ys)+'px', width: Math.max(...xs)-Math.min(...xs)+'px', height: Math.max(...ys)-Math.min(...ys)+'px'})
    document.body.append(img); location.href = p.href
  })
  addEventListener('scroll', wake, {passive: true}); addEventListener('resize', measure)
  new ResizeObserver(measure).observe(stage)
  addEventListener('pageshow', () => { document.querySelectorAll('.leaving').forEach(x => x.remove()); wake() })
  new MutationObserver(wake).observe(document.documentElement, {attributeFilter: ['data-theme']})

  return {
    // 按列表现在的顺序重新摆
    arrange(ids, first) { order = ids.filter(id => byId.has(id)); hold(null); if (first) { measure(); plates.forEach(p => { p.x = p.to.x; p.v = p.to.v; p.b = p.to.b; p.wait = 0; p.lift = calm.matches ? 0 : .35 }) } else place(.006); wake() },
    async load() {
      const queue = [...plates].sort((a, b) => a.rank-b.rank)
      // 切走时停止派发图片，避免 WebKit 在页面失活后继续发请求。历史返回时再补齐。
      let active = true
      const load = async () => {
        await Promise.all(Array.from({length: 6}, async () => {
          while (active && queue.length) {
            const p = queue.shift()
            try {
              const image = new Image()
              image.src = p.src
              await image.decode()
              const bitmap = await createImageBitmap(image, {resizeWidth:LAYER,resizeHeight:LAYER})
              fresh.push([p, bitmap])
              wake()
            } catch { if (!active) queue.unshift(p) }
          }
        }))
        if (active) canvas.dataset.ready = '1'
      }
      addEventListener('pagehide', () => { active = false })
      addEventListener('pageshow', () => { if (!active) { active = true; load() } })
      await load()
    },
    hold: id => hold(byId.get(id) ?? null)
  }
}
