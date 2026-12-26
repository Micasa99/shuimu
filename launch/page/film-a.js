// 拍法 A：一块铜版。早上的工作室，斜光从左上角照进来，从头到尾只有这一件东西：正面刻上一道题，上墨、印出来，发到人手里；
// 翻过来，背面由一到六把刻刀刻成满月；最后刻上队名，落进布面盒子，就是奖牌。
// 版上的线全在着色器里算，拉多近都不糊；月面和奖牌实物用的是同一套公式和参数，所以最后能和照片对上。
// 滚动位置就是时间，p 的单位是屏。画面怎么走全在 script() 里，手机和电脑各一份。
import { art, clamp, el } from './kit.js'

const mix = (a, b, k) => a + (b - a) * k, ramp = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k) }, RAD = Math.PI / 180
const PACE = .7                                                                 // 每一幕滚多远：1 是一屏一幕，小一点走得快
const END = 8.4, SUN = [-.52, .60, .608], Q = { no: '077', unit: '人文学院', text: '诗里的月亮，真能在那时落山吗？' }
const HALF = .0365, BEVEL = .027, DROP = .012, ROUND = .055                   // 厚的一半、倒角的宽和落差、圆角，边长的一半是 1
// 两张照片的机位，由盒子里那块铜版的四个角解出来：主点、焦距（照片像素）、俯角、离镜头多远；tray 是空盒子那一小块在照片里的位置
const SHOT = { wide: { px: 508.5, py: 470, f: 1753.5, tilt: .5631, cx: -.0046, cy: .0517, d: 5.888, size: [1672, 941], tray: [88, 180, 924, 838] }, tall: { px: 544.3, py: 500, f: 2154.7, tilt: .527, cx: -.0868, cy: .0477, d: 6.0363, size: [1024, 1536], tray: [24, 128, 1000, 956] } }

/* ---------- 着色器 ---------- */
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
const vec3 INK=vec3(.047,.043,.055);
float hash(float n){ return fract(sin(n*91.7)*43758.55); }
float line(float d, float h, float w){ return clamp((min(d+.5*w,h)-max(d-.5*w,-h))/w,0.,1.); }
`
const PROJECT = `uniform mat3 R; uniform vec3 T; uniform vec4 lens;                              // lens：焦距（横、竖），主点偏移
vec4 project(vec3 w){ return vec4(lens.x*w.x-lens.z*w.z, lens.y*w.y-lens.w*w.z, -1.0101*w.z-.101, -w.z); }`
const LIGHT = `
uniform sampler2D Sun; uniform vec3 keyC, keyU, keyV, keyI, rimC, rimU, rimV, rimI, amb; uniform vec4 rake; uniform float time, edgeI, wallI, glint; uniform vec3 lamps[6]; uniform vec4 lampI[6]; uniform int nLamp;
float edge(float x){ return x/sqrt(1.+x*x); }
// 一块长方形的柔光箱在金属里的倒影。k0 是表面的糙，kb 是拉丝把倒影沿 B 拉开多少，都有解析解，不用采样
float box(vec3 P, vec3 r, vec3 B, float kb, float k0, vec3 C, vec3 U, vec3 V, float leaf){
  float lu=length(U), lv=length(V); vec3 u=U/lu, v=V/lv, W=cross(u,v); float rw=dot(r,W), t=dot(C-P,W)/rw; if(t<=0.) return 0.;
  vec3 h=P+r*t-C; vec2 q=vec2(dot(h,u),dot(h,v)), b=vec2(dot(B,u),dot(B,v))*kb, s=t*sqrt(k0*k0+b*b);
  return .25*(edge((lu-q.x)/s.x)+edge((lu+q.x)/s.x))*(edge((lv-q.y)/s.y)+edge((lv+q.y)/s.y))*smoothstep(0.,.12,abs(rw))
    *(leaf>0.?mix(1.,clamp((textureLod(Sun,q/vec2(lu,-lv)*.42+.5+vec2(sin(time*.5),sin(time*.37))*.006,leaf).g-.84)*7.,.12,1.25),.62):1.);   // 窗外的树叶也映在里面
}
vec3 studio(vec3 P, vec3 r, vec3 B, float kb, float k0){
  return amb*mix(vec3(.20,.17,.16),vec3(1.),smoothstep(-.6,1.,r.y+.2*r.z-.25*r.x))+wallI*vec3(1.,.95,.88)*smoothstep(.1,-.7,r.z)+keyI*box(P,r,B,kb,k0,keyC,keyU,keyV,3.2)+rimI*box(P,r,B,kb,k0,rimC,rimU,rimV,0.);
}
float lobe(vec3 N, vec3 H, vec3 T, vec3 B, float at, float ab){ float n=max(dot(N,H),.02), t=dot(T,H)/at, b=dot(B,H)/ab; return exp(-(t*t+b*b)/(n*n))*.06/(at*ab); }
// 胶片曲线：暗部压得下去，高光自己退掉颜色
vec3 film(vec3 c){ c=max(c,0.)*.82; c=clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.); return pow(c,vec3(.4545)); }
`
// 版上的线。两面坡分开算盖住这个像素的比例：再远也不闪，失焦只是把 w 放宽
const CUTS = `
uniform sampler2D Moon, Name, Tone, Say; uniform float pic, title, naming, sector, work[6];
vec2 cut(float ph, float k, float w){ float d=fract(ph)-.5, h=.5*k, a=d-.5*w, b=d+.5*w; vec2 c=vec2(max(0.,min(b,0.)-max(a,-h)),max(0.,min(b,h)-max(a,0.)))/w; return mix(c,vec2(h),smoothstep(.5,1.1,w)); }
const vec4 PIC=vec4(.075,.070,.850,.735), SAY=vec4(.06,.815,.88,.145);
// 正面的画，坐标是印出来的方向。线从下往上一行行刻，每一行从左刻到右
vec2 picture(vec2 u, float soft, out float ph){
  vec2 q=(u-PIC.xy)/PIC.zw; ph=u.y*150.+sin(u.x*9.+u.y*1.8)*.16+sin(u.x*23.+u.y*31.)*.05; float w=fwidth(ph)*soft;
  float k=texture(Tone,q,log2(soft)).r, row=1.-(floor(ph)/150.-PIC.y)/PIC.w, go=clamp((pic*1.24-row*1.-hash(floor(ph))*.05)/.19,0.,1.);
  float on=clamp((go*1.08-q.x)/.06,0.,1.)*clamp(min(q.x,1.-q.x)/fwidth(q.x)+.5,0.,1.)*clamp(min(q.y,1.-q.y)/fwidth(q.y)+.5,0.,1.);
  return cut(ph,(k<.05?0.:.1+.8*k)*on,w);
}
float say(vec2 u, float lod){ vec2 q=(u-SAY.xy)/SAY.zw; if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) return 0.; return textureLod(Say,q,lod).r*smoothstep(0.,.006,title-u.x); }
`
const SOLID = `#version 300 es
layout(location=0) in vec3 a; layout(location=1) in vec3 b; out vec3 p; centroid out vec3 n, w;   // 只有法线和位置取在三角形里面，线宽靠 p 的导数
 ${PROJECT}
