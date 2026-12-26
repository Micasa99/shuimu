// 现场计算的八个场景：不放图片，每一帧由浏览器算出来。每个场景是一个函数 make(kit)，返回 draw(values)。
// values：w h 画布像素，time 秒，u 从 0 到 1 表示这个场景从露面到离开，look 指针 [-1,1]，calm 为真时画面只跟滚动走。
import {HEAD} from './depth.js'

const COMMON = HEAD + `
uniform vec2 res, look; uniform float time, u;
const float PI=3.14159265;
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
float h1(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
vec2 h2(vec2 p){ float n=h1(p); return vec2(n,h1(p*1.31+n*7.+17.17)); }
float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); vec2 a=i.xy+i.z*37., b=a+37.;
  return mix(mix(mix(h1(a),h1(a+vec2(1,0)),f.x),mix(h1(a+vec2(0,1)),h1(a+vec2(1,1)),f.x),f.y),
             mix(mix(h1(b),h1(b+vec2(1,0)),f.x),mix(h1(b+vec2(0,1)),h1(b+vec2(1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*n3(p); p=p*2.03+7.1; a*=.5; } return s; }
vec3 film(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
vec2 at(){ return vec2((v.x-.5)*res.x/res.y, .5-v.y); }                       // 画面中心是原点，高为 1，y 朝上
`

/* ---------- 晶圆：每个小方块是一片光栅，颜色由光程差算出来 ---------- */
export const wafer = {frag: COMMON + `
vec3 bump(vec3 x, vec3 y){ return clamp(1.-x*x-y,0.,1.); }
vec3 spectrum(float nm){ float x=clamp((nm-400.)/300.,0.,1.);                   // Zucconi 的可见光近似
  return bump(vec3(3.54585104,2.93225262,2.41593945)*(x-vec3(.69549072,.49228336,.27699880)),vec3(.02312639,.15225084,.52607955))
        +bump(vec3(3.90307140,3.21182957,3.96587128)*(x-vec3(.11748627,.86755042,.66077860)),vec3(.84897130,.88445281,.73949448)); }
vec3 grating(vec3 H, vec3 g, vec3 k, float pitch){ float d=abs(dot(H,g))*pitch, w=exp(-pow(dot(H,k)/.42,2.)); vec3 c=vec3(0); for(float m=1.;m<5.;m++) c+=spectrum(d/m)/m; return c*w; }
vec3 shot(vec2 s, vec2 lens){
  float tall=step(res.x/res.y,.9);
  vec3 O=vec3(lens*.05,2.85-.25*u), D=normalize(vec3(s*1.06,-1.75)*1.0-vec3(lens*.05,0.)*.55), C=mix(vec3(.62,-.22,0.),vec3(.12,.1,0.),tall);
  float a=-1.02+look.y*.05+.16*u, b=.34+look.x*.06-.12*u, w=.5+u*1.5+time*.02;
  vec3 N=normalize(vec3(sin(b)*sin(-a),cos(a)*.0+sin(-a)*cos(b)*1.,cos(a)));
  vec3 X=normalize(cross(vec3(0,1,.001),N)), Y=cross(N,X); X=X*cos(w)+Y*sin(w); Y=cross(N,X);
  float t=dot(C-O,N)/dot(D,N); vec3 P=O+D*t, q3=P-C; vec2 q=vec2(dot(q3,X),dot(q3,Y)); float r=length(q), R=mix(1.32,.86,tall);
  vec3 bg=vec3(.006,.007,.011)+vec3(.02,.03,.05)*exp(-length(s-vec2(-.5,.45))*2.4);
  if(t<0.||r>R) return bg+vec3(.25,.3,.4)*exp(-abs(r-R)*90.)*.12;
  vec3 V=-D, F=reflect(D,N), c=vec3(.010,.011,.015);
  vec2 cell=vec2(.150,.118), g=q/cell, id=floor(g), f=fract(g), e=fwidth(g); float inside=step(length((id+.5)*cell),R-.09);
  vec2 street=smoothstep(vec2(.022),vec2(.022)+e*1.2,f)*smoothstep(vec2(.022),vec2(.022)+e*1.2,1.-f); float die=street.x*street.y*inside;
  vec2 b1=floor(f*vec2(4.,5.)), hh=h2(b1+3.1), b2=floor(f*vec2(12.,9.)); float fine=mix(h1(b2+hh*9.),.5,clamp(e.x*9.,0.,1.));
  float turn=step(.45,hh.x), pitch=mix(620.,1500.,hh.y)*(1.+.012*(h1(id)-.5)); vec3 G=turn>.5?X:Y, K=turn>.5?Y:X;
  vec3 col=vec3(0);
  for(int i=0;i<3;i++){ vec3 L=i==0?normalize(vec3(-.55+look.x*.25,.62,.75)-P*.25):i==1?normalize(vec3(.9,.35,.5)-P*.25):normalize(vec3(-.1,-.7,.9)-P*.2);
    vec3 H=L+V; float p=i==0?1.:i==1?.75:.4; col+=p*grating(H,G,K,pitch*(.85+.3*fine)); col+=p*.18*grating(H,K,G,pitch*2.1); }
  float soft=smoothstep(.10,.0,abs(F.x*.55-F.y*.2+.12)-.05)*smoothstep(-.1,.5,F.y+.45), fres=.10+.9*pow(1.-max(dot(N,V),0.),5.);
  col=max(vec3(0),mix(vec3(dot(col,vec3(.33))),col,1.25)); c+=col*(.25+.75*die)*mix(.3,1.,die)*1.45+vec3(.75,.85,1.)*soft*(.12+.25*(1.-die)*inside+.2*(1.-inside));
  c+=fres*vec3(.10,.13,.18);
  float sixteen=0.; vec2 m=id-vec2(-6.,-1.), k=id-vec2(-1.,-1.);                  // 两个 4×4：十六片和十六片，轮流亮
  if(all(greaterThanEqual(m,vec2(0)))&&all(lessThan(m,vec2(4)))) sixteen=step(m.y,.5+floor(mod(time*1.2,4.)))*step(floor(mod(time*1.2,4.))-.5,m.y);
  if(all(greaterThanEqual(k,vec2(0)))&&all(lessThan(k,vec2(4)))) sixteen=max(sixteen,step(abs(k.x-floor(mod(time*4.8,4.))),.5));
  c+=vec3(1.,.93,.8)*sixteen*die*.10;
  c+=vec3(.7,.8,1.)*smoothstep(.02,0.,abs(r-R+.012))*(.15+.6*max(0.,dot(normalize(q3),normalize(vec3(-.6,.7,.2)))));
  return c*smoothstep(R,R-.004,r)+bg*(1.-smoothstep(R,R-.004,r));
}
void main(){ vec2 s=at(); vec3 c=vec3(0); for(int i=0;i<4;i++){ float a=float(i)*1.5708+h1(gl_FragCoord.xy)*1.57; vec2 j=vec2(cos(a),sin(a)); c+=shot(s+j*.32/res.y,j*(.35+.3*float(i&1))); } o=vec4(film(c*.25*1.35),1.); }`}

