import { illustrationFor, artworkURL, declaredDiscipline } from '../kit/graphics/research/match.js'
import { trialDrafts } from '../submit/drafts.js'
import { news, resources, problems, events, menu, contestURL, exampleURL } from './library.js'

const $ = s => document.querySelector(s)
const $$ = s => Array.from(document.querySelectorAll(s))
const icon = id => '<svg aria-hidden="true"><use href="#i-'+id+'"/></svg>'
const esc = text => String(text).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const today = '2026-12-18'
const args = new URLSearchParams(location.search)
const isDark = () => document.documentElement.dataset.theme==='dark'
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const mobile = matchMedia('(max-width: 720px)')
const goLink = (label,url,cls='') => '<a class="'+cls+'" href="'+esc(url)+'"'+
  (/^https?:/.test(url)?' target="_blank" rel="noopener noreferrer"':'')+'>'+esc(label)+icon(/^https?:/.test(url)?'out':'go')+'</a>'
const openBtn = (id,label,cls='') => '<button class="'+cls+'" data-open="'+id+'">'+label+'</button>'
let hintTimer
function notify(message) {
  $('#toast').textContent=message
  clearTimeout(hintTimer)
  hintTimer=setTimeout(()=>$('#toast').textContent='',3200)
}
function remember(k,val) {
  try {localStorage.setItem('shuimu-campus-'+k,val);return true}
  catch {notify('浏览器无法保存，离开前请下载需要保留的内容。');return false}
}
function read(k,def) {
  try {return JSON.parse(localStorage.getItem('shuimu-campus-'+k))??def} catch {return def}
}

// 导航用同一份目录，窄屏时菜单放进所选栏目之下。
const mast=$('.mast'),nav=$('#nav'),burger=$('#burger'),dropdown=$('.dropdown')
const navButtons=menu.map((item,i)=>{
  const button=document.createElement('button')
  button.innerHTML=item.name+icon('right')
  button.setAttribute('aria-expanded','false')
  button.setAttribute('aria-controls','menu')
  nav.append(button)
  button.addEventListener('click',()=>showMenu(currentMenu===i && !hovering ? -1 : i))
  button.addEventListener('pointerenter',e=>{
    if(e.pointerType!=='mouse'||mobile.matches)return
    clearTimeout(menuTimer)
    if(currentMenu!==i)menuTimer=setTimeout(()=>showMenu(i,true),170)
  })
  button.addEventListener('pointerleave',()=>clearTimeout(menuTimer))
  return button
})
let currentMenu=-1,menuTimer,hovering=false
function showMenu(i,hover=false){
  clearTimeout(menuTimer)
  currentMenu=i
  hovering=hover
  navButtons.forEach((b,j)=>b.setAttribute('aria-expanded',String(j===i)))
  dropdown.hidden=i<0
  if(i<0)return
  if(mobile.matches)navButtons[i].after(dropdown)
  else mast.append(dropdown)
  const item=menu[i]
  $('#menu').innerHTML='<section><h2>'+item.name+'</h2><div class="line"></div></section>'+
    item.groups.map(([title,...items])=>'<div><h3>'+title+'</h3>'+items.map(([name,where,tag])=>{
      if(where.startsWith('#'))return '<a href="'+where+'" data-tab="'+(tag||'')+'">'+name+'</a>'
      if(where.includes('/'))return goLink(name,where)
      return '<button data-open="'+where+'" data-seed="'+(tag||'')+'">'+name+'</button>'
    }).join('')+'</div>').join('')
}
function closeMenu(){
  showMenu(-1)
  mast.classList.remove('expanded')
  burger.setAttribute('aria-expanded','false')
}
burger.onclick=()=>{
  if(mast.classList.contains('expanded'))return closeMenu()
  mast.classList.add('expanded')
  burger.setAttribute('aria-expanded','true')
}
mobile.addEventListener('change',closeMenu)
mast.addEventListener('pointerleave',()=>{if(!mobile.matches){clearTimeout(menuTimer);menuTimer=setTimeout(closeMenu,220)}})
mast.addEventListener('pointerenter',()=>clearTimeout(menuTimer))
mast.addEventListener('focusout',e=>{if(e.relatedTarget && !mast.contains(e.relatedTarget))closeMenu()})
mast.addEventListener('keydown',e=>{
  const i=navButtons.indexOf(e.target)
  if(i>=0 && ['ArrowDown','Enter',' '].includes(e.key)){
    e.preventDefault();showMenu(i);$('#menu :is(button,a)').focus()
  }
})
document.addEventListener('pointerdown',e=>{if(!mast.contains(e.target))closeMenu()})

