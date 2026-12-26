// 讲赛制的那座山：真的三维地形。没人到过的地方只有刻线；队伍走到哪里，哪里才变成真的雪山，走不通的路也留着。
// const p = await peak(kit, assets); p.draw({res, time, look, k})，k 是走到第几个镜头（小数），镜头表在 SHOTS 里
import {link} from './film-live.js'
import plan from './peak-routes.js'

const V = {
  sub: (a, b) => a.map((x, i) => x - b[i]), add: (a, b, k = 1) => a.map((x, i) => x + b[i] * k), dot: (a, b) => a.reduce((s, x, i) => s + x * b[i], 0),
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit: a => { const l = Math.hypot(...a) || 1; return a.map(x => x / l) }
}
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), smooth = x => { x = clamp(x); return x * x * (3 - 2 * x) }
const TALL = .66                                                                // 竖向比例，和 derive.py 里一样
const LIGHT = {dusk: [-.80, .27, .53], moon: [.50, .66, .56], dawn: [.86, .25, .44]}

// 镜头：k 从 0 到 8。at 是 art/mountain/aim.py 按「灯和山顶该落在哪」算出来的。eye 站在哪，at 看哪，lens 焦距（以画面高为 1），hour 傍晚/夜/清晨各几成，sea 云海高度，known 天亮后露出多少，ink 变回版画
const SHOTS = [
  {eye: [.62, .17, 2.10], at: [-.10, .26, 0], lens: 1.42, hour: [.92, .08, 0], sea: .050, known: 0, ink: 0},          // 四条赛道合成一座山
  {eye: [.50, .27, 1.46], at: [-.425, .106, 0], lens: 1.46, hour: [.35, .65, 0], sea: .046, known: 0, ink: 0},        // 山脚：同一个起点
  {eye: [.34, .40, 1.74], at: [-.264, .292, 0], lens: 1.42, hour: [.04, .96, 0], sea: .044, known: 0, ink: 0},        // 各走各的
  {eye: [.10, .42, 1.10], at: [-.282, .429, 0], lens: 1.34, hour: [0, 1, 0], sea: .044, known: 0, ink: 0},            // 推近：一步通过检验
  {eye: [.34, .46, 1.50], at: [-.287, .271, 0], lens: 1.42, hour: [0, 1, 0], sea: .044, known: 0, ink: 0},            // 走不通的两条
  {eye: [.08, .47, 1.56], at: [-.277, .351, 0], lens: 1.42, hour: [0, .97, .03], sea: .048, known: 0, ink: 0},        // 后来的队接着走
  {eye: [-.12, .50, 1.70], at: [-.198, .350, 0], lens: 1.44, hour: [0, .04, .96], sea: .056, known: 1, ink: 0},       // 天亮，两座峰
  {eye: [.10, 1.30, 3.90], at: [-.190, .735, 0], lens: 1.40, hour: [0, 0, 1], sea: .060, known: 1, ink: 0},           // 拉远：约十道赛题
  {eye: [.14, 1.62, 4.30], at: [-.053, .984, 0], lens: 1.34, hour: [0, 0, 1], sea: .060, known: 1, ink: 1}            // 变回版画
]
const lerp = (a, b, t) => typeof a === 'number' ? a + (b - a) * t : a.map((x, i) => x + (b[i] - x) * t)
const shot = k => { const i = Math.min(SHOTS.length - 2, Math.max(0, Math.floor(k))), t = smooth((clamp(k - i) - .30) / .70); return Object.fromEntries(Object.keys(SHOTS[0]).map(x => [x, lerp(SHOTS[i][x], SHOTS[i + 1][x], t)])) }   // 每个镜头先停一会儿，再走向下一个
const TEAM = {a: [1, .66, .30], b: [.62, .80, 1], c: [.62, 1, .80], d: [1, .52, .44], e: [.86, .74, 1], f: [1, .86, .62]}