/* ---------- 凌日：行星从恒星前面走过 ---------- */
export const transit = {frag: COMMON + `
void main(){
  vec2 s=at(); float asp=res.x/res.y, tall=step(asp,.9);
  vec2 C=mix(vec2(.36,-.06),vec2(.06,.16),tall)+look*vec2(-.010,.008); float R=mix(.60,.36,tall)*(1.+.05*u);
  vec2 d=(s-C)/R; float r=length(d); vec3 c=vec3(0);
  vec2 g=floor(s*90.), hs=h2(g); float star=step(.985,hs.x)*smoothstep(.45,.0,length(fract(s*90.)-.5-(hs-.5)*.4))*(.2+.8*hs.y); c+=star*vec3(.7,.8,1.)*.5;
  vec2 P=C+R*vec2(mix(-1.55,1.55,u),.24)+look*vec2(.02,-.012); float rp=R*.125, pd=length(s-P);
  if(r<1.02){
    float mu=sqrt(max(0.,1.-r*r)); vec3 n=vec3(d,mu); n.xz*=rot(time*.010+.6+u*.10);
    float w=fbm(n*4.+vec3(0,0,time*.04)), gr=fbm(n*30.+w*2.4+vec3(0,time*.05,0)), mid=fbm(n*9.+w*1.5), big=fbm(n*1.9+vec3(3.,1.,time*.01));
    float act=smoothstep(.52,.74,big)*smoothstep(.40,.70,mid), pit=smoothstep(.66,.74,fbm(n*7.5+21.))*smoothstep(.50,.62,big);
    float I=(.20+.80*pow(mu,.62))*(.34+.95*gr*gr*1.7+.30*mid)*(.62+.55*big)+act*(.35+.55*gr); I*=1.-.78*pit;
    vec3 hot=mix(vec3(.42,.030,.004),vec3(.98,.26,.035),smoothstep(.08,.55,I)); hot=mix(hot,vec3(1.,.62,.24),smoothstep(.55,1.0,I)); hot=mix(hot,vec3(1.,.93,.76),smoothstep(1.0,1.5,I));
    c=mix(c,hot*(.25+I)*.92,smoothstep(1.004,.996,r));
  }
  float a=atan(d.y,d.x), ray=fbm(vec3(cos(a)*3.,sin(a)*3.,time*.05)), out1=max(r-1.,0.), flame=fbm(vec3(cos(a)*9.,sin(a)*9.,r*7.-time*.06));
  c+=step(.995,r)*(vec3(1.,.26,.05)*exp(-out1*26.)*(.5+1.1*flame)+vec3(1.,.30,.08)*exp(-out1*7.)*(.16+.55*ray*ray)+vec3(.8,.20,.06)*exp(-out1*2.2)*(.05+.13*ray*ray)
    +vec3(1.,.24,.05)*smoothstep(.62,.80,flame)*exp(-out1*16.)*1.3);
  float over=smoothstep(1.03,.97,r), ring=pd/rp-1.;                             // 大气是薄薄一圈：星光从里面穿过，染上颜色
  vec3 air=mix(vec3(.16,.58,1.),vec3(.55,.86,1.),smoothstep(-.7,.9,dot(normalize(s-P),normalize(C-P+1e-4))));
  c=mix(c,air*(.5+1.1*over),exp(-max(ring,0.)*mix(20.,11.,over))*step(0.,ring)*mix(.25,.85,over));
  c=mix(c,vec3(.004,.004,.008)+air*.02*smoothstep(-.35,0.,ring),smoothstep(1.2/res.y/rp,-1.2/res.y/rp,ring));
  c+=vec3(1.,.5,.2)*.03*exp(-length(s-C)*1.1);
  o=vec4(film(c),1.);
}`}

/* ---------- 引力透镜：前面的星系团把后面的光掰弯 ---------- */
export const lens = {frag: COMMON + `
vec3 galaxies(vec2 p, float scale, float dense, float seed, float px){
  vec2 g=p*scale, id=floor(g); vec3 c=vec3(0);
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 k=id+vec2(i,j), h=h2(k+seed), w=h2(k*1.7+seed+5.); if(h1(k+seed*3.1)>dense) continue;
    vec2 d=(g-k-.15-.7*h)*rot(w.x*6.28); d.y*=1.+3.2*w.y; float z=mix(.03,.17,pow(w.x,3.)), r=length(d)/z, a=atan(d.y,d.x);
    float core=exp(-r*2.6), disk=exp(-r*1.05)*(.6+.4*cos(a*2.+log(r+.12)*5.)*step(.09,z));
    vec3 tint=w.y<.33?vec3(1.,.72,.46):w.y<.68?vec3(.62,.78,1.):vec3(1.,.90,.80);
    c+=(core*vec3(1.,.93,.82)*1.3+disk*tint*.62)*smoothstep(4.5,2.,r)*(.35+h.x);
  }
  return c;
}
void main(){
  vec2 s=at(); float asp=res.x/res.y, tall=step(asp,.9), px=1./res.y;
  vec2 M=mix(vec2(mix(.50,.26,u),mix(-.06,.05,u)),vec2(.02,mix(.10,.2,u)),tall)+look*vec2(.05,-.04); float E=mix(.205,.17,tall);
  vec2 d=(s-M)*rot(.5); float f=.72; vec2 el=vec2(d.x*sqrt(f),d.y/sqrt(f)); float psi=length(el)+1e-4;   // 椭圆等温球，偏折大小不随半径变
  vec2 al=E*vec2(d.x*f,d.y/f)/psi*vec2(1.12,.92); vec2 b=(d-al)*rot(-.5)+M;
  vec3 c=galaxies(b*1.,6.,.55,1.,px)+galaxies(b+3.7,13.,.6,9.,px)*.55+galaxies(b+9.1,27.,.7,4.,px)*.32;
  vec2 src=b-(M+vec2(.018,-.012)-look*vec2(.02,-.016)); src*=rot(.8); src.y*=1.7; float sr=length(src)/.034, sa=atan(src.y,src.x);      // 正后方的一个蓝色旋涡星系，会被拉成弧
  c+=(exp(-sr*1.5)*vec3(.62,.8,1.)*2.1*(.55+.45*cos(sa*2.+log(sr+.1)*4.5))+exp(-sr*sr*7.)*vec3(1.,.95,.85)*1.6);
  for(int i=0;i<16;i++){ vec2 h=h2(vec2(i,7)), h3=h2(vec2(i,31)); float ang=h.x*6.28, rad=i==0?0.:.05+.36*h.y*h.y+.05*h3.x; vec2 q=(s-M-vec2(cos(ang),sin(ang)*.8)*rad)*rot(h3.y*3.1); q.y*=1.3+h3.x*.8;
    float z=i==0?.044:mix(.007,.021,h3.x*h3.x), r=length(q)/z; c+=vec3(1.,.76,.47)*(exp(-pow(r,.62)*2.1)*(i==0?2.0:1.35)); }
  c+=vec3(1.,.72,.42)*.055*exp(-length(s-M)*3.4);
  vec2 g=floor(s*46.+.5), hs=h2(g+2.); float st=step(.9972,hs.x)*(.25+hs.y); vec2 q=fract(s*46.+.5)-.5-(hs-.5)*.5; q/=46.;        // 几颗近处的恒星带十字星芒
  c+=st*(exp(-length(q)*700.)*2.2+exp(-abs(q.x)*2600.)*exp(-abs(q.y)*85.)*.9+exp(-abs(q.y)*2600.)*exp(-abs(q.x)*85.)*.9)*vec3(.85,.92,1.);
  o=vec4(film(c*1.15+vec3(.004,.006,.012)),1.);
}`}