// 默认停在第一张。轮播和视频的播放都可以由读者控制。
const hero=$('.hero'),video=$('.hero video'),slides=$$('[data-slide]'),tabs=$$('[data-go]')
let active=0, rotation,playing=false,pausedFilm=false
function filmPath(){return './campus/img/wake'+(isDark()?'-dark':'')}
function updateFilm(){
  const wanted=filmPath()
  if(video.getAttribute('src')!==wanted+'.mp4'){
    video.poster=wanted+'.webp'
    video.src=wanted+'.mp4'
  }
  if(active===1 && !document.hidden && !pausedFilm && !$('dialog').open)video.play().catch(()=>{})
  else video.pause()
}
function schedule(){
  clearTimeout(rotation)
  if(playing && !document.hidden && !$('dialog').open)rotation=setTimeout(()=>selectSlide(active+1),9000)
}
function autoplay(on){
  playing=on
  const label=on?'暂停轮播':'自动轮播'
  $('#play').setAttribute('aria-label',label)
  $('#play').title=label
  $('#play').innerHTML=icon(on?'pause':'play')
  schedule()
}
function selectSlide(i){
  active=(i+slides.length)%slides.length
  slides.forEach((slide,k)=>{
    slide.hidden=k!==active
    if(active===k)tabs[k].setAttribute('aria-current','true')
    else tabs[k].removeAttribute('aria-current')
  })
  pausedFilm=reduce.matches
  updateFilm();schedule()
}
const filmBtn=document.createElement('button')
filmBtn.className='film-toggle'
video.after(filmBtn)
function filmLabel(){
  filmBtn.innerHTML=icon(video.paused?'play':'pause')
  filmBtn.title=video.paused?'播放模拟':'暂停模拟'
  filmBtn.setAttribute('aria-label',filmBtn.title)
}
filmLabel();video.onplay=filmLabel;video.onpause=filmLabel
filmBtn.onclick=()=>{pausedFilm=!video.paused;updateFilm()}
let slideTimer
function manual(i){
  autoplay(false)
  selectSlide(i)
  // Coalesce swipes and key repeats before updating the shareable URL.
  clearTimeout(slideTimer)
  slideTimer=setTimeout(syncSlideURL,180)
}
function syncSlideURL(){
  const url=new URL(location.href)
  if(active===0)url.searchParams.delete('slide')
  else url.searchParams.set('slide',slides[active].dataset.slide)
  if(url.href!==location.href)history.replaceState(history.state,'',url)
}
tabs.forEach((b,i)=>b.onclick=()=>{
  manual(i)
  b.focus({preventScroll:true})
})
$('#play').onclick=()=>autoplay(!playing)
hero.addEventListener('keydown',e=>{
  const dir={ArrowLeft:-1,ArrowRight:1}[e.key]
  if(dir){e.preventDefault();manual(active+dir);tabs[active].focus()}
})
let pointer
hero.addEventListener('touchstart',e=>{pointer=e.touches[0]}, {passive:true})
hero.addEventListener('touchend',e=>{
  if(!pointer)return
  const d=e.changedTouches[0],x=d.clientX-pointer.clientX,y=d.clientY-pointer.clientY
  if(Math.abs(x)>48 && Math.abs(x)>1.4*Math.abs(y))manual(active+(x<0?1:-1))
  pointer=null
},{passive:true})
document.addEventListener('visibilitychange',()=>{updateFilm();schedule()})
$('#theme').onclick=()=>{
  const t=isDark()?'light':'dark'
  document.documentElement.dataset.theme=t
  try {localStorage.setItem('shuimu:theme',t)} catch {notify('当前浏览器无法保存明暗偏好。')}
}
new MutationObserver(updateFilm).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
if(['winter','series'].includes(args.get('cover'))){
  const variant='./campus/img/call-'+args.get('cover')+'.webp'
  $('[data-slide=call] img').src=variant
  $$('[data-slide=call] source').forEach(s=>s.srcset=variant)
  hero.classList.add('alternative')
}
selectSlide(Math.max(0,slides.findIndex(el=>el.dataset.slide===args.get('slide'))))

