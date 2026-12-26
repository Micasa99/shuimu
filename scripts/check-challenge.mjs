// 第二版比赛首页的走查：停手停在完整的一幕，二十六站一站不落，一句话能带进写作页，没有 WebGL、关掉动效、手机上都看得全。只看不发布。
// node scripts/check-challenge.mjs [检查的名字]，截图和数据都不留。WK=1 换成 WebKit，BASE 换地址。
import {chromium,webkit} from 'playwright'
import assert from 'node:assert/strict'
const base=process.env.BASE||'http://127.0.0.1:4300/challenge/',home=base+'tracks'
const browser=await(process.env.WK?webkit.launch():chromium.launch({args:['--use-mock-keychain','--password-store=basic','--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']}))
const open=async({w=1280,h=800,url=home,init,...more}={})=>{
 const c=await browser.newContext({viewport:{width:w,height:h},isMobile:w<600&&!process.env.WK,hasTouch:w<600,locale:'zh-CN',...more}),p=await c.newPage()
 p.bad=[];p.setDefaultTimeout(12000)
 p.on('pageerror',e=>p.bad.push(e.message));p.on('console',m=>{if(m.type()==='error')p.bad.push(m.text())});p.on('response',r=>{if(r.status()>=400)p.bad.push(r.status()+' '+r.url())})
 await p.addInitScript(eyes);if(init)await p.addInitScript(init)
 await p.goto(url);await p.waitForSelector('.reel li',{state:'attached'});return p
}
const done=async p=>{assert.deepEqual(p.bad,[]);await p.context().close()}
// 眼睛看到的：没隐藏、在画面里，连同祖先一起算不透明
const eyes=()=>{window.shown=e=>{if(!e.checkVisibility({visibilityProperty:true}))return false;let o=1;for(;e;e=e.parentElement)o*=getComputedStyle(e).opacity;return o>.5}}
const seen=(p,sel)=>p.evaluate(sel=>[...document.querySelectorAll(sel)].filter(e=>shown(e)&&(r=>r.width&&r.right>4&&r.left<innerWidth-4&&r.bottom>0&&r.top<innerHeight)(e.getBoundingClientRect())).map(e=>e.innerText.replace(/\s+/g,'')),sel)
const calm={reducedMotion:'reduce'}
const checks={
 async 停手只停在完整的一幕(){
  const p=await open()
  const r=await p.evaluate(async()=>{const {rest,state,stops}=await import('./landing-2.js'),end=stops.at(-1),all=Array.from({length:4200},(_,i)=>i/4200*end).map(s=>[s,rest(s)]);return {all,kinds:all.map(([,t])=>{const x=state(t);return [x.kind,x.t]}),stops,rested:stops.map(s=>rest(s))}})
  assert.equal(r.stops.length,26)                                              // 首屏、十六题、八句赛制、写一道
  assert.ok(r.all.every(([,t],i)=>!i||t>=r.all[i-1][1]-2e-3),'往前滚，画面不倒退')
  assert.ok(r.kinds.every(([k,t])=>!['chapter','turn','deal','fold'].includes(k)||t<1e-6||t>1-1e-6),'不停在换场半路')
  assert.deepEqual(r.rested,r.stops,'每一站自己就是停得住的地方')
  await p.evaluate(()=>scrollTo({top:innerHeight*2.02,behavior:'instant'}));await p.waitForTimeout(2200)
  assert.equal((await seen(p,'.card.now')).length,1,'停下时正好一张题卡在前面')
  await done(p)
 },
 async 滚轮忽快忽慢画面也不倒退(){
  const p=await open();await p.mouse.move(640,300)
  await p.evaluate(()=>{window.log=[];const li=[...document.querySelectorAll('.reel li')],at=()=>li.reduce((n,e)=>n+(+e.style.getPropertyValue('--p')||0)*e.style.getPropertyValue('--len'),0);const f=t=>{log.push([t,at()]);requestAnimationFrame(f)};requestAnimationFrame(f)})
  for(let i=0;i<34;i++){await p.mouse.wheel(0,[90,260,40,420][i%4]);await p.waitForTimeout([30,60,420,20,900][i%5])}
  await p.waitForTimeout(1200)
  const r=await p.evaluate(()=>{const d=log.slice(1).map(([t,v],i)=>[v-log[i][1],Math.max(8,t-log[i][0])/1000]);return {back:Math.max(...d.map(([v])=>-v)),fast:Math.max(...d.map(([v,t])=>v/t)),end:log.at(-1)[1]}})
  assert.ok(r.end>4,'走出去了 '+r.end);assert.ok(r.back<.004,'倒退了 '+r.back);assert.ok(r.fast<10,'跳了一下，每秒 '+r.fast+' 屏')
  await done(p)
 },
 async 按右键走完二十六站(){
  const p=await open(calm)
  const want=await p.evaluate(async()=>{const {tracks,beats}=await import('./tracks.js');return [...tracks.flatMap(t=>t.q.map(q=>q.ask)),...beats.map(b=>b.head.replaceAll('<wbr>',''))].map(x=>x.replace(/\s+/g,''))})
  assert.deepEqual((await seen(p,'.lead h1')).map(x=>x.replace(/\s/g,'')),['这一次，出题人也在等答案。'])
  for(const text of want){
   await p.keyboard.press('ArrowRight')
   await p.waitForFunction(text=>!document.querySelector('.swap')&&[...document.querySelectorAll('.card.now h3,.beats h2')].some(e=>getComputedStyle(e.closest('.deck,article')).visibility==='visible'&&e.innerText.replace(/\s+/g,'')===text),text)
  }
  await p.keyboard.press('ArrowRight');await p.waitForFunction(()=>getComputedStyle(document.querySelector('.write')).opacity==='1')
  assert.ok(await p.evaluate(()=>[...document.querySelectorAll('.card img')].every(i=>i.src&&i.complete&&i.naturalWidth)),'十六张插图都到了')
  await done(p)
 },
 async 字不出格也不压字(){
  // 每一幕的字都在画面里；讲赛制的字、题卡和放映条互不相叠
  const sizes=[[1728,1037],[1440,900],[1280,720],[1024,768],[390,844],[360,640]]
  await Promise.all(sizes.map(async([w,h])=>{
   const p=await open({w,h,...calm})
   const bad=await p.evaluate(async()=>{
    const {stops,go}=await import('./landing-2.js'),out=[],box=e=>e.getBoundingClientRect()
    for(const [n,s] of stops.entries()){
     go(s);await new Promise(r=>setTimeout(r,70));for(let i=0;i<60&&document.querySelector('.swap');i++)await new Promise(r=>setTimeout(r,50));await new Promise(r=>setTimeout(r,60))
     const text=[...document.querySelectorAll('.lead h1,.lead .acts>*,.card.now h3,.card.now .check,.card.now .src,.beats h2 span,.beats p,.write h2,.write textarea,.write .act,.write .fine,.reel.shown .play')].filter(shown).map(e=>[e,box(e)]).filter(([,r])=>r.width)
     for(const [e,r] of text)if(r.left<-1||r.right>innerWidth+1||r.top<0||r.bottom>innerHeight+1)out.push([n,'出格',e.className||e.tagName,e.innerText?.slice(0,12)])
     for(const [i,[a,x]] of text.entries())for(const [b,y] of text.slice(i+1))if(!a.contains(b)&&!b.contains(a)&&x.left<y.right-2&&y.left<x.right-2&&x.top<y.bottom-3&&y.top<x.bottom-3)out.push([n,'相叠',(a.innerText||a.tagName).slice(0,10),(b.innerText||b.tagName).slice(0,10)])
    }
    if(document.documentElement.scrollWidth>innerWidth+1)out.push('横向能滚动')
    // 离开舞台的路上、停在日程时，页头都有底，舞台里的字从它后面过
    const plan=document.querySelector('#plan'),end=plan.offsetTop-innerHeight
    for(const y of [end+40,end+innerHeight/2,null]){
     y===null?plan.scrollIntoView():scrollTo({top:y,behavior:'instant'});await new Promise(r=>setTimeout(r,700))
     if(getComputedStyle(document.querySelector('.mast')).backgroundColor==='rgba(0, 0, 0, 0)')out.push(['页头没有底',y===null?'日程':y-end])
    }
    return out
   })
   assert.deepEqual(bad,[],w+'×'+h)
   await done(p)
  }))
 },
 async 一句话带进写作页(){
  const p=await open()
  await p.click('.lead [data-go=write]');await p.waitForFunction(()=>document.activeElement?.name==='title')
  await p.keyboard.press('Enter');assert.match(await p.innerText('#notice'),/先写一句/);assert.ok(p.url().startsWith(home),'空着不离开')
  await p.fill('.write textarea','塔檐没动，镜头为什么在抖？');await p.keyboard.press('Enter')
  await p.waitForSelector('form[data-draft] [name=title]')
  assert.equal(await p.inputValue('form[data-draft] [name=title]'),'塔檐没动，镜头为什么在抖？')
  await done(p)
 },
 async 自动放映一碰就停(){
  const p=await open({url:home+'#t2'})
  await p.waitForFunction(()=>scrollY>innerHeight*3&&!document.querySelector('.swap'))
  const at=()=>p.evaluate(()=>scrollY);const a=await at()
  await p.click('.play');await p.waitForTimeout(1500);const b=await at();assert.ok(b>a+20,'在往前走')
  await p.mouse.move(640,300);await p.mouse.wheel(0,30);await p.waitForTimeout(500);const c=await at();await p.waitForTimeout(700)
  assert.equal(await p.getAttribute('.play','aria-pressed'),'false');assert.ok(Math.abs(await at()-c)<60,'停住了')
  await done(p)
 },
 async 指到哪格哪格变宽(){
  const p=await open(),w=()=>p.evaluate(()=>[...document.querySelectorAll('.slats li')].map(e=>e.getBoundingClientRect().width))
  await p.mouse.move(800,300);await p.waitForTimeout(1400);const x=await w()
  assert.ok(x[2]>x[0]*1.3,'指着的一格变宽');assert.ok(Math.abs(x.reduce((a,b)=>a+b)-1280)<3,'四格仍然铺满')
  await p.mouse.click(800,300);await p.waitForFunction(()=>getComputedStyle(document.querySelectorAll('.chapters article')[2]).visibility==='visible'&&!document.querySelector('.swap'))
  await done(p)
 },
 async 没有WebGL也看得全(){
  const p=await open({...calm,init:()=>{const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,...a){return k==='webgl2'?null:g.call(this,k,...a)}}})
  assert.ok(await p.evaluate(()=>document.documentElement.classList.contains('flat')))
  const pics=await p.evaluate(async()=>{const {stops,go}=await import('./landing-2.js'),got=new Set();for(const s of stops){go(s);await new Promise(r=>setTimeout(r,130));got.add(getComputedStyle(document.querySelector('.still')).backgroundImage)}
   const all=[...got].filter(x=>x!=='none').map(x=>x.slice(5,-2)),ok=await Promise.all(all.map(async u=>{const i=new Image();i.src=u;await i.decode();return i.naturalWidth>1000}));return [all.length,ok.every(Boolean)]})
  assert.deepEqual(pics,[25,true],'十六幕和山的九个镜头各有一张')
  await p.evaluate(async()=>{const {stops,go}=await import('./landing-2.js');go(stops[0])});await p.waitForTimeout(400)
  assert.equal(await p.evaluate(()=>new Set([...document.querySelectorAll('.hall .slats li')].map(e=>getComputedStyle(e).backgroundImage).filter(x=>x!=='none')).size),4,'首屏四格各有一张')
  const q=await open(calm);assert.ok(!await q.evaluate(()=>document.documentElement.classList.contains('flat')),'减少动态效果只是不动，画面照样在');await done(q)
  p.bad=p.bad.filter(x=>!/webgl/i.test(x));await done(p)
 },
 async 手机上左右划(){
  const p=await open({w:390,h:844,url:home+'#t2'}),c=await p.context().newCDPSession(p),now=()=>p.evaluate(()=>[...document.querySelectorAll('.card.now')].find(e=>getComputedStyle(e.parentElement).visibility==='visible')?.querySelector('h3').innerText)
  await p.waitForFunction(()=>scrollY>innerHeight*3&&!document.querySelector('.swap'))
  const swipe=async(a,b)=>{await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:a,y:320}]});for(let i=1;i<=6;i++)await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:a+(b-a)*i/6,y:320}]});await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(1800)}
  await swipe(320,90);const one=await now();await swipe(320,90);const two=await now();await swipe(90,320)
  assert.ok(one&&two&&one!==two);assert.equal(await now(),one,'划回来还是上一张')
  await done(p)
 }
}
const only=process.argv[2],list=Object.entries(checks).filter(([n])=>(!only||n.includes(only))&&!(process.env.WK && n==='手机上左右划'));let bad=0
// 一次开三页，再多显卡就不够用了
await Promise.all([0,1,2].map(async()=>{for(let x;(x=list.shift());){const t=Date.now();let late;try{await Promise.race([x[1](),new Promise((_,no)=>{late=setTimeout(()=>no(Error('60 秒没有走完')),6e4)})]);console.log('ok   '+x[0],((Date.now()-t)/1000).toFixed(1)+' s')}catch(e){bad++;console.log('FAIL '+x[0]+'\n     '+String(e.message).slice(0,1500))}clearTimeout(late)}}))
await browser.close();process.exit(bad?1:0)