/* ---------- 96 孔板：三轮实验，颜色一轮比一轮接近目标 ---------- */
// 四种墨水按 Beer–Lambert 吸收混色；第一轮随机，后两轮在上一轮最好的几孔附近再试。数据在 rounds() 里现算
export function rounds(seed = 7) {
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648, gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd())
  const ink = [[.08, 1.5, 1.1], [1.35, .42, .10], [.10, .22, 1.7], [.55, .6, .62]]                          // 品红、青、黄、灰各自吸收多少红绿蓝
  const mixed = w => [0, 1, 2].map(c => Math.exp(-ink.reduce((sum, k, i) => sum + k[c] * w[i], 0) * 1.25))
  const target = mixed([.18, 1.02, .30, .06]), far = c => Math.hypot(...c.map((x, i) => x - target[i]))
  let best = [], out = []
  for (let r = 0; r < 3; r++) {
    const wells = Array.from({length: 96}, (_, i) => {
      const w = r === 0 ? [rnd(), rnd(), rnd(), rnd() * .5].map(x => x * x * 1.7) : best[i % best.length].w.map(x => Math.max(0, x + gauss() * [0, .20, .055][r]))
      const c = mixed(w)
      return {w, c, d: far(c)}
    })
    out.push({wells, near: Math.min(...wells.map(x => x.d))})
    best = [...best, ...wells].sort((a, b) => a.d - b.d).slice(0, 6)
  }
  return {target, rounds: out}
}
export const wells = {data: rounds, frag: COMMON + `
uniform sampler2D plate; uniform vec3 goal; uniform float turn3;                // plate 一行一轮，12×8 孔排成 12×24
vec3 dye(vec2 id, out float full){ float lag=(id.x*.6+id.y*.12)/9., k=clamp(turn3,0.,2.), r=floor(k), f=smoothstep(lag*.62,lag*.62+.22,k-r);
  vec3 a=texelFetch(plate,ivec2(id.x,id.y+8.*r),0).rgb, b=texelFetch(plate,ivec2(id.x,id.y+8.*min(r+1.,2.)),0).rgb; full=1.-.85*sin(3.1416*f); return mix(a,b,smoothstep(.35,.65,f)); }
vec3 glow(vec2 P){ vec2 g=clamp(P/9.+vec2(6.,4.),vec2(-1.5),vec2(13.5,9.5)); vec3 c=vec3(0); float w=0., x; for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 k=clamp(floor(g+vec2(i,j)*1.4),vec2(0),vec2(11,7)); float e=exp(-dot(g-k-.5,g-k-.5)*.28); c+=dye(k,x)*e; w+=e; } return c/w; }
float box(vec2 p, vec2 b, float r){ vec2 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
vec3 shot(vec2 s, vec2 ap){
  float tall=step(res.x/res.y,.9), az=mix(.62,-.30,u)+look.x*.05, el=mix(.62,.86,u)+look.y*.03, dist=mix(188.,150.,u)*mix(1.,1.32,tall);
  vec3 T=mix(vec3(-22.,-3.,-4.),vec3(0.,-26.,-4.),tall), dir=vec3(sin(az)*cos(el),-cos(az)*cos(el),sin(el)), O=T+dir*dist, W=-dir, U=normalize(cross(W,vec3(0,0,1))), Q=cross(U,W);
  vec3 foc=O+normalize(W*1.55+U*s.x+Q*s.y)*(dist*.965); O+=(U*ap.x+Q*ap.y)*2.1; vec3 D=normalize(foc-O);
  float t=-O.z/D.z; vec2 P=O.xy+D.xy*t; float e=box(P,vec2(63.6,42.6),3.); vec3 key=vec3(.80,.88,1.);
  if(t>0.&&e<0.){
    vec2 g=P/9.+vec2(6.,4.), id=floor(g), f=(fract(g)-.5)*9.; float full, r=length(f), F=.03+.6*pow(1.-max(-D.z,0.),4.);
    bool well=all(greaterThanEqual(id,vec2(0)))&&all(lessThan(id,vec2(12,8))); vec3 top=vec3(.034,.038,.047)+(well?.12*glow(P)*smoothstep(5.4,3.3,r):vec3(0))+key*.10*smoothstep(.35,0.,abs(P.x*.6+P.y+look.x*18.-8.)/60.);
    if(well&&r<3.42){
      vec3 c=dye(id,full); float deep=mix(8.2,1.7,full); vec2 k=D.xy/-D.z, q=f+k*deep;
      if(length(q)<3.36){                                                     // 看到液面：下面的灯把颜色照上来
        vec2 bq=q+k*.55*(10.6-deep); float path=clamp((10.6-deep)/8.9,.05,1.), lamp=1.25-.55*dot(bq,bq)/11.;
        vec3 body=pow(c,vec3(.55+1.0*path))*lamp*1.32; float rim=smoothstep(2.5,3.36,length(q));
        body*=1.-.42*rim; body+=c*pow(rim,6.)*.9;
        float spark=smoothstep(.75,.2,length(q-vec2(-1.1,1.25)-look*vec2(.35,-.3)))*.85+smoothstep(.16,.0,abs(q.x*.55+q.y+1.9)-.04)*.0;
        return body+key*(spark*F*6.+F*.10);
      }
      float a=dot(k,k), b=dot(f,k), h=(-b+sqrt(max(0.,b*b-a*(r*r-11.7))))/max(a,1e-5);                                       // 看到孔壁
      return mix(vec3(.05,.055,.065),c*.62,exp(-(deep-h)*.42))+key*.05*exp(-h*.8);
    }
    float lip=well?smoothstep(.45,0.,abs(r-3.62)):0.;
    return top+key*lip*.12+key*.22*smoothstep(1.,0.,-e);
  }
  float tb=(-14.2-O.z)/D.z; vec2 B=O.xy+D.xy*tb; float eb=box(B,vec2(63.6,42.6),3.); if(tb<0.) return vec3(.005,.006,.008);
  if(eb<0.){                                                                    // 板子的侧面：沿视线找到出口的高度，越往下越暗
    float lo=max(t,0.), hi=tb; for(int i=0;i<9;i++){ float m=.5*(lo+hi); if(box(O.xy+D.xy*m,vec2(63.6,42.6),3.)<0.) hi=m; else lo=m; }
    float z=O.z+D.z*hi; vec2 S=O.xy+D.xy*hi; vec3 c=glow(S*.94)*.20*exp(z*.16)+vec3(.022,.025,.032); return c+key*(.10*smoothstep(-.9,-.1,z)+.05*smoothstep(1.,0.,abs(z+11.2)));
  }
  vec2 R2=B+D.xy/max(-D.z,.2)*14.2*vec2(1.,1.); float fall=exp(-max(eb,0.)*.05), er=box(R2,vec2(63.6,42.6),3.);
  vec3 bench=vec3(.011,.012,.016)+vec3(.030,.036,.046)*exp(-length(B-vec2(-60.,70.))*.012);
  bench+=glow(B)*.16*fall*fall+glow(R2)*.050*smoothstep(4.,-6.,er)*exp(-max(eb,0.)*.02);
  return bench*(.30+.70*smoothstep(0.,22.,eb));
}
void main(){ vec2 s=at(); vec3 c=vec3(0); float n=h1(gl_FragCoord.xy); for(int i=0;i<7;i++){ float a=(float(i)+n)*2.39996, r=sqrt((float(i)+.5)/7.); vec2 j=r*vec2(cos(a),sin(a)); c+=shot(s+j*.6/res.y,j); } o=vec4(film(c/7.*1.25),1.); }`}