const shortDate=d=>'<time datetime="2026-'+d+'">'+d.replace('-','.')+'</time>'
function newsRow(n,lead=false){
  const name='<span class="name">'+n.name+'</span>'
  const full=lead && '<img src="'+n.img+'" alt=""><span>'+name+'<span class="by">'+n.by+'<i></i>'+shortDate(n.date)+'</span></span>'
  return openBtn(n.id,lead?full:shortDate(n.date)+name+'<span class="org">'+n.by+'</span>',lead?'row lead':'row')
}
function eventRow(e){
  const [month,day]=e.date.split('-')
  return openBtn(e.id,'<time datetime="2026-'+e.date+'">'+day+'<small>'+month+' 月</small></time>'+
    '<span class="eventTitle"><b>'+e.name+'</b><span class="when">'+icon('clock')+e.start+icon('pin')+e.place+'</span></span>'+icon('right'),'event')
}
function resourceRow(r){
  return openBtn(r.id,'<span class="stamp">'+icon(r.icon)+'</span><span><b>'+r.name+'</b><small>'+r.brief+'</small></span><span class="org">'+r.by+'</span>'+icon('right'),'resource-row')
}
// One choice per problem, shared between the card and the detail panel.
const artworkByProblem=new Map(problems.map(p=>[p.id,illustrationFor(p)]))
function problemImage(p,cls=''){
  const image=artworkByProblem.get(p.id) ?? illustrationFor(p)
  return '<img class="'+cls+'" loading="lazy" decoding="async" src="'+esc(artworkURL(image))+
    '" style="object-position:'+image.focus+' center" alt="'+esc(image.title)+'（示意）">'
}
function card(p){
  return openBtn(esc(p.id),'<span class="artwork">'+problemImage(p)+'</span>'+
    '<span class="subject">'+esc(p.by)+'<i></i>'+esc(p.topic)+'</span><b>'+esc(p.name)+icon('go')+'</b>','project')
}
function filter(selector,tags,render){
  const box=$(selector)
  box.innerHTML=tags.map(t=>'<button>'+t+'</button>').join('')
  function set(tag){
    if(!tags.includes(tag))tag=tags[0]
    for(const b of box.children)b.setAttribute('aria-pressed',String(b.textContent===tag))
    render(tag)
  }
  box.onclick=e=>{if(e.target.matches('button'))set(e.target.textContent)}
  set(tags[0])
  return set
}
const selectNews=filter('#newsTypes',['精选','科研进展','通知公告'],t=>{
  const list=t==='精选'?['museum','physical','protein','lithium'].map(id=>news.find(n=>n.id===id)):news.filter(n=>n.type===t)
  $('#newsList').innerHTML=list.slice(0,4).map((n,i)=>newsRow(n,i===0 && !!n.img)).join('')
})
$('#dates').innerHTML=events.slice(0,3).map(eventRow).join('')
const groups=['常用',...new Set(resources.map(r=>r.type))]
const selectResource=filter('#resourceTypes',groups,t=>{
  const list=t==='常用'?resources.slice(0,6):resources.filter(r=>r.type===t)
  $('#resourceList').innerHTML=list.map(resourceRow).join('')
})
function problemSection(p){
  const subject=declaredDiscipline(p) || artworkByProblem.get(p.id).discipline
  if(['bio','zoo','plants'].includes(subject))return '生命科学'
  if(['math','physics','astro','fluid'].includes(subject))return '数学与物理'
  return '其他学科'
}
const problemSections=['数学与物理','生命科学','其他学科'].filter(label=>problems.some(p=>problemSection(p)===label))
const selectProblems=filter('#problemTypes',['精选',...problemSections,'竞赛'],t=>{
  if(t==='竞赛'){
    $('#problemList').innerHTML='<div class="featureBrief"><img src="./campus/img/call-series.webp" alt="挑战赛三个阶段的月面海报"><div><h3>首届科学智能开放挑战赛</h3><p>征榜、发榜、揭榜、开榜。日期与赛制为示意，以正式通知为准。</p>'+openBtn('contest','查看赛程'+icon('go'),'primary')+'</div></div>'
    return
  }
  const shown=t==='精选'?problems.slice(0,3):problems.filter(p=>problemSection(p)===t)
  $('#problemList').innerHTML=shown.map(card).join('')
})


