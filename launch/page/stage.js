// 滚动一屏屏往小处走：月亮、地球、台风、大桥、企鹅、竹简、涡流、薄膜、晶体，最后从晶体的通道里出来一张空白题卡。
// 三层叠着画：后画布是场景和月亮，中间是真的网页题卡，前画布是离镜头最近的一层。
// 从 public/challenge/landing.js 来，为手机改过：近景按实测的轮廓线让开题目，图只在快用到时才下载。
import {surface, plate, HEAD} from './depth.js'
import {rail} from './questions.js'
import {$, $$, el, clamp, phrases, icon, art as A, track} from './kit.js'

const mix = (a, b, k) => a + (b - a) * k
const ramp = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k) }
const root = document.documentElement, body = document.body
const stage = $('.stage'), pin = $('.pin'), hero = $('.hero'), last_ = $('.last')
const FRONT = .7                                                              // 首屏的月亮刻到哪里：大半刻好，左上角还空着

/* 八个场景。aim 是镜头推进时对准的地方，focus 是焦平面的深度，at 是题卡放在横向哪里（让开场景的主角），crest 是近景在题卡范围里的最高点（宽屏、手机），side/flip 摆近景的左右（手机上 edge 是要让到卡片左边去的那条边），crop 是手机竖图在整幅里的起点 */
const scenes = [
  {key: 'earth', name: '地球', size: '直径 1.27 万千米', aim: [.62, .4], focus: .6, crop: .505, at: 0.5, crest: [0.649, 0.651], side: 0},
  {key: 'storm', name: '台风', size: '直径数百千米', aim: [.81, .36], focus: .3, crop: .605, at: 0.43, crest: [0.67, 0.44], side: 0},
  {key: 'bridge', name: '大桥', size: '约 1 千米', aim: [.86, .62], focus: .3, crop: .045, at: 0.5, crest: [0.819, 0.3], side: 0},
  {key: 'penguin', name: '企鹅', size: '站高约 70 厘米', aim: [.19, .56], focus: .45, crop: .005, at: 0.425, crest: [0.938, 0.06], flip: -1, side: 0},
  {key: 'slips', name: '竹简', size: '长约 45 厘米', aim: [.5, .16], focus: .45, crop: .425, edge: .3, at: 0.45, crest: [1, 0.62], side: .07},
  {key: 'pump', name: '涡流', size: '几厘米', aim: [.31, .73], focus: .4, crop: .135, at: 0.5, crest: [0.894, 0.43], side: 0},
  {key: 'membrane', name: '薄膜', size: '囊泡壁厚约 17 纳米', aim: [.2, .72], focus: .5, crop: .025, at: 0.5, crest: [0.56, 0.41], side: 0},
  {key: 'lattice', name: '晶体', size: '离子通道不到 1 纳米', aim: [.5, .505], focus: .5, crop: .305, at: 0.6, crest: [0.6, 0.54], side: 0}
]
const CROP = .390625, LAST = scenes.length + 1
// 手机近景的轮廓：把图横着分成 50 条，每条里最高的不透明点在图里的高度。tools/assets.py 量出来的
const SKY = {"earth":[0.651,0.652,0.651,0.65,0.65,0.65,0.651,0.65,0.65,0.648,0.648,0.65,0.65,0.65,0.65,0.651,0.652,0.652,0.651,0.652,0.652,0.654,0.654,0.655,0.655,0.656,0.656,0.657,0.658,0.659,0.661,0.661,0.663,0.663,0.664,0.666,0.667,0.668,0.668,0.67,0.671,0.672,0.674,0.675,0.677,0.677,0.68,0.681,0.682,0.685],"storm":[0.609,0.584,0.582,0.565,0.576,0.554,0.534,0.574,0.563,0.548,0.536,0.543,0.516,0.531,0.517,0.502,0.514,0.498,0.495,0.475,0.455,0.455,0.494,0.474,0.439,0.418,0.425,0.44,0.425,0.416,0.408,0.437,0.4,0.386,0.384,0.381,0.373,0.414,0.402,0.388,0.393,0.382,0.393,0.398,0.387,0.387,0.387,0.418,0.418,0.491],"bridge":[0.475,0.425,0.396,0.395,0.366,0.31,0.28,0.266,0.249,0.235,0.232,0.219,0.217,0.212,0.207,0.206,0.204,0.204,0.207,0.214,0.296,0.295,0.295,0.298,0.386,0.388,0.388,0.393,0.397,0.403,0.579,0.577,0.576,0.575,0.576,0.58,0.586,0.729,0.734,0.809,0.809,0.84,0.845,0.852,0.842,0.832,0.825,0.82,0.818,0.817],"penguin":[0.892,0.892,0.554,0.51,0.476,0.446,0.393,0.356,0.33,0.31,0.289,0.274,0.253,0.219,0.176,0.146,0.122,0.108,0.096,0.087,0.079,0.074,0.07,0.068,0.067,0.067,0.067,0.069,0.071,0.076,0.082,0.09,0.099,0.11,0.123,0.136,0.149,0.157,0.16,0.162,0.166,0.171,0.184,0.925,0.923,0.921,0.919,0.918,0.918,0.919],"slips":[1,1,1,1,1,1,0.086,0.071,0.059,0.054,0.049,0.046,0.038,0.015,0.011,0.806,0.803,0.8,0.797,0.795,0.793,0.79,0.762,0.747,0.733,0.721,0.71,0.7,0.692,0.684,0.679,0.672,0.666,0.66,0.654,0.647,0.641,0.634,0.629,0.626,0.625,0.625,0.625,0.627,0.631,0.635,0.638,0.641,0.644,0.647],"pump":[0.91,0.903,0.896,0.888,0.88,0.872,0.863,0.856,0.847,0.838,0.829,0.82,0.81,0.799,0.79,0.779,0.768,0.757,0.745,0.734,0.722,0.709,0.697,0.684,0.671,0.657,0.643,0.629,0.616,0.601,0.586,0.571,0.555,0.54,0.523,0.506,0.488,0.469,0.45,0.43,0.407,0.384,0.359,0.33,0.3,0.264,0.221,0.172,0.163,0.164],"membrane":[0.528,0.514,0.5,0.488,0.477,0.466,0.457,0.449,0.441,0.434,0.428,0.422,0.416,0.412,0.408,0.405,0.402,0.4,0.398,0.397,0.397,0.397,0.397,0.398,0.4,0.402,0.405,0.409,0.414,0.419,0.425,0.432,0.439,0.448,0.458,0.468,0.48,0.492,0.507,0.523,0.543,0.566,0.595,0.632,0.658,0.659,0.647,0.638,0.629,0.622],"lattice":[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0.694,0.655,0.629,0.61,0.593,0.58,0.569,0.56,0.551,0.544,0.538,0.534,0.53,0.527,0.525,0.524,0.524,0.525,0.525,0.528,0.532,0.536,0.541,0.548,0.556,0.565,0.577,0.59,0.607,0.627,0.652,0.695,1,1]}