/* ---------- 点阵：3D 打印的小结构在压机里慢慢压扁 ---------- */
export const lattice = {frag: COMMON + `
uniform float press;
float G; mat2 turnM;
float squeeze(float y){ float k=press*.62; return y/(1.-k*smoothstep(1.25,-.6,y+press*.9)); }                                 // 下面几层先塌
float map(vec3 p){
  p.xz=turnM*p.xz; float H=1.-press*.40; float y=(p.y+1.)/max(H,.2)-1.; float layer=smoothstep(.0,1.,press*1.7-(y+1.)*.62);
  vec3 q=vec3(p.x,y,p.z); q.xz*=1.-.10*press*(1.-y*y); q.x+=.07*layer*sin(y*7.+press*5.);
  vec3 k=q*6.2832*1.25; float g=dot(sin(k),cos(k.yzx))/(6.2832*1.25*1.25), shell=abs(g)-mix(.032,.052,layer), b=max(max(abs(q.x),abs(q.z)),abs(q.y))-1.;
  G=layer; return max(shell*.78,b*.9);
}
float plates(vec3 p){ float H=1.-press*.40, top=-1.+2.*H; vec2 d=vec2(length(p.xz)-1.72,abs(p.y-top-.16)-.15), e=vec2(length(p.xz)-1.9,abs(p.y+1.17)-.16); return min(length(max(d,0.))+min(max(d.x,d.y),0.),length(max(e,0.))+min(max(e.x,e.y),0.))-.01; }
vec3 nrm(vec3 p){ vec2 e=vec2(.004,0); return normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx))); }
vec3 nrmP(vec3 p){ vec2 e=vec2(.004,0); return normalize(vec3(plates(p+e.xyy)-plates(p-e.xyy),plates(p+e.yxy)-plates(p-e.yxy),plates(p+e.yyx)-plates(p-e.yyx))); }
void main(){
  vec2 s=at(); float tall=step(res.x/res.y,.9); turnM=rot(.5+u*2.4+look.x*.12);
  s-=mix(vec2(.40,.0),vec2(.0,.15),tall); s*=mix(1.34,2.1,tall);
  float el=.20-look.y*.05; vec3 O=vec3(0.,sin(el)*6.2-.12,cos(el)*6.2), W=normalize(vec3(0,-.14,0)-O), U=normalize(cross(W,vec3(0,1,0))), Q=cross(U,W), D=normalize(W*2.15+U*s.x+Q*s.y);
  vec3 bg=mix(vec3(.030,.034,.040),vec3(.007,.008,.010),smoothstep(.1,1.1,length(s*vec2(.8,1.)-vec2(-.15,.2)))), c=bg;
  float t=3.9, hit=0., d; vec3 p;
  for(int i=0;i<96;i++){ p=O+D*t; float a=map(p), b=plates(p); d=min(a,b); if(d<.0016*t*.4){ hit=a<b?1.:2.; break; } t+=max(d,.004); if(t>8.6) break; }
  vec3 L=normalize(vec3(-.55,.62,.58)), R=normalize(vec3(.85,.25,-.55));
  if(hit>0.){
    float layer=G; vec3 n=hit<1.5?nrm(p):nrmP(p), V=-D; float sh=1., k=.05;
    for(int i=0;i<18;i++){ float h=min(map(p+n*.01+L*k),plates(p+n*.01+L*k)); sh=min(sh,8.*h/k); k+=clamp(h,.03,.2); if(sh<.02||k>2.6) break; } sh=clamp(sh,0.,1.);
    float ao=0.; for(int i=1;i<4;i++){ float h=float(i)*.07; ao+=(h-min(map(p+n*h),plates(p+n*h)))/float(i); } ao=clamp(1.-ao*3.4,0.,1.);
    float dif=max(dot(n,L),0.)*sh, rim=pow(max(dot(n,R),0.),1.4)*(.4+.6*ao), sp=pow(max(dot(reflect(D,n),L),0.),hit<1.5?26.:60.)*sh;
    vec3 al=hit<1.5?mix(vec3(.90,.30,.055),vec3(1.,.55,.16),layer*.75):vec3(.115,.125,.14)*(.86+.14*sin(length(p.xz)*150.)*step(.7,abs(n.y)))*(1.-.35*step(.7,abs(n.y))*smoothstep(1.5,1.15,length(p.xz)));
    c=al*(dif*2.3+ao*vec3(.16,.19,.24)*1.1+rim*vec3(.55,.72,1.)*.9)+sp*vec3(1.,.95,.88)*(hit<1.5?.35:.6);
    if(hit<1.5) c+=vec3(1.,.42,.08)*layer*.16*ao;
  }
  o=vec4(film(c*1.1),1.);
}`}

