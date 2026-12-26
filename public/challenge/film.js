// 胶片：十六个场景、四格屏风和四种换场，都画在一张画布上。
// const f = film(canvas, './assets/'); await f.load('glass')
// f.draw({panels: [{key, u, w}], next: {key, u}, kind: 1..4, t: 0..1, etch: [..], time, look})
// 八个场景是剧照加深度图（这个文件里），八个现场计算（film-live.js），讲赛制的山在 film-peak.js。没有 WebGL2 时返回 null。
import {surface, HEAD} from './depth.js'
import * as live from './film-live.js'
import {peak} from './film-peak.js'

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const NOISE = `
float h1(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*n2(p); p=mat2(1.6,1.2,-1.2,1.6)*p+3.1; a*=.5; } return s; }
float lum(vec3 c){ return dot(c,vec3(.3,.59,.11)); }
`
/* ---------- 剧照场景：按深度错开，滚动时镜头往里走，再各加一样会动的东西 ---------- */
const PIC = HEAD + NOISE + `
uniform sampler2D pic, dep; uniform vec2 res, look, foc, aim, pan; uniform vec3 push, box; uniform float time, u;
const float ASP=1672./941., PI=3.14159265;
vec3 P(vec2 p){ return texture(pic,p).rgb; }
float D(vec2 p){ return texture(dep,p).r; }
vec3 run(vec2 p, vec2 f, float s){ float a=fract(time*s), b=fract(time*s+.5); return mix(P(p-f*(a-.5)),P(p-f*(b-.5)),abs(2.*a-1.)); }   // 照片顺着 f 流动，两拍轮换，看不出接缝
`
const LAST = `
void main(){
  float a=res.x/res.y; vec2 s=(a>ASP?vec2(1.,ASP/a):vec2(a/ASP,1.))*.945, q=clamp(foc,.5*s+.027,1.-.5*s-.027)+(v-.5)*s, p=q, shift=look*vec2(-.010,.007)+pan*(u-.5); float d=0., z=mix(push.x,push.y,u);
  if(box.x<0.){ p=aim+(q-aim)/(1.+z*.6)-shift*.3; d=D(p); }                                                            // 只推近，不错开：塔筒、天线这样的直线才不会弯
  else if(box.x>0.){ vec2 k=abs(q-aim)/box.xy; d=pow(pow(k.x,9.)+pow(k.y,9.),1./9.); float e=mix(d,1.,box.z); p=aim+(q-aim)/(1.+z*e)-shift*(e-push.z); }   // 笔直的走廊：四面墙各是一个平面，推进时直线仍是直线。box.z 越大越接近整张推近
  else for(int i=0;i<4;i++){ d=D(p); p=aim+(q-aim)/(1.+z*(.25+.75*d))-shift*(d-push.z); }
  o=vec4(shade(p,q,d),1.);
}`
const still = {
  // 玻璃：板面用灭点换成直角坐标，刀先横着走，再在每一条里竖着走；切开的几块倒影略微错开
  glass: {foc: [.62, .5], aim: [.715, .46], push: [0, .17, .3], pan: [.03, 0], box: [.72, .56, .62], body: `
vec3 shade(vec2 p, vec2 q, float d){
  float t=p.y-.462, cutline=0.; vec2 off=vec2(0), g=vec2((p.x-.715)/max(t,.004),1./max(t,.004)), e=fwidth(g); vec3 add=vec3(0);
  if(t>.012&&p.y<.836){
    float go=clamp((u-.10)/.62,0.,1.)*9.;
    float zs[6]=float[6](2.3,3.35,4.7,6.9,10.2,17.); float row=-1., top=0., bot=0.;
    for(int i=0;i<5;i++) if(g.y>=zs[i]&&g.y<zs[i+1]){ row=float(i); bot=zs[i]; top=zs[i+1]; }
    for(int i=1;i<5;i++){ float k=clamp(go-float(i)*1.1+.6,0.,1.), at=mix(-9.,5.2,k), w=line(g.y-zs[i],e.y*.8,e.y)*step(g.x,at); cutline=max(cutline,w); float spark=exp(-length(vec2((g.x-at)*t,(g.y-zs[i])*t*t))*150.)*step(.001,k)*step(k,.999); add+=vec3(.75,1.,.95)*spark*1.6; }
    if(row>=0.){
      float x=-8.8, id=row*17.; for(int i=0;i<9;i++){ float n=x+1.1+2.6*hash(row*7.3+float(i)*1.9); if(g.x>=n) id+=1.; x=n;
        float k=clamp(go-row*1.1-1.4-float(i)*.32,0.,1.), at=mix(bot,top,k), w=line(g.x-n,e.x*.9,e.x)*step(g.y,at); cutline=max(cutline,w); add+=vec3(.75,1.,.95)*exp(-length(vec2((g.x-n)*t,(g.y-at)*t*t))*170.)*step(.001,k)*step(k,.999)*1.2; }
      float done=clamp(go-row*1.1-2.,0.,1.); off=(vec2(hash(id*2.1),hash(id*3.7))-.5)*vec2(.020,.012)*done*smoothstep(.0,.1,t);
    }
  }
  vec3 c=P(p+off); float sheet=smoothstep(.012,.05,t)*step(p.y,.832);
  c+=sheet*vec3(.75,.95,1.)*.10*smoothstep(.10,.0,abs(fract((p.x-.715)/max(t,.02)*.16+time*.035)-.5)-.02);
  c=mix(c,vec3(.88,1.,.98),cutline*.86)+add;
  float dust=0.; for(float i=1.;i<3.;i++){ vec2 r=q*vec2(ASP,1.)*(9.+i*7.)+vec2(time*.05*i,time*.03); vec2 id=floor(r); dust+=smoothstep(.09,.0,length(fract(r)-.5-(vec2(h1(id),h1(id+7.))-.5)*.7))*step(.72,h1(id+i*3.)); }
  return c+dust*vec3(.5,.45,.35)*.22*smoothstep(.55,.2,q.y);
}`},
  // 城市：车灯顺着马路走，方向是从照片里量出来的
  city: {foc: [.69, .5], aim: [.70, .30], push: [0, .34, .25], pan: [-.03, 0], more: ['flo', 'l2-city-f.png'], body: `
uniform sampler2D flo;
vec3 shade(vec2 p, vec2 q, float d){
  vec4 f=texture(flo,p); vec2 g=(f.rg*2.-1.)*vec2(1./ASP,1.); float near=.35+1.1*p.y; vec3 c=mix(P(p),run(p,g*.030*near,.62),f.b*.85);
  float a=fract(time*.42), b=fract(time*.42+.5), w=abs(2.*a-1.), k=430./near; vec2 s=vec2(ASP,1.)*k;
  float n=mix(pow(n2((p-g*.085*near*(a-.5))*s),7.),pow(n2((p-g*.085*near*(b-.5))*s+31.),7.),w); c+=f.b*n*mix(vec3(1.,.93,.78),vec3(1.,.30,.16),step(.55,n2(p*26.)))*3.2;
  float win=smoothstep(.30,.62,c.r-c.b*.8)*(1.-f.b); vec2 id=floor(p*vec2(ASP,1.)*150.); c*=1.-.62*win*smoothstep(.72,.78,n2(vec2(h1(id)*90.,time*.10+h1(id+3.)*9.)));
  return c*(1.+.05*sin(time*.4));
}`},
  // 风场：两台近处的风机去掉了叶片，转子由代码画；雾往下风口走
  wind: {foc: [.70, .5], aim: [.62, .455], push: [0, .22, .2], pan: [-.045, 0], box: [-1, 0, 0], body: `
vec4 rotor(vec2 p, vec2 hub, float k, float a, float fw){
  vec2 e=(p-hub)*vec2(960.,540.)/k, w=inverse(mat2(55.,-161.7,-118.4,-54.8))*e; float r=length(w), px=fw*540./k/150.; if(r>1.05) return vec4(0);
  float t=mod(atan(w.y,w.x)-a+PI/3.,2.*PI/3.)-PI/3., l=r*cos(t), s=r*sin(t), ch=mix(.016,.050,smoothstep(.02,.20,l))*mix(1.,.20,smoothstep(.18,1.,l)), m=smoothstep(-ch*.32-px,-ch*.32+px,s)*(1.-smoothstep(ch*.68-px,ch*.68+px,s))*smoothstep(1.,1.-px*1.5,l)*step(0.,l);
  float shade1=smoothstep(ch*.1,ch*.68,s); vec3 c=mix(vec3(.93,.90,.86),vec3(.52,.57,.64),shade1)*(.80+.22*sin(floor((atan(w.y,w.x)-a+PI/3.)/(2.*PI/3.))*2.1+a)); float cap=1.-smoothstep(.060-px,.060+px,length(e/150.)); c=mix(c,vec3(.86,.84,.82)-.35*clamp(e.x/20.,-.4,1.),cap); return vec4(c,max(m,cap));
}
vec3 shade(vec2 p, vec2 q, float d){
  float fw=fwidth(q.y), sea=smoothstep(.455,.52,p.y), firm=1.-smoothstep(.80,.92,max(D(p),max(D(p+vec2(.006,0.)),D(p-vec2(.006,0.))))); vec2 w=p; w.x+=firm*smoothstep(.52,.74,p.y)*(n2(vec2(p.x*70.,p.y*160.-time*.9))-.5)*.0032*(p.y-.4)*2.; vec3 c=P(w);
  float fog=smoothstep(.34,.58,lum(c))*smoothstep(.16,.30,p.x)*smoothstep(.45,.50,p.y); vec2 dir=vec2(.030,.0055)*(.5+p.y); vec3 f=run(p,dir,.16); fog=max(fog,smoothstep(.34,.58,lum(f))*smoothstep(.16,.30,p.x)*smoothstep(.45,.50,p.y)); c=mix(c,f,fog*firm);                    // firm：近处的塔筒不跟着水波和雾动
  c+=sea*vec3(1.,.66,.34)*pow(n2(vec2(p.x*120.,(p.y-.44)*420.)+vec2(0.,time*1.6)),9.)*smoothstep(.34,.02,p.x)*2.4;
  float a=time*.62+u*5.; vec4 far=rotor(p,vec2(.4045,.4665),.335,a+1.1,fw); c=mix(c,far.rgb*.80+vec3(.04,.05,.07),far.a*.96); vec4 r=rotor(p,vec2(.7455,.5045),1.,a,fw); c=mix(c,r.rgb,r.a); return c;
}`},
  // 天气：探空气球从人手里升上去，雪贴着地面走
  weather: {foc: [.20, .5], aim: [.17, .74], push: [0, .16, .2], pan: [-.05, .02], body: `
vec3 shade(vec2 p, vec2 q, float d){
  float fw=fwidth(q.y), land=smoothstep(.752,.772,p.y); vec3 c=mix(run(p,vec2(.022,-.007),.045),P(p),smoothstep(.50,.58,p.y));
  float drift=fbm(vec2(p.x*7.-time*.55,(p.y-.74)*46.)), low=smoothstep(.755,.80,p.y)*smoothstep(1.02,.80,p.y); c+=land*vec3(.55,.62,.86)*pow(drift,2.6)*low*.95;
  c+=vec3(1.,.62,.28)*.05*exp(-length((p-vec2(.79,.725))*vec2(ASP,1.))*16.)*(.8+.2*sin(time*5.)*sin(time*3.1));
  float g=clamp((u-.04)/.90,0.,1.), rise=g*(.55+.45*g), rad=mix(.052,.034,g); vec2 b=vec2(.168+.055*g+.006*sin(time*.8+u*5.)*g, mix(.585,.06,rise)), e=(p-b)*vec2(ASP,1.)/rad; e.y*=e.y>0.?.86:1.; float r=length(e), px=fw/rad;
  vec2 str=(p-b)*vec2(ASP,1.); float sway=.010*sin(str.y*22.-time*1.4)*g, len=mix(.05,.20,g); c=mix(c,vec3(.10,.10,.14),line(str.x-sway,.0007,fw)*step(rad,str.y)*step(str.y,rad+len)*.9);
  vec2 bx=abs(str-vec2(.010*sin((rad+len)*22.-time*1.4)*g,rad+len))-vec2(.0055,.0075); c=mix(c,vec3(.86,.84,.80),1.-smoothstep(0.,fw,max(bx.x,bx.y)));
  if(r<1.1){ vec3 n=vec3(e,sqrt(max(0.,1.-r*r))); float warm=max(0.,dot(n,normalize(vec3(.35,.75,.35)))), cold=max(0.,dot(n,normalize(vec3(-.3,-.8,.5)))); vec3 s=vec3(.90,.87,.84)*(.17+.10*n.z)+vec3(1.,.52,.28)*warm*.72+vec3(.22,.34,.66)*cold*.42+pow(1.-n.z,3.)*vec3(.30,.26,.34)*.7; c=mix(c,s,1.-smoothstep(1.-px*1.4,1.,r)); }
  for(float i=0.;i<4.;i++){ float k=6.+i*6.; vec2 s=(q+look*vec2(.012,0.)*(4.-i))*vec2(ASP,1.)*k+vec2(-time*(1.15-.16*i)+i*3.7,-time*(.42-.05*i))+vec2(0.,sin(q.x*7.+time+i))*.25; vec2 id=floor(s); float m=smoothstep(mix(.10,.06,i/3.),.0,length(fract(s)-.5-(vec2(h1(id),h1(id+5.))-.5)*.7)); c+=m*step(.70,h1(id+i*9.))*vec3(.72,.78,.95)*mix(.62,.28,i/3.); }
  return c;
}`},
  // 电池：充电的灯一排排往里亮
  battery: {foc: [.5, .5], aim: [.497, .49], push: [0, 1.25, .2], pan: [.02, 0], box: [.5, 1.12, 0], body: `
vec3 shade(vec2 p, vec2 q, float d){
  vec3 c=P(p); float g=smoothstep(.03,.16,c.g-max(c.r,c.b)*1.08), r=smoothstep(.10,.30,c.r-c.b*1.25), lamp=max(g,r), z=1./(d+.10), wave=.5+.5*sin(z*1.7-time*2.1+step(.5,p.x)*1.2), tide=smoothstep(.15,.85,wave);
  float level=clamp(u*1.35,0.,1.), y=(p.y-.49)/(abs(p.x-.497)+.02), on=smoothstep(-.12,.10,y+1.35-2.9*(1.-level));
  vec3 lit=mix(vec3(1.,.56,.18),vec3(.35,1.,.42),on)*max(c.g,c.r)*1.15; c=mix(c,lit*mix(.30,1.75,tide),lamp);
  c+=vec3(.10,.42,.16)*tide*on*.05*smoothstep(.02,.5,d); c*=.90+.10*sin(time*.7);
  return c+vec3(.85,.95,1.)*.05*exp(-length((p-vec2(.4935,.265))*vec2(ASP*2.,1.))*14.);
}`},
  // 温室：补光的配方在换，雾在走，叶子上滴水
  green: {foc: [.24, .5], aim: [.587, .49], push: [0, .40, .35], pan: [.03, 0], box: [.62, .62, .55], body: `
vec3 shade(vec2 p, vec2 q, float d){
  vec3 c=P(p); float m=max(0.,min(c.r,c.b)-c.g), t=clamp(u*2.6-.45,0.,2.); vec3 lamp=t<1.?mix(vec3(1.,.10,.92),vec3(1.,.80,.50),smoothstep(0.,1.,t)):mix(vec3(1.,.80,.50),vec3(.36,.62,1.),smoothstep(1.,2.,t));
  c=vec3(c.r-m,c.g,c.b-m)+lamp*m*1.25; float far=smoothstep(.55,.0,d), mist=fbm(vec2(p.x*3.4-time*.05,p.y*3.+time*.02)+fbm(p*2.+time*.03)*1.3);
  c+=lamp*far*smoothstep(.35,.85,mist)*(.34*exp(-pow((p.x-.56)/.22,2.))+.06)*(.75+.25*smoothstep(.9,.3,p.y)); c+=smoothstep(.45,.95,d)*lamp*lum(c)*.10;
  for(float i=0.;i<4.;i++){ float s=fract(time*.31+i*.27), y=.795+.02*mod(i,2.)+s*s*.5; vec2 e=(p-vec2(.110+.043*i+.010*sin(i*7.),y))*vec2(ASP,1.); c+=vec3(.9,.95,1.)*exp(-pow(e.x/.0016,2.)-pow(e.y/.0085,2.))*.8*step(.02,s); }
  return c;
}`},
  // 射电：星轨绕着天极越拉越长，中间有一下闪光
  radio: {foc: [.80, .5], aim: [.80, .62], push: [0, .34, .2], pan: [-.035, 0], box: [-1, 0, 0], body: `
vec3 shade(vec2 p, vec2 q, float d){
  vec3 c=P(p); float sky=smoothstep(.16,.07,lum(c))*smoothstep(.016,.004,d)*smoothstep(.80,.70,p.y); vec2 e=(q-vec2(.43,.10))*vec2(ASP,1.); float r=length(e), a=atan(e.y,e.x)/(2.*PI);   // 星空不跟着推近，天线近了它还在原处
  vec3 s=vec3(0); float arc=mix(.004,.30,smoothstep(.02,.95,u));
  for(float j=0.;j<3.;j++){ float n=(r+.0013*j)*mix(300.,170.,j/2.), id=floor(n), f=fract(n)-.5; if(h1(vec2(id,j*7.+1.))<.34) continue; float x=fract(a-h1(vec2(id,j+3.))-time*.0016-u*.10), b=pow(h1(vec2(id,j+11.)),3.)*1.35+.14, w=.0010/max(r,.02), m=smoothstep(arc,arc*.0,x)*smoothstep(0.,w,x)+smoothstep(w*2.4,0.,min(x,1.-x))*1.1; s+=m*b*exp(-f*f*22.)*mix(vec3(1.,.80,.60),vec3(.66,.80,1.),h1(vec2(id,j+5.))); }
  c+=sky*(s*.85+vec3(.010,.016,.040)*(1.-r)); c=mix(c,c*1.18+vec3(.004,.008,.022),1.-sky);
  float k=smoothstep(.46,.485,u)*smoothstep(.60,.50,u); vec2 f=(q-vec2(.585,.235))*vec2(ASP,1.); float g=length(f); c+=k*sky*vec3(.70,.86,1.)*(exp(-g*70.)*3.+exp(-g*9.)*.55+exp(-abs(f.x)*900.)*exp(-abs(f.y)*9.)*1.2+exp(-abs(f.y)*900.)*exp(-abs(f.x)*9.)*1.2); c+=k*(1.-sky)*smoothstep(.10,.45,lum(c))*vec3(.45,.62,1.)*.55;
  return c;
}`},
  // 海温：珊瑚原来有颜色，滚动时白化；水面和海底的光纹一直在动
  coral: {foc: [.74, .5], aim: [.70, .52], push: [0, .20, .3], pan: [-.045, 0], body: `
float web(vec2 x){ vec2 p=mod(x,2.*PI)-250., i=p; float c=1., t=time*.42; for(float n=0.;n<4.;n++){ float k=t*(1.-3.5/(n+1.)); i=p+vec2(cos(k-i.x)+sin(k+i.y),sin(k-i.y)+cos(k+i.x)); c+=1./length(vec2(p.x/(sin(i.x+k)/.005),p.y/(cos(i.y+k)/.005))); } c=1.17-pow(c/4.,1.4); return pow(abs(c),8.); }
vec3 shade(vec2 p, vec2 q, float d){
  float top=smoothstep(.24,.0,p.y); vec2 w=p+top*(vec2(n2(vec2(p.x*9.+time*.5,p.y*30.-time*.4)),n2(vec2(p.x*13.-time*.4,p.y*36.+time*.5)))-.5)*vec2(.016,.018); vec3 c=mix(run(w,vec2(.012,.004),.12),P(w),smoothstep(.0,.12,d)); float l=lum(c), hi=max(c.r,max(c.g,c.b)), sat=(hi-min(c.r,min(c.g,c.b)))/(hi+.02);
  float bone=smoothstep(.12,.30,d)*smoothstep(.62,.28,sat)*smoothstep(.16,.42,l), alive=1.-smoothstep(.12,.88,u+(n2(p*vec2(ASP,1.)*9.)-.5)*.5); vec3 tint=mix(vec3(1.02,.56,.22),mix(vec3(.72,.34,.62),vec3(.98,.42,.36),n2(p*5.+2.)),smoothstep(.42,.62,n2(p*vec2(ASP,1.)*3.3+7.))); c=mix(c,c*tint*1.10,bone*alive);
  float warm=smoothstep(.30,.95,u)*smoothstep(.2,.5,d); vec3 pale=vec3(l)*vec3(1.08,1.12,1.10)*1.18; c=mix(c,pale,warm*(1.-bone)*smoothstep(.10,.34,c.r-c.b*.6)*.80);
  c+=smoothstep(.08,.5,d)*vec3(.62,.95,.88)*web(vec2(p.x*ASP*(1.3-.5*d)*13.,p.y*(1.3-.5*d)*17.+2.))*.30*(.35+l); float ray=n2(vec2((p.x+p.y*.42)*11.+time*.10,time*.16))*n2(vec2((p.x+p.y*.42)*27.-time*.12,3.)); c+=vec3(.30,.72,.70)*ray*smoothstep(.95,.05,p.y)*smoothstep(.35,.0,d)*.42;
  c=mix(c,c*vec3(1.16,.98,.84),u*.55); for(float i=0.;i<3.;i++){ vec2 s=q*vec2(ASP,1.)*(7.+i*7.)+vec2(time*.05,-time*.07*(1.+i*.4))+look*.05*(3.-i); vec2 id=floor(s); c+=smoothstep(.07,.0,length(fract(s)-.5-(vec2(h1(id),h1(id+4.))-.5)*.7))*step(.70,h1(id+i*5.))*vec3(.5,.75,.72)*.35; }
  return c;
}`}
}