/* 滚动怎样换成进度：每一站先停一会儿，再走到下一站。单位是屏高 */
export const legs = [[.02, .85], ...Array(7).fill([.38, .4]), [.38, .95], [.5, 0]]
const start = []
const total = legs.reduce((sum, [hold, go]) => (start.push(sum), sum + hold + go), 0)
stage.style.height = `calc(${total + 1} * 100svh)`
export function where(pos) {
  let i = LAST
  while (i && pos < start[i]) i--
  const [hold, go] = legs[i], x = pos - start[i]
  return x <= hold || !go ? [i, clamp(x / hold)] : [i + ramp(0, 1, (x - hold) / go), 1]
}
const base = k => 3 * (k - 1) + 1                                             // 第 k 个场景自己的那张卡在卡轨里的位置
const railAt = s => s < 1 ? mix(-3.2, 1, ramp(.55, 1, s)) : s > 8 ? base(8) + 3.6 * ramp(0, .6, s - 8) : base(s)

/* ---------- 着色器 ---------- */
// 换场：一道弯的墨线带像晨昏线一样扫过整屏，线从细到粗合成一片黑，后面跟着露出下一个场景
const DUSK = `
uniform vec2 res; uniform float t, time;
vec2 dusk(){
  float asp=res.x/res.y, R=.5*length(vec2(asp,1.)); vec2 s=(v-.5)*vec2(asp,1.)/R;
  float ph=(s.y+s.x*.05)*R*104., w=fwidth(ph);
  float sd=s.x-mix(1.,-1.,t)*(asp*.5/R+.62)*sqrt(1.-.45*s.y*s.y)+(hash(floor(ph))-.5)*.2;
  return vec2(t<=0.||t>=1.?0.:line(abs(fract(ph)-.5), max(0.,1.-abs(sd)/.5)*.66, w), sd);
}`
const SCENE = HEAD + DUSK + `
uniform sampler2D IA, ZA, IB, ZB; uniform vec2 fitA, fitB, midA, midB, aimA, aimB, glint; uniform vec3 camA, camB, lensA, lensB, ground; uniform vec4 ownA, ownB; uniform float flood;
vec2 swirl(vec2 P, vec2 c, vec2 q, float r, float k){ vec2 d=(P-c)*q; float l=length(d); return vec2(-d.y,d.x)/q*k*exp(-l*l/(r*r))/(l+.05); }
// 每个场景自己的动静，单位是整幅图的坐标
vec2 flow(vec2 P, float k){
  if(k<1.5){ vec2 a=vec2(.93,.615), b=vec2(.60,.385)-a; float h=clamp(dot(P-a,b)/dot(b,b),0.,1.), d=length((P-a-b*h)*vec2(1.78,1.)); return normalize(b)*.022*exp(-d*d*240.)*smoothstep(0.,.15,h)*smoothstep(1.02,.8,h); }
  if(k<2.5) return swirl(P,vec2(.81,.36),vec2(1.78,2.9),.62,-.011)*smoothstep(.72,.62,P.y);
  if(k<5.5||k>6.5) return vec2(0);
  return (swirl(P,vec2(.31,.735),vec2(1.78,2.2),.42,.012)+swirl(P,vec2(.815,.73),vec2(1.78,2.2),.3,.010))*smoothstep(.42,.6,P.y);
}
vec2 sway(vec2 P, float d, float k){
  if(k<1.5) return vec2(0);
  if(k<2.5) return vec2(sin(P.y*40.+time*.7)*.0012, sin(P.x*11.+time*.9+d*5.)*.0045)*smoothstep(.66,.8,P.y);
  if(k<3.5){                                                                  // 水面的波光，和被放大了的桥面振动
    float y=mix(.52,.70,smoothstep(0.,.93,P.x)), deck=exp(-pow((P.y-y+.03)/.055,2.))*sin(P.x*7.2)*smoothstep(1.,.86,P.x);
    return vec2(sin(P.y*210.+time*1.7)*.0011*smoothstep(.72,.78,P.y), deck*sin(time*3.2)*.0022);
  }
  if(k<4.5) return vec2(sin(P.y*120.+time*1.1)*.0012, sin(P.x*26.-time*1.2)*.0014)*smoothstep(.36,.5,P.x-.5*(P.y-.35))*smoothstep(.31,.36,P.y)*smoothstep(.8,.6,P.y);
  return vec2(0);
}
vec3 look(sampler2D I, sampler2D Z, vec2 fit, vec2 mid, vec2 aim, vec3 cam, vec3 lens, vec4 own){
  vec2 q=mid+(v-.5)*fit, p=q; float d=0.;
  for(int i=0;i<4;i++){ d=textureLod(Z,p,0.).r; p=aim+(q-aim)/(1.+cam.z*(.3+.7*d))-cam.xy*(d-lens.x); }
  vec2 P=vec2(own.x+p.x*own.y,p.y), one=1./vec2(textureSize(I,0));
  p+=sway(P,d,own.z)/vec2(own.y,1.);
  vec2 w=flow(P,own.z)/vec2(own.y,1.);
  float blur=abs(d-lens.x)*lens.y, L=max(0.,log2(fit.x/one.x/res.x))+blur*1.5, f=fract(time*.09);
  vec2 r=one*(blur<.06?0.:exp2(L)*.9);
  vec3 c=vec3(0);
  for(int i=0;i<4;i++){ float a=float(i)*1.5708+.4; vec2 e=vec2(cos(a),sin(a))*r;
    c+=mix(textureLod(I,p-w*f+e,L).rgb, textureLod(I,p-w*(f-1.)+e.yx,L).rgb, f); }
  c*=.25;
  if(own.z>4.5&&own.z<5.5) c*=.86+.5*exp(-pow((P.x-.5-glint.x*.42)/.2,2.));    // 竹简：斜光跟着指针走，划痕才看得清
  if(own.z>6.5&&own.z<7.5) c+=vec3(.05,.16,.15)*smoothstep(.12,.3,c.b-c.r)*(.5+.5*sin(P.x*90.+sin(P.y*70.+time*1.3)*2.2+time*1.7))*smoothstep(.3,.55,P.y);
  float l=dot(c,vec3(.3,.59,.11));
  c=mix(mix(INK,PAPER,smoothstep(.09,.6,l)), c, smoothstep(0.,.22,lens.z*1.8-(1.-d)*.6-length((v-.5)*vec2(1.,.6))*.5));   // 先是墨线，再上颜色
  return mix(INK,c*mix(1.,.62,clamp(lens.y-.6,0.,1.)),own.w);
}
void main(){
  vec2 u=dusk(); vec3 c;
  if(t<=0.||(t<1.&&u.y<0.)) c=look(IA,ZA,fitA,midA,aimA,camA,lensA,ownA); else c=look(IB,ZB,fitB,midB,aimB,camB,lensB,ownB);
  c=mix(c,INK,u.x);
  if(flood>0.) c=mix(c,ground,smoothstep(0.,.5,flood*1.75-length((v-.5)*vec2(res.x/res.y,1.))));
  o=vec4(c,1.);
}`
// 最近的一层：图片上半是颜色，下半是透明度
const NEAR = HEAD + DUSK + `
uniform sampler2D IA, IB; uniform vec2 fitA, fitB; uniform vec4 camA, camB; uniform vec2 toneA, toneB;
vec4 look(sampler2D I, vec2 fit, vec4 cam, vec2 tone){
  vec2 p=vec2(.5+(v.x-.5)*fit.x/cam.z-cam.x, 1.-(1.-v.y)*fit.y/cam.z-cam.y), one=1./vec2(textureSize(I,0));
  float top=step(0.,p.y); p=clamp(p,vec2(.001,.004),vec2(.999,.992));
  float L=max(0.,log2(abs(fit.x)/cam.z/one.x/res.x))+cam.w; vec2 r=one*(cam.w<.06?0.:exp2(L)*1.1);
  vec4 c=vec4(0);
  for(int i=0;i<6;i++){ float a=float(i)*1.0472; vec2 e=p+vec2(cos(a),sin(a)*2.)*r; c+=vec4(textureLod(I,vec2(e.x,e.y*.5),L).rgb, textureLod(I,vec2(e.x,.5+min(e.y,.992)*.5),L).r); }
  c/=6.;
  c.rgb=mix(mix(INK,PAPER,smoothstep(.09,.6,dot(c.rgb,vec3(.3,.59,.11)))),c.rgb,tone.x);
  return vec4(c.rgb,smoothstep(.07,.95,c.a)*top*tone.y);
}
void main(){
  vec2 u=dusk(); vec4 c;
  if(t<=0.||(t<1.&&u.y<0.)) c=look(IA,fitA,camA,toneA); else c=look(IB,fitB,camB,toneB);
  c.rgb=mix(c.rgb,INK,u.x); o=vec4(c.rgb*c.a,c.a);
}`
// 月亮：真实的反照率和高程，按铜版的办法刻成一根根线。线宽就是明暗；front 是刀走到了哪里
const MOON = HEAD + `
uniform sampler2D M; uniform vec2 res, at; uniform vec3 sun, ground, pen; uniform vec2 head; uniform float rad, front, far, sky, open, fade, dark, pitch, spin, tilt, dot1;
void main(){
  vec2 s=(vec2(v.x,1.-v.y)*res-at)/rad; float r2=dot(s,s), z=sqrt(max(0.,1.-r2)), ct=cos(tilt), st=sin(tilt), diag=dot(s,vec2(-.8,.6));
  vec3 m=vec3(s.x, s.y*ct+z*st, z*ct-s.y*st);
  float g2=log2(2.*rad/pitch/24.), fr=fract(g2), n=24.*exp2(floor(g2)+1.), ph0=m.y*.5*n, w=fwidth(ph0), ph2=dot(vec3(s,z),vec3(.79,.57,.2))*.5*n, w2=fwidth(ph2);
  vec3 c=ground; float A=1.-open;
  if(r2<1.){
    float la=asin(clamp(m.y,-1.,1.)), lo=atan(m.x,m.z), L=max(0.,log2(float(textureSize(M,0).x)/(6.2832*rad)*pitch*.42));
    vec3 h=textureLod(M,vec2((lo+spin)/6.2831853+.5,.5-la/3.14159265),L).rgb; vec2 g=h.rg*2.-1.;
    vec3 E=vec3(cos(lo),0.,-sin(lo)), N=vec3(-sin(la)*sin(lo),cos(la),-sin(la)*cos(lo)), nn=normalize(E*g.x+N*g.y+m*sqrt(max(.05,1.-dot(g,g))));
    vec3 S=normalize(vec3(sun.x,sun.y*ct+sun.z*st,sun.z*ct-sun.y*st));
    float light=clamp(.78+.24*z+(max(dot(S,nn),0.)-max(dot(S,m),0.))*1.25,0.,1.2), tone=clamp(light*(.1+.9*(.16+.84*h.b)),0.,1.);
    float k=dark>.5?pow(clamp((tone-.12)/.82,0.,1.),1.25):pow(clamp((1.-tone-.13)/.8,0.,1.),.95);
    float ph=ph0+(h.b-.5)*.4, cut=clamp((front-diag+(hash(floor(ph))-.5)*.34)/.46,0.,1.), kk=k*cut;
    float q=mod(ph,2.), a=abs(q-.5), b=abs(q-1.5); a=min(a,2.-a); b=min(b,2.-b);
    float ink=max(line(a,kk*mix(1.,.5,fr),w),line(b,kk*.5*fr,w));
    ink=max(ink,line(abs(fract(ph2)-.5),clamp((k-.5)*.62,0.,.3)*cut*(1.-dark),w2));
    ink=mix(ink,kk,smoothstep(.45,.8,w));                                      // 线太密时退成灰面，不闪
    c=mix(ground,pen,ink); A=fade;
  } else {
    float y=gl_FragCoord.y/pitch+sin(gl_FragCoord.x/pitch*.045+gl_FragCoord.y*.01)*.16;
    float top=max(smoothstep(head.x,head.y,(res.y-gl_FragCoord.y)/dot1),clamp((sky-.74)*14.,0.,1.));   // 停在首屏时，给页眉的字让开；一滚动就先合拢
    c=mix(ground,pen,line(abs(fract(y)-.5),.5*sky*top*clamp((far-diag+(hash(floor(y))-.5)*.62)/.7,0.,1.),1./pitch));
  }
  float edge=abs(sqrt(r2)-1.)*rad, cutEdge=smoothstep(-.02,.06,front-diag), dash=step(.45,fract(atan(s.y,s.x)*rad/(dot1*17.)));
  c=mix(c, mix(mix(vec3(.70,.68,.65),vec3(.42,.41,.40),dark),pen,cutEdge), clamp(dot1*mix(.55,.8,cutEdge)+.5-edge,0.,1.)*max(cutEdge,dash)*(r2<1.?1.:1.-open));
  o=vec4(c*A,A);
}`