/* ---------- 自带顶点的场景用的小工具 ---------- */
export function link(gl, vert, frag, names) {
  const q = gl.createProgram()
  for (const [type, text] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
    const x = gl.createShader(type)
    gl.shaderSource(x, text); gl.compileShader(x); gl.attachShader(q, x)
    if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x))
  }
  names.forEach((n, i) => gl.bindAttribLocation(q, i, n))
  gl.linkProgram(q)
  if (!gl.getProgramParameter(q, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(q))
  const at = {}
  return {use(values, images = {}) {
    gl.useProgram(q)
    for (const [k, x] of [...Object.entries(values), ...Object.entries(images)]) {
      const l = at[k] ??= gl.getUniformLocation(q, k) ?? false
      if (l === false) continue
      if (k in images) gl.uniform1i(l, x)
      else if (!x.length) gl.uniform1f(l, x)
      else if (x.length === 16) gl.uniformMatrix4fv(l, false, x)
      else if (x.length === 9) gl.uniformMatrix3fv(l, false, x)
      else if (x.length === 32) gl.uniform4fv(l, x)
      else if (x.length === 24) gl.uniform3fv(l, x)
      else gl[`uniform${x.length}fv`](l, x)
    }
  }}
}
const turn = (a, b) => { const c = Math.cos(a), s = Math.sin(a), d = Math.cos(b), e = Math.sin(b); return [c, s * e, -s * d, 0, d, e, s, -c * e, c * d] }   // 先绕竖轴转 a，再低头 b；列主序