// 搜索、来源和工作台使用相同的条目标识，切换视图时保留筛选条件。
const sets=[['科研资源',resources],['校内动态',news],['学术日历',events],['开放问题',problems]]
const index=sets.flatMap(([kind,entries])=>entries.map(v=>({...v,kind})))
index.push(
  {id:'contest',name:'首届科学智能开放挑战赛',kind:'竞赛',tags:'比赛 提交科学问题 写题 征题 竞赛规则 报名'},
  {id:'write',name:'发起研究',kind:'自动研究',tags:'智能体 agent AI 研究计划 论文复现 数据分析 综述'},
  {id:'desk',name:'我的工作台',kind:'常用',tags:'收藏 书签 草稿 个人中心'},
  {id:'help',name:'使用指南',kind:'常用',tags:'登录 授权 申请 支持 帮助'}
)
const find=id=>index.find(r=>r.id===id)
const compact=item=>openBtn(item.id,'<span class="kind">'+item.kind+'</span><b>'+esc(item.name)+'</b>'+icon('right'),'mini')
const dialog=$('dialog'),panel=$('#panel')
const trail=[]
function readList(key){
  const items=read(key,[])
  return Array.isArray(items)?items:[]
}
const saved=new Set(readList('saved').filter(id=>find(id)))
function refreshBookmark(button,item){
  const hit=saved.has(item.id)
  button.setAttribute('aria-pressed',String(hit))
  button.innerHTML=icon('bookmark')+(hit?'已收藏':'收藏到工作台')
}
function bookmark(item){
  const b=document.createElement('button')
  refreshBookmark(b,item)
  b.onclick=()=>{
    if(saved.has(item.id))saved.delete(item.id)
    else saved.add(item.id)
    remember('saved',JSON.stringify([...saved]))
    refreshBookmark(b,item)
  }
  $('.panel-actions').append(b)
}
function calendarFile(e){
  const day='2026'+e.date.replace('-','')
  const local=time=>day+'T'+time.replace(':','')+'00'
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Shuimu//Campus//ZH','BEGIN:VEVENT',
    'UID:shuimu-'+e.id+'-'+day+'@localhost','DTSTAMP:'+new Date().toISOString().replace(/[-:]/g,'').slice(0,15)+'Z',
    'DTSTART;TZID=Asia/Shanghai:'+local(e.start)]
  if(e.end)lines.push('DTEND;TZID=Asia/Shanghai:'+local(e.end))
  lines.push('SUMMARY:'+e.name,'LOCATION:'+e.place,'URL:'+e.url,'END:VEVENT','END:VCALENDAR','')
  download(e.name+'.ics',lines.join('\r\n'),'text/calendar;charset=utf-8')
}
function download(name,body,type){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([body],{type}))
  link.download=name;link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