/* ---------- 画布 ---------- */
const backCanvas = $('.back'), frontCanvas = $('.front')
let back = null, front = null, drawScene, drawNear, drawMoon, moonMap
let lost = 0                                                                  // 画布丢了就重来一次，连着丢两次改用静态图
try { lost = +sessionStorage.getItem('challenge:lost') } catch {}
if (lost < 2) try {
  back = surface(backCanvas)
  front = back && surface(frontCanvas)
  if (front) { drawScene = back.program(SCENE); drawMoon = back.program(MOON); drawNear = front.program(NEAR) }
} catch (e) { console.error(e); back = front = null }
const drawn = Boolean(back && front)
root.classList.toggle('flat', !drawn)
let calm = matchMedia('(prefers-reduced-motion:reduce)').matches
try { const kept = localStorage.getItem('challenge:motion'); if (kept) calm = kept === 'off' } catch {}
let tall = innerWidth / innerHeight < .9, ground = [1, 1, 1], night = false
const held = new Map()
function need(k) {
  let x = held.get(k)
  if (!x) {
    held.set(k, x = {})
    const f = `${A}${scenes[k - 1].key}-`, e = tall ? '-s.webp' : '.webp'
    Promise.all([back.texture(f + 'bg' + e), back.texture(f + 'z' + e), front.texture(f + 'fg' + e)])
      .then(([bg, z, fg]) => { if (held.get(k) === x) Object.assign(x, {bg, z, fg, born: performance.now()}); wake() })
      .catch(() => { if (held.get(k) === x) setTimeout(() => { if (held.get(k) === x) held.delete(k); wake() }, 3000) })   // 网断了，过三秒再要一次
  }
  return x
}
function drop(k) {
  const x = held.get(k)
  held.delete(k)
  if (!x?.bg) return
  back.gl.deleteTexture(x.bg); back.gl.deleteTexture(x.z); front.gl.deleteTexture(x.fg)
}
// 正在写题时丢了画布就不重载，等回到页面再说
for (const c of [backCanvas, frontCanvas]) c.addEventListener('webglcontextlost', e => { e.preventDefault(); const again = () => { try { sessionStorage.setItem('challenge:lost', lost + 1); location.reload() } catch {} }; if (body.classList.contains('writing')) addEventListener('challenge:closed', again, {once: true}); else again() }, {once: true})