/* ---------- 50 个点，四种颜色 ---------- */
// K16 的三着色来自 16 元域的立方剩余类（Greenwood–Gleason 1955），三份 K16 加两个点拼成 50 个点的四着色（做法同 Chung 1973）
export function colouring() {
  const power = [1]
  for (let i = 1; i < 15; i++) { let x = power[i - 1] << 1; if (x & 16) x ^= 19; power.push(x) }
  const cls = []
  power.forEach((x, i) => { cls[x] = i % 3 + 1 })
  const order = [0, ...power], k16 = (a, b) => a === b ? 0 : cls[order[a] ^ order[b]]
  const inner = [[0, 1, 2, 3], [0, 1, 3, 4], [0, 1, 4, 2]], cross = {'01': [3, 1, 2, 4], '12': [4, 1, 3, 2], '02': [2, 1, 4, 3]}, pole = [4, 2, 3]
  const colour = (p, q) => {
    if (p > q) [p, q] = [q, p]
    if (p > 47) return 1
    const i = p >> 4, j = q >> 4, m = k16(p & 15, q & 15)
    return q > 47 ? pole[i] : i === j ? inner[i][m] : cross[`${i}${j}`][m]
  }
  return {order, colour}
}
// 把每三个点都看一遍；返回一共多少个三角形、其中几个同色
export function audit(colour, n = 50) {
  let all = 0, bad = 0
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) { all++; if (colour(a, b) === colour(b, c) && colour(b, c) === colour(a, c)) bad++ }
  return {all, bad}
}
const THREAD = [[.86, .20, .10], [.93, .62, .16], [.10, .56, .54], [.86, .80, .68]]
export const threads = {make({gl, program}) {
  const {colour} = colouring(), spot = []
  for (let i = 0; i < 3; i++) {                                                 // 三个轮子，每个一根轴心加十五个点；再加上下两个点
    const y = [.62, 0, -.62][i], r = [.80, 1, .80][i]
    spot.push([0, y, 0])
    for (let k = 0; k < 15; k++) { const a = k / 15 * 6.28319 + i * .2094; spot.push([Math.cos(a) * r, y, Math.sin(a) * r]) }
  }
  spot.push([0, 1.16, 0], [0, -1.16, 0])
  const edge = []
  for (let a = 0; a < 50; a++) for (let b = a + 1; b < 50; b++) edge.push([a, b, colour(a, b)])
  const line = link(gl, `#version 300 es
precision highp float; in vec2 q; in vec3 a, b; in vec4 k; uniform mat3 turn; uniform vec3 mid; uniform vec2 res; uniform float far, focus, thick, floorY, soft; out vec4 c; out vec2 e;
void main(){ vec3 A=turn*a, B=turn*b; if(floorY<0.){ A.xz*=1.+(A.y-floorY)*.16; B.xz*=1.+(B.y-floorY)*.16; A.y=B.y=floorY; }
  vec3 N=turn*vec3(0,1,0); if(floorY<0.){ A=turn*(a*vec3(1.+(a.y+1.9)*.13,0.,1.+(a.y+1.9)*.13)+vec3(0,floorY,0)); B=turn*(b*vec3(1.+(b.y+1.9)*.13,0.,1.+(b.y+1.9)*.13)+vec3(0,floorY,0)); }
  float za=far-A.z, zb=far-B.z; vec2 pa=A.xy/za*mid.z+mid.xy, pb=B.xy/zb*mid.z+mid.xy, d=normalize((pb-pa)*vec2(res.x/res.y,1.)*0.+(pb-pa)+1e-6), n=vec2(-d.y,d.x);
  float z=mix(za,zb,q.x), blur=abs(z-focus)*soft, w=thick*(1.+k.a*1.6)/z, h=w+blur+.0011; vec2 p=mix(pa,pb,q.x)+n*q.y*h; e=vec2(q.y*h/(w+.00001),(blur+.0011)/(w+.00001));
  vec3 dir=normalize(B-A); float lit=.42+.70*sqrt(max(0.,1.-dir.y*dir.y)), fog=clamp(1.25-(z-focus)*.34,.10,1.25);
  c=vec4(k.rgb*lit*fog,min(1.,w/(w+blur*.9))); if(floorY<0.) c=vec4(0.,0.,0.,.42*min(1.,w/(w+blur*.9))); gl_Position=vec4(p.x*2.*res.y/res.x,p.y*2.,0.,1.); }`,
    `#version 300 es
precision highp float; in vec4 c; in vec2 e; out vec4 o; void main(){ float a=c.a*smoothstep(1.+e.y,max(0.,1.-e.y),abs(e.x)); o=vec4(c.rgb*a,a); }`, ['q', 'a', 'b', 'k'])
  const knot = link(gl, `#version 300 es
precision highp float; in vec3 a; in float k; uniform mat3 turn; uniform vec3 mid; uniform vec2 res; uniform float far, focus, soft, size; out vec3 c;
void main(){ vec3 A=turn*a; float z=far-A.z, blur=abs(z-focus)*soft; vec2 p=A.xy/z*mid.z+mid.xy; float r=size*(1.+k)/z+blur; gl_PointSize=r*2.*res.y; c=vec3(clamp(1.3-(z-focus)*.32,.2,1.3),blur/r,k); gl_Position=vec4(p.x*2.*res.y/res.x,p.y*2.,0.,1.); }`,
    `#version 300 es
precision highp float; in vec3 c; out vec4 o; void main(){ vec2 q=gl_PointCoord*2.-1.; float r=length(q), a=smoothstep(1.,1.-max(c.y,.12)*1.4,r); vec3 n=vec3(q.x,-q.y,sqrt(max(0.,1.-r*r))); float l=max(dot(n,normalize(vec3(-.4,.8,.5))),0.);
  vec3 col=mix(vec3(.80,.62,.34),vec3(1.),c.z)*(.18+.95*l)+pow(l,22.)*.9; o=vec4(col*c.x*a,a)*mix(1.,.72,c.y); }`, ['a', 'k'])
  const room = program(COMMON + `
uniform vec3 pool; uniform vec2 mid; uniform float unit;
void main(){ vec2 s=at(); float h=pool.y-s.y, back=smoothstep(.0,.55,h); vec2 f=(s-vec2(mid.x,pool.y))/vec2(pool.x,pool.z); float d=length(f), grain=fbm(vec3(f*vec2(9.,5.),1.))*.5+fbm(vec3(f*vec2(46.,19.),3.))*.5;
  vec3 floorC=vec3(.92,.84,.74)*(.030+.36*exp(-d*d*1.6))*(.62+.62*grain);
  float cone=exp(-pow((s.x-mid.x)/(.30+.36*(.5-s.y)),2.)*1.5)*(.5+.5*smoothstep(-.4,.5,s.y)); vec3 wall=vec3(.012,.013,.017)+vec3(.10,.092,.08)*cone*.42;
  float hor=smoothstep(-.02,.05,pool.y+pool.z*1.12-s.y); o=vec4(film(mix(wall,floorC,hor)*1.1),1.); }`)
  const vao = gl.createVertexArray(), each = gl.createBuffer(), dots = gl.createVertexArray(), dotData = gl.createBuffer(), quad = gl.createBuffer(), data = new Float32Array(edge.length * 10)
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.bindBuffer(gl.ARRAY_BUFFER, each); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW)
  for (const [i, n, o] of [[1, 3, 0], [2, 3, 12], [3, 4, 24]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, o); gl.vertexAttribDivisor(i, 1) }
  gl.bindVertexArray(dots)
  gl.bindBuffer(gl.ARRAY_BUFFER, dotData); gl.bufferData(gl.ARRAY_BUFFER, 51 * 16, gl.DYNAMIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12)
  gl.bindVertexArray(null)
  return v => {
    const [w, h] = v.res, tall = w / h < .9, M = turn(v.u * 2.3 + v.time * .035 + v.look[0] * .10, .16 + v.look[1] * .05), far = 4.55 - .45 * v.u, size = tall ? .92 : 1.62, mid = tall ? [0, .12, size] : [.34, .05, size]
    const depth = p => M[2] * p[0] + M[5] * p[1] + M[8] * p[2]
    const probe = Math.floor(v.time * 9), hot = new Set()                          // 正在核对的那几个三角形亮一下
    for (let i = 0; i < 3; i++) { const r = n => (Math.imul(probe - i + 7, 48271) >>> n) % 50, t = [r(3), (r(9) + 17) % 50, (r(15) + 31) % 50]; for (const [x, y] of [[0, 1], [1, 2], [0, 2]]) hot.add(Math.min(t[x], t[y]) * 50 + Math.max(t[x], t[y])) }
    const list = edge.map(([a, b, c]) => ({a, b, c, z: depth(spot[a]) + depth(spot[b])})).sort((x, y) => x.z - y.z)
    list.forEach((x, i) => { const k = hot.has(x.a * 50 + x.b) ? 1 : 0, rgb = THREAD[x.c - 1]; data.set([...spot[x.a], ...spot[x.b], ...rgb.map(y => y * (1 + k * .9)), k], i * 10) })
    const shared = {turn: M, mid, res: v.res, far, focus: far - .72, soft: .0040}
    room({...v, mid: [mid[0], mid[1]], pool: [size * .33, mid[1] - size * .42, size * .115], unit: size})
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, each); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data)
    line.use({...shared, floorY: -1.62, thick: .0052, soft: .006}); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, edge.length)
    line.use({...shared, floorY: 0, thick: .0030}); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, edge.length)
    gl.bindVertexArray(dots)
    const extra = [1.55, .5, .55], pts = [...spot.map(p => [...p, 0]), [...extra, .8]].sort((x, y) => depth(x) - depth(y))
    gl.bindBuffer(gl.ARRAY_BUFFER, dotData); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(pts.flat()))
    knot.use({...shared, size: .020}); gl.drawArrays(gl.POINTS, 0, 51)
    gl.bindVertexArray(null)
  }
}}