function actions(content){return '<div class="panel-actions">'+content+'</div>'}
function details(item){
  const {id,kind,by,name,url,note}=item
  let extra='',media='',links=''
  if(kind==='科研资源'){
    links=goLink(item.action,url,'primary')
    if(item.source)links+=goLink(item.secondary,item.source)
    if(item.type==='数据与文献' && id!=='library')links+='<button data-open="write" data-seed="'+id+'">用此数据开题</button>'
  }else if(kind==='学术日历'){
    extra='<dl><dt>时间</dt><dd>2026 年 12 月 '+item.date.slice(-2)+' 日　'+item.start+(item.end?' – '+item.end:'')+'（北京时间）</dd><dt>地点</dt><dd>'+item.place+'</dd>'+
      (item.speaker?'<dt>报告人</dt><dd>'+item.speaker+'</dd>':'')+'</dl>'
    links=goLink('活动原文',url,'primary')+'<button id="ics">'+icon('calendar')+'加入日历</button>'
  }else if(kind==='校内动态'){
    if(item.img)media='<img class="poster" src="'+item.img+'" alt="科学图版长廊，场景示意">'
    if(url)links=goLink('阅读原文',url,'primary')
    if(item.related)links+=openBtn(item.related,{systems:'活动详情',contest:'查看征题说明',credits:'算力券入口'}[item.related],url?'':'primary')
  }else if(kind==='开放问题'){
    if(id==='wake'){
      media='<video controls muted playsinline loop poster="'+filmPath()+'.webp" src="'+filmPath()+'.mp4" '+(reduce.matches?'':'autoplay')+'></video>'
      extra='<dl><dt>演示条件</dt><dd>雷诺数 Re = 140，圆柱直径为 20 个网格间距</dd><dt>方法</dt><dd>二维格子玻尔兹曼模拟，从速度场计算示踪线。横轴为距圆柱中心的距离，与直径之比。</dd></dl>'
    }else{
      media=problemImage(item,'poster')
    }
    links='<button class="primary" data-open="write" data-seed="'+id+'">用这个问题开题'+icon('go')+'</button>'
    if(item.repo)links+=goLink('查看协作项目','https://shoal.club/shoal/'+item.repo)
  }
  panel.innerHTML=media+'<p class="metadata">'+by+(item.date&&kind==='校内动态'?'　2026.'+item.date.replace('-','.'):'')+'</p><h3 class="headline">'+name+'</h3><p>'+note+'</p>'+extra+actions(links)
  if($('#ics'))$('#ics').onclick=()=>calendarFile(item)
  bookmark(item)
}
function directory(){
  panel.innerHTML='<p class="muted">选择课题查看背景和协作项目，或将研究提纲保存到本机工作台。</p>'+
    problems.map(p=>compact(find(p.id))).join('')+
    actions(openBtn('contest','挑战赛征题')+goLink('千禧年七题','https://shoal.club/collections/millennium'))
}
function contest(){
  panel.innerHTML='<img class="poster" src="./campus/img/call-series.webp" alt="征榜、发榜和开榜的月面图版">'+
    '<h3 class="headline">首届科学智能开放挑战赛</h3><p>邀请全校师生提出真实科研难题。写清楚想解决什么、实验室有哪些条件、怎样验证结果。支持以课题组署名。</p>'+
    '<dl><dt>12 月 10 至 31 日</dt><dd>征题，提交问题和检验材料</dd><dt>2027 年 1 月上旬</dt><dd>公布约 10 道赛题并开放报名</dd><dt>寒假</dt><dd>每队 1 至 6 人，鼓励跨院系合作</dd><dt>3 月</dt><dd>公开答辩与颁奖</dd></dl>'+
    '<p class="muted">日期与规则为示意，以正式通知为准。当前入口可试写、预览和下载材料包，不会向筹备组交件。</p>'+
    actions(goLink('提交科学问题',contestURL,'primary')+goLink('填写示例',exampleURL)+goLink('直接试写','./submit/?demo=1'))
  bookmark(find('contest'))
}
function search(state){
  panel.innerHTML='<input id="query" type="search" placeholder="搜索算力、仪器、数据集、问题与活动" aria-label="搜索全站" autocomplete="off">'+
    '<div class="examples" style="margin-top:12px">'+['算力','气象','智能体','竞赛','仪器'].map(x=>'<button>'+x+'</button>').join('')+'</div><div id="hits"></div>'
  const field=$('#query'),hits=$('#hits')
  function render(){
    state.query=field.value
    const q=field.value.toLowerCase().trim()
    const results=q?index.filter(r=>{
      const text=[r.name,r.tags,r.by,r.topic,r.brief,r.type,r.kind,r.place,r.speaker,r.note,r.repo].join(' ').toLowerCase()
      return q.split(/\s+/).every(part=>text.includes(part))
    }).sort((a,b)=>Number(b.name.toLowerCase().includes(q))-Number(a.name.toLowerCase().includes(q))):
      ['cluster','credits','instrument','calendarall','contest','write'].map(id=>find(id)||{id,name:'本月学术活动',kind:'学术日历'})
    hits.innerHTML='<p class="muted" role="status">'+(q?results.length?'找到 '+results.length+' 项':'未找到匹配项，试试学科、资源名或活动关键词。':'常用入口')+'</p>'+results.map(compact).join('')
  }
  field.value=state.query||''
  field.oninput=render
  panel.querySelector('.examples').onclick=e=>{if(e.target.tagName==='BUTTON'){field.value=e.target.textContent;render();field.focus()}}
  panel.onkeydown=e=>{
    if(e.isComposing)return
    const keys=[field,...hits.querySelectorAll('button')],i=keys.indexOf(e.target)
    if(e.key==='Enter'&&i===0){keys[1]?.click();e.preventDefault()}
    if(i>=0 && ['ArrowDown','ArrowUp'].includes(e.key)){
      e.preventDefault();keys[(i+(e.key==='ArrowDown'?1:-1)+keys.length)%keys.length].focus()
    }
  }
  render()
  field.focus()
}
function listing(state,labels,entries,format){
  const all=['全部',...labels]
  const show=label=>{
    state.filter=label
    const items=label==='全部'?entries:entries.filter(e=>e.type===label)
    panel.innerHTML='<div class="chips">'+all.map(t=>'<button aria-pressed="'+(t===label)+'">'+t+'</button>').join('')+'</div>'+items.map(e=>format(e)).join('')
    panel.querySelector('.chips').onclick=e=>{
      if(e.target.tagName!=='BUTTON')return
      show(e.target.textContent);panel.querySelector('[aria-pressed=true]').focus()
    }
  }
  show(state.filter||'全部')
}
function agenda(){
  panel.innerHTML='<p class="metadata">2026 年 12 月　·　北京时间</p>'+events.map(eventRow).join('')+
    '<p class="muted">选择活动后可下载日历文件。活动时间、地点和参与方式以主办单位原文为准。</p>'
}