const AIR = `
uniform vec3 eye, dusk, moon, dawn, leaf, pen; uniform vec4 hour; uniform float time, ink;  // hour：傍晚、夜、清晨各占几成，w 是云海的高度
float h1(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<6;i++){ s+=a*n2(p); p=mat2(1.6,1.2,-1.2,1.6)*p+3.1; a*=.5; } return s; }
vec3 film(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
vec3 sky(vec3 d){
  float y=max(d.y,0.); vec3 l=normalize(vec3(-.80,0.,-.60)), m=normalize(vec3(.66,0.,-.75));
  float w=pow(max(dot(normalize(vec3(d.x,0.,d.z)),normalize(vec3(l.x,0.,l.z))),0.),2.), e=pow(max(dot(normalize(vec3(d.x,0.,d.z)),normalize(vec3(m.x,0.,m.z))),0.),2.);
  vec3 a=mix(mix(vec3(.34,.20,.27),vec3(1.35,.56,.20),w),vec3(.045,.075,.17),1.-exp(-y*4.6));
  vec3 b=mix(vec3(.055,.086,.155),vec3(.0070,.0135,.036),1.-exp(-y*3.2));
  vec3 c=mix(mix(vec3(.62,.44,.46),vec3(1.95,.98,.46),e),vec3(.15,.27,.50),1.-exp(-y*3.9));
  return a*hour.x+b*hour.y+c*hour.z;
}
vec3 haze(vec3 d){ return sky(normalize(vec3(d.x,max(d.y,.0)+.02,d.z)))*1.05; }
`
export async function peak({gl, program}, folder) {
  const bitmap = async f => { const r = await fetch(folder + f); if (!r.ok) throw Error(f); return createImageBitmap(await r.blob(), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'}) }
  const picture = async (f, sharp) => {
    const b = await bitmap(f), t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b)
    if (!sharp) gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, sharp ? gl.NEAREST : gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, sharp ? gl.NEAREST : gl.LINEAR)
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
    return [t, b]
  }
  const [[N], [S], [A], [T], [, hb]] = await Promise.all([picture('l2-peak-n.jpg'), picture('l2-peak-s.jpg'), picture('l2-peak-a.jpg'), picture('l2-peak-t.png'), picture('l2-peak-h.png', true)])
  const n = hb.width, c2 = new OffscreenCanvas(n, n).getContext('2d', {willReadFrequently: true})
  c2.drawImage(hb, 0, 0)
  const px = c2.getImageData(0, 0, n, n).data, H = new Float32Array(n * n)
  for (let i = 0; i < n * n; i++) H[i] = (px[i * 4] * 256 + px[i * 4 + 1]) / 65535 * TALL
  const height = (x, z) => { const u = clamp((x + 1) / 2 * n - .5, 0, n - 1.01), v = clamp((z + 1) / 2 * n - .5, 0, n - 1.01), i = u | 0, j = v | 0, f = u - i, g = v - j, k = j * n + i; return (H[k] * (1 - f) + H[k + 1] * f) * (1 - g) + (H[k + n] * (1 - f) + H[k + n + 1] * f) * g }
  // 网格：近处一套细的，远处的山用一套粗的；云海以下的格子不画
  const mesh = step => {
    const m = Math.floor((n - 1) / step) + 1, at = [], index = []
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const a = i * step, b = j * step; at.push((a + .5) / n * 2 - 1, H[b * n + a], (b + .5) / n * 2 - 1) }
    for (let j = 0; j < m - 1; j++) for (let i = 0; i < m - 1; i++) { const a = j * m + i, top = Math.max(at[a * 3 + 1], at[a * 3 + 4], at[(a + m) * 3 + 1], at[(a + m) * 3 + 4]); if (top > .012) (i + j) & 1 ? index.push(a, a + m, a + 1, a + 1, a + m, a + m + 1) : index.push(a, a + m, a + m + 1, a, a + m + 1, a + 1) }
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(at), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(index), gl.STATIC_DRAW)
    gl.bindVertexArray(null)
    return {vao, count: index.length}
  }
  const near = mesh(1), rough = mesh(4)
  const puff = gl.createTexture(), kept = gl.getParameter(gl.FRAMEBUFFER_BINDING), once = gl.createFramebuffer()
  gl.bindTexture(gl.TEXTURE_2D, puff); gl.texStorage2D(gl.TEXTURE_2D, 10, gl.RGBA8, 512, 512)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.bindFramebuffer(gl.FRAMEBUFFER, once); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, puff, 0)
  gl.viewport(0, 0, 512, 512); gl.disable(gl.BLEND)
  program(`#version 300 es
precision highp float; in vec2 v; out vec4 o;
float h1(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float wrap(vec2 p, float n){ vec2 i=floor(p), f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.); vec2 a=mod(i,n), b=mod(i+1.,n); return mix(mix(h1(a),h1(vec2(b.x,a.y)),f.x),mix(h1(vec2(a.x,b.y)),h1(b),f.x),f.y); }
float puffs(vec2 p){ float s=0., a=.5, n=4., t=0.; for(int i=0;i<7;i++){ float x=1.-abs(2.*wrap(p*n+float(i)*1.7*0.,n)-1.); s+=a*(i<2?1.-x*.75:x*x); t+=a; a*=.52; n*=2.; } return s/t; }
void main(){ vec2 e=vec2(1./512.,0); float q=puffs(v); o=vec4(smoothstep(.18,.78,q),.5+(puffs(v+e)-puffs(v-e))*3.,.5+(puffs(v+e.yx)-puffs(v-e.yx))*3.,1.); }`)({})
  gl.bindTexture(gl.TEXTURE_2D, puff); gl.generateMipmap(gl.TEXTURE_2D)
  gl.bindFramebuffer(gl.FRAMEBUFFER, kept); gl.deleteFramebuffer(once); gl.enable(gl.BLEND)
  const back = program(`#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D puff; uniform vec2 res; uniform vec3 right, up, fore; uniform float lens;` + AIR + `
void main(){
  vec2 s=vec2((v.x-.5)*res.x/res.y,.5-v.y); vec3 d=normalize(fore*lens+right*s.x+up*s.y), c=sky(d);
  if(d.y>0.){                                                                   // 星星和月亮
    vec2 g=vec2(atan(d.x,-d.z),asin(d.y))*130., id=floor(g); float h=h1(id+3.), st=step(.80,h)*smoothstep(.20,.0,length(fract(g)-.5-(vec2(h1(id+9.),h1(id+5.))-.5)*.6))*pow(h1(id+1.),5.)*2.2;
    c+=st*vec3(.8,.88,1.)*(hour.y+.25*hour.x)*smoothstep(.02,.25,d.y)*(.8+.2*sin(time*2.+h*90.));
    vec3 m=normalize(vec3(.62,.44,-.60)); float a=acos(clamp(dot(d,m),-1.,1.)); c+=hour.y*(vec3(.95,.97,1.)*(smoothstep(.0125,.0115,a)*(1.6-.5*fbm(d.xy*150.))+.16*exp(-a*17.)+.05*exp(-a*4.)));
  }
  const float DEEP=.075; float t=(hour.w+DEEP*.5-eye.y)/d.y;
  if(t>0.&&d.y<0.){                                                             // 云海
    vec2 drift=vec2(time*.0022,time*.0009); float st=DEEP/-d.y/30., lod=clamp(log2(t*.9)+max(0.,-.5*log2(-d.y*3.)),0.,6.), low=hour.w-DEEP*.5; st=min(st,.12); vec3 p=eye+d*(t+st*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))); float q=0.;
    #define PUFF(x) (textureLod(puff,(x).xz*.42+drift,lod).r*.72+textureLod(puff,(x).xz*1.31-drift*1.7,lod).r*.28)
    if(t<14.) for(int i=0;i<30;i++){ q=PUFF(p); if(p.y<low+DEEP*q){ vec3 a=p-d*st, b=p; for(int j=0;j<5;j++){ vec3 m=.5*(a+b); float x=PUFF(m); if(m.y<low+DEEP*x){ b=m; q=x; } else a=m; } p=b; break; } p+=d*st; }   // 碰到以后再对半找五次，云面才不留梳齿
    vec2 g=(textureLod(puff,p.xz*.42+drift,lod).gb-.5)*1.1+(textureLod(puff,p.xz*1.31-drift*1.7,lod).gb-.5)*.6; vec3 n=normalize(vec3(-g.x,.55,-g.y)); t=length(p-eye);
    vec3 cloud=(sky(vec3(0,1,0))*1.7+haze(d)*.60)*(.34+.80*q)+max(dot(n,normalize(dusk)),0.)*vec3(1.5,.62,.26)*hour.x*(.3+q)+max(dot(n,normalize(moon)),0.)*vec3(.17,.23,.36)*hour.y*(.35+q)+max(dot(n,normalize(dawn)),0.)*vec3(1.7,.92,.52)*hour.z*(.3+q);
    c=mix(cloud,haze(d),1.-exp(-t*t*.030));
  }
  o=vec4(mix(film(c),leaf,ink),1.);
}`)
  const land = link(gl, `#version 300 es
precision highp float; in vec3 p; uniform mat4 view; uniform vec4 put; out vec3 w; out vec2 t; void main(){ t=p.xz*.5+.5; float c=cos(put.w), s=sin(put.w); w=vec3(mat2(c,-s,s,c)*p.xz*put.z,p.y*put.z).xzy+vec3(put.x,0.,put.y); gl_Position=view*vec4(w,1.); }`,
    `#version 300 es
precision highp float; in vec3 w; in vec2 t; out vec4 o; uniform sampler2D N, S, A, when; uniform float now, known, unit; uniform vec4 put; uniform vec4 lamp[8]; uniform vec3 tint[8]; uniform float far;` + AIR + `
float line(float d, float h, float a){ return clamp((min(d+.5*a,h)-max(d-.5*a,-h))/a,0.,1.); }
void main(){
  vec3 q=texture(N,t).rgb, sh=texture(S,t).rgb, a=texture(A,t).rgb; vec2 g=q.rg*2.-1.; vec3 n=normalize(vec3(g.x,sqrt(max(.02,1.-dot(g,g))),g.y)); float c0=cos(put.w), s0=sin(put.w); n.xz=mat2(c0,-s0,s0,c0)*n.xz;
  float d=length(w-eye), near=smoothstep(1.7,.35,d); vec2 T=t*2048.;
  float grain=n2(T*.9)*.5+n2(T*2.3)*.3+n2(T*5.1)*.2; n=normalize(n+near*(vec3(n2(T*1.7)-.5,0.,n2(T*1.7+40.)-.5)*.55)*(1.-q.b*.75));
  float snow=smoothstep(.16,.48,q.b+(grain-.5)*.42*(.4+near));
  vec3 rock=mix(vec3(.052,.055,.064),vec3(.150,.148,.150),a.g*.8+grain*.35), white=vec3(.80,.85,.92)*(.93+.10*grain), al=mix(rock,white,snow);
  float D=max(dot(n,normalize(dusk)),0.)*sh.r*hour.x, M=max(dot(n,normalize(moon)),0.)*sh.g*hour.y, E=max(dot(n,normalize(dawn)),0.)*sh.b*hour.z;
  vec3 amb=(sky(vec3(0,1,0))*1.25+sky(normalize(vec3(n.x,.25,n.z)))*.55)*a.r*a.r;
  vec3 c=al*(D*vec3(2.7,1.36,.70)+M*vec3(.36,.47,.72)*1.25+E*vec3(3.0,2.12,1.52)+amb*vec3(1.,1.04,1.14)*(1.35+.55*hour.y));
  c+=snow*pow(max(dot(reflect(normalize(w-eye),n),normalize(dusk*hour.x+moon*hour.y+dawn*hour.z)),0.),24.)*(vec3(1.,.6,.3)*hour.x*sh.r+vec3(.3,.4,.6)*hour.y*sh.g*.5+vec3(1.,.7,.4)*hour.z*sh.b)*.5;
  if(far<.5) for(int i=0;i<8;i++){ vec3 l=lamp[i].xyz-w; float r2=dot(l,l); c+=al*tint[i]*lamp[i].w*max(.25,dot(n,normalize(l+vec3(0,.004,0))))*.00020/(r2+.00016)*exp(-r2*260.); }
  vec3 v=normalize(w-eye); float sea=hour.w, rise=smoothstep(sea+.070,sea-.004,w.y+(fbm(w.xz*7.+time*.012)-.5)*.085), fog=1.-exp(-d*d*.055*exp(-max(w.y-sea,0.)*2.2));
  float lum=dot(film(c*1.25),vec3(.3,.59,.11));
  c=mix(c,haze(v),clamp(fog,0.,.97));
  vec3 photo=film(c); float real=1.;
  if(known<.999){                                                               // 没人到过的地方只有刻线，越亮线越粗；灯照到了，或者天亮了，才露出真的山
    float tt=texture(when,t).r*8.16, reach=far>.5?-9.:now-tt+(grain-.5)*.10, lit=smoothstep(.0,.12,reach), top=w.y/put.z/.66, sun=smoothstep(-.10,.10,known*1.35-.12-(1.-top)+(grain-.5)*.1); real=max(lit,sun);
    float day=clamp(.07+.95*max(dot(n,normalize(vec3(-.55,.60,.58))),0.)*(.30+.70*a.r)+.12*snow,0.,1.), Y=w.y/put.z*24., L=log2(1./max(fwidth(Y)*6.4*unit,1e-5)), oct=floor(L), y=Y*exp2(oct), f=max(fwidth(Y)*exp2(oct),1e-4), wide=clamp(day*.36,0.,.42), m=line(abs(fract(y)-.5),wide*(1.-.42*fract(L)),f); m=max(m,line(abs(fract(y*2.)-.5),wide*fract(L)*.9,f*2.)*step(.08,fract(L)));
    vec3 cutc=mix(mix(vec3(.016,.019,.030),vec3(.060,.045,.055),hour.x),mix(vec3(.46,.53,.68),vec3(.86,.66,.56),hour.x),m)*mix(1.,.42,clamp(fog*1.2,0.,1.)); cutc=mix(cutc,film(haze(v))*.8,clamp(fog*.55,0.,.8));
    photo=mix(cutc,photo,real)+vec3(1.,.62,.28)*exp(-pow((reach-.05)/.045,2.))*step(far,.5)*.16*(1.-sun);
  }
  if(ink>0.){                                                                   // 收尾：同一座山刻成等高线，线的粗细就是明暗
    float day=clamp(.16+.95*max(dot(n,normalize(vec3(-.55,.62,.55))),0.)*(.35+.65*a.r)+.10*snow,0.,1.), k=pow(leaf.r>.5?1.-day:day,1.25), y=w.y/put.z*150., f=fwidth(y), m=line(abs(fract(y)-.5),clamp(k*.62+.03,0.,.5),max(f,1e-4)); m=mix(m,k,smoothstep(.45,.9,f));
    float five=line(abs(fract(y/5.)-.5),.045,max(f/5.,1e-4))*(1.-smoothstep(.25,.6,f)); vec3 plate=mix(leaf,pen,max(m,five*.8)*smoothstep(sea-.03,sea+.05,w.y));
    photo=mix(photo,plate,ink);
  }
  float keep=mix(1.-rise,1.,ink); if(keep<.004) discard; o=vec4(photo*keep,keep);
}`, ['p'])
  const rope = link(gl, `#version 300 es
precision highp float; in vec3 p; in vec3 q; in vec2 e; uniform mat4 view; uniform vec2 res; uniform float lens, unit; out vec2 k; void main(){ vec4 a=view*vec4(p,1.), b=view*vec4(p+q*.004,1.); vec2 d=normalize((b.xy/b.w-a.xy/a.w)*res+1e-5); float w=clamp(.0062*lens*res.y/a.w/unit,2.6,9.)*unit; a.xy+=vec2(-d.y,d.x)*e.x*w/res*a.w; a.z-=.0035; gl_Position=a; k=e; }`,
    `#version 300 es
precision highp float; in vec2 k; out vec4 o; uniform vec3 tint; uniform float head, dim, day; void main(){ if(k.y>head) discard; float s=abs(k.x), core=1.-smoothstep(.30,.52,s), rim=1.-smoothstep(.72,1.,s), hot=exp(-(head-k.y)*16.)*dim; vec3 c=mix(vec3(.42,.46,.54),tint,dim)*mix(.75,1.15,dim)*(1.+hot*1.6); o=vec4(mix(vec3(.02),c,core)*rim,rim*mix(.55,.92,max(core,dim*.6))); }`, ['p', 'q', 'e'])
  const teams = plan.routes.map(r => {
    const m = r.p.length / 2, at = Array.from({length: m}, (_, i) => { const x = r.p[i * 2], z = r.p[i * 2 + 1]; return [x, height(x, z) + .0035, z] }), row = []
    at.forEach((a, i) => { const d = V.unit(V.sub(at[Math.min(m - 1, i + 1)], at[Math.max(0, i - 1)])); for (const side of [-1, 1]) row.push(...a, ...d, side, r.f[i]) })
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(row), gl.STATIC_DRAW)
    for (const [i, c, o] of [[0, 3, 0], [1, 3, 12], [2, 2, 24]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, c, gl.FLOAT, false, 32, o) }
    gl.bindVertexArray(null)
    const where = s => { let i = 1; while (i < m - 1 && r.f[i] < s) i++; const t = clamp((s - r.f[i - 1]) / Math.max(1e-5, r.f[i] - r.f[i - 1])); return at[i - 1].map((x, j) => x + (at[i][j] - x) * t) }
    return {...r, at, where, vao, count: m * 2, tint: TEAM[r.id]}
  })
  const spark = link(gl, `#version 300 es
precision highp float; in vec4 p; in vec4 c; uniform mat4 view; uniform vec2 res; uniform float lens; out vec4 k; void main(){ gl_Position=view*vec4(p.xyz,1.); gl_PointSize=clamp(p.w*lens*res.y/gl_Position.w,1.2,900.); k=c; }`,
    `#version 300 es
precision highp float; in vec4 k; out vec4 o; void main(){ float r=length(gl_PointCoord*2.-1.); if(r>1.) discard; vec2 q=gl_PointCoord*2.-1.; if(k.a<0.){ float a=smoothstep(1.,.93,r)*smoothstep(.80,.88,r)*-k.a; o=vec4(k.rgb*a,a*.4); return; } bool lamp=k.a>1.; float s=lamp?k.a-1.:k.a, a=lamp?exp(-r*r*16.)*.42+exp(-r*r*260.)*1.6+exp(-abs(q.x)*46.)*exp(-abs(q.y)*3.4)*.55:exp(-r*r*5.)*.34+exp(-r*r*42.)*1.1; a*=smoothstep(1.,.8,r)*s; o=vec4(mix(k.rgb,vec3(1.,.97,.90),smoothstep(.35,1.4,a))*a,0.); }`, ['p', 'c'])
  const dots = gl.createVertexArray(), dotData = gl.createBuffer(), many = 6000, buffer = new Float32Array(many * 8)
  gl.bindVertexArray(dots); gl.bindBuffer(gl.ARRAY_BUFFER, dotData); gl.bufferData(gl.ARRAY_BUFFER, buffer.byteLength, gl.DYNAMIC_DRAW)
  for (const [i, o] of [[0, 0], [1, 16]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, o) }
  gl.bindVertexArray(null)
  const range = [[0, 0, 1, 0], [-2.25, -.9, .92, 1.9], [2.35, -.7, .98, -1.3], [-1.05, -2.35, .86, 2.9], [1.35, -2.5, 1.02, .8], [-3.5, -2.6, 1.1, -.6], [3.75, -2.35, .96, 2.2], [.1, -4.0, 1.18, 1.5], [-2.1, -4.5, 1.05, -2.2], [2.75, -4.7, 1.12, .3]]   // 其余九座山：同一片地形换个方向和大小，远在雾里
  return {height, draw({res, time, look = [0, 0], k = 0, unit = 1, leaf = [1, 1, 1], pen = [.122, .114, .102], free}) {
    const tall = res[0] / res[1] < .9, c = free ?? shot(k), now = free?.now ?? k, sway = [Math.sin(time * .11) * .012, Math.sin(time * .083 + 1) * .006]
    let {eye, at, lens, hour, sea, known = 1, ink = 0} = c
    if (tall) { at = [at[0] * .4 + .05, at[1] - .13 * (1 - ink), at[2]]; lens *= .72 }     // 竖屏：山居中、靠上，下面留给字
    eye = [eye[0] + look[0] * .035 + sway[0], eye[1] - look[1] * .018 + sway[1], eye[2]]
    const lamps = [], sparks = [], glow = (p, size, rgb, a) => sparks.push([p[0], p[1] + .004, p[2], size, ...rgb, a]), warm = [1, .72, .38], light = smooth((now - .55) / .35) * (1 - ink), sunny = 1 - known * .55
    const lamp = (p, t, rgb = warm) => {                                         // 一盏灯：圆环先收拢，灯亮，然后一直亮着
      const x = now - t
      if (x > -.35 && x < .30) glow([p[0], p[1] + .004, p[2]], .13 - .085 * smooth((x + .35) / .35), [1, .95, .82], -smooth((x + .35) / .12) * (1 - smooth((x - .08) / .22)))
      if (x > -.02) { const f = 1 + 1.5 * Math.exp(-Math.max(0, x) * 9); glow([p[0], p[1] + .012, p[2]], .135 * (1 + (f - 1) * .5), rgb, 1 + clamp((x + .02) / .05) * f * sunny * (.94 + .06 * Math.sin(time * 2.3 + p[0] * 40)) * (1 - ink)); lamps.push({p: [p[0], p[1] + .02, p[2]], a: 1.5 * f * sunny, c: rgb}) }
    }
    const camp = [plan.base[0], height(...plan.base), plan.base[1]]
    if (light > 0) { glow([camp[0], camp[1] + .010, camp[2]], .14, warm, 1 + light * sunny * 1.1); lamps.push({p: [camp[0], camp[1] + .025, camp[2]], a: 2.6 * light * sunny, c: warm}) }
    teams.forEach((r, i) => {                                                    // 每队三点灯，出发前先从四面聚到起点
      if (r.id !== 'c') { const come = smooth((now - .62 - i * .05) / .55), a = i * 1.35 + .4, far = (1 - come) * .16 + .014; if (come > 0 && now < r.from) for (let j = 0; j < 3; j++) { const x = camp[0] + Math.cos(a) * (far + j * .006), z = camp[2] + Math.sin(a) * (far * .55 + j * .004); glow([x, height(x, z) + .003, z], .011, r.tint, come * (1 - ink)) } }
      const s = clamp((now - r.from) / (r.to - r.from))
      if (now <= r.from) return
      const stuck = r.end === 'out' ? smooth((now - r.to) / .30) : 0
      for (let j = 0; j < 3; j++) { const q = r.where(Math.max(0, s - j * .014)); if (s < 1 || r.end === 'out') glow([q[0], q[1] + .003, q[2]], .0125, r.tint, (1 - stuck) * (1 - .22 * j)) }
      if (s < 1) lamps.push({p: V.add(r.where(s), [0, .018, 0]), a: .75, c: r.tint})
      for (const [x, z, t] of r.lamps) lamp([x, height(x, z), z], t, r.tint)
      if (r.end !== 'out') lamp(r.at.at(-1), r.to, r.end === 'top' ? [1, .86, .56] : r.tint)
      else if (stuck > 0) glow(r.at.at(-1), .026, [.70, .74, .82], -stuck * .75 * (1 - ink))
    })
    const fore = V.unit(V.sub(at, eye)), side = V.unit(V.cross(fore, [0, 1, 0])), up = V.cross(side, fore), a = res[0] / res[1], zn = .01, zf = 16
    const f = 2 * lens, view = [side[0] * f / a, up[0] * f, 0, fore[0], side[1] * f / a, up[1] * f, 0, fore[1], side[2] * f / a, up[2] * f, 0, fore[2], -V.dot(side, eye) * f / a, -V.dot(up, eye) * f, 0, -V.dot(fore, eye)]
    const q = (zf + zn) / (zf - zn), r = -2 * zf * zn / (zf - zn)
    for (const i of [0, 1, 2]) view[i * 4 + 2] = fore[i] * q
    view[14] = -V.dot(fore, eye) * q + r
    const air = {eye, ...LIGHT, hour: [...hour, sea], time, ink, now, known, unit, leaf, pen}
    gl.disable(gl.DEPTH_TEST)
    back({...air, puff, res, right: side, up, fore, lens})
    gl.enable(gl.DEPTH_TEST); gl.clear(gl.DEPTH_BUFFER_BIT)
    for (const [i, t] of [[0, N], [1, S], [2, A], [3, T]]) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t) }
    const pool = new Float32Array(32), tint = new Float32Array(24)
    lamps.slice(-8).forEach((l, i) => { pool.set([...l.p, l.a], i * 4); tint.set(l.c, i * 3) })
    for (const [i, put] of [...range.entries()].reverse()) { land.use({...air, view, put, far: i ? 1 : 0, lamp: pool, tint}, {N: 0, S: 1, A: 2, when: 3}); const m = i ? rough : near; gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0) }
    gl.depthMask(false)
    for (const r of teams) if (now > r.from && ink < .98) { rope.use({view, res, lens, unit, head: clamp((now - r.from) / (r.to - r.from)), tint: r.tint, dim: (r.end === 'out' ? 1 - .92 * smooth((now - r.to) / .30) : 1) * (1 - ink), day: known}); gl.bindVertexArray(r.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, r.count) }
    gl.blendFunc(gl.ONE, gl.ONE)
    const count = Math.min(many, sparks.length)
    for (let i = 0; i < count; i++) buffer.set(sparks[i], i * 8)
    gl.bindVertexArray(dots); gl.bindBuffer(gl.ARRAY_BUFFER, dotData); gl.bufferSubData(gl.ARRAY_BUFFER, 0, buffer, 0, count * 8)
    spark.use({view, res, lens}); gl.drawArrays(gl.POINTS, 0, count)
    gl.bindVertexArray(null); gl.depthMask(true); gl.disable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  }}
}
