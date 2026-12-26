// 一张图版在镜头下：指针移动时近处和远处错开，指到哪儿就对焦到哪儿；换图时旧的虚出去，新的对清楚。
// const l = lens(canvas); l.show({art, depth, k}); 没有 WebGL2 时返回 null，调用方留着普通图片。
import {surface, HEAD} from '../challenge/depth.js'

const SEE = HEAD + `
uniform sampler2D a, ad, b, bd; uniform vec2 look; uniform float t, ka, kb, at, wide, night;
const vec2 TAPS[16] = vec2[16](vec2(.13,.09),vec2(-.27,.21),vec2(.06,-.38),vec2(.43,.17),vec2(-.41,-.29),vec2(.18,.55),vec2(.52,-.35),vec2(-.62,.19),vec2(-.13,-.68),vec2(.72,.13),vec2(-.42,.62),vec2(.33,-.74),vec2(.58,.62),vec2(-.86,-.18),vec2(-.58,-.71),vec2(.94,-.27));
vec3 tone(vec3 x, float n){                                             // 同 table.js 和 open.css
  x = mix(x, vec3(dot(x,vec3(.2126,.7152,.0722))), n);
  x = mix(x, vec3(dot(x,vec3(.393,.769,.189)),dot(x,vec3(.349,.686,.168)),dot(x,vec3(.272,.534,.131))), n*.12);
  return clamp((x-.5)*(1.+.04*n)+.5, 0., 1.);
}
vec3 see(sampler2D s, sampler2D d, float k, float haze){
  vec2 q = .5+(v-.5)*.955, p = q;
  for(int i=0;i<5;i++) p = q-look*.024*(textureLod(d,p,4.).r-.45);           // 位移用糊过的深度，物体边上才不会拉出重影
  float r = haze*.055+wide*.03*smoothstep(.08,.75,abs(textureLod(d,p,3.).r-at));
  if(r<.0006) return tone(texture(s,p).rgb,k);
  float lod = log2(max(r*float(textureSize(s,0).x)*.42,1.)); vec3 c = vec3(0);
  for(int i=0;i<16;i++) c += textureLod(s,clamp(p+TAPS[i]*r,.002,.998),lod).rgb;
  return tone(c/16.,k);
}
void main(){
  float m = smoothstep(.22,.78,t);
  vec3 c = m<=0. ? see(a,ad,ka,t) : m>=1. ? see(b,bd,kb,1.-t) : mix(see(a,ad,ka,t),see(b,bd,kb,1.-t),m);
  o = vec4(c*mix(1.,.9,night),1.);
}`
const calm = matchMedia('(prefers-reduced-motion: reduce)')

export function lens(canvas, {held = canvas} = {}) {
  const s = surface(canvas)
  if (!s) return null
  const paint = s.program(SEE), kept = new Map()
  const load = url => {
    if (!kept.has(url)) kept.set(url, s.texture(url).catch(() => null))
    // 留最近的二十四张，更早的还给显卡
    if (kept.size > 24) { const [old, was] = kept.entries().next().value; kept.delete(old); was.then(x => x && s.gl.deleteTexture(x)) }
    return kept.get(url)
  }
  let now = null, next = null, t = 0, want = [0, 0], look = [0, 0], wide = 0, open = 0, at = .5, aim = .5, last = 0, busy = false, turn = 0, near = null
  // 指针下面有多近：从深度图上取一个点
  const probe = document.createElement('canvas').getContext('2d', {willReadFrequently: true})
  function frame(time) {
    const dt = Math.min(.05, (time-last)/1000 || .016), glide = (a, b, tau) => calm.matches ? b : a+(b-a)*(1-Math.exp(-dt/tau)); last = time
    look = look.map((x, i) => glide(x, want[i], .14)); wide = glide(wide, open, .16); at = glide(at, aim, .12)
    if (next) { t = calm.matches ? 1 : Math.min(1, t+dt/.46); if (t >= 1) { now = next; next = null; t = 0 } }
    const n = Math.round(canvas.getBoundingClientRect().width*Math.min(devicePixelRatio || 1, 2)) || 640
    s.size(n, n)
    if (now) paint({a: now.art, ad: now.depth, ka: now.k, b: (next ?? now).art, bd: (next ?? now).depth, kb: (next ?? now).k, t, look, at, wide, night: document.documentElement.dataset.theme === 'dark' ? 1 : 0})
    const still = !next && Math.abs(look[0]-want[0])+Math.abs(look[1]-want[1])+Math.abs(wide-open)+Math.abs(at-aim) < .004
    if (still) busy = false; else requestAnimationFrame(frame)
  }
  const wake = () => { if (!busy) { busy = true; last = performance.now(); requestAnimationFrame(frame) } }
  held.addEventListener('pointermove', e => {
    if (calm.matches || e.pointerType === 'touch') return
    const r = canvas.getBoundingClientRect(), x = (e.clientX-r.left)/r.width, y = (e.clientY-r.top)/r.height
    want = [Math.max(-1.2, Math.min(1.2, x*2-1)), Math.max(-1.2, Math.min(1.2, y*2-1))]
    const on = x > 0 && x < 1 && y > 0 && y < 1 && near
    open = on ? 1 : 0
    if (on) aim = probe.getImageData(Math.floor(x*63), Math.floor(y*63), 1, 1).data[0]/255
    wake()
  })
  held.addEventListener('pointerleave', () => { want = [0, 0]; open = 0; wake() })
  new ResizeObserver(wake).observe(canvas)
  new MutationObserver(wake).observe(document.documentElement, {attributeFilter: ['data-theme']})
  return {
    async show({art, depth, k = 0}) {
      const mine = ++turn, [x, d] = await Promise.all([load(art), load(depth)])
      if (mine !== turn || !x) return false
      if (now) { if (next && t > .5) now = next; next = {art: x, depth: d, k}; t = 0 } else now = {art: x, depth: d, k}
      near = d
      if (d) { const im = new Image(); im.src = depth; im.decode().then(() => { probe.canvas.width = probe.canvas.height = 64; probe.drawImage(im, 0, 0, 64, 64) }).catch(() => {}) }
      wake(); return true
    },
    // 随滚动轻轻错开（没有指针时）
    lean(y) { if (!open && !calm.matches) { want = [want[0]*.6, y]; wake() } },
    ahead: (...urls) => urls.forEach(load)
  }
}