/* ---------- 换场：每条赛道一种。中间都会露出一下刻线，再上颜色 ---------- */
const TURN = HEAD + NOISE + `
uniform sampler2D A, B; uniform vec2 res; uniform float t, time, seed, dot1, parts, plain; uniform vec4 edge, etch, side;
const float PI=3.14159265;
vec3 a_(vec2 p){ return texture(A,vec2(p.x,1.-p.y)).rgb; } vec3 b_(vec2 p){ return texture(B,vec2(p.x,1.-p.y)).rgb; }
vec3 cut_(vec3 c, vec2 p){                                                     // 刻线：越亮的地方线越粗，线随明暗起伏
  float l=lum(c), y=(p.y+(l-.3)*.016+.003*sin(p.x*11.+p.y*5.))*res.y/dot1/5.4, m=line(abs(fract(y)-.5),clamp(pow(l,.72)*.36,0.,.44),max(fwidth(y),1e-3)), e=clamp(length(vec2(dFdx(l),dFdy(l)))*7.,0.,1.);
  return mix(vec3(.036,.034,.040),vec3(.93,.90,.84),max(m*.92,e*.85)); }
vec3 grade(vec3 c){ vec2 q=v-.5; float n=h1(floor(v*res/max(1.,dot1*.75))+fract(time*7.)*91.)-.5; return mix(c*(1.-dot(q,q)*.42)+n*.040*(1.-.6*lum(c)),c,plain); }
`
const turns = [
  // 0 不换场：四格屏风，每格可以停在刻线状态
  `vec3 paint(){ int i=v.x<edge.x?0:v.x<edge.y?1:v.x<edge.z?2:3; float x0=i==0?0.:edge[i-1], x=(v.x-x0)/max(1e-4,edge[i]-x0), k=etch[i], s=side[i]; vec3 c=a_(v), l=cut_(c,v);
  if(k>.001){ float n=.55*fbm(v*vec2(res.x/res.y,1.)*5.+float(i)*9.)+.45*(1.-v.y)*.9, g=k*1.18-.09-n*.98, m=smoothstep(-.05,.05,g), f=exp(-pow(g/.035,2.))*step(.02,k)*step(k,.985); c=mix(c,l,m)*(1.+f*2.2); }
  return c*(1.-s*(.10+.52*(mod(float(i),2.)<.5?x:1.-x))); }`,
  // 1 裁切：一刀一刀分成块，新画面一块块推进来，扣上的一瞬缝里亮一下
  `vec3 paint(){ vec2 p=v, lo=vec2(0), hi=vec2(1); float id=1., asp=res.x/res.y;
  for(int i=0;i<4;i++){ vec2 s=(hi-lo)*vec2(asp,1.); float k=.36+.28*hash(id*3.17+seed); if(s.x>s.y*1.05){ float m=mix(lo.x,hi.x,k); if(p.x<m){ hi.x=m; id*=2.; } else { lo.x=m; id=id*2.+1.; } } else { float m=mix(lo.y,hi.y,k); if(p.y<m){ hi.y=m; id*=2.; } else { lo.y=m; id=id*2.+1.; } } }
  float wait=(.55*lo.x+.45*hash(id*1.7+seed))*.50, e=clamp((t-wait)/.34,0.,1.), go=1.-pow(1.-e,3.2), h=hash(id*2.3+seed); vec2 dir=h<.28?vec2(1,0):h<.52?vec2(-1,0):h<.78?vec2(0,1):vec2(0,-1), size=hi-lo, l=(p-lo)/size; float along=dot(l,abs(dir)); if(dir.x+dir.y<0.) along=1.-along;
  vec2 from=p-dir*size*(1.-go), d=min(p-lo,hi-p)*res/dot1; float near=min(d.x,d.y), lip=(along-(1.-go))*dot(size*res,abs(dir))/dot1; vec3 c=a_(p)*(1.-.45*smoothstep(wait-.10,wait+.05,t)), b=b_(from), bl=cut_(b,from);
  if(lip>0.){ c=mix(bl,b,smoothstep(wait+.24,wait+.46,t)); c+=vec3(1.,.96,.88)*exp(-lip*.7)*(1.-e)*.8; }
  float hit=exp(-pow((t-wait-.33)/.055,2.)); c+=vec3(1.,.95,.86)*hit*exp(-near*.55)*1.1; return mix(c,vec3(.03),(1.-smoothstep(.6,1.6,near))*step(.001,e)*(1.-smoothstep(wait+.34,wait+.44,t))*.8); }`,
  // 2 顺流：两张画面沿同一股气流拉成丝，新的一张从上风口漫过来
  `float hill(vec2 q){ return n2(q)+.36*n2(q*2.3+4.); }
  vec2 swirl(vec2 q){ vec2 e=vec2(.05,0); return vec2(hill(q+e.yx)-hill(q-e.yx),-(hill(q+e)-hill(q-e)))/.1; }
  vec3 paint(){ vec2 q=v*vec2(res.x/res.y,1.), at=q*2.1+vec2(t*1.3,seed), f=(vec2(-.95,-.05)+swirl(at)*.55)*vec2(res.y/res.x,1.); float s=sin(PI*t), n=fbm(q*2.3+vec2(t*2.,seed)), k=t*1.55-.12-(1.-v.x)*.62-n*.55, psi=-.95*q.y+.05*q.x+.55*hill(at)/2.1; float m=smoothstep(-.09,.13,k); vec3 a=vec3(0), b=vec3(0);
  float jit=h1(v*res)-.5; for(int i=0;i<8;i++){ float x=(float(i)+jit)/7.-.5; a+=a_(v-f*(.30*t*t+x*.085*s)); b+=b_(v+f*(.26*(1.-t)*(1.-t)-x*.085*s)); } a*=.125; b*=.125; vec3 c=mix(a,b,m); float w=n2(vec2(psi*90.,q.x*1.3+seed))*.6+n2(vec2(psi*230.,q.x*2.+9.))*.4; return c*(1.+s*.42*(w-.5))+exp(-pow(k/.05,2.))*s*vec3(.55,.70,.95)*.34; }`,
  // 3 转面：三面翻的长条，一根接一根转过去。parts 是几根
  `vec3 paint(){ float n=parts, i=floor(v.x*n), x=fract(v.x*n)-.5, lag=.50, k=clamp(t*(1.+lag)-lag*(i+.5)/n,0.,1.); k=k*k*(3.-2.*k); float phi=k*2.*PI/3., R=.288675, turn=sin(PI*k); vec3 c=vec3(.012); float z=-9.;
  for(int j=0;j<2;j++){ float a=phi-float(j)*2.*PI/3., ca=cos(a); if(ca<.02) continue; float s=(x-R*sin(a))/ca; if(abs(s)>.5) continue; float zz=R*ca-s*sin(a); if(zz<z) continue; z=zz; vec2 p=vec2((i+.5+s)/n,.5+(v.y-.5)*(1.-.10*(zz-R)*smoothstep(0.,.1,turn))); vec3 b=j==0?a_(p):b_(p);
    c=b*mix(1.,.18+.82*pow(ca,1.6),smoothstep(0.,.1,turn))+vec3(.95,.97,1.)*pow(max(0.,cos(a-.62)),40.)*turn*.30; float gap=(.5-abs(s))*res.x/n/dot1; c*=mix(1.,smoothstep(0.,3.,gap),smoothstep(0.,.08,turn)); }
  return c; }`,
  // 4 移焦：前一张虚掉，亮点化开，再把后一张对实
  `vec3 bokeh(int w, vec2 p, float r){ vec3 s=vec3(0); float sum=0., g=h1(v*res)*2.4, lod=log2(max(1.,r*res.y/7.)); for(int i=0;i<26;i++){ float k=float(i)+.5, d=sqrt(k/26.)*r, a=k*2.39996+g; vec2 q=p+vec2(cos(a)*res.y/res.x,sin(a))*d, y=vec2(q.x,1.-q.y); vec3 c=w==0?textureLod(A,y,lod).rgb:textureLod(B,y,lod).rgb; float l=1.+pow(lum(c),3.)*14.; s+=c*l; sum+=l; } return s/sum; }
  vec3 paint(){ float r1=smoothstep(0.,.55,t)*.050, r2=(1.-smoothstep(.45,1.,t))*.050, m=smoothstep(.34,.66,t); vec2 c=v-.5; vec3 a=m<1.?bokeh(0,.5+c*(1.-.09*smoothstep(0.,.7,t)),r1):vec3(0), b=m>0.?bokeh(1,.5+c*(1.-.07*(1.-smoothstep(.3,1.,t))),r2):vec3(0); return mix(a,b,m); }`
].map(x => TURN + x + ' void main(){ o=vec4(grade(paint()),1.); }')