/* ---------- 风洞：二维格子玻尔兹曼（D2Q9，带亚格子黏性），滚动改变机翼的迎角 ---------- */
const FOIL = `
uniform float tilt;
const vec2 HUB=vec2(.36,.5); const float CHORD=.30;                              // 翼型在场里的位置，单位是场宽
float wing(vec2 p){ vec2 q=(p-HUB)*vec2(1.,.5625); float c=cos(tilt), s=sin(tilt); q=vec2(c*q.x+s*q.y,c*q.y-s*q.x)/CHORD+vec2(.3,0.); float x=clamp(q.x,0.,1.);
  float y=.70*(.2969*sqrt(x)-.1260*x-.3516*x*x+.2843*x*x*x-.1036*x*x*x*x)*.92, m=.06*x*(1.-x)*2.; return max(abs(q.y-m)-y, max(-q.x,q.x-1.)); }
`
const STEP = HEAD.replace('out vec4 o;', '') + FOIL + `
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;
uniform sampler2D F0, F1, F2; uniform vec2 grid; uniform float reset;
const float U=.10, T0=.5165;
void main(){
  ivec2 X=ivec2(gl_FragCoord.xy), N=ivec2(grid); vec2 at=(vec2(X)+.5)/grid; float f[9]; vec2 u; float rho;
  vec2 e[9]=vec2[9](vec2(0),vec2(1,0),vec2(0,1),vec2(-1,0),vec2(0,-1),vec2(1,1),vec2(-1,1),vec2(-1,-1),vec2(1,-1)); float w[9]=float[9](.4444444,.1111111,.1111111,.1111111,.1111111,.0277778,.0277778,.0277778,.0277778);
  bool wall=wing(at)<0., rim=X.x==0||X.y==0||X.y==N.y-1;
  if(reset>.5||wall||rim){ vec2 g=wall?vec2(0):vec2(U,reset>.5?.004*sin(at.x*19.)*sin(at.y*23.):0.); rho=1.; u=g; for(int i=0;i<9;i++){ float c=dot(e[i],g); f[i]=w[i]*(3.*c+4.5*c*c-1.5*dot(g,g)); } }
  else {
    ivec2 Y=X.x==N.x-1?X-ivec2(1,0):X; vec4 h0=texelFetch(F0,Y,0), h1_=texelFetch(F1,Y,0); f[0]=texelFetch(F2,Y,0).x;
    for(int i=1;i<9;i++){ ivec2 S=Y-ivec2(e[i]); int j=i<5?(i+1)%4+1:(i-5+2)%4+5; bool b=wing((vec2(S)+.5)/grid)<0.;
      if(b) f[i]=j<5?h0[j-1]:h1_[j-5]; else f[i]=i<5?texelFetch(F0,S,0)[i-1]:texelFetch(F1,S,0)[i-5]; }
    float d=0.; vec2 m=vec2(0); for(int i=0;i<9;i++){ d+=f[i]; m+=f[i]*e[i]; } rho=1.+d; u=m/rho; float l=length(u); if(l>.28) u*=.28/l;
    float eq[9], xx=0., yy=0., xy=0.; for(int i=0;i<9;i++){ float c=dot(e[i],u); eq[i]=w[i]*(rho*(1.+3.*c+4.5*c*c-1.5*dot(u,u))-1.); float n=f[i]-eq[i]; xx+=n*e[i].x*e[i].x; yy+=n*e[i].y*e[i].y; xy+=n*e[i].x*e[i].y; }
    float Q=sqrt(2.*(xx*xx+yy*yy+2.*xy*xy)), t=.5*(sqrt(T0*T0+18.*1.41421*.016*Q/rho)+T0); for(int i=0;i<9;i++) f[i]+=(eq[i]-f[i])/t;
  }
  o0=vec4(f[1],f[2],f[3],f[4]); o1=vec4(f[5],f[6],f[7],f[8]); o2=vec4(f[0],u,rho-1.);
}`
const SMOKE = HEAD + FOIL + `
uniform sampler2D D, V; uniform vec2 size; uniform float dt, reset;
float cubic(vec2 p){ vec2 x=p*size-.5, i=floor(x), f=x-i, a=f*(-.5+f*(1.-.5*f)), b=1.+f*f*(-2.5+1.5*f), c=f*(.5+f*(2.-1.5*f)), d=f*f*(-.5+.5*f), m=b+c, g=(i+.5+c/m)/size, l=(i-.5)/size, h=(i+2.5)/size;
  float s=texture(D,g).r*m.x*m.y+texture(D,vec2(l.x,g.y)).r*a.x*m.y+texture(D,vec2(h.x,g.y)).r*d.x*m.y+texture(D,vec2(g.x,l.y)).r*m.x*a.y+texture(D,vec2(g.x,h.y)).r*m.x*d.y; return s/(m.x*m.y+(a.x+d.x)*m.y+(a.y+d.y)*m.x); }
void main(){ vec2 p=gl_FragCoord.xy/size, u=texture(V,p).yz, q=p-u*dt; float s=q.x<=0.?0.:clamp(cubic(q),0.,1.2)*.9992;
  float n=46., k=fract(p.y*n)-.5; if(p.x<.012) s=exp(-k*k*34.)*(.45+.55*hash(floor(p.y*n)+3.))*smoothstep(.10,.22,p.y)*smoothstep(.90,.78,p.y); if(wing(p)<0.) s=0.; o=vec4(reset>.5?0.:s); }`
export const flow = {make({gl, program}) {
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw Error('no float target')
  const full = Boolean(gl.getExtension('EXT_color_buffer_float') && gl.getExtension('OES_texture_float_linear')), W = 480, H = 270, DW = 1280, DH = 720
  const image = (w, h, inner, format, type) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, inner, w, h); for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x); return t }
  const target = tex => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); tex.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)); gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); return {f, tex} }
  const was = gl.getParameter(gl.FRAMEBUFFER_BINDING), kind = full ? gl.RGBA32F : gl.RGBA16F
  let a = target([0, 1, 2].map(() => image(W, H, kind))), b = target([0, 1, 2].map(() => image(W, H, kind))), c = target([image(DW, DH, gl.R16F)]), d = target([image(DW, DH, gl.R16F)])
  gl.bindFramebuffer(gl.FRAMEBUFFER, was)
  const step = program(STEP), smoke = program(SMOKE), show = program(COMMON + FOIL + `
uniform sampler2D D, V;
void main(){
  vec2 s=at(); float asp=res.x/res.y, tall=step(asp,.9); float yaw=mix(.30,-.16,u)+look.x*.05, k=1.+s.x*sin(yaw)*.55;      // 激光片光的平面，镜头慢慢绕过去
  vec2 p=vec2(s.x*mix(.50,.72,tall)*cos(yaw)/k+mix(.435,.42,tall), s.y*mix(.89,1.26,tall)/k+mix(.5,.36,tall)), q=vec2(p.x,p.y);
  vec3 c=vec3(.006,.008,.013)+vec3(.018,.028,.045)*exp(-length(s-vec2(.1,.3))*1.6); float hit=0.;
  vec2 go=vec2(-.0046-.012*sin(yaw),.0040);                                    // 机翼往画面深处伸
  for(int i=1;i<30;i++){ vec2 z=q+go*float(i); if(wing(z)<0.){ hit=float(i); vec2 e=vec2(.0016,0); vec2 g=normalize(vec2(wing(z+e.xy)-wing(z-e.xy),(wing(z+e.yx)-wing(z-e.yx))*1.)+1e-6);
    float top=max(0.,dot(g,normalize(vec2(-.5,.9)))), low=max(0.,-g.y), f=exp(-hit*.060); c=mix(c,(vec3(.10,.118,.145)*(.35+1.5*top+.5*low)+vec3(.62,.76,.95)*pow(top,7.)*.9)*f,.97); break; } }
  float m=texture(D,q).r, v=length(texture(V,q).yz)*10., inside=step(0.,q.x)*step(q.x,1.)*step(0.,q.y)*step(q.y,1.); m*=inside*smoothstep(0.,.05,q.x)*smoothstep(1.,.93,q.x);
  vec3 tint=mix(vec3(1.,.56,.26),vec3(.62,.82,1.),smoothstep(.25,.95,v)); tint=mix(tint,vec3(.92,.97,1.),smoothstep(1.05,1.6,v));
  float soft=textureLod(D,q,0.).r; c+=tint*(pow(m,1.25)*.95+m*m*.35);
  float w=wing(q), a=fwidth(w); vec3 cut=vec3(.62,.68,.76)*(.55+.45*smoothstep(-.03,0.,w))*(.75+.25*fbm(vec3(q*vec2(30.,420.),1.)));
  c=mix(c,cut*.55+vec3(.9,.96,1.)*smoothstep(-.012,-.001,w)*.7,smoothstep(a,-a,w));
  o=vec4(film(c*1.2),1.);
}`)
  let ready = 0, angle = -.03
  const round = (first) => {                                                     // 一轮：流场走十步，烟走一步
    gl.disable(gl.BLEND)
    gl.viewport(0, 0, W, H)
    for (let i = 0; i < (first ? 1 : 10); i++) { gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); step({F0: a.tex[0], F1: a.tex[1], F2: a.tex[2], grid: [W, H], tilt: angle, reset: +first}); [a, b] = [b, a] }
    gl.viewport(0, 0, DW, DH)
    gl.bindFramebuffer(gl.FRAMEBUFFER, d.f); smoke({D: c.tex[0], V: a.tex[2], size: [DW, DH], dt: 10 / W, tilt: angle, reset: +first}); [c, d] = [d, c]
    gl.enable(gl.BLEND)
  }
  return (v, rounds = 1) => {
    const back = gl.getParameter(gl.FRAMEBUFFER_BINDING), port = gl.getParameter(gl.VIEWPORT)
    const want = -.03 - .36 * Math.min(1, Math.max(0, (v.u - .22) / .6))
    if (!ready) { angle = want; round(true); ready = 1 }
    for (let i = 0; i < rounds; i++) { angle += (want - angle) * .02; round(false) }
    gl.bindFramebuffer(gl.FRAMEBUFFER, back); gl.viewport(...port)
    show({...v, D: c.tex[0], V: a.tex[2], tilt: angle})
  }
}}