/* ---------- 题卡 ---------- */
const track_ = $('.rail'), arrowTurn = 'M20 12a8 8 0 1 1-2.6-5.9M20 3v4.5h-4.5'
const cards = rail.map((q, i) => {
  const face = el('section', {className: 'q-face'})
  face.innerHTML = `<div class="q-art"><img decoding="async" alt=""></div><p class="q-cap"><small>拟题示例</small><span></span></p><h3></h3><p class="q-by"><span></span><button class="q-turner">${icon(arrowTurn)}看怎么检验</button></p>`
  $('.q-cap span', face).textContent = q.field
  $('h3', face).append(...phrases(q.title))
  $('.q-by span', face).textContent = q.unit
  const rear = el('section', {className: 'q-face q-back', inert: true})
  rear.innerHTML = `<h3></h3><dl><dt>难在哪里</dt><dd></dd><dt>手上有什么</dt><dd></dd><dt>怎样才算解决</dt><dd></dd></dl><p class="q-src">据 <a target="_blank" rel="noopener noreferrer"></a> 草拟，未经院系审定</p><p class="q-by"><button class="q-turner">${icon(arrowTurn)}翻回正面</button><button class="q-turner" data-write>照这样写一道</button></p>`
  $('h3', rear).append(...phrases(q.title))
  $$('dd', rear).forEach((d, j) => { d.textContent = [q.problem, q.site, q.check][j] })
  Object.assign($('a', rear), {href: q.url, textContent: q.from})
  $('[data-write]', rear).dataset.like = q.title
  const card = el('li', {className: 'q'}, el('div', {className: 'q-turn'}, face, rear))
  $$('.q-turner:not([data-write])', card).forEach(b => { b.onclick = e => { e.stopPropagation(); turn(card) } })
  card.addEventListener('click', () => { if (!card.classList.contains('centre') && !dragged) nudgeTo = clamp(i - base(clamp(Math.round(s), 1, 8)), -1, 1) })
  track_.append(card)
  return card
})
function turn(card, to = !card.classList.contains('turned')) {
  if (card.classList.contains('turned') === to) return
  card.classList.toggle('turned', to)
  const [face, rear] = $$('.q-face', card)
  face.inert = to; rear.inert = !to
  $('.q-turner', to ? rear : face).focus({preventScroll: true})
  wake()
}
// 只有正中那张用会动的图版：纸上先有墨线，颜色由近到远印上去
const art = el('canvas', {ariaHidden: 'true'}), print = drawn ? plate(art) : null
let pressed = -1, inked = 0
async function press(i) {
  pressed = i
  art.classList.remove('on')
  const n = rail[i].n, holder = $('.q-art', cards[i])
  if (!print) { if (!$('.tint', holder)) holder.append(el('img', {className: 'tint', src: `${A}c-${n}.webp`, alt: ''})); return }
  holder.append(art)
  const ok = await print.load({ink: `${A}i-${n}.webp`, color: `${A}${tall ? 'p' : 'c'}-${n}.webp`, depth: `${A}d-${n}.webp`}).catch(() => false)
  if (!ok || pressed !== i) return
  inked = performance.now()
  print.draw({reveal: calm ? 1 : 0})
  art.classList.add('on')
  wake()
}