void main(){ p=a; n=b; w=R*a+T; gl_Position=project(w); }`

const PLATE = HEAD + LIGHT + CUTS + `
in vec3 p; centroid in vec3 n, w; out vec4 o; uniform mat3 R; uniform float focus, blur, px, side, age, roll, wipe, fold, foldR, shade, show; uniform vec4 tool[6]; uniform sampler2D Hair;
void main(){
  vec3 N=normalize(R*n), V=normalize(-w), TT=R[0], r=reflect(-V,N); float up=n.z*side, z=-w.z, coc=blur*abs(z-focus)/z, soft=1.+coc;
  vec3 COPPER=vec3(1.,.455,.285); float open_=show/(1.+max(coc-1.,0.)*.12);
  if(abs(n.z)<.9999){                                                         // 倒角和侧面：磨得亮，角上磨掉了一点
    float run=(p.x+p.y)*.05+(p.x-p.y)*.03, rub=texture(Hair,vec2(run*.6,p.z*9.+.2)).r*.6+texture(Hair,vec2(run*7.,.5)).g*.4; vec3 e=studio(w,r,TT,.05,.09+.03*coc), H0=normalize(rake.xyz+V), H1=normalize(rake.xyz*vec3(-1.,-1.,1.)+V); e+=edgeI*(vec3(1.,.96,.92)*(lobe(N,H0,TT,cross(N,TT),.30,.30)*1.1+lobe(N,H0,TT,cross(N,TT),.13,.13)*.55)+vec3(.8,.88,1.)*lobe(N,H1,TT,cross(N,TT),.22,.22)*.6);
    e+=vec3(1.,.93,.85)*wallI*.46*smoothstep(.15,-.85,r.y); float f=pow(1.-max(dot(N,V),0.),5.); vec3 c=e*mix(COPPER,vec3(1.),.25*f+.12)*(.78+.44*rub); if(abs(n.z)<.2) c*=.72; c+=vec3(1.,.72,.55)*glint*(exp(-pow((p.x-sin(time*.42)*1.25)/.20,2.))*1.5+exp(-pow((p.x-sin(time*.42)*1.25)/.03,2.))*1.6)*smoothstep(.02,-.6,n.y)*smoothstep(-.02,.03,p.z+.01);
    for(int i=0;i<nLamp;i++){ vec3 l=lamps[i]-w; float d=dot(l,l); c+=lampI[i].rgb*COPPER*lobe(N,normalize(l/sqrt(d)+V),TT,cross(N,TT),.12,.12)/(d+.05); }
    o=vec4(film(c),open_); return;
  }
  vec2 q=vec2(p.x*side,p.y), u=vec2(q.x*.5+.5,.5-q.y*.5); bool front=side>0.;
  // 拉丝：沿着 24 度的细划痕，近看是一根根的，远看只剩光被拉长
  vec2 bd=vec2(.9135,.4067), h2=vec2(dot(q,bd),dot(q,vec2(-bd.y,bd.x))); float bias=log2(soft);
  float hair=texture(Hair,vec2(h2.x*.031,h2.y*3.1),bias).r*.45+texture(Hair,vec2(h2.x*.055+.3,h2.y*7.7),bias).r*.55-.5;
  vec3 brush=normalize(R*vec3(bd.x*side,bd.y,0.)), across=cross(N,brush), Nh=normalize(N+across*hair*.10); r=reflect(-V,Nh);
  vec3 land=studio(w,r,across,.34,.085), wall=vec3(0), G; vec2 c=vec2(0), hc=vec2(0); vec3 G2=vec3(0); float deep=0., inked=0., word=0., inWord=0., core=1., ph;
  if(front){
    vec2 m=vec2(1.-u.x,u.y); c=picture(m,soft,ph); G=-R[1];
    float lod=max(0.,log2(fwidth(u.x)*SAY.x*0.+fwidth(u.x)/SAY.z*float(textureSize(Say,0).x)*soft)); word=say(m,lod);
    if(word>.004){ float e=1.4/float(textureSize(Say,0).x)*SAY.z*exp2(max(1.2,lod)), L=max(1.6,lod+.6); vec2 g=vec2(say(m+vec2(e,0),L)-say(m-vec2(e,0),L), say(m+vec2(0,e),L)-say(m-vec2(0,e),L)); float a=length(g);
      vec3 g3=R*vec3(-g.x,-g.y,0.)/max(a,.001); c=c*(1.-word); c.x+=word; inWord=word; core=smoothstep(0.,.10,a); G=mix(-R[1],g3,smoothstep(.0,.05,a)); }
    float ragged=(texture(Hair,vec2(p.x*.01+.1,p.y*.055)).g-.5)*.11+(texture(Hair,vec2(p.x*.02,p.y*.31)).g-.5)*.030+.03*sin(p.y*2.3+1.); inked=smoothstep(-.016,.016,roll-p.x-ragged-hair*.02);
  } else {
    vec2 M=(u-vec2(.5,.478))/.33; float r2=dot(M,M); vec3 f=texture(Moon,u,bias).rgb; float wob=(f.r-.5)*.8, a1=u.y*150.+wob, a2=(-M.y+.17*(1.-r2))*49.5+wob*.5-(f.b-.45), a3=(-M.x*.788-M.y*.6157+.17*(1.-r2))*48.53+wob*.4;
    float in_=clamp((1.-sqrt(r2))*.33/fwidth(u.x)/soft+.5,0.,1.), id=floor(in_>.5?a2+300.:a1);
    float ang=atan(q.y,q.x)-sector+(hash(id)-.5)*.5, s=floor(ang/1.0472+.5), an=s*1.0472+sector; int k=int(mod(s+6.,6.)); float far=dot(q,vec2(cos(an),sin(an)))/1.3;
    float on=clamp((work[k]*1.2-(1.-far)-hash(id*3.1)*.1)/.07,0.,1.);
    float k1=.74*(1.-.2*exp(-max(sqrt(r2)-1.,0.)*9.))*on, k2=min(f.g*.86,.84); k2=(k2<.055?0.:k2)*on; float k3=clamp((f.g-.5)*1.05,0.,.46); k3=(k3<.05?0.:k3)*on;
    vec2 one=1./max(fwidth(u),vec2(1e-6))/soft, e4=min(u-vec2(.0835),vec2(.9165,.858)-u)*one; float bx=clamp(min(e4.x,e4.y)+.5,0.,1.);
    c=mix(cut(a1,k1,fwidth(a1)*soft),cut(a2,k2,fwidth(a2)*soft),in_)*bx; hc=cut(a3,k3,fwidth(a3)*soft)*in_*(1.-c.x-c.y);
    vec2 g=mix(vec2(0,-1),normalize(vec2(-.34*M.x,1.+.34*M.y)),step(.5,in_)); G=R*vec3(g.x*side,g.y,0.); G2=R*vec3(-.788*side,.6157,0.);
    float ring=clamp(.0019/fwidth(u.x)/soft+.5-abs(sqrt(r2)-1.)*.33/fwidth(u.x)/soft,0.,1.)*on; c=mix(c,vec2(.5,.5)*.9,ring*.9);
    vec2 nq=(u-vec2(.0725,.868))/vec2(.855,.094); if(nq.x>0.&&nq.y>0.&&nq.x<1.&&nq.y<1.){ float d=texture(Name,nq).r-.5, s2=max(fwidth(u.x)*soft/.855*1440./28.,.02), in2=smoothstep(-.5*s2,.5*s2,d)*smoothstep(0.,.004,naming-nq.x); vec2 g2=vec2(dFdx(d),dFdy(d));
      vec2 e=vec2(1./1440.,1./158.); vec2 gd=vec2(texture(Name,nq+vec2(e.x,0)).r-texture(Name,nq-vec2(e.x,0)).r, texture(Name,nq-vec2(0,e.y)).r-texture(Name,nq+vec2(0,e.y)).r); if(in2>.003){ c=vec2(in2*.8,0.); hc=vec2(0); G=R*vec3(gd.x*side,gd.y,0.)/max(length(gd),.001); deep=in2*.2; } }
    inked=mix(.42,1.,age);
  }
  // 坡面：越靠近口越陡，近看是圆的，远看取平均
  float pitchPx=1./max(fwidth(u.y*150.),1e-4), near=smoothstep(3.,14.,pitchPx/soft), d0=front?abs(fract(ph)-.5)*2.:.6, slope=mix(.62,mix(.18,.95,clamp(d0*1.5,0.,1.)),front?near:0.);
  vec3 N1=normalize(N+G*slope), N2=normalize(N-G*slope), along=cross(N,G);
  vec3 e1=studio(w,reflect(-V,N1),G,.16,.10), e2=studio(w,reflect(-V,N2),G,.16,.10);
  vec3 H=normalize(rake.xyz+V); e1+=rake.w*mix(1.,.5,inWord)*vec3(1.,.93,.84)*lobe(N1,H,along,G,mix(.30,.20,inWord),mix(.26,.17,inWord)); e2+=rake.w*vec3(1.,.93,.84)*lobe(N2,H,along,G,.30,.26); land+=rake.w*vec3(1.,.93,.84)*.05*lobe(Nh,H,brush,across,.2,.6);
  float dim=1.;
  for(int i=0;i<nLamp;i++){
    vec3 l=lamps[i]-w; float d=dot(l,l); vec3 Li=lampI[i].rgb/(d+.02), HL=normalize(l/sqrt(d)+V); float nl=max(dot(N,l)/sqrt(d),0.);
    land+=Li*nl*(lobe(Nh,HL,brush,across,.13,.42)+.035); e1+=Li*(lobe(N1,HL,along,G,.4,.34)+.02)*.8; e2+=Li*(lobe(N2,HL,along,G,.4,.34)+.02)*.8;
    vec2 t=q-tool[i].xy, dir=vec2(cos(tool[i].z),sin(tool[i].z)); float a=dot(t,dir), b=abs(t.x*dir.y-t.y*dir.x), hgt=max(a,0.)*.26, hw=.016+smoothstep(.45,.8,a)*.085, pen=.006+hgt*.4;   // 刀的影子
    dim*=1.-tool[i].w*.8*(1.-smoothstep(hw-pen,hw+pen,b))*smoothstep(-.004,.012,a)*(1.-smoothstep(.85,1.,a))*exp(-hgt*1.5);
  }
  vec3 dirt=mix(vec3(mix(.62,mix(.08,.30,core),inWord)),vec3(.035,.022,.018),inked*(front?1.:.80));                  // 刻痕里：新刻的亮，上过墨、放旧了就黑
  float lost=c.x+c.y+hc.x+hc.y+deep; vec3 col=land*(1.+hair*.22)*(1.-clamp(lost,0.,1.))+(e1*c.x+e2*c.y)*dirt+(studio(w,reflect(-V,normalize(N+G2*.5)),G2,.16,.1)*(hc.x+hc.y))*dirt*.8+amb*.12*deep*dirt;
  col*=COPPER;
  if(front&&roll>-1.4){                                                       // 上墨，再擦干净；版面上留一层很薄的墨色
    float rag=(texture(Hair,vec2(p.x*.012+.5,p.y*.05+.3)).g-.5)*.26+(texture(Hair,vec2(p.x*.015,p.y*.34+.7)).g-.5)*.09, clean=smoothstep(-.10,.10,wipe-p.x-rag-hair*.08), film_=inked*(1.-clean);
    col*=1.-.2*inked*clean; vec3 wet=vec3(.006,.0055,.007)+.055*studio(w,reflect(-V,normalize(N+across*hair*.05)),across,.10,.05); col=mix(col,wet,film_);
  }
  col*=dim;
  if(fold<5.){ float s=p.x-fold; col*=1.-shade*exp(-max(s,0.)/foldR*1.1); }   // 纸的影子
  float rim=min(1.-abs(p.x),1.-abs(p.y)); o=vec4(film(col),show*mix(1.,smoothstep(0.,1.,rim/max(coc*px*z*2.4,1e-4)+.15),step(.8,coc)));
}`

// 纸。朝下的一面贴着版，揭起来绕着一个圆柱翻过去；离了版就慢慢变成自己的姿势，到眼前来
const SHEET_V = `#version 300 es
layout(location=0) in vec2 a; out vec2 q; out vec3 w, nn; ${PROJECT}
uniform float fold, foldR, turn, free, bend, tiltA; uniform mat3 FR; uniform vec3 FT; uniform vec2 sheet, mid;
vec3 at(vec2 s){
  vec2 c=mid+s*sheet, d=vec2(cos(tiltA),sin(tiltA)); float k=dot(c,d)-fold, x=0., z=0.;
  if(k>0.){ float m=min(k/foldR,turn), rest=max(0.,k-foldR*turn); x=foldR*sin(m)+rest*cos(turn)-k; z=foldR*(1.-cos(m))+rest*sin(turn); }
  vec3 on=R*vec3(c+d*x,${HALF}+.004+z)+T, off=FR*vec3(-(c.x-mid.x),c.y-mid.y,bend*(s.x*s.x*.5+.35*s.x*s.y))+FT; return mix(on,off,free);
}
void main(){ w=at(a); vec3 X=at(a+vec2(.01,0))-w, Y=at(a+vec2(0,.01))-w; nn=normalize(cross(X,Y)); q=mid+a*sheet; gl_Position=project(w); }`
const SHEET = HEAD + LIGHT + CUTS + `
in vec2 q; in vec3 w, nn; out vec4 o; uniform vec3 sun; uniform float focus, blur, tint, press; uniform sampler2D Art, Hair; uniform vec4 leafAt, below; uniform vec2 sheet, mid;
void main(){
  vec3 N=normalize(nn), V=normalize(-w); bool printed=dot(N,V)<0.; if(printed) N=-N;
  float z=-w.z, coc=blur*abs(z-focus)/z, soft=1.+coc; vec2 u=vec2(.5-q.x*.5,.5-q.y*.5);
  float g=texture(Hair,q*.9).g+texture(Hair,q*3.7).g-1.; vec3 paper=vec3(.965,.945,.90)*(1.+g*.05);
  float e=max(abs(q.x),abs(q.y))-1.012, mark=exp(-e*e*9000.)*press; paper*=1.-.16*mark*(printed?1.:.8); if(e<0.) paper*=mix(1.,printed?.985:1.03,press);  // 版印：铜版压出来的一圈
  float ph; vec2 c=picture(u,soft,ph); float lod=max(0.,log2(fwidth(u.x)/SAY.z*float(textureSize(Say,0).x)*soft)), ink=max(c.x+c.y,smoothstep(.12,.72,say(u,max(0.,lod-.7))));
  if(printed){
    vec2 pq=(u-PIC.xy)/PIC.zw; float y=pq.y*52., on=line(abs(fract(y)-.5),clamp(tint*1.9-(1.-pq.y)*.62-pq.x*.35,0.,.52+fwidth(y)),fwidth(y)); vec3 full=pow(texture(Art,vec2(pq.x,.06+pq.y*.88)).rgb,vec3(2.2));   // 先是墨线，再套上颜色
    vec2 rim=min(pq,1.-pq)/fwidth(pq); paper=mix(paper,vec3(.014,.012,.012),ink); paper=mix(paper,full*.92,on*clamp(min(rim.x,rim.y)+.5,0.,1.));
  } else paper*=1.-.05*ink*press;
  if(below.w>0.){                                                             // 压在底下的那两张，接着上面一张的影子
    float ca=cos(below.z), sa=sin(below.z); vec2 l=vec2(mid.x-q.x,q.y-mid.y), a=vec2(ca*l.x-sa*l.y,sa*l.x+ca*l.y)+below.xy-vec2(.045,-.055), e2=smoothstep(sheet+.075,sheet-.06,abs(a)), e3=smoothstep(sheet+.016,sheet-.004,abs(a+vec2(.045,-.055))); paper*=1.-below.w*(.30*e2.x*e2.y+.14*e3.x*e3.y);
  }
  float lit=mix(.44,1.04,smoothstep(-.16,.78,dot(N,sun))), leaf=clamp((textureLod(Sun,w.xy*leafAt.xy+leafAt.zw,2.5).g-.84)*7.,0.,1.);
  o=vec4(pow(clamp(paper*lit*mix(.90,1.02,leaf),0.,1.),vec3(.4545)),1.);
}`

const TOOL = HEAD + LIGHT + `
in vec3 p; centroid in vec3 n, w; out vec4 o; uniform mat3 R; uniform sampler2D Hair; uniform vec3 sun;
void main(){
  vec3 N=normalize(R*n), V=normalize(-w); bool chip=p.x<-.0004; if(chip&&dot(N,V)<0.) N=-N; vec3 r=reflect(-V,N), ax=R[0]; bool wood=p.x>.555, brass=p.x>.485&&!wood; vec3 c;
  if(wood){ float g=texture(Hair,vec2(p.x*.10,(p.y+p.z*.6)*1.3)).r*.6+texture(Hair,vec2(p.x*.05,(p.y-p.z*.4)*.5)).g*.4; vec3 b=mix(vec3(.085,.033,.016),vec3(.20,.088,.042),g); c=b*(max(dot(N,sun),0.)*2.1+.35+.25*N.y)+.045*studio(w,r,ax,.05,.22);
    for(int i=0;i<nLamp;i++){ vec3 l=lamps[i]-w; float d=dot(l,l); c+=lampI[i].rgb*b*max(dot(N,l)/sqrt(d),0.)/(d+.05)*.5; } }
  else { vec3 b=brass?vec3(.9,.58,.24):vec3(.52,.54,.58); float ridge=smoothstep(.0032,.0006,min(abs(p.y),abs(abs(p.y)-.021)))*step(p.x,.48), scr=texture(Hair,vec2(p.x*.35,(p.y+p.z)*6.)).r-.5; c=b*(studio(w,r,cross(N,ax),.25,.16)*(1.+scr*.5)+amb*.3+vec3(.10,.095,.09)*(1.+scr)*(.6+p.x)+ridge*.55*max(dot(N,sun)+.25,0.)+step(p.x,.046)*step(n.x,-.3)*.55)+b*edgeI*.6*lobe(N,normalize(sun+V),ax,cross(N,ax),.35,.35); for(int i=0;i<nLamp;i++){ vec3 l=lamps[i]-w; float d=dot(l,l); c+=lampI[i].rgb*b*lobe(N,normalize(l/sqrt(d)+V),ax,cross(N,ax),.2,.2)/(d+.05)*.6; } }
  if(chip) c=vec3(1.,.50,.32)*(studio(w,r,cross(N,ax),.2,.14)*1.1+.16+edgeI*.9*lobe(N,normalize(sun+V),ax,cross(N,ax),.3,.3));
  o=vec4(film(c),1.);
}`

const FULL = `#version 300 es
layout(location=0) in vec2 a; out vec2 v; void main(){ v=vec2(a.x*.5+.5,.5-a.y*.5); gl_Position=vec4(a,.9999,1.); }`
// 背景：早上的白墙。树影慢慢地动，铜版、纸和刻刀的影子按太阳的方向一点点算出来。后来是照片，像曝光慢慢收下来；最后窗光漫进来，回到白
const BACK = HEAD + `
in vec2 v; out vec4 o; uniform vec4 lens, leafAt, fit, trayAt, fall, seg[6]; uniform mat3 R, FR; uniform vec3 T, FT, ground, sun, flat_; uniform vec2 sheet; uniform float time, lit, zb, wide, night, photo, land, day, soft, table; uniform sampler2D Sun, Shot, Tray;
// 太阳和墙上这一点之间有没有一块长方形挡着；挡得越远，影子越虚
float under(vec3 P, mat3 M, vec3 C, vec2 h){ float k=dot(sun,M[2]), t=dot(C-P,M[2])/(abs(k)<.07?(k<0.?-.07:.07):k); if(t<=0.) return 0.; vec3 d=P+sun*t-C; vec2 q=vec2(dot(d,M[0]),dot(d,M[1])), s=vec2(.012+t*.11), a=smoothstep(h+s,h-s,abs(q)); return a.x*a.y; }
void main(){
  vec3 c=ground; vec2 n=vec2(v.x*2.-1.,1.-v.y*2.); vec3 P=vec3((n-lens.zw)/lens.xy*zb,-zb);
  if(photo<1.){
    vec2 u=P.xy*leafAt.xy+leafAt.zw, d=vec2(sin(time*.61+u.y*5.+u.x*2.),.7*sin(time*.47+u.x*6.))*.0042*(.6+.4*sin(time*.23));
    vec3 wall=mix(textureLod(Sun,u+d,wide).rgb,vec3(1.,.992,.975),.16)+(hash(dot(floor(gl_FragCoord.xy),vec2(.137,.711)))-.5)*.014; wall=mix(wall,wall*vec3(.24,.225,.215),night); c=mix(ground,wall,lit);
    float s=under(P,R,T,vec2(1.)); if(flat_.z>0.) s=max(s,under(P,R,T+R[0]*(flat_.x+flat_.y)*.5,vec2((flat_.y-flat_.x)*.5,sheet.y))*flat_.z); s=max(s,under(P,FR,FT,sheet)*(1.-flat_.z)*step(.01,sheet.x)*step(-90.,FT.z));
    for(int i=0;i<6;i++) if(seg[i].x<90.){ vec2 a=P.xy-seg[i].xy, b=seg[i].zw-seg[i].xy; float h=clamp(dot(a,b)/dot(b,b),0.,1.), r=mix(.02,.11,smoothstep(.45,.85,h)); s=max(s,.9*smoothstep(r+.07,r-.05,length(a-b*h))); }
    c*=mix(vec3(1.),vec3(.78,.735,.685),s*(.5+.5*lit));
  }
  if(photo>0.){
    vec2 q=(v-fit.xy)/fit.zw; vec3 im=texture(Shot,vec2(q.x,q.y>1.?1.-(q.y-1.)*.62:q.y)).rgb; vec2 t=(q-trayAt.xy)/trayAt.zw, m=smoothstep(vec2(0.),vec2(.03),t)*smoothstep(vec2(1.),vec2(.97),t);
    im=mix(im,texture(Tray,t).rgb,m.x*m.y*(1.-land)); if(land<1.){ vec2 a=smoothstep(fall.zw+soft,fall.zw-soft*.7,abs(v-fall.xy)); im*=1.-(.30+1.6*min(soft,.2))*a.x*a.y*(1.-land); }
    float lum=dot(im,vec3(.3,.59,.11)), leaf=clamp((textureLod(Sun,vec2(1.-v.x,v.y)*vec2(.9,.8)+vec2(sin(time*.5),sin(time*.37))*.006+.05,2.5).g-.84)*7.,0.,1.); im*=1.+leaf*1.15*(1.-smoothstep(.10,.42,lum))*table;
    float e=1.-photo; if(e>0.) im=1.-pow(1.-min(im,.985),vec3(exp2(e*(5.5-2.2*length(v-vec2(.95,.7)))))); c=mix(c,mix(im,im*vec3(1.,.985,.95),e),smoothstep(0.,.5,photo));
    if(day>0.){ float k=clamp(day*2.3-length((v-vec2(.02,.05))*vec2(1.,.75)),0.,1.); k=k*k*(3.-2.*k); c=mix(1.-pow(1.-c,vec3(exp2(k*7.5))),ground,smoothstep(.55,1.,k)); }
  }
  o=vec4(c+(hash(dot(v,vec2(917.3,1311.7)))-.5)/220.,1.);
}`

/* ---------- 网格 ---------- */
function slab() {                                                             // 圆角方版：一圈圈的截面，法线跟着倒角转
  const ring = [[BEVEL, HALF, 0], [BEVEL, HALF, 8], [BEVEL * .8, HALF - DROP * .12, 22], [BEVEL * .25, HALF - DROP * .75, 30], [BEVEL * .06, HALF - DROP * 1.02, 58], [0, HALF - DROP * 1.35, 86], [0, 0, 90]]
  const all = [...ring, ...ring.slice(0, -1).reverse().map(([i, z, a]) => [i, -z, 180 - a])], v = [], idx = [], out = []
  for (let c = 0; c < 4; c++) for (let i = 0; i <= 10; i++) { const a = (c * 90 + i * 9) * RAD, s = [[1, 1], [-1, 1], [-1, -1], [1, -1]][c]; out.push([s[0] * (1 - ROUND), s[1] * (1 - ROUND), Math.cos(a), Math.sin(a)]) }
  const n = out.length
  for (const [inset, z, a] of all) for (const [x, y, c, s] of out) v.push(x + c * (ROUND - inset), y + s * (ROUND - inset), z, c * Math.sin(a * RAD), s * Math.sin(a * RAD), Math.cos(a * RAD))
  for (let k = 0; k < all.length - 1; k++) for (let i = 0; i < n; i++) { const a = k * n + i, b = k * n + (i + 1) % n; idx.push(a, a + n, b, b, a + n, b + n) }
  for (const [k, z] of [[0, 1], [all.length - 1, -1]]) { const m = v.length / 6; v.push(0, 0, z * HALF, 0, 0, z); for (let i = 0; i < n; i++) { const a = k * n + i, b = k * n + (i + 1) % n; z > 0 ? idx.push(m, a, b) : idx.push(m, b, a) } }
  return [v, idx]
}
function burin() {                                                            // 刻刀：刀尖在原点，菱形钢条，铜箍，木柄
  const v = [], idx = [], s = .021, L = .5, low = [0, 0, 0], left = [s, -s, s], right = [s, s, s], top = [2 * s, 0, 2 * s], end = p => [L, p[1], p[2]]
  const flat = (...q) => { const [a, b, c] = q, u = b.map((x, i) => x - a[i]), w = c.map((x, i) => x - a[i]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n), m = v.length / 6; for (const x of q) v.push(...x, ...n.map(k => k / l)); idx.push(m, m + 1, m + 2); if (q[3]) idx.push(m, m + 2, m + 3) }
  flat(low, end(low), end(right), right); flat(right, end(right), end(top), top); flat(top, end(top), end(left), left); flat(left, end(left), end(low), low); flat(low, right, top, left)
  { const m = v.length / 6, n = 40; for (let i = 0; i <= n; i++) { const k = i / n, a = -1.5 + k * 9.6, r = .021 - .011 * k, x = -.025 - .010 * k + r * Math.cos(a), z = .020 + r * Math.sin(a) + .012 * k, w = .0085 * Math.min(1, k * 7 + .3); for (const y of [-w, w]) v.push(x, y + .010 * k, z, Math.cos(a), 0, Math.sin(a)); if (i < n) { const q = m + i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2) } } }   // 刀尖前面卷起来的一丝铜
  const turned = (list, m) => { const base = v.length / 6; list.forEach(([x, r], i) => { const a = list[Math.max(0, i - 1)], b = list[Math.min(list.length - 1, i + 1)], dx = b[0] - a[0], dr = b[1] - a[1], l = Math.hypot(dx, dr) || 1; for (let j = 0; j < m; j++) { const t = j / m * 2 * Math.PI; v.push(x, r * Math.cos(t), s + r * Math.sin(t), -dr / l, Math.cos(t) * dx / l, Math.sin(t) * dx / l) } }); for (let i = 0; i < list.length - 1; i++) for (let j = 0; j < m; j++) { const a = base + i * m + j, b = base + i * m + (j + 1) % m; idx.push(a, b, a + m, b, b + m, a + m) } }
  turned([[.486, .02], [.488, .033], [.55, .036], [.554, .036]], 24); turned([[.556, .036], [.575, .047], [.63, .053], [.69, .056], [.75, .072], [.80, .098], [.85, .114], [.895, .115], [.93, .1], [.952, .068], [.96, .03], [.962, 0]], 44)
  return [v, idx]
}
function grid(n) { const v = [], idx = []; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) v.push(i / n * 2 - 1, j / n * 2 - 1); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1) } return [v, idx] }

/* ---------- 向量 ---------- */
const spin = (tilt, yaw, roll) => {                                           // 先在版面里转，再绕竖轴，再往后仰；按行存
  const [a, b, c] = [tilt, yaw, roll], [sa, ca, sb, cb, sc, cc] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(c), Math.cos(c)]
  const m = [cb * cc, -cb * sc, sb, sc, cc, 0, -sb * cc, sb * sc, cb]
  return [m[0], m[1], m[2], ca * m[3] + sa * m[6], ca * m[4] + sa * m[7], ca * m[5] + sa * m[8], -sa * m[3] + ca * m[6], -sa * m[4] + ca * m[7], -sa * m[5] + ca * m[8]]
}
const turn = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]
const times = (a, b) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]))
const add = (a, b, k = 1) => a.map((x, i) => x + b[i] * k), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], unit = a => { const l = Math.hypot(...a) || 1; return a.map(x => x / l) }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
// 一条轨：[[p, 值], …]。单调三次插值，关键点之间不停顿，也不冲过头
function track(...k) {
  const x = k.map(a => a[0]), y = k.map(a => a[1]), n = x.length, d = x.slice(1).map((b, i) => (y[i + 1] - y[i]) / (b - x[i])), m = y.map((_, i) => (i && i < n - 1 && d[i - 1] * d[i] > 0 ? 2 / (1 / d[i - 1] + 1 / d[i]) : 0))
  return p => { if (p <= x[0]) return y[0]; if (p >= x[n - 1]) return y[n - 1]; let i = 0; while (p > x[i + 1]) i++; const h = x[i + 1] - x[i], t = (p - x[i]) / h, u = t * t, w = u * t; return (2 * w - 3 * u + 1) * y[i] + (w - 2 * u + t) * h * m[i] + (3 * u - 2 * w) * y[i + 1] + (w - u) * h * m[i + 1] }
}

/* ---------- 分镜 ---------- */
// ax ay：版上的哪一点；nx ny d：把它放在画面哪里、离镜头多远；tilt yaw roll：度；gap：墙在后面多远；lightX lightY：窗子映在版上哪一点
const WORDS = [[.6, 2.52], [2.64, 4.5], [4.72, 6.5], [6.82, 7.88]]                                                       // 四段字各在哪一段
function script(tall) {
  const T = (wide, narrow) => track(...(tall && narrow || wide))
  return {
    tilt: track([0, tall ? 80.6 : 85], [.2, tall ? 80 : 84.6], [.85, 22], [1.2, 55], [2, 52], [2.5, 26], [2.95, 33], [3.5, 35], [4.1, 24], [4.5, 14], [5.1, 21], [6.05, 27], [6.4, 30], [7, tall ? 30.195 : 32.263]),
    yaw: track([0, 0], [.2, 0], [.85, -24], [1.2, -6], [2, 5], [2.5, 13], [2.95, 4], [3.5, 2], [4.1, 6], [4.5, 18], [5.1, 177], [6.05, 183], [6.98, 180]),
    roll: track([0, 0], [.2, 0], [.85, 5], [1.2, -23], [2, -17], [2.5, -4], [2.95, 0], [4.5, 0], [5.1, 2], [6.05, -1.5], [6.98, 0]),
    ax: track([.85, 0], [1.2, .64], [2, -.46], [2.5, 0]), ay: track([0, -1], [.15, -1], [.8, 0], [.88, 0], [1.2, -.73], [2, -.73], [2.5, 0], [5.95, 0], [6.24, -.24]),
    nx: T([[0, 0], [.2, 0], [.85, .30], [1.2, .40], [2, .22], [2.5, .20], [2.72, -.12], [2.95, -.19], [3.5, -.16], [4.1, -.05], [4.44, -.04], [4.62, .09], [5.1, .31], [6.05, .31]], [[.85, 0], [1.2, .22], [2, -.12], [2.5, 0], [3.3, .1], [3.9, .24], [4.5, .06], [5.1, 0]]),
    ny: T([[0, .27], [.2, .25], [.85, 0], [1.2, .16], [2, .20], [2.5, 0]], [[0, .3], [.85, .27], [1.2, .20], [2, .20], [2.5, .27], [6.05, .27]]),
    d: T([[0, 4.2], [.2, 4.2], [.85, 5.9], [1.2, 1.95], [2, 2.2], [2.5, 5.7], [2.95, 6.1], [3.5, 6.5], [4.1, 7.6], [4.5, 7.2], [5.1, 5.9], [5.45, 5.6], [6.03, 4.5], [6.35, 4.35]], [[0, 5], [.2, 5], [.85, 5.7], [1.2, 2.2], [2, 2.4], [2.5, 5], [3.3, 5.5], [4.1, 7], [4.5, 6.8], [5.1, 5.05], [5.45, 4.95], [6.03, 4.45], [6.35, 4.4]]),
    gap: track([0, 1.3], [.85, 1.2], [1.2, 2.4], [2, 2.2], [2.5, 1], [2.95, .8], [3.9, .7], [4.5, 1.2], [5.1, 1.1], [6.05, .7]),
    blur: track([.85, 0], [1.2, 24], [2, 22], [2.45, 0], [3.7, 0], [4.1, 34], [4.5, 20], [4.9, 0]),
    lightX: track([0, 1], [.5, -1.2], [.95, .1], [1.2, .9], [2, -.9], [2.5, -.5], [2.95, .5], [3.6, .8], [4.5, -.6], [5.1, -.7], [6.05, .1], [6.3, .5], [6.6, .4], [7, -1.02]),
    lightY: track([0, 0], [.5, 1.1], [.95, .2], [1.2, .1], [2, .2], [2.5, .6], [2.95, .1], [3.6, .4], [4.5, .5], [6.05, .5], [6.3, -.3], [6.6, .1], [7, .08]),
    key: track([0, 1.1], [.85, 1.5], [1.2, 1.25], [2, 1.35], [2.5, 1.45], [4.1, 1.2], [5, 1.35], [6.05, 1.35], [6.45, 1.7], [7, 2.1]),
    amb: track([0, .34], [.85, .2], [1.2, .15], [2.5, .2], [5.1, .185], [6.05, .19], [6.5, .17], [7, .205]),
    rake: track([.6, 0], [1.2, 6], [2, 7], [2.5, 3.4], [3, 2.2], [5, 3], [6.05, 4.2], [6.5, 3.6], [7, .8]),
    edge: track([0, 1.2], [.85, 1.4], [1.2, 1.1], [4.6, 1.4], [4.82, 2.2], [5.1, 1.3], [6.4, 1.1], [7, 2.2])
  }
}

/* ---------- 画 ---------- */
function studio(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' })
  if (!gl) throw Error('no webgl2')
  // 着色器先全部交出去编，编好了再问，不卡主线程
  const par = gl.getExtension('KHR_parallel_shader_compile'), all = []
  const program = (vert, frag) => {
    const q = gl.createProgram(), parts = [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]].map(([type, text]) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(q, s); return s }), at = []; gl.linkProgram(q)
    all.push({ done: () => !par || gl.getProgramParameter(q, par.COMPLETION_STATUS_KHR), open() {
      if (!gl.getProgramParameter(q, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(parts.map(s => gl.getShaderInfoLog(s)).join('') || gl.getProgramInfoLog(q))
      for (let i = gl.getProgramParameter(q, gl.ACTIVE_UNIFORMS); i--;) { const u = gl.getActiveUniform(q, i), name = u.name.replace('[0]', ''); at.push([name, gl.getUniformLocation(q, u.name), u.type, u.size]) }
    } })
    return val => { gl.useProgram(q); let unit = 0; for (const [name, loc, type, size] of at) { const x = val[name]
      if (type === gl.SAMPLER_2D) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, x || blank); gl.uniform1i(loc, unit++) } else if (x === undefined) continue
      else if (type === gl.FLOAT_MAT3) gl.uniformMatrix3fv(loc, true, x); else if (type === gl.INT) gl.uniform1i(loc, x)
      else if (type === gl.FLOAT) size > 1 ? gl.uniform1fv(loc, x) : gl.uniform1f(loc, x); else gl[`uniform${{ [gl.FLOAT_VEC2]: 2, [gl.FLOAT_VEC3]: 3, [gl.FLOAT_VEC4]: 4 }[type]}fv`](loc, x) } }
  }
  const rest = ms => new Promise(r => setTimeout(r, ms)), compiled = async () => { await rest(0); for (const q of all) { while (!q.done()) { if (gl.isContextLost()) return; await rest(24) } q.open() } }
  const mesh = ([v, idx], sizes) => { const a = gl.createVertexArray(); gl.bindVertexArray(a); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW); const stride = sizes.reduce((x, y) => x + y) * 4; let off = 0; sizes.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, off); off += n * 4 }); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW); return () => { gl.bindVertexArray(a); gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0) } }
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
  const texture = (src, { mip = true, wrap = false } = {}) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); src.data ? gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, src.w, src.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src.data) : gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); if (mip) gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); for (const s of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, s, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE); if (aniso && mip) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); return t }
  const small = Math.min(innerWidth, innerHeight) < 600, blank = texture({ data: new Uint8Array(4), w: 1, h: 1 }, { mip: false }), tex = {}
  const pic = async name => { const i = new Image(); i.src = art + name; await i.decode(); return i }
  // 拉丝和纸纹用的杂点，本机生成
  { const w = 256, d = new Uint8Array(w * w * 4); let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647; const f = new Float32Array(w * w).map(rnd), g = f.slice(); for (let k = 0; k < 3; k++) for (let i = 0; i < g.length; i++) g[i] = (g[i] + g[(i + 1) % g.length] + g[(i + w) % g.length] + g[(i + w - 1 + g.length) % g.length]) / 4; for (let i = 0; i < w * w; i++) { d[i * 4] = f[i] * 255; d[i * 4 + 1] = clamp((g[i] - .5) * 3 + .5) * 255; d[i * 4 + 3] = 255 } tex.Hair = texture({ data: d, w, h: w }, { wrap: true }) }
  const draw = { back: program(FULL, BACK), plate: program(SOLID, PLATE), sheet: program(SHEET_V, SHEET), tool: program(SOLID, TOOL) }
  const ready = () => Promise.all([ compiled(),
    pic('film-a-moon.webp').then(i => { tex.Moon = texture(i) }), pic('film-a-name.webp').then(i => { tex.Name = texture(i) }),
    pic(`${small ? 'p' : 'c'}-${Q.no}.webp`).then(i => {
      tex.Art = texture(i)
      const n = 384, c = el('canvas', { width: n, height: n }), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, i.height * .06, i.width, i.height * .88, 0, 0, n, n)   // 明暗：暗处刻得粗
      const im = g.getImageData(0, 0, n, n), d = im.data, l = new Float32Array(n * n); for (let k = 0; k < l.length; k++) l[k] = d[k * 4] * .3 + d[k * 4 + 1] * .59 + d[k * 4 + 2] * .11
      const many = new Uint32Array(256); for (const x of l) many[x | 0]++; const at = part => { let k = 0, sum = 0; while (k < 255 && (sum += many[k]) < part * l.length) k++; return k }, lo = at(.05), hi = at(.985); for (let k = 0; k < l.length; k++) d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = 255 * Math.pow(clamp(1 - (l[k] - lo) / (hi - lo)), 1.55)
      tex.Tone = texture({ data: new Uint8Array(d.buffer), w: n, h: n })
    }),
    document.fonts.load('400 60px Head', Q.text).then(() => { const w = small ? 1536 : 2560, h = Math.round(w * .145 / .88), c = el('canvas', { width: w, height: h }), g = c.getContext('2d'), k = w / .88; g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.textBaseline = 'middle'; const f = getComputedStyle(document.documentElement).getPropertyValue('--head')
      const fit = (text, size, x, y, sp, right) => { g.font = `400 ${size * k}px ${f}`; g.letterSpacing = sp * k + 'px'; g.textAlign = right ? 'right' : 'left'; g.fillText(text, x * k, y * k) }
      fit(Q.text, .0535, .018, .050, .0028); fit('拟题示例', .026, .019, .112, .003); fit(Q.unit, .026, .861, .112, .003, true); tex.Say = texture(c) })])
  // 横竖两套图：墙上的光一开始就要，照片快用到时再下
  const get = async (slot, name, tall) => { const i = await pic(`film-a-${name}${tall ? '-s' : ''}.webp`), old = tex[slot]; tex[slot] = texture(i); if (old) gl.deleteTexture(old) }
  const wall = tall => get('Sun', 'sun', tall), shot = tall => Promise.all([get('Shot', 'box', tall), get('Tray', 'tray', tall)])
  const shape = { full: mesh([[-1, -1, 3, -1, -1, 3], [0, 1, 2]], [2]), slab: mesh(slab(), [3, 3]), sheet: mesh(grid(72), [2]), tool: mesh(burin(), [3, 3]) }
  return { gl, tex, draw, shape, ready: ready(), wall, shot }
}

export default function (host, data) {
  const { acts, prizes, fine } = data
  document.head.append(el('link', { rel: 'stylesheet', href: new URL('./film-a.css', import.meta.url).href }))
  const c = el('canvas', { className: 'a-view', ariaHidden: 'true' })
  const list = el('ol', { className: 'a-acts' }, ...acts.map((a, i) => el('li', { className: 'a-act a-' + a.key }, el('h3', { textContent: a.name }), el('time', { textContent: a.when }), el('p', { textContent: a.say }), el('p', { className: 'you', textContent: a.you }),
    i === 3 && el('dl', { className: 'a-prizes' }, ...prizes.map(([n, v]) => el('div', {}, el('dt', { textContent: n }), el('dd', {}, String(v), el('small', { textContent: ' 元' }))))), i === 3 && el('p', { className: 'fine', textContent: fine }))))
  // 样式表晚到一步也不能把页面撑宽：手机会把整页缩小
  const pin = el('div', { className: 'a-pin' }, c, list); pin.style.cssText = 'position:sticky;top:0;height:100vh;overflow:hidden'; c.style.cssText = 'position:absolute;inset:0;display:block;width:100%;height:100%'
  host.replaceChildren(pin); host.style.height = `${(END * PACE + 1) * 100}vh`; host.style.height = `calc(${END * PACE + 1} * 100svh)`
  let tall = innerWidth / innerHeight < .9, S, plan, W = 0, H = 0, asked = false, raf = 0, p = 0, v = 0, last = 0, mx = 0, my = 0, tx = 0, ty = 0, moved = 0, quality = 1, slow = 0, beat = 0, dead = false, up = false
  const quit = () => { if (dead) return; dead = true; const box = host.getBoundingClientRect(), here = box.top < H * .5 && box.bottom > H * .5; cancelAnimationFrame(raf); document.body.classList.remove('a-night'); host.style.height = ''; host.dataset.film = 'd'; import('./film-d.js').then(m => { m.default(host, data); if (here) host.scrollIntoView({ block: 'start' }) }) }   // 退回长卷，人还留在这一段
  const open = () => { try { S = studio(c); plan = script(tall); Promise.all([S.ready, S.wall(tall)]).then(() => { up = true; wake() }, quit) } catch (e) { console.error(e); quit() } }
  c.addEventListener('webglcontextlost', e => { e.preventDefault(); quit() })
  const size = () => { const b = pin.getBoundingClientRect(); W = b.width; H = b.height; if (tall) list.style.setProperty('--box', `${Math.round(950 * W / 1024 * 1.02 - Math.max(0, Math.min(.075 * W * 1.02, (812 - H) * .5)) + 12)}px`); const k = Math.min(devicePixelRatio || 1, 2, Math.sqrt(5.4e6 / (W * H))) * quality; const w = Math.round(W * k), h = Math.round(H * k); if (c.width !== w || c.height !== h) { c.width = w; c.height = h } }
  const where = () => { const b = host.getBoundingClientRect(); return clamp(-b.top / Math.max(1, b.height - H) * END, 0, END) }

  function paint(time) {
    const gl = S.gl, X = S.tex, k = c.width / W, asp = W / H, A = plan, idle = Math.sin(time * .5), idle2 = Math.cos(time * .37)
    // 照片铺在哪里：电脑上铺满、靠左；手机上按宽度，靠上
    const shot = tall ? SHOT.tall : SHOT.wide, [iw, ih] = shot.size, scale = tall ? W / iw * 1.02 : Math.max(W / iw, H / ih), ox = tall ? -W * .01 : -Math.max(0, iw * scale - W) * (asp < 1.45 ? .22 : .05), oy = tall ? -Math.max(0, Math.min(.075 * iw * scale, (812 - H) * .5)) : (H - ih * scale) * .5
    const F = shot.f * scale / (H / 2), fin = ramp(6.42, 7, p), free_ = (1 - fin) * (p > .8 ? 1 : p / .8), lens = [F / asp, F, fin * (2 * (shot.px * scale + ox) / W - 1), fin * (1 - 2 * (shot.py * scale + oy) / H)]
    const fit = tall ? Math.max(1, 413 * (W / 390) / (.6 * H - 62)) : 1 + Math.max(0, 1.6 - asp) * .75, put = (x, y, d) => [x * d / lens[0], y * d / lens[1], -d]
    // 铜版
    const B = [A.tilt(p) + (idle * .5 + my * 1.6) * free_, A.yaw(p) + (idle2 * .7 + mx * 2.4) * free_, A.roll(p)].map(x => x * RAD), R = spin(...B), close = ramp(.85, 1.2, p) * (1 - ramp(2, 2.5, p))
    const d1 = A.d(p) * mix(fit, 1, close); let T = put(A.nx(p), A.ny(p), d1); const side = dot([R[2], R[5], R[8]], T) < 0 ? 1 : -1; T = add(T, turn(R, [A.ax(p), A.ay(p), HALF * side]), -1)
    const drop = 1.1 * (1 - ramp(6.64, 7, p))
    if (fin > 0) { const Rf = spin(shot.tilt, Math.PI, 0), to = add([shot.cx, shot.cy, -shot.d], turn(Rf, [0, 0, -(HALF - DROP)]), -1); T = add(add(T.map((x, i) => mix(x, to[i], fin)), turn(Rf, [0, 0, -drop * .55]), fin), [0, 0, 1], Math.sin(fin * Math.PI) * (tall ? .12 : .5)) }
    const at = (x, y, z = 0) => add(turn(R, [x * side, y, (HALF + z) * side]), T), N = turn(R, [0, 0, side]), zb = -T[2] + A.gap(p)
    // 灯：窗子映在版上指定的那一点，灯就放在那一点的镜面方向上
    const spot = at(A.lightX(p) + mx * .25 + idle * .05, A.lightY(p) - my * .25 + idle2 * .04), vd = unit(spot.map(x => -x)), rr = unit(add(N.map(x => 2 * dot(N, vd) * x), vd, -1)), keyC = add(spot, rr, 5), u = unit(cross([0, 1, .001], rr)), vv = cross(rr, u), kI = A.key(p)
    const aIn = A.amb(p), rakeAz = track([.6, 90], [1.2, 60], [2, 118], [2.6, 80], [4.9, 130], [6.05, 60], [7, 100])(p) * RAD + mx * .3 + idle * .06, rakeDir = unit(turn(R, [Math.cos(rakeAz) * .93 * side, Math.sin(rakeAz) * .93, .36 * side]))
    // 刻刀：第一幕一把，第三幕六把
    const tools = [], title = track([1.14, .045], [2.02, .97])(p), pic = ramp(1.86, 2.5, p), work = Array(6).fill(p > 6.05 ? 1.2 : 0), sector = tall ? 0 : Math.PI / 6
    if (p > .8 && p < 2.4) { const x = -(title * 2 - 1), busy = ramp(1.08, 1.18, p) * (1 - ramp(1.98, 2.05, p)), s = title * 95, out = 1 - ramp(.86, 1.14, p) + ramp(2, 2.36, p); tools.push({ x: x + .006 * Math.sin(s * 2.1) * busy, y: -.735 + .028 * Math.sin(s) * busy, az: (66 + 5 * Math.sin(title * 5)) * RAD, el: .30 + .2 * out, out: out * 1.6, rise: .5, on: 1 - out, glow: .15 }) }
    const naming = track([6.17, 0], [6.46, 1.01])(p)
    if (p > 4.8 && p < 6.75) for (let i = 0; i < 6; i++) {
      const o = [3, 0, 5, 2, 4, 1][i], a = o * 60 * RAD + sector, t0 = 4.98 + i * .11, q = clamp((p - t0) / (6.03 - t0)), out = 1 - ramp(t0 - .17, t0 + .02, p) + ramp(6.04, 6.34, p) * 1.7, far = (tall ? 1.12 : 1.3) * (1 - (q * 1.2 - .06)), near_ = tall && Math.sin(a) < -.1 ? .78 : 9, w = Math.min(far, near_) * .5 * Math.sin(q * 26 + i * 2) * ramp(0, .32, q), lx = clamp(far, .05, near_)
      work[o] = p > 6.05 ? 1.2 : q
      if (i === 3 && p > 6.02) { const go = ramp(6.02, 6.16, p), hop = Math.sin(go * Math.PI) * .16, off = ramp(6.46, 6.72, p) * 1.8, n = naming * 60; tools.push({ x: mix(Math.cos(a) * .05, -.85 + 1.7 * naming, go), y: mix(Math.sin(a) * .05, -.83 + (p < 6.46 ? .045 * Math.sin(n) : 0), go), az: mix(a - 2 * Math.PI, -.95, go), el: .30 + .1 * off, out: off + hop, rise: .6, on: clamp(1 - off - hop * 2), glow: 1 }); continue }
      if (out > 1.65) continue
      const away = tall || Math.cos(a) > -.1 ? 0 : -Math.sign(Math.sin(a)) * ramp(6.04, 6.2, p) * .95
      tools.push({ x: Math.cos(a) * lx - Math.sin(a) * w, y: Math.sin(a) * lx + Math.cos(a) * w, az: a + away + .12 * Math.sin(q * 26 + i), el: .30 + .15 * out, out: out * (tall ? .45 : 1.4), rise: tall ? 2.6 : .5, on: clamp(1 - out), glow: 1 })
    }
    const reach = tall && p > 4 ? .8 : 1, lampI = [], lamps = [], place = [], seg = [], cast = q => { const s = (q[2] + zb) / SUN[2]; return [q[0] - SUN[0] * s, q[1] - SUN[1] * s] }
    for (const [i, g] of tools.entries()) { const ca = Math.cos(g.az), sa = Math.sin(g.az), base = [g.x + ca * g.out, g.y + sa * g.out, g.out * g.rise]; lamps.push(...at(g.x + ca * .10, g.y + sa * .10, .30 + g.out)); lampI.push(...[1, .87, .74].map(x => x * .17 * g.on * g.glow), 0); place.push(g.x, g.y, g.az, clamp(g.on)); seg.push(...cast(at(...base)), ...cast(at(base[0] + ca * .95 * reach, base[1] + sa * .95 * reach, base[2] + .95 * reach * Math.sin(g.el)))) }
    while (lamps.length < 18) lamps.push(0, 0, 99); while (lampI.length < 24) lampI.push(0); while (place.length < 24) place.push(0); while (seg.length < 24) seg.push(99)
    // 纸
    const lay = p < 3.31, half = [tall ? 1.16 : 1.22, tall ? 1.36 : 1.42], mid = [0, -.10], onX = half[0], fold = lay ? mix(-onX - .05, onX + .9, ramp(2.93, 3.24, p)) : mix(onX + .05, -onX - .6, ramp(3.32, 3.92, p)), foldR = lay ? .75 : mix(.32, .5, ramp(3.32, 3.82, p)), over = lay ? 1.15 : mix(.2, Math.PI, ramp(3.32, 3.7, p)), free = ramp(3.56, 4.06, p), gone = ramp(4.42, 4.84, p), paperOn = p > 2.93 && p < 4.86
    const FR = spin((3 + idle * .8) * RAD + my * .03, (tall ? -6 : 11) * RAD + mx * .05 + idle2 * .012 - gone * .5, (tall ? 1.4 : -1.6) * RAD), FT = put(tall ? mix(.0, -.3, gone) : mix(-.37, -1.7, gone), tall ? mix(.272, 2.3, gone) : mix(-.045, .5, gone) + idle * .004, (tall ? mix(5.6, 4.6, gone) : mix(6.75, 4.6, gone)) * fit)
    const focus = p > 3.6 && p < 4.7 ? mix(-at(0, 0)[2], -FT[2], ramp(3.6, 3.95, p) * (1 - ramp(4.42, 4.68, p))) : -at(A.ax(p), A.ay(p))[2]
    // 树影的图怎样铺在墙上
    const ia = tall ? 900 / 1350 : 16 / 9, near = mix(.94, .72, close), cover = [Math.min(1, asp / ia) * near, Math.min(1, ia / asp) * near], leafAt = [.5 * cover[0] * lens[0] / zb, -.5 * cover[1] * lens[1] / zb, .5 + (tall ? 0 : -.03) + mx * .006, .5]
    const base = { ...X, lens, time, sun: SUN, leafAt, focus, blur: A.blur(p) * k * (H / 900), px: 2 / (F * c.height), keyC, keyU: u.map(x => x * mix(.82, .5, fin)), keyV: vv.map(x => x * mix(1.05, .95, fin)), keyI: [1, .965, .92].map(x => x * kI * 1.5), rimC: [5.2, .6, -9.5], rimU: [0, 2.6, 0], rimV: [.34, 0, .38], rimI: [.8, .9, 1].map(x => x * mix(2, .9, fin)), amb: [1, .97, mix(.95, .85, fin)].map(x => x * aIn), rake: [...rakeDir, A.rake(p)], edgeI: A.edge(p), wallI: .5 * (1 - .8 * fin), glint: 1 - ramp(.12, .42, p), lamps, lampI, nLamp: tools.length, pic, title, work, sector, naming }
    const photo = ramp(6.46, 6.96, p), land = ramp(7, 7.2, p), day = clamp((p - 7.8) / .42)
    const cs = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([x, y]) => { const q = at(x, y, -2 * HALF - drop * .55); return [.5 + .5 * (F / asp * q[0] / -q[2] + lens[2]), .5 - .5 * (F * q[1] / -q[2] + lens[3])] }), xs = cs.map(q => q[0]), ys = cs.map(q => q[1]), fall = [(Math.min(...xs) + Math.max(...xs)) / 2 + .006, (Math.min(...ys) + Math.max(...ys)) / 2 + .008, (Math.max(...xs) - Math.min(...xs)) / 2 * .95, (Math.max(...ys) - Math.min(...ys)) / 2]
    gl.viewport(0, 0, c.width, c.height); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.clear(gl.DEPTH_BUFFER_BIT); gl.depthMask(false)
    S.draw.back({ ...base, R, T, FR, FT, zb, wide: close * 3, night: +dark(), lit: ramp(.02, .55, p), sheet: paperOn && p > 3.3 ? half : [0, half[1]], flat_: paperOn && free < 1 ? [Math.min(-onX, lay ? 9 : 2 * fold - onX + Math.PI * foldR), Math.min(onX, fold + foldR * .8), 1 - free] : [0, 0, 0], seg, ground: ground(), photo, land, day, table: 1, fall, soft: mix(.16, .012, ramp(6.68, 7, p)), fit: [ox / W, oy / H, iw * scale / W, ih * scale / H], trayAt: [shot.tray[0] / iw, shot.tray[1] / ih, (shot.tray[2] - shot.tray[0]) / iw, (shot.tray[3] - shot.tray[1]) / ih] }); S.shape.full(); gl.depthMask(true)
    if (land < 1) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); S.draw.plate({ ...base, R, T, side, age: ramp(6.05, 6.6, p) * .55, roll: mix(-1.5, 1.6, ramp(2.46, 2.72, p)), wipe: mix(-1.5, 1.7, ramp(2.64, 2.95, p)), fold: paperOn && free < 1 ? fold : 9, foldR, shade: .7 * (1 - free), tool: place, show: 1 - land }); S.shape.slab(); gl.disable(gl.BLEND) }
    for (const g of tools) if (g.out < 2.2) { const dir = [Math.cos(g.az) * Math.cos(g.el), Math.sin(g.az) * Math.cos(g.el), Math.sin(g.el)], x = [dir[0] * side, dir[1], dir[2] * side], y0 = unit(cross([0, 0, side], x)), z0 = cross(x, y0), m = [x[0], y0[0], z0[0], x[1], y0[1], z0[1], x[2], y0[2], z0[2]]; S.draw.tool({ ...base, R: times(R, m).map(x => x * reach), T: at(g.x + Math.cos(g.az) * g.out, g.y + Math.sin(g.az) * g.out, g.out * g.rise) }); S.shape.tool() }
    if (paperOn) for (const j of free < 1 ? [0] : [0, 1, 2]) {                                                              // 一批不止一张：到眼前以后，底下又错开两张
      const fan = j && ramp(4.02, 4.3, p), s = j === 1 ? 1 : -1, off = j ? [s * .17 * fan, -.06 * s * fan, -.02 * j] : [0, 0, 0]
      S.draw.sheet({ ...base, R, T, fold, foldR, turn: over, free, bend: .09 + .03 * idle2, tiltA: lay ? 0 : -.5 * (1 - ramp(3.32, 3.7, p)), FR: j ? times(FR, spin(0, 0, -s * .046 * fan)) : FR, FT: add(FT, turn(FR, off)), below: j ? [off[0], off[1], -s * .046 * fan, fan] : [0, 0, 0, 0], sheet: half, mid, tint: ramp(3.86, 4.28, p), press: ramp(3.2, 3.3, p), pic: 1, title: 1 }); S.shape.sheet()
    }
    ;[...list.children].forEach((li, i) => { const [a, b] = WORDS[i], o = ramp(a, a + .13, p) * (1 - ramp(b - .11, b, p)); li.style.opacity = o.toFixed(3) })
    const box = host.getBoundingClientRect(); document.body.classList.toggle('a-night', box.top < 30 && box.bottom > H * .9 && p > 6.8 && p < 8.02)
  }
  const dark = () => document.documentElement.dataset.theme === 'dark'
  let page = null; const ground = () => page ??= (getComputedStyle(document.body).backgroundColor.match(/\d+/g) || [255, 255, 255]).slice(0, 3).map(x => x / 255)
  new MutationObserver(() => { page = null; wake() }).observe(document.documentElement, { attributeFilter: ['data-theme'] })

  function frame(now) {
    raf = 0; if (dead) return
    const dt = Math.min(.05, (now - last) / 1000 || .016), box = host.getBoundingClientRect(); last = now
    if (box.bottom < -40 || box.top > innerHeight + 40 || document.hidden) { document.body.classList.remove('a-night'); return }
    const want = where(); if (Math.abs(want - p) > 1.6) { p = want; v = 0 }                                                       // 隔得远就直接到，不倒带
    const w0 = 15, acc = w0 * w0 * (want - p) - 2 * w0 * v; v += acc * dt; p += v * dt; if (Math.abs(want - p) < 2e-4 && Math.abs(v) < 2e-3) { p = want; v = 0 }   // 临界阻尼
    mx = mix(mx, tx, 1 - Math.exp(-dt * 4)); my = mix(my, ty, 1 - Math.exp(-dt * 4))
    if (!asked && p > 2) { asked = true; S.shot(tall).then(wake, quit) }
    const still = now - moved > 500 && p === want && Math.abs(tx - mx) + Math.abs(ty - my) < .02
    if (up && !(still && beat++ % 2)) { size(); paint(now / 1000) }   // 没人动的时候少画一半
    const busy = now - moved < 400; if (busy && dt > .024) { if (++slow > 14 && quality > .55) { quality *= .82; slow = 0 } } else slow = Math.max(0, slow - 1)
    raf = requestAnimationFrame(frame)
  }
  function wake() { if (!raf && !dead) { last = performance.now(); raf = requestAnimationFrame(frame) } }
  addEventListener('scroll', () => { moved = performance.now(); wake() }, { passive: true }); document.addEventListener('visibilitychange', wake)
  if (matchMedia('(hover:hover)').matches) pin.addEventListener('pointermove', e => { tx = e.clientX / innerWidth * 2 - 1; ty = e.clientY / innerHeight * 2 - 1 })
  addEventListener('resize', () => { const t = innerWidth / innerHeight < .9; if (t !== tall && S) { tall = t; plan = script(tall); S.wall(tall).catch(() => {}); if (asked) S.shot(tall).catch(() => {}) } wake() })
  size(); p = where(); open(); wake()
}