// 预览只在本机生成可带走的研究草稿，不冒充已调用云端。
const starts={
 '开放问题':'确定一个可验证的子问题，记录已有结果、分歧与可复核的证据。',
 '数据分析':'确认数据来源与授权，记录预处理、基线和稳健性检验。',
 '论文复现':'锁定论文和版本，准备依赖并逐项对照原文中的数字。',
 '调研综述':'定义范围和纳入条件，整理出处，分开陈述共识和争议。'
}
const validDraft=d=>d && typeof d.id==='string' && typeof d.text==='string' && Object.hasOwn(starts,d.type)
let drafts=readList('drafts').filter(validDraft)
let memoryOnly=false
function saveDrafts(next){
  drafts=next
  memoryOnly=!remember('drafts',JSON.stringify(next))
  return !memoryOnly
}
function rememberEditor(id){
  if(history.state?.editing===id)return
  history.replaceState({...history.state,editing:id},'')
}
window.addEventListener('beforeunload',e=>{
  if(memoryOnly){e.preventDefault();e.returnValue=true}
})
addEventListener('storage',e=>{
  if(e.key==='shuimu:theme')document.documentElement.dataset.theme=e.newValue==='dark'?'dark':'light'
  if(e.key==='shuimu-campus-drafts' && !memoryOnly)drafts=readList('drafts').filter(validDraft)
  if(e.key==='shuimu-campus-saved'){
    saved.clear()
    for(const id of readList('saved'))if(find(id))saved.add(id)
  }
  if(dialog.open && trail.at(-1)?.id==='desk')desk({})
})
function write(state){
  const {seed}=state, item=find(seed)
  const source=seed||'general'
  let prior=drafts.find(d=>d.id===seed) || (seed!=='new' && drafts.find(d=>d.pending && d.source===source))
  const type=prior?.type||(Object.hasOwn(starts,seed)?seed:item?.type==='数据与文献'?'数据分析':'开放问题')
  const subject=prior?.text??item?.seed??(item?'使用'+item.name+'，研究':'')
  const env=prior?.env||'待定'
  const options=(list,selected)=>list.map(k=>'<option '+(k===selected?'selected':'')+'>'+k+'</option>').join('')
  panel.innerHTML='<form id="project"><label>你想研究什么？<textarea name="question" required maxlength="2000" placeholder="例如，开普勒观测中的光变信号是否会重复出现？">'+esc(subject)+'</textarea></label>'+
    '<div class="fieldsets"><label>研究类型<select name="type">'+options(Object.keys(starts),type)+'</select></label><label>计算环境<select name="env">'+options(['待定','CPU','GPU','自有环境'],env)+'</select></label></div>'+
    '<p id="plan"></p><p class="muted" id="writeStatus" role="status"></p>'+
    actions('<button class="primary" type="submit">保存到工作台 '+icon('go')+'</button><button id="export" type="button">下载研究提纲</button>')+'</form>'
  const form=$('#project'),{question,type:kind,env:machine}=form.elements
  const describe=()=>$('#plan').textContent=starts[kind.value]
  kind.onchange=describe;describe()
  const status=$('#writeStatus')
  const note='不会上传内容、启动任务或消耗额度。'
  status.textContent=(prior?'已恢复研究草稿。':'填写时自动暂存到本机工作台。')+note
  if(prior)rememberEditor(prior.id)
  function persist(pending){
    // Another tab may have edited or deleted the same draft. Preserve its
    // choice and save this tab as a new copy in that case.
    if(!memoryOnly)drafts=readList('drafts').filter(validDraft)
    const latest=drafts.find(d=>d.id===prior?.id)
    const fork=prior && JSON.stringify(latest)!==JSON.stringify(prior)
    const draft={
      id:prior && !fork?prior.id:crypto.randomUUID(),
      source:prior?.source||source, pending, type:kind.value, env:machine.value, updated:Date.now(),
      text:pending?question.value:question.value.trim()
    }
    const ok=saveDrafts([draft,...drafts.filter(d=>d.id!==draft.id)])
    prior=draft
    rememberEditor(pending?draft.id:null)
    status.classList.toggle('error',!ok)
    const message=ok?(fork?'另一页有修改，本页已另存一份。':'已自动暂存到本机工作台。')+note:
      '浏览器无法保存。刷新前请下载提纲或复制文字。'
    if(status.textContent!==message)status.textContent=message
    return ok
  }
  form.oninput=()=>{
    question.setCustomValidity('')
    persist(true)
  }
  const valid=()=>{
    question.setCustomValidity(question.value.trim()?'':'请写下要研究的问题。')
    return form.reportValidity()
  }
  $('#export').onclick=()=>{
    if(valid())download('研究提纲.md','# '+kind.value+'\n\n'+question.value.trim()+'\n\n## 计算环境\n\n'+machine.value+'\n\n## 下一步\n\n'+starts[kind.value]+'\n','text/markdown;charset=utf-8')
  }
  form.onsubmit=e=>{
    e.preventDefault()
    if(!valid())return
    if(!persist(false))return
    trail.length=0
    open('desk','saved')
  }
  if(!subject && !mobile.matches)question.focus()
}
const modified=time=>{
  if(!Number.isSafeInteger(time) || time<=0 || time>8640000000000000)return ''
  return ' · '+new Date(time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
}
function desk(state){
  const savedItems=[...saved].map(find).filter(Boolean)
  const trials=trialDrafts()
  const welcome=memoryOnly?'浏览器无法持久保存，请下载提纲。':state.seed==='saved'?'研究草稿已存到当前浏览器。':'本机工作台 · 草稿与收藏只保存在当前浏览器。'
  panel.innerHTML='<p class="muted">'+welcome+'</p>'+actions('<button class="primary" data-open="write" data-seed="new">新建研究'+icon('go')+'</button>'+goLink('研究报告示例','./digital/site/result.html')+openBtn('allResources','科研资源'))+
    '<h3>研究草稿</h3>'+(drafts.length?drafts.map(d=>'<div class="draftLine"><button class="mini" data-open="write" data-seed="'+esc(d.id)+'"><span><b>'+esc(d.text.trim().slice(0,58)||'未命名研究')+(d.text.length>58?'…':'')+'</b><small>'+(d.pending?'暂存 · ':'')+esc(d.type)+' · '+esc(d.env)+modified(d.updated)+'</small></span></button><button class="remove" data-delete="'+esc(d.id)+'">删除</button></div>').join(''):'<p class="muted">选择一个开放问题，或自己写下想研究的方向。</p>')+
    (trials.length?'<h3>征题试写</h3>'+trials.map(t=>'<a class="mini" href="'+esc(t.href)+'"><span class="kind">'+t.label+'</span><b>'+esc(t.title||'继续填写科学问题')+'<small>仅本机'+modified(t.updated)+'</small></b>'+icon('right')+'</a>').join(''):'')+
    '<h3>我的收藏</h3>'+(savedItems.length?savedItems.map(compact).join(''):'<p class="muted">可在资源、科研动态、学术日历和问题详情中收藏条目。</p>')+
    '<h3>常用功能</h3>'+['credits','cluster','instrument','library','cmfd','assistant','nightlight'].filter(id=>!saved.has(id)).slice(0,3).map(id=>compact(find(id))).join('')+
    actions('<button id="deskTheme">切换深浅色</button>'+openBtn('help','使用指南'))
  $('#deskTheme').onclick=()=>$('#theme').click()
  for(const b of panel.querySelectorAll('[data-delete]'))b.onclick=()=>{
    if(b.textContent==='删除'){b.textContent='确认删除';return}
    if(!memoryOnly)drafts=readList('drafts').filter(validDraft)
    saveDrafts(drafts.filter(d=>d.id!==b.dataset.delete))
    desk({})
  }
}
function help(){
  panel.innerHTML='<h3>找到一项服务</h3><p>用页首放大镜或 ⌘ / Ctrl + K 搜索。算力账号、模型额度和仪器预约各有独立入口，申请在原平台完成。</p>'+
    '<h3>带着一个问题来</h3><p>在「问题中心」选择一个问题，再点「用这个问题开题」。你可以补充研究目标、选择环境，下载提纲或将草稿存到工作台。</p>'+
    '<h3>关注校内活动</h3><p>在「学术日历」中打开活动，点击「加入日历」下载日历文件。报名和地点变更请查看主办单位原文。</p>'+
    actions(openBtn('search','站内搜索','primary')+openBtn('desk','打开工作台')+openBtn('sources','来源与说明'))
}
function sources(){
  panel.innerHTML='<p>本页是水木研智校级门户设计预览。校内资讯、资源和活动整理于 '+today+'，详情页保留原始链接。栏目内容按本次选编展示，不代表学校全部服务或实时余量。</p>'+
    '<h3>研究与竞赛</h3><p>协作项目参考 2026 年 12 月 15 日的 Shoal 公开目录。研究工作台与竞赛流程为本机演示，赛制来自征求意见稿。</p>'+
    '<h3>专题图像</h3><p>手持题卡与星图由既有场景、印刷原稿和代码合成。步道与走廊为示意，备选雪景来自清華匿名學生的 CC0 照片。月面据 NASA LRO 数据绘制，凌星曲线为示意。涡街动画来自本地二维流场计算。</p>'+
    actions(goLink('图版手册','./manual/')+goLink('校园照片出处','https://commons.wikimedia.org/wiki/File:清華2015年大禮堂雪景.jpg')+goLink('月面数据','https://svs.gsfc.nasa.gov/4720/'))
}
const panels={
  search:['站内搜索',search],write:['发起研究',write],desk:['我的工作台',desk],
  newsall:['校内动态',s=>listing(s,['科研进展','通知公告','学术观点'],news,newsRow)],
  allResources:['科研资源',s=>listing(s,groups.slice(1),resources,resourceRow)],
  directory:['问题目录',directory],calendarall:['学术日历',agenda],contest:['赛程与规则',contest],help:['使用指南',help],sources:['来源与说明',sources]
}
function renderPanel(){
  const state=trail.at(-1), record=find(state.id)
  if(state.id!=='write' && history.state?.editing)rememberEditor(null)
  const [title,render]=panels[state.id]||[record.kind,()=>details(record)]
  panel.replaceChildren()
  panel.onkeydown=null
  $('#panelTitle').textContent=title
  $('#back').hidden=trail.length<2
  if(!dialog.open)dialog.showModal()
  else $('#close').focus({preventScroll:true})
  render(state)
  panel.scrollTop=state.scroll||0
  updateFilm();schedule()
}
function open(id,seed){
  if(!dialog.open)trail.length=0
  if(trail.length)trail.at(-1).scroll=panel.scrollTop
  trail.push({id,seed})
  renderPanel()
}
$('#back').onclick=()=>{trail.pop();renderPanel()}
$('#close').onclick=()=>dialog.close()
dialog.onclose=()=>{
  if(dialog.open)return // 旧窗口的 close 事件可能晚于下一次打开。
  if(history.state?.editing)rememberEditor(null)
  const url=new URL(location.href)
  if(url.searchParams.has('panel')){
    url.searchParams.delete('panel')
    history.replaceState(history.state,'',url)
  }
  trail.length=0;panel.replaceChildren();updateFilm();schedule()
}
dialog.onclick=e=>{
  if(e.target!==dialog)return
  const r=dialog.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()
}
document.addEventListener('click',e=>{
  const trigger=e.target.closest('[data-open],[data-filter],a')
  if(!trigger)return
  const {open:id,seed,filter:group,tab}=trigger.dataset
  if(mast.contains(trigger))closeMenu()
  if(trigger.matches('.home')){e.preventDefault();window.scrollTo({top:0,behavior:reduce.matches?'auto':'smooth'});return}
  if(id)open(id,seed)
  if(group){
    selectResource(group)
    $('#resources').scrollIntoView({block:'start',behavior:reduce.matches?'auto':'smooth'})
  }
  if(tab){
    const show={'#news':selectNews,'#problems':selectProblems,'#resources':selectResource}[trigger.hash]
    show?.(tab)
  }
})
document.addEventListener('keydown',e=>{
  if(dialog.open || e.isComposing)return
  if(e.key==='Escape' && (currentMenu!==-1 || mast.classList.contains('expanded'))){
    const trigger=mobile.matches?burger:navButtons[currentMenu]
    closeMenu()
    trigger?.focus({preventScroll:true})
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'||e.key==='/'){
    e.preventDefault();closeMenu();open('search')
  }
})
addEventListener('pageshow',e=>{
  if(!e.persisted)return
  if(!memoryOnly)drafts=readList('drafts').filter(validDraft)
  try{document.documentElement.dataset.theme=localStorage.getItem('shuimu:theme')||'light'}catch{}
  if(dialog.open && trail.at(-1)?.id==='desk')desk({})
})
const editing=history.state?.editing
if(editing && drafts.some(d=>d.id===editing))open('write',editing)
else if(Object.hasOwn(panels,args.get('panel')))open(args.get('panel'))