/* ---------- 细胞图谱：两份图谱合成一份，红色那一小群不见了 ---------- */
export const cells = {make({gl, program}) {
  let s = 11
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648, g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd())
  const kinds = [[-.55, .32, .10, .24, [.28, .42, .66], 7000], [-.08, .56, -.30, .18, [.20, .52, .54], 4600], [.44, .36, .16, .21, [.46, .56, .30], 5200], [.70, -.06, -.22, .18, [.74, .56, .24], 4300], [.26, -.44, .22, .23, [.66, .38, .24], 5200], [-.32, -.46, -.14, .19, [.50, .36, .58], 4300], [-.80, -.16, -.05, .14, [.36, .46, .70], 2800], [.05, .00, .05, .15, [.60, .60, .62], 3400]]
  const rows = []
  for (const batch of [0, 1]) for (const [x, y, z, w, c, n] of kinds) {
    const a = x * 7 + y * 3, long = .9 + .8 * Math.abs(Math.sin(a * 5))
    for (let i = 0; i < n * (batch ? .8 : 1); i++) {
      const q = g() * w * .52 * long, r = g() * w * .30, bend = q * q * 1.6 - .06, tail = rnd() < .16 ? rnd() * .55 * w * Math.sign(q) * 2 : 0
      rows.push([x + Math.cos(a) * (q + tail) - Math.sin(a) * (r + bend), y + Math.sin(a) * (q + tail) + Math.cos(a) * (r + bend), z + g() * w * .45, 0, ...c.map(k => k * (.55 + .8 * rnd())), batch, 0, 0, 0])
    }
  }
  for (let i = 0; i < 900; i++) rows.push([-1.04 + g() * .060, .60 + g() * .045, .22 + g() * .055, 1, 1, .16 + rnd() * .12, .06, 0, -.55 + g() * .15, .32 + g() * .10, .10 + g() * .13])
  const point = link(gl, `#version 300 es
precision highp float; in vec4 p; in vec4 c; in vec3 to; uniform mat3 turn; uniform vec3 mid; uniform vec2 res; uniform float far, focus, soft, join, time, glow; out vec4 k;
void main(){ vec3 a=mix(p.xyz,to,p.w*smoothstep(.35,1.,join)); a.x+=(c.a*2.-1.)*mix(.92,0.,join); a+=.012*sin(vec3(a.y*9.+time*.5,a.z*8.+time*.4,a.x*7.+time*.45)); vec3 A=turn*a; float z=far-A.z, e=.00125*mid.z*3./z*(1.+p.w*.5), blur=max(0.,abs(z-focus)-.12)*soft, r=max(e,.55/res.y)+blur;
  vec2 s=A.xy/z*mid.z+mid.xy; gl_PointSize=r*2.*res.y+1.; vec3 col=mix(c.rgb,vec3(.28,.42,.66),p.w*smoothstep(.55,1.,join)*.92); k=vec4(col*glow*clamp(e*e/(r*r)*1.8,.012,1.)*clamp(1.5-(z-focus)*.42,.22,1.6)*(1.+p.w*1.3),blur/r); gl_Position=vec4(s.x*2.*res.y/res.x,s.y*2.,0.,1.); }`,
    `#version 300 es
precision highp float; in vec4 k; out vec4 o; void main(){ float r=length(gl_PointCoord*2.-1.), a=smoothstep(1.,1.-max(.3,1.-k.a),r)*mix(1.,.65+.7*smoothstep(.6,.95,r),k.a); o=vec4(k.rgb*a,a*max(k.r,max(k.g,k.b))*.8); }`, ['p', 'c', 'to'])
  const back = program(COMMON + `void main(){ vec2 s=at(); o=vec4(vec3(.006,.008,.014)+vec3(.018,.026,.044)*exp(-length(s-vec2(.2,.1))*1.7),1.); }`)
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(rows.flat()), gl.STATIC_DRAW)
  for (const [i, n, o] of [[0, 4, 0], [1, 4, 16], [2, 3, 32]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 44, o) }
  gl.bindVertexArray(null)
  return v => {
    const tall = v.res[0] / v.res[1] < .9, far = 3.5, size = tall ? .95 : 1.5, j = Math.min(1, Math.max(0, (v.u - .25) / .5)), join = j * j * (3 - 2 * j)
    back(v)
    gl.bindVertexArray(vao)
    point.use({turn: turn(-.5 + v.u * 1.7 + v.time * .03 + v.look[0] * .12, .18 + v.look[1] * .06), mid: tall ? [0, .13, size] : [.24, .02, size], res: v.res, far, focus: far - .30, soft: .015, join, time: v.time, glow: .84})
    gl.drawArrays(gl.POINTS, 0, rows.length)
    gl.bindVertexArray(null)
  }
}}