/* ---------- 目录 ---------- */
const tabs = $('.tabs'), scale = $('.scale')
tabs.append(...scenes.map((c, i) => el('button', {textContent: c.name, onclick: () => go(i + 1)})), el('button', {textContent: '你的题', onclick: () => go(LAST)}))

/* ---------- 走到某一站 ---------- */
let s = 0, hold = 0, nudge = 0, nudgeTo = 0, px = 0, py = 0, tx = 0, ty = 0, moved = 0, dragged = false, spin = 0, pull = 0, asleep = false, last = 0, tick = 0, shown = -1, swapping = 0, deepest = 0, keen = false
const tint = Array(LAST + 1).fill(0), unit = () => pin.clientHeight
const position = () => clamp((scrollY - stage.offsetTop) / unit(), 0, total)
export function go(k, then) {
  k = clamp(k, 0, LAST)
  const top = stage.offsetTop + (start[k] + legs[k][0] * (k === LAST ? .6 : .5)) * unit(), inside = scrollY < stage.offsetTop + total * unit()
  nudgeTo = 0
  if (!calm && inside && Math.abs(k - s) < 1.6) { scrollTo({top, behavior: 'smooth'}); if (then) setTimeout(then, 700); return }
  pin.classList.add('swap')                                                    // 隔得远就不一路滚过去，合一下眼直接到
  clearTimeout(swapping)
  swapping = setTimeout(() => { scrollTo({top, behavior: 'instant'}); [s, hold] = where(position()); shown = -1; pin.classList.remove('swap'); wake(); if (then) setTimeout(then, 60) }, calm ? 0 : 220)
}
document.addEventListener('click', e => { const to = e.target.closest?.('[data-go]'); if (to) { e.preventDefault(); go(+to.dataset.go) } })
$$('.pill [data-step]').forEach(b => { b.onclick = () => go(Math.round(s) + +b.dataset.step) })
addEventListener('keydown', e => {
  if (body.classList.contains('writing') || !['ArrowLeft', 'ArrowRight'].includes(e.key) || e.target.closest('input,textarea,.wall') || s < .8 || s > 8.4 || scrollY > stage.offsetTop + total * unit()) return
  const d = e.key === 'ArrowRight' ? 1 : -1
  if (Math.abs(nudgeTo + d) <= 1) nudgeTo += d; else go(Math.round(s) + d)
  wake()
})