export function film(canvas, base) {
  const kit = surface(canvas)
  if (!kit) return null
  const {gl} = kit, got = {}, job = {}, turn = [], rooms = []
  // 两块幕布：换场时一块放旧画面，一块放新画面
  const room = (i, w, h) => {
    const r = rooms[i] ??= {f: gl.createFramebuffer()}
    if (r.w !== w || r.h !== h) {
      gl.deleteTexture(r.tex)
      Object.assign(r, {w, h, tex: gl.createTexture()})
      gl.bindTexture(gl.TEXTURE_2D, r.tex)
      gl.texStorage2D(gl.TEXTURE_2D, Math.min(6, 1 + Math.floor(Math.log2(Math.max(w, h)))), gl.RGBA8, w, h)
      for (const [k, x] of [[gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x)
      gl.bindFramebuffer(gl.FRAMEBUFFER, r.f)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, r.tex, 0)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.f)
    return r
  }
  const soft = (r, on) => { gl.bindTexture(gl.TEXTURE_2D, r.tex); if (on) gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, on ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR) }
  const make = {
    async wells() {
      const d = live.wells.data(), go = kit.program(live.wells.frag), plate = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, plate)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 12, 24, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(d.rounds.flatMap(r => r.wells.flatMap(x => [...x.c.map(y => Math.round(y * 255)), 255]))))
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      return v => go({...v, plate, goal: d.target, turn3: clamp((v.u - .2) * 3.4, 0, 2)})
    },
    async lattice() { const go = kit.program(live.lattice.frag); return v => go({...v, press: clamp((v.u - .3) / .5)}) },
    async flow() {                                                             // 烟要先吹一会儿才成形，分到二十几帧里做，不卡滚动
      const go = live.flow.make(kit), t = room(2, 16, 16)
      for (let i = 0; i < 24; i++) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.f); gl.viewport(0, 0, 16, 16); go({res: [16, 9], time: 0, u: 0, look: [0, 0]}, 22); await new Promise(r => setTimeout(r, 4)) }
      return go
    },
    async peak() {
      const p = await peak(kit, base), f = gl.createFramebuffer(), color = gl.createRenderbuffer(), depth = gl.createRenderbuffer()
      let w = 0, h = 0
      const go = v => {                                                        // 山脊要抗锯齿：先画在多重采样的缓冲里，再转到幕布上
        const to = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), [x, y, W, H] = gl.getParameter(gl.VIEWPORT)
        if (w !== W || h !== H) {
          [w, h] = [W, H]
          const n = Math.min(4, gl.getParameter(gl.MAX_SAMPLES))
          gl.bindRenderbuffer(gl.RENDERBUFFER, color); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.RGBA8, W, H)
          gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.DEPTH_COMPONENT24, W, H)
          gl.bindFramebuffer(gl.FRAMEBUFFER, f)
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, W, H); gl.disable(gl.SCISSOR_TEST)
        p.draw(v)
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to)
        gl.blitFramebuffer(0, 0, W, H, x, y, x + W, y + H, gl.COLOR_BUFFER_BIT, gl.NEAREST)
        gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.viewport(x, y, W, H)
      }
      return Object.assign(go, {height: p.height})
    }
  }
  for (const [key, s] of Object.entries(still)) make[key] = async () => {
    const hall = s.box?.[0] > 0                                                 // 走廊不用深度图
    const [pic, dep, more] = await Promise.all([kit.texture(`${base}l2-${key}.jpg`), hall ? null : kit.texture(`${base}l2-${key}-z.png`), s.more && kit.texture(base + s.more[1])])
    const go = kit.program(PIC + s.body + LAST), fixed = {pic, ...dep && {dep}, foc: s.foc, aim: s.aim, push: s.push, pan: s.pan, box: s.box ?? [0, 0, 0], ...s.more && {[s.more[0]]: more}}
    return v => go({...fixed, ...v})
  }
  for (const key of ['wafer', 'transit', 'lens']) make[key] = async () => kit.program(live[key].frag)
  for (const key of ['threads', 'cells']) make[key] = async () => live[key].make(kit)
  const load = key => job[key] ??= make[key]().then(go => got[key] = go, e => { delete job[key]; throw e })
  const shoot = (key, v, x, w, h) => {
    if (w < 2) return
    gl.viewport(x, 0, w, h); gl.scissor(x, 0, w, h); gl.enable(gl.SCISSOR_TEST)
    if (got[key]) got[key]({...v, res: [w, h]})
    else { gl.clearColor(.045, .043, .050, 1); gl.clear(gl.COLOR_BUFFER_BIT) }   // 还没到的场景先留黑
    gl.disable(gl.SCISSOR_TEST)
  }
  return {
    gl, load, ready: key => Boolean(got[key]), scene: key => got[key],
    // panels：一到四格，w 是各占几成；next：同一条赛道里的下一幕，用第 kind 种换场，走到 t
    draw({panels, next, kind = 0, t = 0, etch = [0, 0, 0, 0], side = [0, 0, 0, 0], gap = 0, parts = 9, seed = 1, time = 0, look = [0, 0], unit = 1, plain = 0}) {
      const W = canvas.width, H = canvas.height, on = next && t > 0 ? kind : 0, A = room(0, W, H), edge = []
      gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, W, H); gl.clearColor(.030, .029, .033, 1); gl.clear(gl.COLOR_BUFFER_BIT)
      let x = 0, B
      panels.forEach((p, i) => {
        const to = i === panels.length - 1 ? 1 : x + p.w, l = Math.round(x * W + (i ? gap / 2 : 0)), r = Math.round(to * W - (i < panels.length - 1 ? gap / 2 : 0))
        shoot(p.key, {time, look, ...p}, l, r - l, H)
        edge.push(x = to)
      })
      while (edge.length < 4) edge.push(1)
      if (on) { B = room(1, W, H); shoot(next.key, {time, look, ...next}, 0, W, H) }
      soft(A, on === 4); if (B) soft(B, on === 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H)
      turn[on] ??= kit.program(turns[on])
      turn[on]({A: A.tex, B: B?.tex, res: [W, H], t, time, seed, dot1: unit, parts, plain, edge, etch, side})
    }
  }
}