/* 指针移动错开景深；左右拖动换同一场景里的题 */
pin.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') { tx = e.clientX / innerWidth * 2 - 1; ty = e.clientY / innerHeight * 2 - 1 }
  if (!grab) return
  const dx = e.clientX - grab.x
  if (Math.abs(dx) > 8) dragged = true
  if (dragged) nudgeTo = nudge = clamp(grab.from - dx / (cards[0].offsetWidth * 1.1), -1.45, 1.45)
  wake()
})
let grab = null
pin.addEventListener('dragstart', e => e.preventDefault())
pin.addEventListener('pointerdown', e => { if (s > .9 && s < 8.3 && !e.target.closest('button,a,textarea')) { grab = {x: e.clientX, from: nudge}; dragged = false } })
addEventListener('pointerup', () => {
  if (!grab) return
  grab = null
  if (Math.abs(nudgeTo) > 1.2) go(Math.round(s) + Math.sign(nudgeTo)); else nudgeTo = Math.round(nudgeTo)
  setTimeout(() => { dragged = false })
})
addEventListener('pointercancel', () => { grab = null; nudgeTo = Math.round(clamp(nudgeTo, -1, 1)) })

/* ---------- 每一帧 ---------- */
let quality = 1, slow = 0
let half = .39                                                                // 题卡半宽占屏幕的几成，再加一点空
let foot = .8                                                                 // 题卡下沿在屏幕里的高度
let clear = 0                                                                 // 首屏文字的下沿，手机上月亮要让开
export function measure() { const c = cards[0], d = $('.due'); clear = hero.offsetTop + d.offsetTop + d.offsetHeight + 16; half = c.offsetWidth / pin.clientWidth / 2 + .015; foot = (c.offsetTop + c.offsetHeight - c.offsetWidth * .03) / pin.clientHeight }
function cover() { const art = tall ? 1000 / 1441 : 16 / 9, screen = pin.clientWidth / pin.clientHeight; return screen < art ? [screen / art, 1] : [1, art / screen] }
// 竖屏上要把 edge 那条边让到题卡左边去，图不够宽就放大一点
function grow(k) { const e = tall && scenes[k - 1].edge; return e ? Math.max(1, cover()[0] / 1.05 * (.5 + half) / (.985 - e)) : 1 }
// 近景往下放，直到最高点落在题卡的下沿：哪种屏幕上都不盖住题目
function seat(k) {
  const c = scenes[k - 1], [fx, fy] = cover(), big = grow(k), f = fy / 1.05 / big
  const mid = c.edge ? 1 - c.edge - half * fx / 1.05 / big : .5, reach = (half + .01) * fx / 1.05 / big, list = SKY[c.key]   // 近景图里正好落在题卡后面的那一段
  const y = tall ? Math.min(...list.slice(clamp(Math.floor((mid - reach) * 50), 0, 49), clamp(Math.ceil((mid + reach) * 50), 1, 50))) : c.crest[0], low = Math.max(0, 1 - y - (1 - foot) * f)
  return {low, top: 1 - (1 - y - low) / f}
}
function side(to, side, k, p) {
  const c = scenes[k - 1], x = need(k), fit = cover(), f = .93 / p.zoom
  const aim = tall ? [(c.aim[0] - c.crop) / CROP, c.aim[1]] : c.aim, m = 1 - 1 / p.zoom
  Object.assign(to, {['I' + side]: x.bg, ['Z' + side]: x.z, ['fit' + side]: [fit[0] * f, fit[1] * f], ['mid' + side]: [mix(.5, aim[0], m), mix(.5, aim[1], m) - p.sink], ['aim' + side]: aim,
    ['cam' + side]: [px * .016 * fit[0] + p.pan, py * .012, p.z], ['lens' + side]: [c.focus, .32 + pull * 1.5, tint[k]], ['own' + side]: [tall ? c.crop : 0, tall ? CROP : 1, k, x.born ? (calm ? 1 : clamp((performance.now() - x.born) / 450)) : 0]})
}
function nearSide(to, side, k, p) {
  const c = scenes[k - 1], x = need(k), fit = cover(), big = grow(k)
  Object.assign(to, {['I' + side]: x.fg, ['fit' + side]: [fit[0] * (c.flip || 1), fit[1]], ['cam' + side]: [(!tall ? c.side : c.edge ? .5 - c.edge - half * fit[0] / 1.05 / big : 0) - px * .022 * fit[0] / big, seat(k).low + p.fall + pull * .05 - py * .012, p.near * big, .55 + pull * 1.6], ['tone' + side]: [tint[k], x.born ? p.show : 0]})
}
// 离第 k 站还有多远（负数是正要到，正数是正要走），镜头就怎样摆
function pose(k) {
  const e = s - k, q = ramp(-1, 0, e), out = Math.max(0, e), h = k === Math.round(s) ? hold : e > 0 ? 1 : 0
  if (k === 1 && e < 0) return {zoom: 1, z: .04, pan: 0, sink: .46 * (1 - ramp(.3, 1, s)), near: 1.05, fall: 0, show: ramp(.72, .95, s)}
  if (k === 8 && e > 0) return {zoom: Math.exp(2.9 * ramp(0, .85, e) * e), z: .1 + e, pan: 0, sink: 0, near: 1.07 + 2 * e * e, fall: e * .8, show: 1 - ramp(.3, .6, e)}
  return {zoom: 1 + .5 * out * out, z: .04 * q + .05 * h + .6 * out * out, pan: out * -.02, sink: 0, near: mix(1.36, 1.05, q) + .02 * h + .9 * out * out, fall: .46 * (1 - q) + .5 * out ** 1.4, show: 1}
}
function paint(time) {
  const ratio = Math.min(devicePixelRatio || 1, 2) * quality, w = Math.round(pin.clientWidth * ratio), h = Math.round(pin.clientHeight * ratio), base = {res: [w, h], time, glint: [px, py], ground}
  back.size(w, h); front.size(w, h)
  const i = clamp(Math.floor(s + 1e-4), 0, 8), u = clamp(s - i), lead = i === 0
  if (s > .3) {
    const A = Math.max(1, i), B = Math.min(8, i + 1), t = lead || i === 8 ? 0 : u < .002 ? 0 : u, one = {...base, t, flood: i === 8 ? ramp(.22, .9, u) * (u > .22 ? 1 : 0) : 0}, two = {...base, t}
    side(one, 'A', A, pose(A)); nearSide(two, 'A', A, pose(A))
    if (t > 0) { side(one, 'B', B, pose(B)); nearSide(two, 'B', B, pose(B)) }
    drawScene(one)
    if (!(i === 8 && u > .7)) drawNear(two)
  }
  if (lead && u < .97 && moonMap) {
    const born = calm ? 1 : clamp((performance.now() - moonMap.born) / 2600), cutIn = 1 - (1 - born) ** 3
    const full = ramp(.02, .3, u), close = ramp(.12, .92, u), R0 = tall ? Math.min(.44 * w, .3 * h) : Math.min(.455 * h, .33 * w), R = R0 * Math.exp(close * Math.log(4 * h / R0))
    const top0 = tall ? Math.min(.335 * h + R0, h - clear * ratio) : .455 * h + R0, topEdge = mix(top0, (1 - seat(1).top) * h, close)
    drawMoon({M: moonMap.t, res: [w, h], at: [mix((tall ? .6 : .775) * w, .5 * w, close), topEdge - R], rad: R, sun: [-.55 + px * .8, .45 - py * .6, .62], ground, pen: night ? [.93, .91, .87] : [.122, .114, .102], dark: +night,
      head: tall ? [clear * .8, clear * 1.12] : [36, 135], front: mix(mix(-1.5, FRONT, cutIn), 5, full), far: mix(mix(-1.5, .42, cutIn), 5, full), sky: night ? 0 : mix(.74, 1.08, ramp(.1, .4, u)), open: ramp(.34, .52, u), fade: 1 - ramp(.76, .95, u), pitch: Math.max(3.6, 7 * ratio), spin: spin + u * .5, tilt: mix(.3, -.42, ramp(.05, .75, u)), dot1: ratio})
  }
}
function lay() {
  const cw = cards[0].offsetWidth, r = railAt(s) + nudge + (s > .9 && s < 8.1 ? (hold - .5) * .22 : 0), mid = Math.round(r)
  const i0 = clamp(Math.floor(s), 1, 8), at = tall ? .5 : mix(scenes[i0 - 1].at, scenes[Math.min(8, i0 + 1) - 1].at, clamp(s - i0)), shift = (at - .5) * pin.clientWidth
  const wide = tall ? 1.42 : 1.86
  cards.forEach((card, i) => {
    const o = i - r, a = Math.abs(o)
    const centre = i === mid && a < .5 && s > .5
    if (a < 4.6 && !card.fed && s > .3 && (moonMap || !drawn)) { card.fed = true; $('img', card).src = `${A}i-${rail[i].n}.webp` }   // 快轮到了才下载
    if (card.classList.contains('centre') !== centre) { card.classList.toggle('centre', centre); if (!centre) turn(card, false) }
    if (a > 1.95 || s < .5) { if (card.style.visibility !== 'hidden') card.style.visibility = 'hidden'; return }
    const x = shift + Math.sign(o) * (a < 1 ? a * wide : wide + (a - 1) * 1.6) * cw, tilt = (1 - clamp(a)) * (card.classList.contains('turned') ? .3 : 1), far = Math.min(a, 2)
    card.style.cssText = `visibility:visible;opacity:${clamp((1.95 - a) * 1.8).toFixed(3)};--dim:${(clamp(a) * .13).toFixed(3)};z-index:${20 - Math.round(a * 4)};transform:translate3d(${x.toFixed(1)}px,${(far * cw * .3).toFixed(1)}px,${((1 - clamp(a)) * pull * cw * .32 - far * cw * 1.9).toFixed(1)}px) rotateX(${(-py * 3 * tilt).toFixed(2)}deg) rotateY(${(px * 4 * tilt - clamp(o, -1.3, 1.3) * 22).toFixed(2)}deg)`
  })
  const off = Math.abs(mid - r)
  if (s > .8 && s < 8.5 && mid >= 0 && mid < cards.length) {
    if (off < .06 && pressed !== mid) press(mid)
    if (print && pressed === mid && art.classList.contains('on')) print.draw({reveal: Math.min(calm ? 1 : clamp((performance.now() - inked) / 1300), 1 - clamp((off - .1) / .34)), x: px, y: py})
  }
}
function dress(on) {                                                           // 只在站点变化时改的文字和状态
  const k = Math.round(s), inScene = s > .84 && s < 8.36
  for (const e of [tabs, $('.pill')]) e.classList.toggle('shown', inScene)
  tabs.inert = !inScene
  const dark = on && (night || (s > .13 && s < 8.55))
  body.classList.toggle('on-dark', dark)
  body.classList.toggle('on-page', !on)
  body.classList.toggle('past', !on || (s > .2 && s < 8.5))
  body.style.setProperty('--dusk', (on ? ramp(.1, .17, s) * (1 - ramp(8.3, 8.6, s)) : 0).toFixed(2))
  $('.scrim').style.opacity = ramp(.7, 1, s) * (1 - ramp(8.2, 8.6, s))
  scale.style.opacity = inScene ? (tall ? 1 - pull : 1) : 0
  if (k === shown) return
  shown = k
  if (k > deepest) { deepest = k; track('scene', k) }
  if (k > 0 && k < LAST) {
    $('b', scale).textContent = scenes[k - 1].name; $('span', scale).textContent = scenes[k - 1].size
    $('.pill span').textContent = `${scenes[k - 1].name} ${k} / 8`
    if (!drawn) $('.still').style.backgroundImage = `url(${A}${scenes[k - 1].key}-bg${tall ? '-s' : ''}.webp)`
  } else if (!drawn) $('.still').style.backgroundImage = 'none'
  $$('button', tabs).forEach((b, i) => { i === k - 1 ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current') })
}
function frame(stamp) {
  const dt = Math.min(.1, (stamp - last) / 1000)
  last = stamp
  const on = scrollY < stage.offsetTop + (total + 1) * unit() - 66   // 剩下的一条被页眉盖住了
  if (!on || document.hidden || body.classList.contains('writing')) { asleep = true; dress(on); return }
  requestAnimationFrame(frame)
  let [want, h] = where(position())
  const still = stamp - moved > 220
  if (calm || still) { want = Math.round(want); h = .5 }                       // 停手时总是停在一个完整的场景上，不停在半路
  const step = calm ? 1 : 1 - Math.exp(-dt * 7)
  s = Math.abs(want - s) < .0006 ? want : mix(s, want, step)
  hold = mix(hold, h, step)
  if (s % 1 > .02 && s % 1 < .98 && !grab) nudgeTo = 0
  nudge = Math.abs(nudgeTo - nudge) < .0006 ? nudgeTo : mix(nudge, nudgeTo, calm ? 1 : 1 - Math.exp(-dt * 9))
  const drift = !matchMedia('(hover:hover)').matches
  px = mix(px, calm ? 0 : drift ? Math.sin(stamp / 4300) * .7 : tx, 1 - Math.exp(-dt * 4))
  py = mix(py, calm ? 0 : drift ? Math.cos(stamp / 5200) * .5 : ty, 1 - Math.exp(-dt * 4))
  pull = mix(pull, $('.q.turned') ? 1 : 0, 1 - Math.exp(-dt * 5))
  if (!calm) spin += dt * .012
  for (let k = 1; k < LAST; k++) { const d = Math.abs(s - k); if (d < .36 || (s > k && d < .95)) tint[k] = calm ? 1 : Math.min(1, tint[k] + dt / 1.2); else if (d > .95) tint[k] = 0 }
  hero.style.cssText = s < .2 ? `opacity:${1 - ramp(.02, .15, s)};translate:0 ${(-s * 260).toFixed(1)}px` : 'visibility:hidden'
  const u = s - 8, e = ramp(.34, 1, u)
  if (u > .34) {
    const q = $('.q', last_), dx = (pin.clientWidth / 2 - q.offsetLeft - q.offsetWidth / 2) * (1 - e), dy = (pin.clientHeight / 2 - q.offsetTop - q.offsetHeight / 2) * (1 - e)
    last_.style.visibility = 'visible'
    last_.style.pointerEvents = u > .9 ? 'auto' : 'none'
    q.style.cssText = `opacity:${ramp(.34, .5, u)};transform:translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) scale(${mix(.02, 1, e * e).toFixed(4)}) rotate(${((1 - e) * -9).toFixed(2)}deg)`
    $('.side').style.opacity = ramp(.74, 1, u)
  } else last_.style.visibility = 'hidden'
  lay()
  dress(true)
  if (!drawn) return
  const busy = still === false || grab || Math.abs(tx - px) + Math.abs(ty - py) > .02 || s !== want || performance.now() - inked < 1500
  if (!busy && (calm ? tick++ % 30 : tick++ % 2)) return                       // 没人动的时候少画一半
  for (const k of s < .02 && !keen ? (stamp > 4000 ? [1] : []) : [Math.round(s), Math.floor(s) + 1, Math.floor(s)]) if (k > 0 && k < LAST && moonMap) need(k)
  for (const k of held.keys()) if (Math.abs(k - s) > 2.6) drop(k)
  paint(calm ? 0 : stamp / 1000)
  if (busy && dt > .03) { if (++slow > 24 && quality > .5) { quality = Math.max(.5, quality * .8); slow = 0 } } else slow = Math.max(0, slow - 1)   // 跟不上就降一点清晰度
}
export function wake() { if (asleep) { asleep = false; last = performance.now(); requestAnimationFrame(frame) } }
addEventListener('scroll', () => { moved = performance.now(); wake() }, {passive: true})
document.addEventListener('visibilitychange', wake)
addEventListener('resize', () => {
  const was = tall
  tall = innerWidth / innerHeight < .9
  measure()
  if (was !== tall && drawn) for (const k of [...held.keys()]) drop(k)
  wake()
})
const readTheme = () => { night = root.dataset.theme === 'dark'; ground = night ? [.0784, .0784, .0745] : [1, 1, 1]; wake() }
new MutationObserver(readTheme).observe(root, {attributeFilter: ['data-theme']})
readTheme()

/* ---------- 开始 ---------- */
// 首屏只要一张小图就够刻；真的往下走了，再换成大的，推近时才看得到环形山
const engrave = name => back.texture(`${A}${name}.webp`, true).then(t => { if (moonMap) back.gl.deleteTexture(moonMap.t); if (!moonMap) track('ready', performance.now()); moonMap = {t, born: moonMap?.born ?? performance.now()}; wake() })
if (drawn) engrave('moon-0').catch(e => console.error(e))
addEventListener('scroll', () => { if (keen) return; keen = true; if (drawn) engrave(tall ? 'moon-s' : 'moon').catch(() => {}) }, {passive: true})
export const setMotion = on => { calm = !on; root.classList.toggle('calm', calm); try { localStorage.setItem('challenge:motion', on ? 'on' : 'off') } catch {} wake() }
export const moving = () => !calm
root.classList.toggle('calm', calm)
measure(); document.fonts?.ready.then(measure)
requestAnimationFrame(t => { last = t; [s, hold] = where(position()); frame(t) })
